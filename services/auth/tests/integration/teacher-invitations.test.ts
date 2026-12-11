import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ActiveCourse } from '../../src/application/ports/catalog-teacher-courses.js';
import { DomainError } from '../../src/domain/errors.js';
import { directorSession, loginAs, PASSWORD, registerAccount } from './helpers/accounts.js';
import { startHarness, type Harness } from './helpers/harness.js';

// Spec 017 (US2, T033): invitaciones de docentes y quitar el rol, contra Postgres y Redis reales.

let h: Harness;
const catalog = { courses: new Map<string, ActiveCourse[]>(), down: false };
beforeAll(async () => {
  h = await startHarness();
  h.container.deps.catalogCourses = {
    activeCourses: async (id) => {
      if (catalog.down) throw new DomainError('CATALOG_UNAVAILABLE', 'El catálogo no responde');
      return catalog.courses.get(id) ?? [];
    },
  };
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
  catalog.courses.clear();
  catalog.down = false;
});

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

/** Último correo del stream como objeto. */
async function lastMail() {
  const entries = await h.redis.xrange('notifications:email', '-', '+');
  const f = entries.at(-1)![1];
  const o: Record<string, string> = {};
  for (let i = 0; i < f.length; i += 2) o[f[i]!] = f[i + 1]!;
  return o;
}
const tokenOf = (link: string) => link.split('/invitacion/')[1]!;

async function invite(dir: string, email = 'luis@unsch.edu.pe', name = 'Luis Huamán') {
  const res = await request(h.app)
    .post('/director/teacher-invitations')
    .set(bearer(dir))
    .send({ name, email })
    .expect(201);
  return { id: res.body.id as string, token: tokenOf((await lastMail())['link']!) };
}

