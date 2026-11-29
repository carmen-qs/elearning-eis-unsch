import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.stop();
});
beforeEach(async () => {
  await h.reset();
});
const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });

async function seed(
  rows: Array<{ user: string; lesson: string; course: string; question: string; daysAgo?: number }>,
) {
  for (const r of rows) {
    await h.db.$executeRawUnsafe(
      `INSERT INTO ai.chat_messages (id, user_id, lesson_id, course_id, question, answer, chunk_ids, cached, created_at)
       VALUES (gen_random_uuid(), '${r.user}'::uuid, '${r.lesson}'::uuid, '${r.course}'::uuid, $1, 'respuesta', '{}', false, now() - interval '${r.daysAgo ?? 0} days')`,
      r.question,
    );
  }
}

describe('preguntas frecuentes', () => {
  it('el docente dueño ve las preguntas hechas por 2 o más estudiantes (normalizadas); nunca identifica a nadie', async () => {
    const teacher = await h.teacher();
    const course = randomUUID();
    const lesson = randomUUID();
    h.owners.set(course, teacher.sub);
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    await seed([
      { user: a, lesson, course, question: '¿Qué es un pivote?' },
      { user: b, lesson, course, question: '  ¿QUÉ   es un pivote? ' },
      { user: c, lesson, course, question: '¿Qué es un pivote?' },
      { user: a, lesson, course, question: 'pregunta solo de uno' },
      { user: a, lesson, course, question: 'vieja pregunta', daysAgo: 45 },
      { user: b, lesson, course, question: 'vieja pregunta', daysAgo: 45 },
      { user: a, lesson, course, question: 'Cómo se instala' },
      { user: b, lesson, course, question: 'cómo se instala' },
    ]);
    const res = await request(h.app)
      .get(`/teacher/courses/${course}/frequent-questions`)
      .set(as(teacher));
    expect(res.status).toBe(200);
    expect(res.body.windowDays).toBe(30);
    expect(res.body.items).toEqual([
      { lessonId: lesson, question: '¿qué es un pivote?', count: 3, students: 3 },
      { lessonId: lesson, question: 'cómo se instala', count: 2, students: 2 },
    ]);
    expect(JSON.stringify(res.body)).not.toMatch(new RegExp([a, b, c].join('|')));
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('un docente ajeno o un curso inexistente da 404; estudiantes 403; la Dirección ve cualquiera', async () => {
    const owner = randomUUID();
    const course = randomUUID();
    h.owners.set(course, owner);
    expect(
      (
        await request(h.app)
          .get(`/teacher/courses/${course}/frequent-questions`)
          .set(as(await h.teacher()))
      ).status,
    ).toBe(404);
    expect(
      (
        await request(h.app)
          .get(`/teacher/courses/${randomUUID()}/frequent-questions`)
          .set(as(await h.teacher()))
      ).status,
    ).toBe(404);
    expect(
      (
        await request(h.app)
          .get(`/teacher/courses/${course}/frequent-questions`)
          .set(as(await h.student()))
      ).status,
    ).toBe(403);
    expect((await request(h.app).get(`/teacher/courses/${course}/frequent-questions`)).status).toBe(
      401,
    );
    expect(
      (
        await request(h.app)
          .get('/teacher/courses/xyz/frequent-questions')
          .set(as(await h.teacher()))
      ).status,
    ).toBe(400);
    expect(
      (
        await request(h.app)
          .get(`/teacher/courses/${course}/frequent-questions`)
          .set(as(await h.director()))
      ).status,
    ).toBe(200);
  });

  it('la Dirección ve las frecuentes de toda la plataforma; los demás roles no', async () => {
    const lesson = randomUUID();
    await seed([
      { user: randomUUID(), lesson, course: randomUUID(), question: 'duda común' },
      { user: randomUUID(), lesson, course: randomUUID(), question: 'duda común' },
    ]);
    const res = await request(h.app)
      .get('/admin/frequent-questions')
      .set(as(await h.director()));
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      { lessonId: lesson, question: 'duda común', count: 2, students: 2 },
    ]);
    expect(
      (
        await request(h.app)
          .get('/admin/frequent-questions')
          .set(as(await h.teacher()))
      ).status,
    ).toBe(403);
    expect((await request(h.app).get('/admin/frequent-questions')).status).toBe(401);
  });
});
