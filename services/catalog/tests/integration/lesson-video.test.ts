import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './helpers/harness.js';
import { seedPublishedCourse } from './helpers/seed.js';

const TOKEN = 'token-interno-de-prueba';
let h: Harness;
beforeAll(async () => {
  h = await startHarness({ INTERNAL_API_TOKEN: TOKEN });
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

const lessonIds = async (courseId: string) =>
  (
    await h.db.write.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT l.id FROM catalog.lessons l JOIN catalog.sections s ON s.id = l.section_id WHERE l.course_id = '${courseId}'::uuid ORDER BY s.position, l.position`,
    )
  ).map((r) => r.id);

describe('PUT /teacher/courses/{courseId}/lessons/{lessonId}/video', () => {
  it('el docente dueño asigna el video; otro docente recibe 404; el UID no aparece en la API pública', async () => {
    const t = await h.teacher();
    const course = await seedPublishedCourse(h, {
      teacherId: t.sub,
      sections: 1,
      lessonsPerSection: 2,
    });
    const [lesson] = await lessonIds(course.id);
    const put = (user: { token: string }, body: object, l = lesson) =>
      request(h.app)
        .put(`/teacher/courses/${course.id}/lessons/${l}/video`)
        .set('Authorization', `Bearer ${user.token}`)
        .send(body);
    expect((await put(t, { streamVideoUid: 'abcdef1234567890' })).status).toBe(204);
    const row = await h.db.write.$queryRawUnsafe<Array<{ stream_video_uid: string }>>(
      `SELECT stream_video_uid FROM catalog.lessons WHERE id = '${lesson}'::uuid`,
    );
    expect(row[0]?.stream_video_uid).toBe('abcdef1234567890');
    expect((await put(await h.teacher(), { streamVideoUid: 'abcdef1234567890' })).status).toBe(404);
    expect((await put(t, { streamVideoUid: 'abcdef1234567890' }, randomUUID())).status).toBe(404);
    expect((await put(t, { streamVideoUid: 'no válido!' })).status).toBe(400);
    expect((await put(await h.student(), { streamVideoUid: 'abcdef1234567890' })).status).toBe(403);
    expect((await put(t, { streamVideoUid: null })).status).toBe(204);
    // La API pública nunca lo muestra
    await put(t, { streamVideoUid: 'abcdef1234567890' });
    const pub = await request(h.app).get(`/courses/${course.slug}`);
    expect(JSON.stringify(pub.body)).not.toContain('abcdef1234567890');
  });
});

describe('GET /internal/courses/{courseId}/outline', () => {
  it('devuelve el temario en orden con duraciones y UIDs, solo con el token', async () => {
    const t = await h.teacher();
    const course = await seedPublishedCourse(h, {
      teacherId: t.sub,
      sections: 2,
      lessonsPerSection: 2,
      modality: 'free_limited',
      minProgressPct: 70,
    });
    const ids = await lessonIds(course.id);
    await request(h.app)
      .put(`/teacher/courses/${course.id}/lessons/${ids[0]}/video`)
      .set('Authorization', `Bearer ${t.token}`)
      .send({ streamVideoUid: 'abcdef1234567890' });
    const res = await request(h.app)
      .get(`/internal/courses/${course.id}/outline`)
      .set('X-Internal-Token', TOKEN);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toMatchObject({ courseId: course.id, slug: course.slug, minProgressPct: 70 });
    expect(typeof res.body.title).toBe('string');
    expect(typeof res.body.teacherName).toBe('string');
    expect(res.body.teacherId).toBe(t.sub);
    expect(res.body.lessons.map((l: { id: string }) => l.id)).toEqual(ids);
    expect(res.body.lessons.map((l: { position: number }) => l.position)).toEqual([1, 2, 3, 4]);
    expect(res.body.lessons[0]).toMatchObject({
      durationSeconds: 600,
      videoUid: 'abcdef1234567890',
    });
    expect(res.body.lessons[1].videoUid).toBeNull();
    expect(res.body.lessons[1].videoPending).toBe(false);

    // Spec 015: un video subido que aún se valida se anuncia como pendiente
    await h.db.write.$executeRawUnsafe(
      `INSERT INTO catalog.lesson_videos (id, lesson_id, course_id, status, content_type, size_bytes,
         declared_duration_seconds, upload_expires_at, created_by)
       VALUES ('${'c'.repeat(32)}', '${ids[1]}'::uuid, '${course.id}'::uuid, 'processing', 'video/mp4', 1000, 60,
         now() + interval '1 day', '${t.sub}'::uuid)`,
    );
    const again = await request(h.app)
      .get(`/internal/courses/${course.id}/outline`)
      .set('X-Internal-Token', TOKEN);
    expect(again.body.lessons[1]).toMatchObject({ videoUid: null, videoPending: true });
    expect(again.body.lessons[0].videoPending).toBe(false);
  });

  it('rechaza sin token o con token erróneo, curso no publicado, uuid inválido', async () => {
    const course = await seedPublishedCourse(h, {});
    const draft = await seedPublishedCourse(h, { status: 'draft' });
    expect((await request(h.app).get(`/internal/courses/${course.id}/outline`)).status).toBe(401);
    expect(
      (
        await request(h.app)
          .get(`/internal/courses/${course.id}/outline`)
          .set('X-Internal-Token', 'otro')
      ).status,
    ).toBe(401);
    expect(
      (
        await request(h.app)
          .get(`/internal/courses/${draft.id}/outline`)
          .set('X-Internal-Token', TOKEN)
      ).status,
    ).toBe(404);
    // Spec 015: el temario de no publicados es solo entre servicios. Una sesión de usuario (alumno,
    // docente, incluso la dueña, o Dirección) sin el token interno no lo obtiene; tampoco un anónimo.
    const url = `/internal/courses/${draft.id}/outline?include=unpublished`;
    expect((await request(h.app).get(url)).status).toBe(401);
    for (const u of [await h.student(), await h.teacher(), await h.director()]) {
      const r = await request(h.app).get(url).set('Authorization', `Bearer ${u.token}`);
      expect(r.status).toBe(401);
      expect(r.body.status).toBeUndefined();
    }
    // Spec 015: con `include=unpublished` sí llegan borradores y cursos en revisión, con su estado
    const review = await seedPublishedCourse(h, { status: 'in_review' });
    for (const [c, status] of [
      [draft, 'draft'],
      [review, 'in_review'],
      [course, 'published'],
    ] as const) {
      const r = await request(h.app)
        .get(`/internal/courses/${c.id}/outline?include=unpublished`)
        .set('X-Internal-Token', TOKEN);
      expect(r.status).toBe(200);
      expect(r.body.status).toBe(status);
    }
    expect(
      (
        await request(h.app)
          .get(`/internal/courses/${draft.id}/outline?include=todo`)
          .set('X-Internal-Token', TOKEN)
      ).status,
    ).toBe(400);
    expect(
      (
        await request(h.app)
          .get(`/internal/courses/${randomUUID()}/outline`)
          .set('X-Internal-Token', TOKEN)
      ).status,
    ).toBe(404);
    expect(
      (await request(h.app).get(`/internal/courses/xyz/outline`).set('X-Internal-Token', TOKEN))
        .status,
    ).toBe(400);
  });
});

describe('GET /internal/lessons/by-video/{uid}', () => {
  it('resuelve la clase de un video de un curso publicado, solo con el token', async () => {
    const t = await h.teacher();
    const course = await seedPublishedCourse(h, { teacherId: t.sub });
    const [lesson] = await lessonIds(course.id);
    await request(h.app)
      .put(`/teacher/courses/${course.id}/lessons/${lesson}/video`)
      .set('Authorization', `Bearer ${t.token}`)
      .send({ streamVideoUid: 'videoabc12345678' });
    const ok = await request(h.app)
      .get('/internal/lessons/by-video/videoabc12345678')
      .set('X-Internal-Token', TOKEN);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ lessonId: lesson, courseId: course.id });
    expect((await request(h.app).get('/internal/lessons/by-video/videoabc12345678')).status).toBe(
      401,
    );
    expect(
      (
        await request(h.app)
          .get('/internal/lessons/by-video/noexiste12345678')
          .set('X-Internal-Token', TOKEN)
      ).status,
    ).toBe(404);
    expect(
      (await request(h.app).get('/internal/lessons/by-video/mal!').set('X-Internal-Token', TOKEN))
        .status,
    ).toBe(400);
    // un curso en borrador no resuelve
    const draft = await seedPublishedCourse(h, { teacherId: t.sub, status: 'draft' });
    const [dl] = await lessonIds(draft.id);
    await request(h.app)
      .put(`/teacher/courses/${draft.id}/lessons/${dl}/video`)
      .set('Authorization', `Bearer ${t.token}`)
      .send({ streamVideoUid: 'borrador12345678' });
    expect(
      (
        await request(h.app)
          .get('/internal/lessons/by-video/borrador12345678')
          .set('X-Internal-Token', TOKEN)
      ).status,
    ).toBe(404);
  });
});

describe('endpoint interno deshabilitado sin INTERNAL_API_TOKEN', () => {
  it('responde 404', async () => {
    const h2 = await startHarness();
    try {
      const course = await seedPublishedCourse(h2, {});
      expect(
        (
          await request(h2.app)
            .get(`/internal/courses/${course.id}/outline`)
            .set('X-Internal-Token', TOKEN)
        ).status,
      ).toBe(404);
    } finally {
      await h2.stop();
    }
  });
});
