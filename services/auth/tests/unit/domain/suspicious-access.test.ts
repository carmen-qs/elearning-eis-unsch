import { describe, expect, it } from 'vitest';
import { findConflictingSessions } from '../../../src/domain/suspicious-access.js';

const HOUR = 3_600_000;
const t0 = new Date('2026-03-01T10:00:00Z');
const at = (ms: number) => new Date(t0.getTime() + ms);
const s = (id: string, country: string | null, ms: number) => ({
  id,
  country,
  createdAt: at(ms),
});

describe('regla de acceso sospechoso', () => {
  it('marca sesiones de países distintos dentro de la ventana', () => {
    const out = findConflictingSessions(s('new', 'PE', 30 * 60_000), [s('a', 'US', 0)], HOUR);
    expect(out).toEqual(['a']);
  });

  it('no marca el mismo país', () => {
    expect(findConflictingSessions(s('new', 'PE', 0), [s('a', 'PE', 0)], HOUR)).toEqual([]);
  });

  it('no marca si la otra sesión quedó fuera de la ventana (límite inclusivo)', () => {
    expect(findConflictingSessions(s('new', 'PE', HOUR), [s('a', 'US', 0)], HOUR)).toEqual(['a']);
    expect(findConflictingSessions(s('new', 'PE', HOUR + 1), [s('a', 'US', 0)], HOUR)).toEqual([]);
  });

  it('una IP privada o desconocida (país nulo) no marca, de ningún lado', () => {
    expect(findConflictingSessions(s('new', null, 0), [s('a', 'US', 0)], HOUR)).toEqual([]);
    expect(findConflictingSessions(s('new', 'PE', 0), [s('a', null, 0)], HOUR)).toEqual([]);
  });

  it('ignora la propia sesión y devuelve solo las que chocan', () => {
    const out = findConflictingSessions(
      s('new', 'PE', 10),
      [s('new', 'PE', 10), s('a', 'US', 0), s('b', 'PE', 0), s('c', 'BR', 5)],
      HOUR,
    );
    expect(out).toEqual(['a', 'c']);
  });

  it('la ventana es configurable', () => {
    expect(
      findConflictingSessions(s('new', 'PE', 10 * 60_000), [s('a', 'US', 0)], 5 * 60_000),
    ).toEqual([]);
  });
});
