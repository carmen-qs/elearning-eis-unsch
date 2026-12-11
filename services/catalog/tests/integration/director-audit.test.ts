import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness, type TestUser } from './helpers/harness.js';

// Spec 017 (US4, T061): auditoría de cursos para la Dirección y registro de solo anexar (FR-023, FR-024).

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});
const as = (u: TestUser) => ({ Authorization: `Bearer ${u.token}` });

async function audit(courseId: string, actorId: string, action: string, extra: object = {}) {
  await h.db.write.auditLog.create({
    data: { courseId, actorId, action, requestId: 'r', ...extra },
  });
}

describe('GET /director/audit', () => {
  it('filtra por curso, actor, docente y acción; pagina del más reciente al más antiguo', async () => {
    const d = await h.director();
    const rosa = randomUUID();
    const luis = randomUUID();
    const sql = await seedPublishedCourse(h, { title: 'Introducción a SQL', teacherId: luis });
    const redes = await seedPublishedCourse(h, { title: 'Redes', teacherId: rosa });
    await audit(sql.id, d.sub, 'course.approved');
    await audit(sql.id, d.sub, 'course.transferred', {
      before: { teacherId: rosa, teacherName: 'Rosa' },
      after: { teacherId: luis, teacherName: 'Luis' },
    });
    await audit(redes.id, d.sub, 'course.approved');

    const all = await request(h.app).get('/director/audit?limit=2').set(as(d)).expect(200);
    expect(all.body.items.map((i: { courseTitle: string }) => i.courseTitle)).toEqual([
      'Redes',
      'Introducción a SQL',
    ]);
    expect(all.body.items[1]).toMatchObject({ action: 'course.transferred', actorId: d.sub });
    const rest = await request(h.app)
      .get(`/director/audit?limit=2&cursor=${all.body.nextCursor}`)
      .set(as(d))
      .expect(200);
    expect(rest.body.items).toHaveLength(1);
    expect(rest.body.nextCursor).toBeNull();

    const bySql = await request(h.app).get(`/director/audit?courseId=${sql.id}`).set(as(d));
    expect(bySql.body.items).toHaveLength(2);
    const byAction = await request(h.app)
      .get('/director/audit?action=course.transferred')
      .set(as(d));
    expect(byAction.body.items).toHaveLength(1);
    // la docente anterior aparece por la transferencia; la actual, por sus cursos
    const byRosa = await request(h.app).get(`/director/audit?teacherId=${rosa}`).set(as(d));
    expect(byRosa.body.items.map((i: { action: string }) => i.action).sort()).toEqual([
      'course.approved',
      'course.transferred',
    ]);
    const byActor = await request(h.app).get(`/director/audit?actorId=${randomUUID()}`).set(as(d));
    expect(byActor.body.items).toHaveLength(0);
    await request(h.app).get('/director/audit?courseId=no-uuid').set(as(d)).expect(400);
  });

  it('solo la Dirección', async () => {
    await request(h.app).get('/director/audit').expect(401);
    await request(h.app)
      .get('/director/audit')
      .set(as(await h.teacher()))
      .expect(403);
  });

  it('UPDATE y DELETE sobre catalog.audit_log fallan (FR-024)', async () => {
    const c = await seedPublishedCourse(h, {});
    await audit(c.id, randomUUID(), 'course.approved');
    await expect(
      h.db.write.$executeRawUnsafe(`UPDATE catalog.audit_log SET action = 'x'`),
    ).rejects.toThrow(/solo anexar/);
    await expect(h.db.write.$executeRawUnsafe(`DELETE FROM catalog.audit_log`)).rejects.toThrow(
      /solo anexar/,
    );
  });
});
