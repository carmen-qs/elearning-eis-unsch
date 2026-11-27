import { describe, expect, it } from 'vitest';
import { BoundedQueue } from '../../../src/infrastructure/security/bounded-queue.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('BoundedQueue', () => {
  it('ejecuta hasta maxConcurrency tareas a la vez y encola el resto', async () => {
    const q = new BoundedQueue(2, 5);
    const gates = [deferred(), deferred(), deferred()];
    let running = 0;
    let peak = 0;
    const task = (i: number) => async () => {
      running++;
      peak = Math.max(peak, running);
      await gates[i]!.promise;
      running--;
      return i;
    };
    const results = [q.run(task(0)), q.run(task(1)), q.run(task(2))];
    await Promise.resolve();
    expect(running).toBe(2);
    gates.forEach((g) => g.resolve());
    expect(await Promise.all(results)).toEqual([0, 1, 2]);
    expect(peak).toBe(2);
  });

  it('rechaza con SERVICE_BUSY cuando la cola está llena, sin ejecutar la tarea', async () => {
    const q = new BoundedQueue(1, 1);
    const gate = deferred();
    const first = q.run(() => gate.promise);
    const second = q.run(async () => 'en cola');
    let executed = false;
    await expect(
      q.run(async () => {
        executed = true;
      }),
    ).rejects.toMatchObject({
      code: 'SERVICE_BUSY',
      details: { retryAfterSeconds: expect.any(Number) },
    });
    expect(executed).toBe(false);
    gate.resolve();
    await Promise.all([first, second]);
  });

  it('se recupera al vaciarse la cola', async () => {
    const q = new BoundedQueue(1, 0);
    const gate = deferred();
    const first = q.run(() => gate.promise);
    await expect(q.run(async () => 1)).rejects.toMatchObject({ code: 'SERVICE_BUSY' });
    gate.resolve();
    await first;
    await expect(q.run(async () => 42)).resolves.toBe(42);
  });

  it('libera el cupo aunque la tarea falle', async () => {
    const q = new BoundedQueue(1, 0);
    await expect(q.run(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    await expect(q.run(async () => 1)).resolves.toBe(1);
  });
});
