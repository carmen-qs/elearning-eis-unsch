import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaLessonVideoRepository } from '../../src/infrastructure/prisma/lesson-video-repository.js';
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

const as = (u: { token: string }) => ({ Authorization: `Bearer ${u.token}` });
const sql = <T>(q: string, ...p: unknown[]) => h.db.write.$queryRawUnsafe<T[]>(q, ...p);
const outline = (id: string, include?: string) =>
  request(h.app)
    .get(`/internal/courses/${id}/outline${include ? `?include=${include}` : ''}`)
    .set('X-Internal-Token', TOKEN)
    .expect(200);

async function liveCourse() {
  const t = await h.teacher();
  const d = await h.director();
  const course = await seedPublishedCourse(h, { teacherId: t.sub, description: 'Lo publicado' });
  const view = (await request(h.app).get(`/teacher/courses/${course.id}`).set(as(t)).expect(200))
    .body;
  return { t, d, course, view };
}

/** Un video terminó de procesarse (lo hace el trabajo de validación de la spec 015). */
async function videoReady(courseId: string, lessonId: string, id: string, createdBy: string) {
  await sql(
    `INSERT INTO catalog.lesson_videos (id, lesson_id, course_id, status, content_type, size_bytes,
       declared_duration_seconds, upload_expires_at, created_by)
     VALUES ($1, $2::uuid, $3::uuid, 'processing', 'video/mp4', 1000, 60, now() + interval '1 day', $4::uuid)`,
    id,
    lessonId,
    courseId,
    createdBy,
  );
  return new PrismaLessonVideoRepository(h.db).markReady(id, 61.4, new Date(), 'req-video');
}

