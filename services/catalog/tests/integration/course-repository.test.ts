import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Tx } from '../../src/application/ports/course-repository.js';
import { updateCourse } from '../../src/application/use-cases/teacher/update-course.js';
import { DomainError } from '../../src/domain/errors.js';
import { seedCategory, seedPublishedCourse } from './helpers/seed.js';
import { startHarness, type Harness } from './helpers/harness.js';

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.stop();
});
beforeEach(async () => {
  await h.reset();
});

const uow = () => h.container.teacherDeps.uow;
const reader = () => h.container.teacherDeps.reader;
const paid = {
  modality: 'paid' as const,
  priceCents: 9900,
  accessStart: null,
  accessEnd: null,
  minProgressPct: null,
};
const teacherId = () => randomUUID();

async function newCourse(over: { teacherId?: string; slug?: string; categoryId?: string } = {}) {
  const categoryId = over.categoryId ?? (await seedCategory(h, {}));
  const id = randomUUID();
  await uow().run((tx) =>
    tx.courses.insert({
      id,
      slug: over.slug ?? `curso-${id.slice(0, 6)}`,
      title: 'Curso de prueba',
      description: 'Descripción',
      categoryId,
      teacherId: over.teacherId ?? teacherId(),
      teacherName: 'Docente',
      terms: paid,
    }),
  );
  return { id, categoryId };
}

describe('bloqueo optimista de courses.version', () => {
  it('actualizar con la versión vigente funciona e incrementa la versión; con una vieja devuelve false', async () => {
    const { id } = await newCourse();
    const now = new Date();
    const ok = await uow().run((tx) => tx.courses.update(id, 1, { title: 'Nuevo' }, now));
    const stale = await uow().run((tx) => tx.courses.update(id, 1, { title: 'Pisado' }, now));
    expect([ok, stale]).toEqual([true, false]);
    const row = await h.db.write.course.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ title: 'Nuevo', version: 2 });
  });

  it('dos ediciones simultáneas con la misma versión: una gana y la otra recibe EDIT_CONFLICT', async () => {
    const teacher = teacherId();
    const { id } = await newCourse({ teacherId: teacher });
    const actor = { id: teacher, name: 'Docente' };
    const attempt = (title: string) =>
      updateCourse(h.container.teacherDeps, {
        actor,
        requestId: 'r',
        courseId: id,
        version: 1,
        patch: { title },
      }).then(
        () => 'ok',
        (e: DomainError) => e.code,
      );
    const results = await Promise.all([
      attempt('Título A larga'),
      attempt('Título B larga'),
      attempt('Título C larga'),
    ]);
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r === 'EDIT_CONFLICT')).toHaveLength(2);
    expect((await h.db.write.course.findUniqueOrThrow({ where: { id } })).version).toBe(2);
  });

  it('un slug repetido lanza SLUG_TAKEN', async () => {
    await newCourse({ slug: 'mismo-slug-abc123' });
    await expect(newCourse({ slug: 'mismo-slug-abc123' })).rejects.toMatchObject({
      code: 'SLUG_TAKEN',
    });
  });
});

describe('temario: reordenar en una transacción (únicos deferrables)', () => {
  const sec = (title: string, lessons: Array<[string, number]>, id = randomUUID()) => ({
    id,
    title,
    lessons: lessons.map(([t, d]) => ({ id: randomUUID(), title: t, durationSeconds: d })),
  });

  it('intercambia secciones y mueve una clase de sección sin chocar con los únicos', async () => {
    const { id } = await newCourse();
    const a = sec('A', [
      ['a1', 60],
      ['a2', 60],
    ]);
    const b = sec('B', [['b1', 60]]);
    await uow().run((tx) => tx.courses.replaceSyllabus(id, [a, b]));
    // B primero, A después, y a1 se mueve a B en la posición 1
    const moved = a.lessons[0]!;
    await uow().run((tx) =>
      tx.courses.replaceSyllabus(id, [
        { ...b, lessons: [moved, ...b.lessons] },
        { ...a, lessons: [a.lessons[1]!] },
      ]),
    );
    const tree = await uow().run((tx) => tx.courses.syllabusOf(id));
    expect(tree.map((s) => s.title)).toEqual(['B', 'A']);
    expect(tree[0]!.lessons.map((l) => l.title)).toEqual(['a1', 'b1']);
    expect(tree[1]!.lessons.map((l) => l.title)).toEqual(['a2']);
    expect(tree[0]!.lessons[0]!.id).toBe(moved.id); // se conservó el id al moverla
  });

  it('elimina lo que ya no está y conserva lo movido (no se borra en cascada)', async () => {
    const { id } = await newCourse();
    const a = sec('A', [
      ['a1', 60],
      ['a2', 60],
    ]);
    const b = sec('B', [['b1', 60]]);
    await uow().run((tx) => tx.courses.replaceSyllabus(id, [a, b]));
    // se elimina la sección A, pero a1 se rescata moviéndola a B
    await uow().run((tx) =>
      tx.courses.replaceSyllabus(id, [{ ...b, lessons: [a.lessons[0]!, ...b.lessons] }]),
    );
    const tree = await uow().run((tx) => tx.courses.syllabusOf(id));
    expect(tree).toHaveLength(1);
    expect(tree[0]!.lessons.map((l) => l.title)).toEqual(['a1', 'b1']);
    expect(await h.db.write.lesson.count({ where: { courseId: id } })).toBe(2);
  });
});

