import { describe, expect, it, vi } from 'vitest';
import { resolveCourseTitles } from '../src/lib/course-titles';

// «Mis compras» muestra el título del curso, no su slug (spec 014, ajuste de visualización).
describe('resolveCourseTitles', () => {
  it('devuelve el título de cada slug y consulta cada curso una sola vez', async () => {
    const fetchCourse = vi.fn(async (slug: string) => ({ title: `Título de ${slug}` }));
    const titles = await resolveCourseTitles(['uml-1', 'sql-2', 'uml-1'], fetchCourse);
    expect(titles.get('uml-1')).toBe('Título de uml-1');
    expect(titles.get('sql-2')).toBe('Título de sql-2');
    expect(fetchCourse).toHaveBeenCalledTimes(2);
  });
  it('si el catálogo falla para un curso, queda el slug como respaldo', async () => {
    const titles = await resolveCourseTitles(['ok', 'caido'], async (slug) => {
      if (slug === 'caido') throw new Error('503');
      return { title: 'Curso bueno' };
    });
    expect(titles.get('ok')).toBe('Curso bueno');
    expect(titles.get('caido')).toBe('caido');
  });
});
