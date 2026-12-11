import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';
import { seedPublishedCourse } from './helpers/seed.js';
import { httpPut, makeVideo, startMinio, type StartedMinio } from './helpers/minio.js';
import { REJECT_CODEC } from '../../src/domain/lesson-video.js';

// Spec 015, US1 (T017, T025a): subida directa de punta a punta contra MinIO real.
let minio: StartedMinio;
let h: Harness;
let h264: Buffer;
let h265: Buffer;
beforeAll(async () => {
  minio = await startMinio();
  h = await startHarness({ ...minio.env, INTERNAL_API_TOKEN: 'token-interno-de-prueba' });
  h264 = makeVideo('h264', 20);
  h265 = makeVideo('h265', 4);
});
afterAll(async () => {
  await h?.stop();
  await minio?.stop();
});
beforeEach(async () => {
  await h.reset();
});

const lessonIds = async (courseId: string) =>
  (
    await h.db.write.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT l.id FROM catalog.lessons l JOIN catalog.sections s ON s.id = l.section_id
        WHERE l.course_id = $1::uuid ORDER BY s.position, l.position`,
      courseId,
    )
  ).map((r) => r.id);

const auth = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });

async function setup() {
  const t = await h.teacher();
  // Curso aún no publicado: el video rige al quedar listo. En un curso vivo va al borrador (spec 017, course-draft).
  const course = await seedPublishedCourse(h, {
    teacherId: t.sub,
    lessonsPerSection: 2,
    status: 'draft',
  });
  const [lesson, lesson2] = await lessonIds(course.id);
  const base = `/teacher/courses/${course.id}/lessons/${lesson}/video`;
  return { t, course, lesson: lesson!, lesson2: lesson2!, base };
}

async function uploadSingle(user: TestUser, base: string, file: Buffer, contentType = 'video/mp4') {
  const created = await request(h.app)
    .post(`${base}/uploads`)
    .set(auth(user))
    .send({ fileName: 'clase.mp4', contentType, sizeBytes: file.length, durationSeconds: 20 })
    .expect(201);
  expect(created.body.mode).toBe('single');
  const put = await httpPut(created.body.url, file, created.body.headers);
  expect(put.status).toBe(200);
  await request(h.app)
    .post(`${base}/uploads/${created.body.uploadId}/complete`)
    .set(auth(user))
    .send({ parts: [] })
    .expect(202, { status: 'processing' });
  return created.body.uploadId as string;
}

describe('subida simple → validación → listo', () => {
  it('H.264 queda listo: vigente de la clase, duración medida, evento y estado en el panel', async () => {
    const { t, course, lesson, base } = await setup();
    const id = await uploadSingle(t, base, h264);
    await h.container.videoJobs!.runOnce();

    const row = await h.db.write.$queryRawUnsafe<Array<{ uid: string; d: number }>>(
      `SELECT stream_video_uid AS uid, duration_seconds AS d FROM catalog.lessons WHERE id = $1::uuid`,
      lesson,
    );
    expect(row[0]).toEqual({ uid: id, d: 20 });
    const events = await h.db.write.$queryRawUnsafe<
      Array<{ payload: { type: string; payload: Record<string, unknown> } }>
    >(`SELECT payload FROM catalog.outbox WHERE kind = 'event' ORDER BY id`);
    expect(events.map((e) => e.payload.type)).toEqual(['lesson.video.ready']);
    expect(events[0]?.payload.payload).toMatchObject({
      lessonId: lesson,
      courseId: course.id,
      videoId: id,
    });

    const panel = await request(h.app)
      .get(`/teacher/courses/${course.id}/videos`)
      .set(auth(t))
      .expect(200);
    expect(panel.body.lessons[0]).toMatchObject({
      lessonId: lesson,
      video: { status: 'ready' },
      pending: null,
      lastRejection: null,
    });
    expect(Math.abs(panel.body.lessons[0].video.durationSeconds - 20)).toBeLessThanOrEqual(0.5);
    // El id nunca aparece en la API pública
    const pub = await request(h.app).get(`/courses/${course.slug}`);
    expect(JSON.stringify(pub.body)).not.toContain(id);
  });

  it('H.265 se rechaza con motivo, el objeto se borra y la clase sigue sin video', async () => {
    const { t, course, lesson, base } = await setup();
    const id = await uploadSingle(t, base, h265);
    await h.container.videoJobs!.runOnce();
    const s = await request(h.app).get(`${base}/uploads/${id}`).set(auth(t)).expect(200);
    expect(s.body).toMatchObject({ status: 'rejected', rejectionReason: REJECT_CODEC });
    const panel = await request(h.app)
      .get(`/teacher/courses/${course.id}/videos`)
      .set(auth(t))
      .expect(200);
    expect(panel.body.lessons[0]).toMatchObject({
      lessonId: lesson,
      video: { status: 'none' },
      lastRejection: { reason: REJECT_CODEC },
    });
    const anon = await fetch(`${minio.endpoint}/${minio.config.bucket}/videos/${id}/video`);
    expect(anon.status).toBe(403);
    // la cola de borrado quedó vacía tras la limpieza
    const q = await h.db.write.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM catalog.video_deletions`);
    expect(q).toHaveLength(0);
  });
});

