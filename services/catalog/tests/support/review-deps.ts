import { vi } from 'vitest';
import type { ReviewDeps } from '../../src/application/use-cases/reviews/deps.js';
import { FakeEnrollmentChecker, FakeStore } from './fakes/store.js';

export const student = { id: 'est-1', name: 'Luis Soto' };

export function makeReviews(over: Partial<ReviewDeps> = {}) {
  const store = new FakeStore();
  const enrollments = new FakeEnrollmentChecker();
  const kick = vi.fn();
  let n = 0;
  const deps: ReviewDeps = {
    uow: store,
    reader: store,
    enrollments,
    clock: store.clock,
    newId: () => store.nextId(`r${++n}`),
    kick,
    ...over,
  };
  return { store, enrollments, kick, deps };
}
