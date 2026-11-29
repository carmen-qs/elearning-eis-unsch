import { describe, expect, it, vi } from 'vitest';
import { ReadExecutor } from '../../../src/infrastructure/prisma/read-executor.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const connError = () => Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });

function setup(opts: { timeoutMs?: number } = {}) {
  const clock = { t: 0 };
  const clients = { write: { name: 'primary' }, read: { name: 'replica' } };
  const exec = new ReadExecutor(clients, {
    logger,
    now: () => clock.t,
    breakerMs: 10_000,
    ...opts,
  });
  return { clock, exec, clients };
}

describe('ReadExecutor', () => {
  it('usa la réplica por defecto', async () => {
    const { exec } = setup();
    expect(await exec.run(async (db) => db.name)).toBe('replica');
  });

  it('sin réplica (mismo cliente) usa el primario sin reintentos', async () => {
    const same = { name: 'primary' };
    const exec = new ReadExecutor({ write: same, read: same }, { logger });
    const fn = vi.fn(async (db: { name: string }) => db.name);
    expect(await exec.run(fn)).toBe('primary');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('ante un error de conexión de la réplica reintenta una vez en el primario', async () => {
    const { exec } = setup();
    const seen: string[] = [];
    const result = await exec.run(async (db) => {
      seen.push(db.name);
      if (db.name === 'replica') throw connError();
      return 'ok';
    });
    expect(result).toBe('ok');
    expect(seen).toEqual(['replica', 'primary']);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('abre el interruptor 10 s: las lecturas siguientes van directo al primario', async () => {
    const { exec, clock } = setup();
    const seen: string[] = [];
    const fn = async (db: { name: string }) => {
      seen.push(db.name);
      if (db.name === 'replica') throw connError();
      return db.name;
    };
    await exec.run(fn); // replica (falla) → primary
    clock.t = 5_000;
    await exec.run(fn); // interruptor abierto → solo primary
    expect(seen).toEqual(['replica', 'primary', 'primary']);
    clock.t = 10_001; // se cierra: prueba la réplica otra vez
    await exec.run(fn);
    expect(seen.slice(3)).toEqual(['replica', 'primary']);
  });

  it('ante un tiempo de espera agotado de la réplica también usa el primario', async () => {
    const { exec } = setup({ timeoutMs: 20 });
    const result = await exec.run(async (db) =>
      db.name === 'replica' ? new Promise<string>(() => undefined) : 'primario-ok',
    );
    expect(result).toBe('primario-ok');
  });

  it('un error que no es de conexión (p. ej. de la consulta) no se reintenta', async () => {
    const { exec } = setup();
    const fn = vi.fn(async () => {
      throw new Error('syntax error at or near');
    });
    await expect(exec.run(fn)).rejects.toThrow(/syntax error/);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('si el primario también falla, propaga el error', async () => {
    const { exec } = setup();
    await expect(
      exec.run(async () => {
        throw connError();
      }),
    ).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });
});