describe('una sola revisión pendiente por curso (índice único parcial)', () => {
  const sub = (courseId: string, status: 'pending' | 'approved') => ({
    id: randomUUID(),
    courseId,
    kind: 'change' as const,
    status,
    proposed: { ...paid, priceCents: 5000 },
    submittedBy: randomUUID(),
    submittedAt: new Date(),
    decidedBy: null,
    decidedAt: null,
    reason: null,
  });

  it('la segunda pendiente lanza CHANGE_ALREADY_PENDING; las resueltas no cuentan', async () => {
    const { id } = await seedPublishedCourse(h, {});
    await uow().run((tx) => tx.submissions.insert(sub(id, 'pending')));
    await expect(
      uow().run((tx) => tx.submissions.insert(sub(id, 'pending'))),
    ).rejects.toMatchObject({ code: 'CHANGE_ALREADY_PENDING' });
    await expect(
      uow().run((tx) => tx.submissions.insert(sub(id, 'approved'))),
    ).resolves.toBeUndefined();
    const pending = await uow().run((tx) => tx.submissions.findPending(id));
    expect(pending).toMatchObject({
      status: 'pending',
      proposed: { priceCents: 5000, modality: 'paid' },
    });
    expect((pending!.proposed as { accessStart: Date | null }).accessStart).toBeNull();
  });

  it('decide() cierra la revisión y deja quién, cuándo y el motivo', async () => {
    const { id } = await seedPublishedCourse(h, {});
    const s = sub(id, 'pending');
    await uow().run((tx) => tx.submissions.insert(s));
    const decidedBy = randomUUID();
    await uow().run(async (tx) => {
      expect(await tx.submissions.lock(s.id)).toMatchObject({ status: 'pending' });
      await tx.submissions.decide(s.id, {
        status: 'rejected',
        decidedBy,
        decidedAt: new Date(),
        reason: 'Precio muy bajo',
      });
    });
    expect(await h.db.write.submission.findUniqueOrThrow({ where: { id: s.id } })).toMatchObject({
      status: 'rejected',
      decidedBy,
      reason: 'Precio muy bajo',
    });
    expect(await uow().run((tx) => tx.submissions.findPending(id))).toBeNull();
  });
});

describe('auditoría y outbox en la misma transacción (FR-030, ADR-016)', () => {
  const work = (tx: Tx, courseId: string) =>
    Promise.all([
      tx.audit.record({
        courseId,
        actorId: randomUUID(),
        action: 'course.updated',
        before: { a: 1 },
        after: { a: 2 },
        requestId: 'req-x',
      }),
      tx.outbox.add([{ kind: 'cache', payload: { list: true, slugs: ['x'] } }]),
    ]);

  it('si la transacción se confirma quedan la auditoría y la fila del outbox', async () => {
    const { id } = await newCourse();
    await uow().run((tx) => work(tx, id));
    const audit = await h.db.write.auditLog.findMany({ where: { courseId: id } });
    expect(audit).toEqual([
      expect.objectContaining({
        action: 'course.updated',
        before: { a: 1 },
        after: { a: 2 },
        requestId: 'req-x',
      }),
    ]);
    expect(await h.db.write.outbox.count()).toBe(1);
  });

  it('si falla después, no queda NINGUNA de las dos (ni el cambio del curso)', async () => {
    const { id } = await newCourse();
    await expect(
      uow().run(async (tx) => {
        await tx.courses.update(id, 1, { title: 'No debe quedar' }, new Date());
        await work(tx, id);
        throw new Error('falla después de escribir');
      }),
    ).rejects.toThrow(/falla después/);
    expect(await h.db.write.auditLog.count({ where: { courseId: id } })).toBe(0);
    expect(await h.db.write.outbox.count()).toBe(0);
    expect((await h.db.write.course.findUniqueOrThrow({ where: { id } })).title).toBe(
      'Curso de prueba',
    );
  });
});

