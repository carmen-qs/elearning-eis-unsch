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

describe('updateCourse en un curso publicado (FR-013, opción B)', () => {
  it('el título se publica de inmediato e invalida el listado y el detalle', async () => {
    const c = published(t.store);
    const dto = await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { title: 'Título mejor' },
    });
    expect(dto).toMatchObject({
      title: 'Título mejor',
      version: 2,
      status: 'published',
      hasPendingChange: false,
    });
    expect(t.store.submissions).toHaveLength(0);
    expect(t.store.outbox.rows).toEqual([
      expect.objectContaining({
        kind: 'cache',
        payload: expect.objectContaining({
          list: true,
          slugs: [c.slug],
          categorySlug: c.category.slug,
          requestId: 'req-1',
        }),
      }),
    ]);
    expect(t.kick).toHaveBeenCalledTimes(1);
  });

  it('el precio NO cambia: queda como cambio pendiente con las condiciones propuestas', async () => {
    const c = published(t.store);
    const dto = await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { priceCents: 4900 },
    });
    expect(dto).toMatchObject({ priceCents: 9900, version: 1, hasPendingChange: true });
    expect(dto.pendingChange).toMatchObject({ proposed: { modality: 'paid', priceCents: 4900 } });
    expect(t.store.courses.get(c.id)!.priceCents).toBe(9900);
    expect(t.store.submissions).toEqual([
      expect.objectContaining({
        kind: 'change',
        status: 'pending',
        courseId: c.id,
        submittedBy: 't-1',
        proposed: paidTerms(4900),
      }),
    ]);
    expect(t.store.audit.entries).toEqual([
      expect.objectContaining({
        action: 'course.change_requested',
        before: expect.objectContaining({ priceCents: 9900 }),
        after: expect.objectContaining({ priceCents: 4900 }),
      }),
    ]);
    // todavía no es visible: no se invalida nada
    expect(t.store.outbox.rows).toHaveLength(0);
  });

  it('un cambio mixto aplica el título y deja el precio pendiente', async () => {
    const c = published(t.store);
    const dto = await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { title: 'Nuevo', priceCents: 100 },
    });
    expect(dto).toMatchObject({ title: 'Nuevo', priceCents: 9900, hasPendingChange: true });
    expect(t.store.outbox.rows).toHaveLength(1);
  });

  it('proponer las mismas condiciones no crea un cambio pendiente', async () => {
    const c = published(t.store);
    const dto = await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { priceCents: 9900 },
    });
    expect(dto.hasPendingChange).toBe(false);
    expect(t.store.submissions).toHaveLength(0);
  });

  it('si ya hay un cambio pendiente, otro cambio sensible se rechaza y no se aplica NADA (ni el título)', async () => {
    const c = published(t.store);
    await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { priceCents: 4900 },
    });
    await expect(
      updateCourse(t.deps, {
        actor,
        ...ctx,
        courseId: c.id,
        version: 1,
        patch: { title: 'Otro título', priceCents: 3000 },
      }),
    ).rejects.toMatchObject({ code: 'CHANGE_ALREADY_PENDING' });
    expect(t.store.courses.get(c.id)!.title).toBe('Curso de prueba');
    expect(t.store.submissions).toHaveLength(1);
  });

  it('con un cambio pendiente el docente sí puede seguir editando lo inmediato', async () => {
    const c = published(t.store);
    await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { priceCents: 4900 },
    });
    const dto = await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { description: 'Mejor descripción' },
    });
    expect(dto).toMatchObject({ description: 'Mejor descripción', hasPendingChange: true });
  });

  it('las condiciones propuestas deben ser válidas por completo (precio > 0, ventana válida)', async () => {
    const c = published(t.store);
    await expect(
      updateCourse(t.deps, { actor, ...ctx, courseId: c.id, version: 1, patch: { priceCents: 0 } }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      updateCourse(t.deps, {
        actor,
        ...ctx,
        courseId: c.id,
        version: 1,
        patch: { modality: 'free_limited' },
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: expect.arrayContaining([expect.objectContaining({ campo: 'accessStart' })]),
    });
    expect(t.store.submissions).toHaveLength(0);
  });

  it('cambiar de categoría invalida el listado de la categoría vieja y el de la nueva', async () => {
    const c = published(t.store);
    const oldSlug = c.category.slug;
    const nueva = t.store.seedCategory({ slug: 'redes' });
    await updateCourse(t.deps, {
      actor,
      ...ctx,
      courseId: c.id,
      version: 1,
      patch: { categoryId: nueva.id },
    });
    const slugs = t.store.outbox.rows
      .map((r) => (r.payload as { categorySlug?: string }).categorySlug)
      .sort();
    expect(slugs).toEqual([oldSlug, 'redes'].sort());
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
