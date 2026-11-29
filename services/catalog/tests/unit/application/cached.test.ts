import { beforeEach, describe, expect, it } from 'vitest';
import { ReadThroughCache } from '../../../src/application/use-cases/cached.js';
import { FakeCatalogCache, FakeLogger } from '../../support/fakes/index.js';

let cache: FakeCatalogCache;
let logger: FakeLogger;
let clock: { t: number };
let loads: number;

const make = (over: Partial<ConstructorParameters<typeof ReadThroughCache>[0]> = {}) =>
  new ReadThroughCache({
    cache,
    logger,
    ttlSeconds: 300,
    random: () => 0,
    now: () => clock.t,
    pollMs: 5,
    waitMs: 200,
    opTimeoutMs: 50,
    breakerMs: 5_000,
    ...over,
  });

const spec = (value: unknown = { x: 1 }, delayMs = 0) => ({
  versionKey: 'course:a:ver',
  key: (v: number) => `course:a:v${v}`,
  load: async () => {
    loads++;
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    return value;
  },
});

beforeEach(() => {
  cache = new FakeCatalogCache();
  logger = new FakeLogger();
  clock = { t: 0 };
  loads = 0;
});

describe('ReadThroughCache: cache-aside con claves versionadas', () => {
  it('en un fallo carga una vez, guarda bajo la clave versionada y no es un acierto', async () => {
    const res = await make().read(spec());
    expect(res).toEqual({ value: { x: 1 }, hit: false });
    expect(loads).toBe(1);
    expect(cache.sets).toHaveLength(1);
    expect(cache.sets[0]).toMatchObject({ key: 'course:a:v0', value: '{"x":1}' });
  });

  it('la segunda lectura es un acierto y no vuelve a cargar', async () => {
    const rt = make();
    await rt.read(spec());
    expect(await rt.read(spec())).toEqual({ value: { x: 1 }, hit: true });
    expect(loads).toBe(1);
  });

  it('subir la versión invalida: la clave nueva está vacía y se vuelve a cargar', async () => {
    const rt = make();
    await rt.read(spec({ v: 'viejo' }));
    cache.bump('course:a:ver');
    const res = await rt.read(spec({ v: 'nuevo' }));
    expect(res).toEqual({ value: { v: 'nuevo' }, hit: false });
    expect(cache.sets.map((s) => s.key)).toEqual(['course:a:v0', 'course:a:v1']);
  });

  it('el TTL tiene jitter hacia abajo: entre 240 y 300 s (SC-004)', async () => {
    for (const [random, expected] of [
      [() => 0, 300],
      [() => 0.999999, 240],
    ] as const) {
      cache = new FakeCatalogCache();
      await make({ random }).read(spec());
      expect(cache.sets[0]!.ttlSeconds).toBe(expected);
    }
  });

  it('una respuesta vacía (null) se guarda con TTL corto de 15 s (caché negativa)', async () => {
    const rt = make();
    expect(await rt.read(spec(null))).toEqual({ value: null, hit: false });
    expect(cache.sets[0]).toMatchObject({ value: 'null', ttlSeconds: 15 });
    expect(await rt.read(spec(null))).toEqual({ value: null, hit: true });
    expect(loads).toBe(1);
  });

  it('un valor guardado corrupto se trata como fallo', async () => {
    cache.values.set('course:a:v0', '{no es json');
    expect(await make().read(spec())).toEqual({ value: { x: 1 }, hit: false });
  });

  it('si no se puede escribir en la caché igual devuelve el valor', async () => {
    cache.failOnSet = true;
    expect(await make().read(spec())).toEqual({ value: { x: 1 }, hit: false });
  });
});

describe('ReadThroughCache: single-flight contra la estampida', () => {
  it('20 lecturas simultáneas cargan una sola vez; una es fallo y las demás aciertos', async () => {
    const rt = make();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => rt.read(spec({ x: 1 }, 30))),
    );
    expect(loads).toBe(1);
    expect(results.filter((r) => !r.hit)).toHaveLength(1);
    expect(results.filter((r) => r.hit)).toHaveLength(19);
    expect(results.every((r) => JSON.stringify(r.value) === '{"x":1}')).toBe(true);
  });

  it('comprueba la caché otra vez tras obtener el candado (no recarga si otro ya la llenó)', async () => {
    cache.onAcquire = () => cache.values.set('course:a:v0', '{"x":9}');
    const res = await make().read(spec());
    expect(res).toEqual({ value: { x: 9 }, hit: true });
    expect(loads).toBe(0);
  });

  it('libera el candado tras cargar y también si la carga falla', async () => {
    const rt = make();
    await rt.read(spec());
    expect(cache.locks.size).toBe(0);
    cache = new FakeCatalogCache();
    const rt2 = make();
    await expect(
      rt2.read({ ...spec(), load: async () => Promise.reject(new Error('base de datos caída')) }),
    ).rejects.toThrow(/base de datos caída/);
    expect(cache.locks.size).toBe(0);
  });

  it('si otra instancia tiene el candado y no llena la caché, espera y luego carga una sola vez por instancia', async () => {
    cache.locks.set('course:a:v0', 'otra-instancia');
    const rt = make({ waitMs: 60 });
    const results = await Promise.all(Array.from({ length: 10 }, () => rt.read(spec())));
    expect(loads).toBe(1);
    // al menos uno cargó; los que llegaron después pueden encontrar ya el valor guardado
    expect(results.some((r) => r.hit === false)).toBe(true);
    expect(new Set(results.map((r) => JSON.stringify(r.value)))).toEqual(new Set(['{"x":1}']));
  });

  it('los que esperan reciben el valor en cuanto otra instancia lo guarda', async () => {
    cache.locks.set('course:a:v0', 'otra-instancia');
    const rt = make({ waitMs: 500 });
    setTimeout(() => cache.values.set('course:a:v0', '{"x":7}'), 30);
    expect(await rt.read(spec())).toEqual({ value: { x: 7 }, hit: true });
    expect(loads).toBe(0);
  });
});

describe('ReadThroughCache: falla abierta si Redis no responde', () => {
  it('con Redis caído carga de la base de datos y no es un acierto', async () => {
    cache.failing = true;
    expect(await make().read(spec())).toEqual({ value: { x: 1 }, hit: false });
    expect(logger.ofLevel('warn').length).toBeGreaterThan(0);
  });

  it('con Redis caído las lecturas simultáneas se agrupan en una sola carga por instancia', async () => {
    cache.failing = true;
    const rt = make();
    await Promise.all(Array.from({ length: 15 }, () => rt.read(spec({ x: 1 }, 30))));
    expect(loads).toBe(1);
  });

  it('abre un interruptor 5 s: no vuelve a tocar Redis hasta que pase', async () => {
    cache.failing = true;
    const rt = make();
    await rt.read(spec());
    const callsAfterFirst = cache.calls;
    clock.t = 2_000;
    await rt.read(spec());
    expect(cache.calls).toBe(callsAfterFirst);
    cache.failing = false;
    clock.t = 5_001;
    await rt.read(spec());
    expect(cache.calls).toBeGreaterThan(callsAfterFirst);
    expect(cache.sets.length).toBe(1); // ya vuelve a guardar
  });

  it('si Redis se cuelga, la operación vence a los 50 ms y se carga de la base de datos', async () => {
    cache.hangOnGet = true;
    const started = Date.now();
    expect(await make().read(spec())).toEqual({ value: { x: 1 }, hit: false });
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
