import { describe, expect, it } from 'vitest';
import { HttpCourseDirectory } from '../../../src/infrastructure/catalog/http-course-directory.js';
import { silentLogger } from '../../support/fakes.js';

// Spec 017 (FR-026): el detalle público trae `available`; un catálogo anterior no lo envía.

const redis = { get: async () => null, set: async () => 'OK' } as never;
const detail = (over: object) =>
  new Response(
    JSON.stringify({
      id: 'c1',
      slug: 'pronto',
      title: 'Pronto',
      modality: 'paid',
      priceCents: 1000,
      accessWindow: null,
      ...over,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
const dir = (over: object) =>
  new HttpCourseDirectory('http://catalog', redis, silentLogger, async () => detail(over));

describe('HttpCourseDirectory.available', () => {
  it('«Próximamente» llega como no disponible', async () => {
    expect(
      (await dir({ status: 'coming_soon', available: false }).getBySlug('pronto'))?.available,
    ).toBe(false);
  });
  it('publicado, o sin el campo, está disponible', async () => {
    expect((await dir({ available: true }).getBySlug('pronto'))?.available).toBe(true);
    expect((await dir({}).getBySlug('pronto'))?.available).toBe(true);
  });
});
