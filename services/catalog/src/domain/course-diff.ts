import type { CourseDraftContent } from './course-draft.js';

export interface FieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface CourseDiff {
  hasChanges: boolean;
  fields: FieldChange[];
  sections: {
    added: Array<{ id: string; title: string }>;
    removed: Array<{ id: string; title: string }>;
    moved: Array<{ id: string; from: number; to: number }>;
    renamed: Array<{ id: string; before: string; after: string }>;
  };
  lessons: {
    added: Array<{ id: string; title: string }>;
    removed: Array<{ id: string; title: string }>;
    moved: Array<{ id: string; from: number; to: number }>;
    renamed: Array<{ id: string; before: string; after: string }>;
    videoChanged: Array<{
      lessonId: string;
      title: string;
      before: string | null;
      after: string | null;
    }>;
  };
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

/** Spec 017 (FR-036): qué cambia la versión en borrador respecto de lo publicado. */
export function diffCourse(live: CourseDraftContent, draft: CourseDraftContent): CourseDiff {
  const fields: FieldChange[] = [];
  const cmp = (field: string, before: unknown, after: unknown) => {
    if (before !== after) fields.push({ field, before, after });
  };
  cmp('title', live.title, draft.title);
  cmp('description', live.description, draft.description);
  cmp('categoryId', live.categoryId, draft.categoryId);
  cmp('modality', live.terms.modality, draft.terms.modality);
  cmp('priceCents', live.terms.priceCents, draft.terms.priceCents);
  cmp('accessStart', iso(live.terms.accessStart), iso(draft.terms.accessStart));
  cmp('accessEnd', iso(live.terms.accessEnd), iso(draft.terms.accessEnd));
  cmp('minProgressPct', live.terms.minProgressPct, draft.terms.minProgressPct);

  const order = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x, i) => [x.id, i]));
  const liveSec = order(live.sections);
  const draftSec = order(draft.sections);
  const liveLessons = live.sections.flatMap((s) => s.lessons);
  const draftLessons = draft.sections.flatMap((s) => s.lessons);
  const liveLes = order(liveLessons);
  const draftLes = order(draftLessons);
  const liveById = new Map(liveLessons.map((l) => [l.id, l]));
  const liveSecById = new Map(live.sections.map((s) => [s.id, s]));

  const sections: CourseDiff['sections'] = { added: [], removed: [], moved: [], renamed: [] };
  for (const s of draft.sections) {
    const before = liveSecById.get(s.id);
    if (!before) sections.added.push({ id: s.id, title: s.title });
    else {
      if (before.title !== s.title)
        sections.renamed.push({ id: s.id, before: before.title, after: s.title });
      const from = liveSec.get(s.id)!;
      const to = draftSec.get(s.id)!;
      if (from !== to) sections.moved.push({ id: s.id, from, to });
    }
  }
  for (const s of live.sections) {
    if (!draftSec.has(s.id)) sections.removed.push({ id: s.id, title: s.title });
  }

  const lessons: CourseDiff['lessons'] = {
    added: [],
    removed: [],
    moved: [],
    renamed: [],
    videoChanged: [],
  };
  for (const l of draftLessons) {
    const before = liveById.get(l.id);
    if (!before) {
      lessons.added.push({ id: l.id, title: l.title });
      if (l.videoId)
        lessons.videoChanged.push({
          lessonId: l.id,
          title: l.title,
          before: null,
          after: l.videoId,
        });
      continue;
    }
    if (before.title !== l.title)
      lessons.renamed.push({ id: l.id, before: before.title, after: l.title });
    const from = liveLes.get(l.id)!;
    const to = draftLes.get(l.id)!;
    if (from !== to) lessons.moved.push({ id: l.id, from, to });
    if (before.videoId !== l.videoId) {
      lessons.videoChanged.push({
        lessonId: l.id,
        title: l.title,
        before: before.videoId,
        after: l.videoId,
      });
    }
  }
  for (const l of liveLessons) {
    if (!draftLes.has(l.id)) lessons.removed.push({ id: l.id, title: l.title });
  }

  const hasChanges =
    fields.length > 0 ||
    Object.values(sections).some((x) => x.length > 0) ||
    Object.values(lessons).some((x) => x.length > 0);
  return { hasChanges, fields, sections, lessons };
}
