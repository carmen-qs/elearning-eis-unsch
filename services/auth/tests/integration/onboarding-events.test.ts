import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { directorSession, loginAs, registerAccount } from './helpers/accounts.js';
import { startHarness, type Harness } from './helpers/harness.js';

// Spec 017 (US4, T060): historial de incorporación y registro de solo anexar (FR-023, FR-024).

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
  h.container.deps.catalogCourses = { activeCourses: async () => [] };
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('GET /director/onboarding-events', () => {
  it('filtra por persona y tipo, pagina y ordena del más reciente al más antiguo', async () => {
    const dir = await directorSession(h);
    for (const [i, email] of ['a@unsch.edu.pe', 'b@unsch.edu.pe', 'c@unsch.edu.pe'].entries()) {
      await request(h.app)
        .post('/director/teacher-invitations')
        .set(bearer(dir.token))
        .send({ name: `Persona ${i}`, email })
        .expect(201);
    }
    const all = await request(h.app)
      .get('/director/onboarding-events?limit=2')
      .set(bearer(dir.token))
      .expect(200);
    expect(all.body.items).toHaveLength(2);
    expect(all.body.items[0]).toMatchObject({
      type: 'teacher_invitation.created',
      actor: { id: dir.id, name: 'Dirección' },
    });
    expect(all.body.items[0].metadata.email).toBe('c@unsch.edu.pe');
    const next = await request(h.app)
      .get(`/director/onboarding-events?limit=2&cursor=${all.body.nextCursor}`)
      .set(bearer(dir.token))
      .expect(200);
    expect(next.body.items).toHaveLength(1);
    expect(next.body.nextCursor).toBeNull();

    const studentId = await registerAccount(h, 'luis@unsch.edu.pe', 'Luis');
    await h.db.write.user.update({ where: { id: studentId }, data: { role: 'teacher' } });
    await request(h.app).delete(`/director/teachers/${studentId}`).set(bearer(dir.token));
    const mine = await request(h.app)
      .get(`/director/onboarding-events?userId=${studentId}`)
      .set(bearer(dir.token))
      .expect(200);
    expect(mine.body.items.map((e: { type: string }) => e.type)).toEqual(['teacher_role.removed']);
    expect(mine.body.items[0].target).toMatchObject({ id: studentId, email: 'luis@unsch.edu.pe' });
    const typed = await request(h.app)
      .get('/director/onboarding-events?type=teacher_role.removed')
      .set(bearer(dir.token))
      .expect(200);
    expect(typed.body.items).toHaveLength(1);
  });

  it('403 para quien no es Dirección', async () => {
    await registerAccount(h, 'ana@unsch.edu.pe');
    const t = await loginAs(h, 'ana@unsch.edu.pe');
    await request(h.app).get('/director/onboarding-events').set(bearer(t)).expect(403);
  });

  it('UPDATE y DELETE sobre auth.security_events fallan; INSERT sigue (FR-024)', async () => {
    const dir = await directorSession(h);
    await request(h.app)
      .post('/director/teacher-invitations')
      .set(bearer(dir.token))
      .send({ name: 'Persona', email: 'p@unsch.edu.pe' })
      .expect(201);
    await expect(
      h.db.write.$executeRawUnsafe(`UPDATE auth.security_events SET ip = '10.0.0.1'`),
    ).rejects.toThrow(/solo anexar/);
    await expect(h.db.write.$executeRawUnsafe(`DELETE FROM auth.security_events`)).rejects.toThrow(
      /solo anexar/,
    );
    expect(await h.db.write.securityEvent.count()).toBeGreaterThan(0);
  });
});
