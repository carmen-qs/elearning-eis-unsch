import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { directorSession, loginAs, registerAccount } from './helpers/accounts.js';
import { startHarness, type Harness } from './helpers/harness.js';

// Spec 017 (US1, T045): postulaciones contra Postgres y Redis reales.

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

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const fields = {
  specialty: 'Bases de datos',
  bio: 'Ingeniero de sistemas con 8 años enseñando bases de datos en la UNSCH y en institutos.',
  profileUrl: 'https://www.linkedin.com/in/luis-huaman',
  proposedTitle: 'SQL desde cero',
  proposedSummary: 'Consultas, índices y diseño de tablas con ejemplos reales.',
};
async function lastMail() {
  const entries = await h.redis.xrange('notifications:email', '-', '+');
  const f = entries.at(-1)![1];
  const o: Record<string, string> = {};
  for (let i = 0; i < f.length; i += 2) o[f[i]!] = f[i + 1]!;
  return o;
}
async function student(email = 'luis@unsch.edu.pe') {
  const id = await registerAccount(h, email, 'Luis Huamán');
  return { id, token: await loginAs(h, email) };
}

describe('postular', () => {
  it('flujo completo: postular, ver la propia, y aprobar cambia el rol y avisa', async () => {
    const s = await student();
    const dir = await directorSession(h);
    await request(h.app).get('/teacher-applications/me').expect(401);
    expect(
      (await request(h.app).get('/teacher-applications/me').set(bearer(s.token)).expect(200)).body,
    ).toEqual({ application: null, canApplyAt: null });

    const created = await request(h.app)
      .post('/teacher-applications')
      .set(bearer(s.token))
      .send(fields)
      .expect(201);
    expect(created.headers['cache-control']).toContain('no-store');
    expect(created.body).toMatchObject({ status: 'pending', ...fields, rejectionReason: null });
    await request(h.app)
      .post('/teacher-applications')
      .set(bearer(s.token))
      .send(fields)
      .expect(409)
      .expect((r) => expect(r.body.error.code).toBe('APPLICATION_PENDING'));

    await request(h.app).get('/director/teacher-applications').set(bearer(s.token)).expect(403);
    const list = await request(h.app)
      .get('/director/teacher-applications?status=pending')
      .set(bearer(dir.token))
      .expect(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].user).toEqual({
      id: s.id,
      name: 'Luis Huamán',
      email: 'luis@unsch.edu.pe',
    });

    const id = created.body.id as string;
    await request(h.app)
      .post(`/director/teacher-applications/${id}/approve`)
      .set(bearer(s.token))
      .expect(403);
    const ok = await request(h.app)
      .post(`/director/teacher-applications/${id}/approve`)
      .set(bearer(dir.token))
      .expect(200);
    expect(ok.body.status).toBe('approved');
    const user = await h.db.write.user.findUniqueOrThrow({ where: { id: s.id } });
    expect(user.role).toBe('teacher');
    const rc = await h.db.write.roleChange.findFirstOrThrow({ where: { targetUserId: s.id } });
    expect(rc).toMatchObject({ source: 'application', changedBy: dir.id, toRole: 'teacher' });
    expect(await lastMail()).toMatchObject({
      type: 'teacher_application_approved',
      to: 'luis@unsch.edu.pe',
    });
    await request(h.app)
      .post(`/director/teacher-applications/${id}/reject`)
      .set(bearer(dir.token))
      .send({ reason: 'Ya no corresponde rechazarla' })
      .expect(409)
      .expect((r) => expect(r.body.error.code).toBe('APPLICATION_ALREADY_DECIDED'));

    // ya es docente: no puede postular (403 según el contrato)
    const again = await request(h.app)
      .post('/teacher-applications')
      .set(bearer(await loginAs(h, 'luis@unsch.edu.pe')))
      .send(fields)
      .expect(403);
    expect(again.body.error.code).toBe('ALREADY_TEACHER');
  });

  it('rechazar: motivo visible, correo con el motivo y reintento bloqueado con canApplyAt', async () => {
    const s = await student();
    const dir = await directorSession(h);
    const { body } = await request(h.app)
      .post('/teacher-applications')
      .set(bearer(s.token))
      .send(fields)
      .expect(201);
    await request(h.app)
      .post(`/director/teacher-applications/${body.id}/reject`)
      .set(bearer(dir.token))
      .send({ reason: 'corto' })
      .expect(400);
    await request(h.app)
      .post(`/director/teacher-applications/${body.id}/reject`)
      .set(bearer(dir.token))
      .send({ reason: 'Falta experiencia comprobable en el tema' })
      .expect(200);
    expect(await lastMail()).toMatchObject({
      type: 'teacher_application_rejected',
      reason: 'Falta experiencia comprobable en el tema',
    });
    const me = await request(h.app).get('/teacher-applications/me').set(bearer(s.token));
    expect(me.body.application.rejectionReason).toBe('Falta experiencia comprobable en el tema');
    expect(new Date(me.body.canApplyAt).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    const retry = await request(h.app)
      .post('/teacher-applications')
      .set(bearer(s.token))
      .send(fields)
      .expect(409);
    expect(retry.body.error).toMatchObject({
      code: 'REAPPLY_TOO_SOON',
      details: { canApplyAt: me.body.canApplyAt },
    });
  });

  it('valida los datos en español y rechaza enlaces que no son https', async () => {
    const s = await student();
    const res = await request(h.app)
      .post('/teacher-applications')
      .set(bearer(s.token))
      .send({ ...fields, profileUrl: 'javascript:alert(1)', bio: 'corta' })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d: { campo: string }) => d.campo).sort()).toEqual([
      'bio',
      'profileUrl',
    ]);
  });
});

describe('concurrencia', () => {
  it('dos envíos simultáneos: el índice único parcial deja solo una pendiente', async () => {
    const s = await student();
    const send = () =>
      request(h.app).post('/teacher-applications').set(bearer(s.token)).send(fields);
    const codes = (await Promise.all([send(), send(), send()])).map((r) => r.status).sort();
    expect(codes).toEqual([201, 409, 409]);
    expect(await h.db.write.teacherApplication.count({ where: { userId: s.id } })).toBe(1);
  });

  it('dos decisiones simultáneas: solo una gana', async () => {
    const s = await student();
    const dir = await directorSession(h);
    const { body } = await request(h.app)
      .post('/teacher-applications')
      .set(bearer(s.token))
      .send(fields)
      .expect(201);
    const [a, b] = await Promise.all([
      request(h.app)
        .post(`/director/teacher-applications/${body.id}/approve`)
        .set(bearer(dir.token)),
      request(h.app)
        .post(`/director/teacher-applications/${body.id}/reject`)
        .set(bearer(dir.token))
        .send({ reason: 'Motivo suficientemente largo' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const row = await h.db.write.teacherApplication.findUniqueOrThrow({ where: { id: body.id } });
    expect(['approved', 'rejected']).toContain(row.status);
  });
});
