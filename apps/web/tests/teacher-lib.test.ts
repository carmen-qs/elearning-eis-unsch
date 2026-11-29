import { describe, expect, it } from 'vitest';
import {
  isoToLocalInput,
  localInputToIso,
  minutesToSeconds,
  moveItem,
  secondsToMinutes,
  toDraft,
  toSyllabusInput,
} from '../src/lib/teacher';

describe('minutos y segundos', () => {
  it('convierte y valida', () => {
    expect(minutesToSeconds('10')).toBe(600);
    expect(minutesToSeconds('2,5')).toBe(150);
    expect(minutesToSeconds('0.5')).toBe(30);
    for (const bad of ['', '0', '-1', 'abc', '1441', '1e9'])
      expect(minutesToSeconds(bad), bad).toBeNull();
    expect(secondsToMinutes(600)).toBe('10');
    expect(secondsToMinutes(150)).toBe('2,5');
  });
});

describe('moveItem', () => {
  it('mueve sin mutar y respeta los bordes', () => {
    const a = ['a', 'b', 'c'];
    expect(moveItem(a, 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(a, 1, 1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(a, 0, -1)).toEqual(['a', 'b', 'c']);
    expect(moveItem(a, 2, 1)).toEqual(['a', 'b', 'c']);
    expect(moveItem(a, 9, 1)).toEqual(['a', 'b', 'c']);
    expect(a).toEqual(['a', 'b', 'c']);
  });
});

describe('temario', () => {
  const api = [
    {
      id: 's1',
      title: 'Fundamentos',
      position: 1,
      lessons: [{ id: 'l1', title: 'Bienvenida', durationSeconds: 150, position: 1 }],
    },
  ];
  it('API → borrador → entrada conserva los ids y pasa minutos a segundos', () => {
    const draft = toDraft(api);
    expect(draft[0]!.lessons[0]).toMatchObject({ id: 'l1', minutes: '2,5' });
    draft[0]!.lessons.push({ key: 'n', title: ' Nueva clase ', minutes: '10' });
    draft.push({ key: 'n2', title: 'Práctica', lessons: [] });
    expect(toSyllabusInput(draft)).toEqual({
      sections: [
        {
          id: 's1',
          title: 'Fundamentos',
          lessons: [
            { id: 'l1', title: 'Bienvenida', durationSeconds: 150 },
            { title: 'Nueva clase', durationSeconds: 600 },
          ],
        },
        { title: 'Práctica', lessons: [] },
      ],
    });
  });
  it('devuelve los problemas por campo', () => {
    const draft = toDraft(api);
    draft[0]!.title = ' ';
    draft[0]!.lessons[0]!.title = '';
    draft[0]!.lessons[0]!.minutes = '0';
    const r = toSyllabusInput(draft);
    expect('issues' in r && r.issues.map((i) => i.campo)).toEqual([
      'sections.0.title',
      'sections.0.lessons.0.title',
      'sections.0.lessons.0.minutes',
    ]);
  });
});

describe('fechas en hora de Lima', () => {
  it('ida y vuelta', () => {
    expect(isoToLocalInput('2026-12-01T15:30:00.000Z')).toBe('2026-12-01T10:30');
    expect(localInputToIso('2026-12-01T10:30')).toBe('2026-12-01T15:30:00.000Z');
    expect(localInputToIso('')).toBeNull();
    expect(localInputToIso('basura')).toBeNull();
    expect(isoToLocalInput(null)).toBe('');
  });
});
