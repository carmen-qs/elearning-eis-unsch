import { describe, expect, it } from 'vitest';
import {
  assertDraftEditable,
  draftFromLive,
  draftIssues,
  draftVideoIds,
  editDraftFields,
  editDraftSyllabus,
  setDraftLessonVideo,
  type CourseDraftContent,
} from '../../../src/domain/course-draft.js';
import type { CourseTerms } from '../../../src/domain/course.js';

const terms: CourseTerms = {
  modality: 'paid',
  priceCents: 1900,
  accessStart: null,
  accessEnd: null,
  minProgressPct: null,
};
const live = (): CourseDraftContent =>
  draftFromLive({
    title: 'Redes',
    description: 'Curso de redes',
    categoryId: 'cat-1',
    terms,
    sections: [
      {
        id: 's1',
        title: 'Intro',
        lessons: [
          { id: 'l1', title: 'OSI', durationSeconds: 300, videoId: 'a'.repeat(32) },
          { id: 'l2', title: 'TCP', durationSeconds: 200, videoId: null },
        ],
      },
    ],
  });
let n = 0;
const newId = () => `nuevo-${++n}`;

describe('versión en borrador de un curso vivo (spec 017, US7)', () => {
  it('se crea como copia exacta de lo publicado, sin compartir referencias', () => {
    const src = {
      title: 'T',
      description: 'D',
      categoryId: 'c',
      terms,
      sections: [
        {
          id: 's',
          title: 'S',
          lessons: [{ id: 'l', title: 'L', durationSeconds: 1, videoId: null }],
        },
      ],
    };
    const d = draftFromLive(src);
    expect(d).toEqual(src);
    d.sections[0]!.lessons[0]!.title = 'otro';
    expect(src.sections[0]!.lessons[0]!.title).toBe('L');
  });

  it('editar datos y condiciones solo cambia el borrador y valida como un borrador', () => {
    const d = editDraftFields(live(), { title: 'Redes II', priceCents: 2900 });
    expect(d.title).toBe('Redes II');
    expect(d.terms.priceCents).toBe(2900);
    expect(d.description).toBe('Curso de redes');
    expect(() => editDraftFields(live(), { priceCents: -5 })).toThrow(
      expect.objectContaining({ code: 'VALIDATION_ERROR' }),
    );
  });

  it('el temario conserva ids y videos de las clases existentes y da id nuevo a las nuevas', () => {
    const d = editDraftSyllabus(
      live(),
      [
        {
          id: 's1',
          title: 'Introducción',
          lessons: [
            { id: 'l2', title: 'TCP y UDP', durationSeconds: 250 },
            { id: 'l1', title: 'OSI', durationSeconds: 300 },
            { title: 'IP', durationSeconds: 120 },
          ],
        },
      ],
      newId,
    );
    const lessons = d.sections[0]!.lessons;
    expect(lessons.map((l) => l.id)).toEqual(['l2', 'l1', 'nuevo-1']);
    expect(lessons[1]!.videoId).toBe('a'.repeat(32));
    expect(lessons[2]!.videoId).toBeNull();
    expect(d.sections[0]!.title).toBe('Introducción');
  });

  it('rechaza ids que no son del borrador o repetidos', () => {
    expect(() =>
      editDraftSyllabus(live(), [{ id: 'otra', title: 'X', lessons: [] }], newId),
    ).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
    expect(() =>
      editDraftSyllabus(
        live(),
        [
          {
            id: 's1',
            title: 'X',
            lessons: [
              { id: 'l1', title: 'A', durationSeconds: 1 },
              { id: 'l1', title: 'B', durationSeconds: 1 },
            ],
          },
        ],
        newId,
      ),
    ).toThrow(expect.objectContaining({ code: 'VALIDATION_ERROR' }));
  });

  it('asigna el video de una clase del borrador y actualiza su duración; clase inexistente → null', () => {
    const r = setDraftLessonVideo(live(), 'l2', 'b'.repeat(32), 412.6);
    expect(r).not.toBeNull();
    expect(r!.content.sections[0]!.lessons[1]).toMatchObject({
      videoId: 'b'.repeat(32),
      durationSeconds: 413,
    });
    expect(r!.previousVideoId).toBeNull();
    expect(setDraftLessonVideo(live(), 'l1', null)!.previousVideoId).toBe('a'.repeat(32));
    expect(setDraftLessonVideo(live(), 'nada', 'c'.repeat(32))).toBeNull();
    expect(draftVideoIds(live())).toEqual(new Set(['a'.repeat(32)]));
  });

  it('completitud para enviar (FR-014 de la spec 002) y bloqueo durante la revisión', () => {
    expect(draftIssues(live())).toEqual([]);
    const empty = editDraftSyllabus(editDraftFields(live(), { description: '  ' }), [], newId);
    expect(
      draftIssues(empty)
        .map((i) => i.campo)
        .sort(),
    ).toEqual(['description', 'sections']);
    expect(() => assertDraftEditable({ status: 'editing' })).not.toThrow();
    expect(() => assertDraftEditable({ status: 'in_review' })).toThrow(
      expect.objectContaining({ code: 'COURSE_LOCKED' }),
    );
  });
});