describe('versión en borrador de un curso publicado (spec 017, US7)', () => {
  it('nada cambia para el público hasta que la Dirección aprueba; entonces todo se aplica junto', async () => {
    const { t, d, course, view } = await liveCourse();
    const sections = view.sections.map(
      (s: {
        id: string;
        title: string;
        lessons: Array<{ id: string; title: string; durationSeconds: number }>;
      }) => ({
        id: s.id,
        title: s.title,
        lessons: s.lessons.map((l) => ({
          id: l.id,
          title: l.title,
          durationSeconds: l.durationSeconds,
        })),
      }),
    );
    const patched = await request(h.app)
      .patch(`/teacher/courses/${course.id}`)
      .set(as(t))
      .send({ version: view.version, description: 'Descripción nueva' })
      .expect(200);
    expect(patched.body).toMatchObject({
      description: 'Descripción nueva',
      draft: { status: 'editing' },
    });
    sections[0].lessons.push({ title: 'Clase nueva', durationSeconds: 120 });
    await request(h.app)
      .put(`/teacher/courses/${course.id}/syllabus`)
      .set(as(t))
      .send({ version: view.version, sections })
      .expect(200);
    const draft = (
      await request(h.app).get(`/teacher/courses/${course.id}/draft`).set(as(t)).expect(200)
    ).body;
    const newLesson = draft.content.sections[0].lessons.at(-1).id as string;

    // Video de una clase que solo existe en el borrador: queda `staged`, su id va al borrador.
    const vid = 'a'.repeat(32);
    await videoReady(course.id, newLesson, vid, t.sub);
    expect(
      await sql(
        `SELECT staged, status::text AS status FROM catalog.lesson_videos WHERE id = $1`,
        vid,
      ),
    ).toEqual([{ staged: true, status: 'ready' }]);
    const events = await sql<{ type: string }>(
      `SELECT payload->>'type' AS type FROM catalog.outbox WHERE kind = 'event'`,
    );
    expect(events.map((e) => e.type)).toEqual(['lesson.video.staged']);

    // El público y el temario vivo no cambian; `include=draft` muestra el borrador.
    const pub = await request(h.app).get(`/courses/${course.slug}`).expect(200);
    expect(pub.body.description).toBe('Lo publicado');
    expect((await outline(course.id)).body.lessons).toHaveLength(2);
    const draftOutline = (await outline(course.id, 'draft')).body;
    expect(draftOutline.lessons).toHaveLength(3);
    expect(draftOutline.lessons[2]).toMatchObject({
      id: newLesson,
      videoUid: vid,
      durationSeconds: 61,
    });

    // Otro docente no lo ve; enviar no publica nada por sí solo (FR-040).
    await request(h.app)
      .get(`/teacher/courses/${course.id}/draft`)
      .set(as(await h.teacher()))
      .expect(404);
    await request(h.app).post(`/teacher/courses/${course.id}/submit`).set(as(t)).expect(200);
    await request(h.app)
      .patch(`/teacher/courses/${course.id}`)
      .set(as(t))
      .send({ version: view.version, title: 'Otro título del curso' })
      .expect(409);
    const inbox = (await request(h.app).get('/director/submissions').set(as(d)).expect(200)).body;
    const sub = inbox.items[0];
    expect(sub).toMatchObject({ kind: 'change', hasDraftChanges: true });
    const diff = (
      await request(h.app).get(`/director/submissions/${sub.id}/diff`).set(as(d)).expect(200)
    ).body;
    expect(diff.fields).toEqual([
      { field: 'description', before: 'Lo publicado', after: 'Descripción nueva' },
    ]);
    expect(diff.lessons.added).toEqual([{ id: newLesson, title: 'Clase nueva' }]);
    expect(diff.lessons.videoChanged).toEqual([
      { lessonId: newLesson, title: 'Clase nueva', before: null, after: vid },
    ]);

    await request(h.app).post(`/director/submissions/${sub.id}/approve`).set(as(d)).expect(200);
    const live = (await outline(course.id)).body;
    expect(live.lessons).toHaveLength(3);
    expect(live.lessons[2]).toMatchObject({ id: newLesson, videoUid: vid });
    const [row] = await sql<{ description: string; status: string; lesson_count: number }>(
      `SELECT description, status::text AS status, lesson_count FROM catalog.courses WHERE id = $1::uuid`,
      course.id,
    );
    expect(row).toEqual({ description: 'Descripción nueva', status: 'published', lesson_count: 3 });
    expect(await sql(`SELECT staged FROM catalog.lesson_videos WHERE id = $1`, vid)).toEqual([
      { staged: false },
    ]);
    expect(
      await sql(`SELECT 1 FROM catalog.course_drafts WHERE course_id = $1::uuid`, course.id),
    ).toEqual([]);
    const types = (
      await sql<{ type: string }>(
        `SELECT payload->>'type' AS type FROM catalog.outbox WHERE kind = 'event' ORDER BY id`,
      )
    ).map((e) => e.type);
    expect(types).toEqual(['lesson.video.staged', 'lesson.video.ready', 'course.change_approved']);
  });

  it('un rechazo deja lo publicado igual y el borrador en edición con el motivo; descartar borra sus videos', async () => {
    const { t, d, course, view } = await liveCourse();
    await request(h.app)
      .patch(`/teacher/courses/${course.id}`)
      .set(as(t))
      .send({ version: view.version, title: 'Título nuevo' })
      .expect(200);
    const lesson = view.sections[0].lessons[0].id as string;
    const vid = 'b'.repeat(32);
    await videoReady(course.id, lesson, vid, t.sub);
    await request(h.app).post(`/teacher/courses/${course.id}/submit`).set(as(t)).expect(200);
    const sub = (await request(h.app).get('/director/submissions').set(as(d)).expect(200)).body
      .items[0];
    await request(h.app)
      .post(`/director/submissions/${sub.id}/reject`)
      .set(as(d))
      .send({ reason: 'El video nuevo no tiene audio' })
      .expect(200);
    const mine = (await request(h.app).get(`/teacher/courses/${course.id}`).set(as(t)).expect(200))
      .body;
    expect(mine).toMatchObject({
      title: 'Título nuevo',
      draft: { status: 'editing', lastRejectionReason: 'El video nuevo no tiene audio' },
    });
    const dir = (await request(h.app).get(`/director/courses/${course.id}`).set(as(d)).expect(200))
      .body;
    expect(dir.title).toBe(course.title);
    expect((await outline(course.id)).body.lessons[0].videoUid).toBeNull();

    await request(h.app).delete(`/teacher/courses/${course.id}/draft`).set(as(t)).expect(204);
    expect(await sql(`SELECT 1 FROM catalog.lesson_videos WHERE id = $1`, vid)).toEqual([]);
    expect(await sql(`SELECT video_id FROM catalog.video_deletions`)).toEqual([{ video_id: vid }]);
  });

  it('un video que termina cuando el borrador ya no existe se descarta', async () => {
    const { t, course, view } = await liveCourse();
    const lesson = view.sections[0].lessons[0].id as string;
    const vid = 'c'.repeat(32);
    await videoReady(course.id, lesson, vid, t.sub);
    expect(await sql(`SELECT 1 FROM catalog.lesson_videos WHERE id = $1`, vid)).toEqual([]);
    expect((await outline(course.id)).body.lessons[0].videoUid).toBeNull();
  });

  it('el panel de videos muestra el borrador; un video staged que ya nadie usa se purga', async () => {
    const { t, course, view } = await liveCourse();
    const sections = view.sections.map(
      (x: {
        id: string;
        title: string;
        lessons: Array<{ id: string; title: string; durationSeconds: number }>;
      }) => ({
        id: x.id,
        title: x.title,
        lessons: x.lessons.map((l) => ({
          id: l.id,
          title: l.title,
          durationSeconds: l.durationSeconds,
        })),
      }),
    );
    await request(h.app)
      .put(`/teacher/courses/${course.id}/syllabus`)
      .set(as(t))
      .send({ version: view.version, sections })
      .expect(200);
    const lesson = view.sections[0].lessons[1].id as string;
    const vid = 'd'.repeat(32);
    await videoReady(course.id, lesson, vid, t.sub);
    const panel = (
      await request(h.app).get(`/teacher/courses/${course.id}/videos`).set(as(t)).expect(200)
    ).body;
    const items = panel.lessons as Array<{ lessonId: string; video: { status: string } }>;
    expect(items.find((i) => i.lessonId === lesson)?.video.status).toBe('ready');

    sections[0].lessons = sections[0].lessons.filter((l: { id: string }) => l.id !== lesson);
    await request(h.app)
      .put(`/teacher/courses/${course.id}/syllabus`)
      .set(as(t))
      .send({ version: view.version, sections })
      .expect(200);
    const repo = new PrismaLessonVideoRepository(h.db);
    expect(await repo.purgeOrphanStaged(new Date(Date.now() - 86_400_000))).toBe(0);
    expect(await repo.purgeOrphanStaged(new Date(Date.now() + 60_000))).toBe(1);
    expect(await sql(`SELECT video_id FROM catalog.video_deletions`)).toEqual([{ video_id: vid }]);
  });
});
