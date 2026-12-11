import { describe, expect, it } from 'vitest';
import type { Redis } from '@eis/shared';
import { HttpOutlineSource } from '../../../src/infrastructure/catalog/http-outline-source.js';
import { silentLogger } from '../../support/fakes.js';

// Spec 015 (FR-030): el temario de revisión se pide con `include=unpublished` y se guarda aparte.

const ID = '11111111-1111-4111-8111-111111111111';
const outline = (status: string) => ({ courseId: ID, status, slug: 'c', lessons: [] });

function setup(status = 'in_review') {
  const store = new Map<string, { v: string; ttl: number }>();
  const redis = {
    get: async (k: string) => store.get(k)?.v ?? null,
    set: async (k: string, v: string, _ex: 'EX', ttl: number) => {
      store.set(k, { v, ttl });
      return 'OK';
    },
  } as unknown as Redis;
  const urls: string[] = [];
  const fetchImpl = (async (url: string) => {
    urls.push(url);
    const review = url.endsWith('?include=unpublished') || url.endsWith('?include=draft');
    return review || status === 'published'
      ? new Response(JSON.stringify(outline(status)), { status: 200 })
      : new Response('{}', { status: 404 });
  }) as typeof fetch;
  const src = new HttpOutlineSource('http://catalog', 'tok', redis, silentLogger, fetchImpl);
  return { src, store, urls };
}

describe('HttpOutlineSource con revisión', () => {
  it('sin `review` no pide no publicados; con `review` usa include=unpublished y otra clave de caché', async () => {
    const { src, store, urls } = setup();
    expect(await src.get(ID)).toBeNull();
    expect(urls).toEqual([`http://catalog/internal/courses/${ID}/outline`]);
    const r = await src.get(ID, { review: true });
    expect(r?.status).toBe('in_review');
    expect(urls[1]).toBe(`http://catalog/internal/courses/${ID}/outline?include=unpublished`);
    // la caché pública sigue diciendo «no existe»: un alumno nunca recibe el temario de revisión
    expect(await src.get(ID)).toBeNull();
    expect(store.get(`progress:outline:review:${ID}`)?.ttl).toBe(30);
    expect(JSON.parse(store.get(`progress:outline:${ID}`)!.v)).toEqual({ missing: true });
    // la segunda petición de revisión sale de la caché
    await src.get(ID, { review: true });
    expect(urls).toHaveLength(2);
  });
});

describe('HttpOutlineSource con borrador (spec 017)', () => {
  it('`draft` usa include=draft y su propia clave de caché de 30 s', async () => {
    const { src, store, urls } = setup('published');
    const r = await src.get(ID, { draft: true });
    expect(r?.courseId).toBe(ID);
    expect(urls).toEqual([`http://catalog/internal/courses/${ID}/outline?include=draft`]);
    expect(store.get(`progress:outline:draft:${ID}`)?.ttl).toBe(30);
    expect(store.has(`progress:outline:${ID}`)).toBe(false);
  });
});

describe('HttpOutlineSource con `fresh`', () => {
  it('relee el catálogo si la copia tiene más de 10 s; si es más nueva, la usa', async () => {
    let now = 1_000_000;
    const store = new Map<string, string>();
    const redis = {
      get: async (k: string) => store.get(k) ?? null,
      set: async (k: string, v: string) => {
        store.set(k, v);
        return 'OK';
      },
    } as unknown as Redis;
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response(JSON.stringify(outline('published')), { status: 200 });
    }) as unknown as typeof fetch;
    const src = new HttpOutlineSource(
      'http://catalog',
      'tok',
      redis,
      silentLogger,
      fetchImpl,
      3_000,
      () => now,
    );
    await src.get(ID);
    await src.get(ID, { fresh: true }); // copia de 0 s: sirve
    expect(calls).toBe(1);
    now += 11_000;
    await src.get(ID); // sin `fresh`, la copia vale 5 min
    expect(calls).toBe(1);
    await src.get(ID, { fresh: true });
    expect(calls).toBe(2);
    await src.get(ID, { fresh: true }); // recién releída
    expect(calls).toBe(2);
  });
});