describe('invitar y aceptar', () => {
  it('sin cuenta: el correo llega al stream y aceptar crea la cuenta docente con sesión', async () => {
    const dir = await directorSession(h);
    const { id, token } = await invite(dir.token);
    const mail = await lastMail();
    expect(mail).toMatchObject({
      type: 'teacher_invitation',
      to: 'luis@unsch.edu.pe',
      name: 'Luis Huamán',
      inviterName: 'Dirección',
      locale: 'es',
    });
    expect(new Date(mail['expiresAt']!).getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    // el token en claro no se guarda
    const row = await h.db.write.teacherInvitation.findUniqueOrThrow({ where: { id } });
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.tokenHash).not.toContain(token);

    const page = await request(h.app).get(`/invitations/${token}`).expect(200);
    expect(page.body).toMatchObject({ status: 'pending', name: 'Luis Huamán', hasAccount: false });
    expect(page.body.emailMasked).toBe('l••s@unsch.edu.pe');

    const acc = await request(h.app)
      .post(`/invitations/${token}/accept`)
      .send({ password: PASSWORD })
      .expect(200);
    expect(acc.body.user).toMatchObject({ email: 'luis@unsch.edu.pe', role: 'teacher' });
    expect(acc.body.user.emailVerified).toBe(true);
    expect(String(acc.headers['set-cookie'])).toContain('refresh_token=');
    await request(h.app).get('/me').set(bearer(acc.body.accessToken)).expect(200);
    const change = await h.db.write.roleChange.findFirstOrThrow({
      where: { targetUserId: acc.body.user.id },
    });
    expect(change).toMatchObject({ source: 'invitation', toRole: 'teacher', changedBy: dir.id });

    // reusar el enlace
    const again = await request(h.app)
      .post(`/invitations/${token}/accept`)
      .send({ password: PASSWORD })
      .expect(410);
    expect(again.body.error.code).toBe('INVITATION_USED');
    const events = await h.db.write.securityEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['teacher_invitation.created', 'teacher_invitation.accepted']),
    );
    expect(JSON.stringify(events)).not.toContain(token);
  });

  it('con cuenta: pide iniciar sesión; con su sesión pasa a docente y cierra su postulación', async () => {
    const dir = await directorSession(h);
    const userId = await registerAccount(h, 'luis@unsch.edu.pe', 'Luis');
    await h.db.write.teacherApplication.create({
      data: {
        userId,
        specialty: 'Bases de datos',
        bio: 'x'.repeat(60),
        profileUrl: 'https://example.org/luis',
        proposedTitle: 'SQL avanzado',
        proposedSummary: 'Un curso de SQL para todos',
        status: 'pending',
      },
    });
    const { token } = await invite(dir.token);
    expect((await request(h.app).get(`/invitations/${token}`)).body.hasAccount).toBe(true);
    const anon = await request(h.app).post(`/invitations/${token}/accept`).send({}).expect(401);
    expect(anon.body.error.code).toBe('LOGIN_REQUIRED');

    await registerAccount(h, 'otra@unsch.edu.pe');
    const other = await loginAs(h, 'otra@unsch.edu.pe');
    const mismatch = await request(h.app)
      .post(`/invitations/${token}/accept`)
      .set(bearer(other))
      .send({})
      .expect(409);
    expect(mismatch.body.error.code).toBe('INVITATION_EMAIL_MISMATCH');

    const mine = await loginAs(h, 'luis@unsch.edu.pe');
    const ok = await request(h.app)
      .post(`/invitations/${token}/accept`)
      .set(bearer(mine))
      .send({})
      .expect(200);
    expect(ok.body.user).toMatchObject({ id: userId, role: 'teacher' });
    // la sesión anterior (con rol de alumno) se cerró
    await request(h.app).get('/me').set(bearer(mine)).expect(401);
    const app = await h.db.write.teacherApplication.findFirstOrThrow({ where: { userId } });
    expect(app).toMatchObject({ status: 'approved_by_invitation', decidedBy: dir.id });
  });

  it('dos aceptaciones simultáneas del mismo enlace: solo una gana', async () => {
    const dir = await directorSession(h);
    const { token } = await invite(dir.token);
    const results = await Promise.all(
      [0, 1].map(() =>
        request(h.app).post(`/invitations/${token}/accept`).send({ password: PASSWORD }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
    expect(await h.db.write.user.count({ where: { email: 'luis@unsch.edu.pe' } })).toBe(1);
  });

  it('límite de 10 intentos cada 15 min por IP (429)', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push(
        (
          await request(h.app)
            .get(`/invitations/${'x'.repeat(43)}`)
            .set('X-Forwarded-For', '198.51.100.4')
        ).status,
      );
    }
    expect(statuses.slice(0, 10).every((s) => s === 404)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe('administrar invitaciones', () => {
  it('lista, reenvía (el enlace viejo deja de servir) y revoca', async () => {
    const dir = await directorSession(h);
    const { id, token } = await invite(dir.token);
    const dup = await request(h.app)
      .post('/director/teacher-invitations')
      .set(bearer(dir.token))
      .send({ name: 'Luis Huamán', email: 'luis@unsch.edu.pe' })
      .expect(409);
    expect(dup.body.error.code).toBe('INVITATION_PENDING');

    const list = await request(h.app)
      .get('/director/teacher-invitations?status=pending')
      .set(bearer(dir.token))
      .expect(200);
    expect(list.body.items).toEqual([expect.objectContaining({ id, status: 'pending' })]);
    expect(JSON.stringify(list.body)).not.toContain('tokenHash');

    const resent = await request(h.app)
      .post(`/director/teacher-invitations/${id}/resend`)
      .set(bearer(dir.token))
      .expect(200);
    expect(resent.body.resendCount).toBe(1);
    const fresh = tokenOf((await lastMail())['link']!);
    expect(fresh).not.toBe(token);
    await request(h.app).get(`/invitations/${token}`).expect(404);
    await request(h.app).get(`/invitations/${fresh}`).expect(200);

    await request(h.app)
      .post(`/director/teacher-invitations/${id}/revoke`)
      .set(bearer(dir.token))
      .expect(200);
    const gone = await request(h.app).get(`/invitations/${fresh}`).expect(410);
    expect(gone.body.error.code).toBe('INVITATION_REVOKED');
    const twice = await request(h.app)
      .post(`/director/teacher-invitations/${id}/revoke`)
      .set(bearer(dir.token))
      .expect(409);
    expect(twice.body.error.code).toBe('INVITATION_NOT_PENDING');
  });

  it('una pendiente vencida se muestra vencida, el trabajo la marca y se puede reenviar', async () => {
    const dir = await directorSession(h);
    const { id, token } = await invite(dir.token);
    await h.db.write.teacherInvitation.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const gone = await request(h.app).get(`/invitations/${token}`).expect(410);
    expect(gone.body.error.code).toBe('INVITATION_EXPIRED');
    const list = await request(h.app)
      .get('/director/teacher-invitations?status=expired')
      .set(bearer(dir.token))
      .expect(200);
    expect(list.body.items[0]).toMatchObject({ id, status: 'expired' });
    const due = await h.container.deps.teacherInvitations.expireDue(new Date());
    expect(due.map((d) => d.id)).toEqual([id]);
    await request(h.app)
      .post(`/director/teacher-invitations/${id}/resend`)
      .set(bearer(dir.token))
      .expect(200);
  });

  it('solo la Dirección (403 para alumno y docente)', async () => {
    await registerAccount(h, 'ana@unsch.edu.pe');
    const student = await loginAs(h, 'ana@unsch.edu.pe');
    const tid = await registerAccount(h, 'doc@unsch.edu.pe');
    await h.db.write.user.update({ where: { id: tid }, data: { role: 'teacher' } });
    const teacher = await loginAs(h, 'doc@unsch.edu.pe');
    for (const t of [student, teacher]) {
      await request(h.app).get('/director/teacher-invitations').set(bearer(t)).expect(403);
      await request(h.app)
        .post('/director/teacher-invitations')
        .set(bearer(t))
        .send({ name: 'X Y', email: 'x@unsch.edu.pe' })
        .expect(403);
      await request(h.app).get('/director/teachers').set(bearer(t)).expect(403);
      await request(h.app).delete(`/director/teachers/${tid}`).set(bearer(t)).expect(403);
    }
    await request(h.app).get('/director/teachers').expect(401);
  });
});

describe('docentes y quitar el rol', () => {
  it('lista docentes con búsqueda; quitar el rol con cursos activos responde 409 con la lista', async () => {
    const dir = await directorSession(h);
    const tid = await registerAccount(h, 'doc@unsch.edu.pe', 'Carlos Docente');
    await h.db.write.user.update({ where: { id: tid }, data: { role: 'teacher' } });
    const list = await request(h.app)
      .get('/director/teachers?q=carlos')
      .set(bearer(dir.token))
      .expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({ id: tid, name: 'Carlos Docente', email: 'doc@unsch.edu.pe' }),
    ]);

    catalog.courses.set(tid, [{ id: 'c1', title: 'SQL', status: 'published' }]);
    const blocked = await request(h.app)
      .delete(`/director/teachers/${tid}`)
      .set(bearer(dir.token))
      .expect(409);
    expect(blocked.body.error).toMatchObject({
      code: 'TEACHER_HAS_ACTIVE_COURSES',
      details: { courses: [{ id: 'c1', title: 'SQL', status: 'published' }] },
    });
    // PUT /users/{id}/role aplica la misma validación
    const put = await request(h.app)
      .put(`/users/${tid}/role`)
      .set(bearer(dir.token))
      .send({ role: 'student' })
      .expect(409);
    expect(put.body.error.code).toBe('TEACHER_HAS_ACTIVE_COURSES');

    catalog.down = true;
    const down = await request(h.app)
      .delete(`/director/teachers/${tid}`)
      .set(bearer(dir.token))
      .expect(503);
    expect(down.body.error.code).toBe('CATALOG_UNAVAILABLE');
  });

  it('sin cursos activos: pasa a alumno, se cierran sus sesiones y queda registrado', async () => {
    const dir = await directorSession(h);
    const tid = await registerAccount(h, 'doc@unsch.edu.pe');
    await h.db.write.user.update({ where: { id: tid }, data: { role: 'teacher' } });
    const session = await loginAs(h, 'doc@unsch.edu.pe');
    const res = await request(h.app)
      .delete(`/director/teachers/${tid}`)
      .set(bearer(dir.token))
      .expect(200);
    expect(res.body.user).toMatchObject({ id: tid, role: 'student' });
    await request(h.app).get('/me').set(bearer(session)).expect(401);
    expect(
      await h.db.write.roleChange.findFirstOrThrow({ where: { targetUserId: tid } }),
    ).toMatchObject({ source: 'removal', toRole: 'student' });
    const ev = await h.db.write.securityEvent.findFirstOrThrow({
      where: { type: 'teacher_role.removed' },
    });
    expect(ev.metadata).toMatchObject({ actorId: dir.id, targetUserId: tid });
    const again = await request(h.app)
      .delete(`/director/teachers/${tid}`)
      .set(bearer(dir.token))
      .expect(409);
    expect(again.body.error.code).toBe('NOT_A_TEACHER');
  });
});
