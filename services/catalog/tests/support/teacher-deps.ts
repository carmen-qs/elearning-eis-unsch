import { vi } from 'vitest';
import type { TeacherDeps } from '../../src/application/use-cases/teacher/deps.js';
import { FakeEnrollmentChecker, FakeStore } from './fakes/store.js';

export const actor = { id: 't-1', name: 'Ana Pérez' };

export function makeTeacher(over: Partial<TeacherDeps> = {}) {
  const store = new FakeStore();
  const enrollments = new FakeEnrollmentChecker();
  const kick = vi.fn();
  let n = 0;
  const suffixes = ['abc123', 'def456', 'ghi789'];
  const deps: TeacherDeps = {
    uow: store,
    reader: store,
    enrollments,
    clock: store.clock,
    newId: () => store.nextId('new'),
    newSuffix: () => suffixes[Math.min(n++, suffixes.length - 1)]!,
    kick,
    ...over,
  };
  return { store, enrollments, kick, deps };
}

export const ctx = { requestId: 'req-1' };