describe('multipart y reanudación', () => {
  it('partes prefirmadas, estado con partes ya subidas y cierre incompleto rechazado', async () => {
    const { t, base } = await setup();
    const size = 105 * 1024 * 1024;
    const created = await request(h.app)
      .post(`${base}/uploads`)
      .set(auth(t))
      .send({
        fileName: 'larga.webm',
        contentType: 'video/webm',
        sizeBytes: size,
        durationSeconds: 1800,
      })
      .expect(201);
    expect(created.body).toMatchObject({ mode: 'multipart', partSize: 10_485_760, partCount: 11 });
    const id = created.body.uploadId as string;
    const signed = await request(h.app)
      .post(`${base}/uploads/${id}/parts`)
      .set(auth(t))
      .send({ partNumbers: [1, 2] })
      .expect(200);
    const part = Buffer.alloc(10_485_760, 3);
    const r1 = await httpPut(signed.body.parts[0].url, part);
    expect(r1.status).toBe(200);
    // la pestaña se cerró: el estado dice qué partes ya están
    const state = await request(h.app).get(`${base}/uploads/${id}`).set(auth(t)).expect(200);
    expect(state.body.completedParts).toEqual([{ partNumber: 1, etag: r1.etag }]);
    await request(h.app)
      .post(`${base}/uploads/${id}/complete`)
      .set(auth(t))
      .send({ parts: [{ partNumber: 1, etag: r1.etag }] })
      .expect(422);
    await request(h.app)
      .post(`${base}/uploads/${id}/parts`)
      .set(auth(t))
      .send({ partNumbers: [12] })
      .expect(400);
    // cancelar aborta y luego ya no se puede completar
    await request(h.app).delete(`${base}/uploads/${id}`).set(auth(t)).expect(204);
    await request(h.app)
      .post(`${base}/uploads/${id}/complete`)
      .set(auth(t))
      .send({ parts: [] })
      .expect(409);
  });
});

describe('validación y permisos', () => {
  it('422 por tipo, tamaño y duración; 403 a otra docente y a estudiantes; la Dirección sí puede', async () => {
    const { base } = await setup();
    const t = (
      await h.db.write.$queryRawUnsafe<Array<{ teacher_id: string }>>(
        `SELECT teacher_id FROM catalog.courses LIMIT 1`,
      )
    )[0]!.teacher_id;
    const owner = await h.session({ sub: t, role: 'teacher' });
    const post = (u: TestUser, body: object) =>
      request(h.app).post(`${base}/uploads`).set(auth(u)).send(body);
    const ok = {
      fileName: 'a.mp4',
      contentType: 'video/mp4',
      sizeBytes: 1000,
      durationSeconds: 10,
    };
    expect((await post(owner, { ...ok, contentType: 'video/quicktime' })).body.error.code).toBe(
      'VIDEO_TYPE',
    );
    expect((await post(owner, { ...ok, sizeBytes: 3_000_000_000 })).status).toBe(422);
    expect((await post(owner, { ...ok, durationSeconds: 3700 })).body.error.message).toBe(
      'El video supera el máximo de 60 minutos',
    );
    expect((await post(await h.teacher(), ok)).status).toBe(403);
    expect((await post(await h.student(), ok)).status).toBe(403);
    expect((await post(await h.director(), ok)).status).toBe(201);
    expect((await post(owner, { ...ok, extra: 1 })).status).toBe(400);
    const missing = `/teacher/courses/${randomUUID()}/lessons/${randomUUID()}/video/uploads`;
    expect((await request(h.app).post(missing).set(auth(owner)).send(ok)).status).toBe(404);
    // con almacenamiento propio, asignar un UID de Stream ya no se permite
    const put = await request(h.app)
      .put(base)
      .set(auth(owner))
      .send({ streamVideoUid: 'abcdef1234567890' });
    expect(put.status).toBe(409);
    expect(put.body.error.code).toBe('VIDEO_UPLOAD_REQUIRED');
  });
});

