import { vi } from 'vitest';
import type { DirectorDeps } from '../../src/application/use-cases/director/deps.js';
import { FakeStore } from './fakes/store.js';

export const directorId = 'dir-1';

export function makeDirector(over: Partial<DirectorDeps> = {}) {
  const store = new FakeStore();
  const kick = vi.fn();
  let n = 0;
  const deps: DirectorDeps = {
    uow: store,
    reader: store,
    clock: store.clock,
    newId: () => store.nextId(`d${++n}`),
    kick,
    teachers: { profile: async () => null },
    ...over,
  };
  return { store, kick, deps };
}
