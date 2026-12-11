import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '../../../src/domain/errors.js';
import { HttpTeacherDirectory } from '../../../src/infrastructure/auth/http-teacher-directory.js';

const ID = '0b6f3c1e-6a43-4a0f-9a63-3f1f2c1d5e77';
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('HttpTeacherDirectory (spec 017, R-06)', () => {
  it('pide el perfil interno de auth con el token de servicio y devuelve nombre y rol', async () => {
    const fetchImpl = vi.fn(async () => json(200, { id: ID, name: 'Ana Quispe', role: 'teacher' }));
    const dir = new HttpTeacherDirectory('http://auth:3001', 'tok', fetchImpl as typeof fetch);
    expect(await dir.profile(ID)).toEqual({ id: ID, name: 'Ana Quispe', role: 'teacher' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`http://auth:3001/internal/users/${ID}/profile`);
    expect((init.headers as Record<string, string>)['X-Internal-Token']).toBe('tok');
  });

  it('404 → null; otra respuesta o un fallo de red → SERVICE_UNAVAILABLE', async () => {
    const notFound = new HttpTeacherDirectory('http://a', 't', (async () =>
      json(404, {})) as typeof fetch);
    expect(await notFound.profile(ID)).toBeNull();
    const down = new HttpTeacherDirectory('http://a', 't', (async () =>
      json(500, {})) as typeof fetch);
    await expect(down.profile(ID)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    const broken = new HttpTeacherDirectory('http://a', 't', (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch);
    await expect(broken.profile(ID)).rejects.toBeInstanceOf(DomainError);
    const odd = new HttpTeacherDirectory('http://a', 't', (async () =>
      json(200, { id: ID, name: 'X', role: 'otro' })) as typeof fetch);
    await expect(odd.profile(ID)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });
});