describe('quitar video y borrar clases (A2)', () => {
  it('DELETE …/video deja la clase sin video, emite lesson.video.removed y borra el objeto', async () => {
    const { t, lesson, base } = await setup();
    const id = await uploadSingle(t, base, h264);
    await h.container.videoJobs!.runOnce();
    await request(h.app).delete(base).set(auth(t)).expect(204);
    await endGrace();
    await h.container.videoJobs!.runOnce();
    const row = await h.db.write.$queryRawUnsafe<Array<{ uid: string | null }>>(
      `SELECT stream_video_uid AS uid FROM catalog.lessons WHERE id = $1::uuid`,
      lesson,
    );
    expect(row[0]?.uid).toBeNull();
    const types = await h.db.write.$queryRawUnsafe<Array<{ t: string }>>(
      `SELECT payload->>'type' AS t FROM catalog.outbox WHERE kind = 'event' ORDER BY id`,
    );
    expect(types.map((x) => x.t)).toEqual(['lesson.video.ready', 'lesson.video.removed']);
    expect(await h.container.videoDeps.storage.head(`videos/${id}/video`)).toBeNull();
  });

  it('borrar una clase con video (reemplazo del temario o curso) emite el evento y encola sus objetos', async () => {
    const { t, course, lesson, base } = await setup();
    const id = await uploadSingle(t, base, h264);
    await h.container.videoJobs!.runOnce();
    await h.db.write.$executeRawUnsafe(`DELETE FROM catalog.lessons WHERE id = $1::uuid`, lesson);
    const ev = await h.db.write.$queryRawUnsafe<
      Array<{ payload: { type: string; payload: unknown } }>
    >(`SELECT payload FROM catalog.outbox WHERE payload->>'type' = 'lesson.video.removed'`);
    expect(ev[0]?.payload.payload).toEqual({ lessonId: lesson, courseId: course.id, videoId: id });
    const q = await h.db.write.$queryRawUnsafe<Array<{ video_id: string }>>(
      `SELECT video_id FROM catalog.video_deletions`,
    );
    expect(q.map((r) => r.video_id)).toEqual([id]);
    await endGrace();
    await h.container.videoJobs!.runOnce();
    expect(await h.container.videoDeps.storage.head(`videos/${id}/video`)).toBeNull();
  });

  it('un video listo que se quita sigue en el almacenamiento durante la gracia (copias de temario y URLs firmadas)', async () => {
    const { t, base } = await setup();
    const id = await uploadSingle(t, base, h264);
    await h.container.videoJobs!.runOnce();
    await request(h.app).delete(base).set(auth(t)).expect(204);
    const q = await h.db.write.$queryRawUnsafe<Array<{ minutes: number }>>(
      `SELECT EXTRACT(EPOCH FROM requested_at - now()) / 60 AS minutes FROM catalog.video_deletions WHERE video_id = $1`,
      id,
    );
    // progress guarda el temario de los alumnos hasta 5 min y la URL firmada vale 15 min
    expect(Number(q[0]?.minutes)).toBeGreaterThan(19);
    await h.container.videoJobs!.runOnce();
    expect(await h.container.videoDeps.storage.head(`videos/${id}/video`)).not.toBeNull();
    await endGrace();
    await h.container.videoJobs!.runOnce();
    expect(await h.container.videoDeps.storage.head(`videos/${id}/video`)).toBeNull();
  });
});

/** Simula que pasó la gracia de borrado de los videos listos. */
async function endGrace() {
  await h.db.write.$executeRawUnsafe(
    `UPDATE catalog.video_deletions SET requested_at = now() - interval '1 second'`,
  );
}
