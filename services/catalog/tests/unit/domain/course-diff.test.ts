import { describe, expect, it } from 'vitest';
import { diffCourse } from '../../../src/domain/course-diff.js';
import type { CourseDraftContent } from '../../../src/domain/course-draft.js';

const base = (): CourseDraftContent => ({
  title: 'Redes',
  description: 'Curso',
  categoryId: 'c1',
  terms: {
    modality: 'paid',
    priceCents: 1900,
    accessStart: null,
    accessEnd: null,
    minProgressPct: null,
  },
  sections: [
    {
      id: 's1',
      title: 'Intro',
      lessons: [
        { id: 'l1', title: 'OSI', durationSeconds: 300, videoId: 'a'.repeat(32) },
        { id: 'l2', title: 'TCP', durationSeconds: 200, videoId: null },
      ],
    },
    {
      id: 's2',
      title: 'Fin',
      lessons: [{ id: 'l3', title: 'Cierre', durationSeconds: 60, videoId: null }],
    },
  ],
});

describe('diferencias entre lo publicado y el borrador (FR-036)', () => {
  it('sin cambios: todo vacío', () => {
    const d = diffCourse(base(), base());
    expect(d.fields).toEqual([]);
    expect(d.lessons).toEqual({ added: [], removed: [], moved: [], renamed: [], videoChanged: [] });
    expect(d.sections).toEqual({ added: [], removed: [], moved: [], renamed: [] });
    expect(d.hasChanges).toBe(false);
  });

  it('detecta campos, clases agregadas, quitadas, movidas, renombradas y videos cambiados', () => {
    const next = base();
    next.description = 'Curso nuevo';
    next.terms.priceCents = 2900;
    const s1 = next.sections[0]!;
    s1.lessons = [
      { id: 'l2', title: 'TCP/UDP', durationSeconds: 200, videoId: 'b'.repeat(32) },
      { id: 'l1', title: 'OSI', durationSeconds: 300, videoId: 'c'.repeat(32) },
      { id: 'l9', title: 'IP', durationSeconds: 90, videoId: null },
    ];
    next.sections = [s1];
    const d = diffCourse(base(), next);
    expect(d.hasChanges).toBe(true);
    expect(d.fields).toEqual([
      { field: 'description', before: 'Curso', after: 'Curso nuevo' },
      { field: 'priceCents', before: 1900, after: 2900 },
    ]);
    expect(d.sections.removed).toEqual([{ id: 's2', title: 'Fin' }]);
    expect(d.lessons.added).toEqual([{ id: 'l9', title: 'IP' }]);
    expect(d.lessons.removed).toEqual([{ id: 'l3', title: 'Cierre' }]);
    expect(d.lessons.renamed).toEqual([{ id: 'l2', before: 'TCP', after: 'TCP/UDP' }]);
    expect(d.lessons.moved.map((m) => m.id).sort()).toEqual(['l1', 'l2']);
    expect(d.lessons.videoChanged).toEqual([
      { lessonId: 'l2', title: 'TCP/UDP', before: null, after: 'b'.repeat(32) },
      { lessonId: 'l1', title: 'OSI', before: 'a'.repeat(32), after: 'c'.repeat(32) },
    ]);
  });
});
