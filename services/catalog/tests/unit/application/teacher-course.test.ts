import { beforeEach, describe, expect, it } from 'vitest';
import { createCourse } from '../../../src/application/use-cases/teacher/create-course.js';
import { updateCourse } from '../../../src/application/use-cases/teacher/update-course.js';
import { actor, ctx, makeTeacher } from '../../support/teacher-deps.js';
import { FakeStore, paidTerms } from '../../support/fakes/store.js';

let t: ReturnType<typeof makeTeacher>;
beforeEach(() => {
  t = makeTeacher();
});

const baseInput = (categoryId: string) => ({
  actor,
  ...ctx,
  title: 'Bases de datos relacionales',
  description: 'SQL desde cero',
  categoryId,
});

describe('createCourse (FR-010)', () => {
  it('crea un borrador; el docente es el del token y el nombre sale del claim', async () => {
    const cat = t.store.seedCategory();
    const dto = await createCourse(t.deps, {
      ...baseInput(cat.id),
      modality: 'paid',
      priceCents: 9900,
    });
    expect(dto).toMatchObject({
      status: 'draft',
      version: 1,
      title: 'Bases de datos relacionales',
      slug: 'bases-de-datos-relacionales-abc123',
      teacher: { id: 't-1', name: 'Ana Pérez' },
      priceCents: 9900,
      hasPendingChange: false,
    });
    expect(t.store.audit.entries).toEqual([
      expect.objectContaining({
        action: 'course.created',
        actorId: 't-1',
        requestId: 'req-1',
        courseId: dto.id,
      }),
    ]);
  });

  it('un borrador no encola invalidaciones (no es público) y no despierta al relé', async () => {
    const cat = t.store.seedCategory();
    await createCourse(t.deps, baseInput(cat.id));
    expect(t.store.outbox.rows).toHaveLength(0);
    expect(t.kick).not.toHaveBeenCalled();
  });

  it('puede estar incompleto: sin precio ni descripción', async () => {
    const cat = t.store.seedCategory();
    const dto = await createCourse(t.deps, {
      actor,
      ...ctx,
      title: 'Solo un título',
      categoryId: cat.id,
    });
    expect(dto).toMatchObject({
      status: 'draft',
      description: '',
      priceCents: null,
      modality: 'paid',
    });
  });

  it('una categoría inexistente se rechaza con un mensaje por campo', async () => {
    await expect(createCourse(t.deps, baseInput('no-existe'))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [expect.objectContaining({ campo: 'categoryId' })],
    });
    expect(t.store.courses.size).toBe(0);
  });

  it('un curso gratuito con la ventana invertida se rechaza', async () => {
    const cat = t.store.seedCategory();
    await expect(
      createCourse(t.deps, {
        ...baseInput(cat.id),
        modality: 'free_limited',
        accessStart: new Date('2026-12-31'),
        accessEnd: new Date('2026-12-01'),
        minProgressPct: 80,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('un curso gratuito guarda la ventana y deja el precio en null', async () => {
    const cat = t.store.seedCategory();
    const dto = await createCourse(t.deps, {
      ...baseInput(cat.id),
      modality: 'free_limited',
      priceCents: 5000,
      accessStart: new Date('2026-12-01T00:00:00Z'),
      accessEnd: new Date('2026-12-31T00:00:00Z'),
      minProgressPct: 80,
    });
    expect(dto).toMatchObject({
      modality: 'free_limited',
      priceCents: null,
      accessWindow: { minProgressPct: 80 },
    });
  });

  it('si el slug ya existe reintenta con otro sufijo (dos cursos con el mismo título)', async () => {
    const cat = t.store.seedCategory();
    t.store.seedCourse({ slug: 'bases-de-datos-relacionales-abc123' });
    const dto = await createCourse(t.deps, baseInput(cat.id));
    expect(dto.slug).toBe('bases-de-datos-relacionales-def456');
  });
});

function published(store: FakeStore, over = {}) {
  return store.seedCourse({
    status: 'published',
    publishedAt: store.clock.now(),
    sections: FakeStore.syllabus(),
    ...over,
  });
}

describe('updateCourse en borrador y rechazado: se aplica todo', () => {
  it('aplica título, descripción, categoría y precio, sube la versión y refresca el nombre del docente', async () => {
    const other = t.store.seedCategory({ slug: 'redes' });
    const c = t.store.seedCourse({ teacherName: 'Nombre viejo' });
    const dto = await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: {
        title: 'Título nuevo',
        description: 'Otra',
        categoryId: other.id,
        priceCents: 12000,
      },
    });
    expect(dto).toMatchObject({
      title: 'Título nuevo',
      description: 'Otra',
      priceCents: 12000,
      version: 2,
      status: 'draft',
      teacher: { name: 'Ana Pérez' },
    });
    expect(dto.category.id).toBe(other.id);
    expect(t.store.audit.entries.map((e) => e.action)).toEqual(['course.updated']);
    expect(t.store.outbox.rows).toHaveLength(0);
    expect(dto.hasPendingChange).toBe(false);
  });

  it('un curso rechazado se puede corregir y sigue rechazado hasta volver a enviarlo', async () => {
    const c = t.store.seedCourse({ status: 'rejected', rejectionReason: 'Falta contenido' });
    const dto = await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { description: 'Más completo' },
    });
    expect(dto).toMatchObject({
      status: 'rejected',
      description: 'Más completo',
      rejectionReason: 'Falta contenido',
    });
  });

  it('pasar de pago a gratuito deja la ventana y borra el precio', async () => {
    const c = t.store.seedCourse();
    const dto = await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: {
        modality: 'free_limited',
        accessStart: new Date('2026-12-01T00:00:00Z'),
        accessEnd: new Date('2026-12-31T00:00:00Z'),
        minProgressPct: 70,
      },
    });
    expect(dto).toMatchObject({
      modality: 'free_limited',
      priceCents: null,
      accessWindow: { minProgressPct: 70 },
    });
  });

  it('rechaza una ventana invertida en un borrador y no cambia nada', async () => {
    const c = t.store.seedCourse();
    await expect(
      updateCourse(t.deps, {
        actor,
        ...ctx,
        courseId: c.id,
        version: 1,
        patch: {
          modality: 'free_limited',
          accessStart: new Date('2026-12-31'),
          accessEnd: new Date('2026-12-01'),
        },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(t.store.courses.get(c.id)!.version).toBe(1);
  });
});

// Spec 017 (FR-034) reemplaza FR-013 de la spec 002: en un curso publicado nada se aplica de inmediato; todo va a su
// versión en borrador (el flujo completo está en `course-draft-flow.test.ts`).
describe('updateCourse en un curso publicado (spec 017: todo va al borrador)', () => {
  it('el título y el precio quedan en el borrador; lo publicado, su versión y la caché no cambian', async () => {
    const c = published(t.store);
    const dto = await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { title: 'Título mejor', priceCents: 4900 },
    });
    expect(dto).toMatchObject({
      title: 'Título mejor',
      priceCents: 4900,
      version: 1,
      status: 'published',
      draft: { status: 'editing' },
    });
    expect(t.store.courses.get(c.id)).toMatchObject({ title: 'Curso de prueba', priceCents: 9900 });
    expect(t.store.submissions).toHaveLength(0);
    expect(t.store.outbox.rows).toHaveLength(0);
    expect(t.kick).not.toHaveBeenCalled();
    expect(t.store.audit.entries).toEqual([
      expect.objectContaining({ action: 'course.draft_updated' }),
    ]);
  });

  it('con un cambio de condiciones anterior a la spec 017 pendiente no se abre un borrador', async () => {
    const c = published(t.store);
    t.store.seedSubmission({ courseId: c.id, kind: 'change', proposed: paidTerms(4900) });
    await expect(
      updateCourse(t.deps, { actor, ...ctx, courseId: c.id, version: 1, patch: { title: 'Otro' } }),
    ).rejects.toMatchObject({ code: 'CHANGE_ALREADY_PENDING' });
    expect(t.store.drafts.size).toBe(0);
  });

  it('las condiciones del borrador se validan como en un borrador; al enviar, por completo', async () => {
    const c = published(t.store);
    await expect(
      updateCourse(t.deps, {
        actor,
        ...ctx,
        courseId: c.id,
        version: 1,
        patch: { priceCents: -1 },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(t.store.drafts.size).toBe(0);
  });

  it('una categoría nueva debe existir', async () => {
    const c = published(t.store);
    await expect(
      updateCourse(t.deps, {
        actor,
        ...ctx,
        courseId: c.id,
        version: 1,
        patch: { categoryId: 'no-existe' },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const nueva = t.store.seedCategory({ slug: 'redes' });
    const dto = await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { categoryId: nueva.id },
    });
    expect(dto.category.slug).toBe('redes');
    expect(t.store.courses.get(c.id)!.category.id).toBe(c.category.id);
  });
});

describe('updateCourse: reglas de acceso y concurrencia', () => {
  it('un curso en revisión no se modifica (COURSE_LOCKED)', async () => {
    const c = t.store.seedCourse({ status: 'in_review' });
    await expect(
      updateCourse(t.deps, { actor, ...ctx, courseId: c.id, version: 1, patch: { title: 'X' } }),
    ).rejects.toMatchObject({ code: 'COURSE_LOCKED' });
  });

  it('una versión vieja da EDIT_CONFLICT y no sobrescribe en silencio', async () => {
    const c = t.store.seedCourse({ version: 3 });
    await expect(
      updateCourse(t.deps, { actor, ...ctx, courseId: c.id, version: 2, patch: { title: 'X' } }),
    ).rejects.toMatchObject({ code: 'EDIT_CONFLICT' });
    expect(t.store.courses.get(c.id)!.title).toBe('Curso de prueba');
  });

  it('el curso de otro docente responde NOT_FOUND, igual que uno inexistente', async () => {
    const c = t.store.seedCourse({ teacherId: 'otro-docente' });
    for (const id of [c.id, 'no-existe']) {
      await expect(
        updateCourse(t.deps, { actor, ...ctx, courseId: id, version: 1, patch: { title: 'X' } }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(t.store.courses.get(c.id)!.title).toBe('Curso de prueba');
  });

  it('una categoría inexistente al editar se rechaza', async () => {
    const c = t.store.seedCourse();
    await expect(
      updateCourse(t.deps, {
        actor,
        ...ctx,
        courseId: c.id,
        version: 1,
        patch: { categoryId: 'no-existe' },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
