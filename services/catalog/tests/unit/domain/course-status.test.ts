import { describe, expect, it } from 'vitest';
import { nextStatus, type StatusAction } from '../../../src/domain/course-status.js';
import type { CourseStatus } from '../../../src/domain/course.js';

// Spec 017 (US5, data-model.md §2.1): transiciones que solo hace la Dirección.

const ALL: CourseStatus[] = ['draft', 'in_review', 'published', 'coming_soon', 'rejected'];
const allowed: Record<StatusAction, Partial<Record<CourseStatus, CourseStatus>>> = {
  publish: { coming_soon: 'published' },
  coming_soon: { published: 'coming_soon' },
  retire: { published: 'draft', coming_soon: 'draft', in_review: 'draft' },
};

describe('nextStatus', () => {
  for (const action of Object.keys(allowed) as StatusAction[]) {
    for (const from of ALL) {
      const to = allowed[action][from];
      it(`${action} desde ${from} → ${to ?? 'INVALID_TRANSITION'}`, () => {
        if (to) expect(nextStatus(from, action)).toBe(to);
        else
          expect(() => nextStatus(from, action)).toThrow(
            expect.objectContaining({ code: 'INVALID_TRANSITION' }),
          );
      });
    }
  }
});