describe('categorías', () => {
  it('un nombre o identificador repetido lanza CONFLICT; findById devuelve null si no existe', async () => {
    const cat = { id: randomUUID(), slug: 'redes', name: 'Redes', description: '' };
    await uow().run((tx) => tx.categories.insert(cat));
    await expect(
      uow().run((tx) => tx.categories.insert({ ...cat, id: randomUUID() })),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await uow().run((tx) => tx.categories.findById(randomUUID()))).toBeNull();
    await uow().run((tx) => tx.categories.update(cat.id, { description: 'Redes de datos' }));
    expect((await uow().run((tx) => tx.categories.findById(cat.id)))!.description).toBe(
      'Redes de datos',
    );
  });
});

describe('lecturas de gestión (del primario)', () => {
  it('getManaged arma el curso con temario, categoría y valoración', async () => {
    const t = teacherId();
    const c = await seedPublishedCourse(h, {
      teacherId: t,
      title: 'Curso X',
      sections: 2,
      lessonsPerSection: 2,
      ratings: [5, 4],
    });
    const dto = (await reader().getManaged(c.id))!;
    expect(dto).toMatchObject({
      title: 'Curso X',
      status: 'published',
      teacher: { id: t },
      rating: { average: 4.5, count: 2 },
      hasPendingChange: false,
    });
    expect(dto.sections).toHaveLength(2);
    expect(dto.submissions).toBeUndefined();
    expect(await reader().getManaged(randomUUID())).toBeNull();
  });

  it('listByTeacher solo trae los del docente, filtra por estado y pagina con cursor sin repetir', async () => {
    const t = teacherId();
    for (let i = 0; i < 5; i++)
      await seedPublishedCourse(h, {
        teacherId: t,
        title: `Mío ${i}`,
        status: i < 3 ? 'draft' : 'published',
      });
    await seedPublishedCourse(h, { title: 'De otro' });
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await reader().listByTeacher(t, { limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...page.items.map((c) => c.title));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen.sort()).toEqual(['Mío 0', 'Mío 1', 'Mío 2', 'Mío 3', 'Mío 4']);
    expect(
      (await reader().listByTeacher(t, { status: 'published', limit: 20 })).items,
    ).toHaveLength(2);
  });

  it('listSubmissions ordena los más antiguos primero y pagina; incluye título y docente', async () => {
    const c = await seedPublishedCourse(h, {
      title: 'Curso con envíos',
      teacherName: 'María Pérez',
    });
    const base = Date.now() - 10 * 60_000;
    for (let i = 0; i < 3; i++) {
      await h.db.write.submission.create({
        data: {
          courseId: c.id,
          kind: 'change',
          status: i === 0 ? 'approved' : 'rejected',
          submittedBy: randomUUID(),
          submittedAt: new Date(base + i * 60_000),
          decidedAt: new Date(),
          reason: 'x',
        },
      });
    }
    await h.db.write.submission.create({
      data: {
        courseId: c.id,
        kind: 'change',
        status: 'pending',
        submittedBy: randomUUID(),
        submittedAt: new Date(base + 9 * 60_000),
        proposed: { ...paid },
      },
    });
    const first = await reader().listSubmissions({ status: 'rejected', limit: 1 });
    expect(first.items[0]).toMatchObject({
      courseTitle: 'Curso con envíos',
      teacherName: 'María Pérez',
      status: 'rejected',
    });
    const second = await reader().listSubmissions({
      status: 'rejected',
      limit: 1,
      cursor: first.nextCursor!,
    });
    expect(new Date(second.items[0]!.submittedAt).getTime()).toBeGreaterThan(
      new Date(first.items[0]!.submittedAt).getTime(),
    );
    expect(second.nextCursor).toBeNull();
    expect((await reader().listSubmissions({ status: 'pending', limit: 10 })).items).toHaveLength(
      1,
    );
  });
});
