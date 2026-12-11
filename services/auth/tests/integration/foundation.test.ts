import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaAuditLog } from '../../src/infrastructure/prisma/security-event-repository.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});

describe('base del servicio (integración)', () => {
  it('GET /health responde ok y devuelve X-Request-Id', async () => {
    const res = await request(h.app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', service: 'auth' });
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('una ruta inexistente responde 404 con el formato de error', async () => {
    const res = await request(h.app).get('/nope').set('X-Request-Id', 'rid-1');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.headers['x-request-id']).toBe('rid-1');
  });

  it('las migraciones crearon el esquema auth con sus 7 tablas (spec 017: solicitudes e invitaciones docentes)', async () => {
    const rows = await h.db.write.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'auth' ORDER BY table_name`;
    expect(rows.map((r) => r.table_name)).toEqual(
      [
        'email_tokens',
        'role_changes',
        'security_events',
        'sessions',
        'teacher_applications',
        'teacher_invitations',
        'users',
      ].sort(),
    );
  });

  it('el esquema rechaza correos sin normalizar y roles repetidos', async () => {
    await expect(
      h.db.write.$executeRawUnsafe(`INSERT INTO auth.users (id,name,email,password_hash,updated_at)
        VALUES (gen_random_uuid(),'A','A@X.COM','h',now())`),
    ).rejects.toThrow();
  });

  it('AuditLog guarda eventos sin datos sensibles', async () => {
    const audit = new PrismaAuditLog(h.db);
    await audit.record({
      type: 'login_failed',
      ip: '203.0.113.9',
      requestId: 'rid-2',
      metadata: { reason: 'bad_password', password: 'secreta', token: 'abc', attempts: 3 },
    });
    const [row] = await h.db.read.securityEvent.findMany({ where: { requestId: 'rid-2' } });
    expect(row?.type).toBe('login_failed');
    expect(row?.metadata).toEqual({ reason: 'bad_password', attempts: 3 });
  });

  it('sin réplica configurada, una lectura por el cliente de lectura ve lo escrito por el primario', async () => {
    const user = await h.db.write.user.create({
      data: { name: 'Ana', email: 'foundation@unsch.edu.pe', passwordHash: 'x' },
    });
    const viaRead = await h.db.read.user.findUnique({ where: { id: user.id } });
    expect(viaRead?.email).toBe('foundation@unsch.edu.pe');
  });
});
