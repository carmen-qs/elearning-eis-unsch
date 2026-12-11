import { describe, expect, it } from 'vitest';
import { listCoursesAsDirector } from '../../../src/application/use-cases/director/list-courses.js';
import { makeDirector } from '../../support/director-deps.js';

// Spec 017 (US3, US5): la Dirección busca cualquier curso para transferirlo o cambiar su estado.

describe('listCoursesAsDirector', () => {
  it('lista cursos de todos los docentes y estados, con el docente, y filtra por estado y texto', async () => {
    const d = makeDirector();
    d.store.seedCourse({
      title: 'Introducción a SQL',
      status: 'published',
      teacherName: 'Rosa Tineo',
    });
    d.store.seedCourse({
      title: 'Redes',
      status: 'draft',
      teacherId: 't-2',
      teacherName: 'Luis Huamán',
    });
    const all = await listCoursesAsDirector(d.deps, { limit: 20 });
    expect(all.items).toHaveLength(2);
    expect(all.items.map((i) => i.teacher?.name).sort()).toEqual(['Luis Huamán', 'Rosa Tineo']);
    const drafts = await listCoursesAsDirector(d.deps, { status: 'draft', limit: 20 });
    expect(drafts.items.map((i) => i.title)).toEqual(['Redes']);
    const q = await listCoursesAsDirector(d.deps, { q: 'huamán', limit: 20 });
    expect(q.items.map((i) => i.title)).toEqual(['Redes']);
    const sql = await listCoursesAsDirector(d.deps, { q: 'sql', limit: 20 });
    expect(sql.items.map((i) => i.title)).toEqual(['Introducción a SQL']);
  });
});
