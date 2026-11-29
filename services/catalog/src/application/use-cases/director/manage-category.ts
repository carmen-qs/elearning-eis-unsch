import { DomainError } from '../../../domain/errors.js';
import { slugify } from '../../../domain/slug.js';
import type { CategoryRecord } from '../../ports/course-repository.js';
import type { DirectorDeps } from './deps.js';

interface Base {
  directorId: string;
  requestId: string;
}

/** Las categorías cambian el nombre que se ve en cada curso y el filtro del listado: invalida ambos. */
const invalidate = (requestId: string) =>
  ({ kind: 'cache', payload: { categories: true, list: true, requestId } }) as const;

/**
 * Las categorías las administra la Dirección (supuesto de la spec). El identificador (`slug`) se
 * deriva del nombre al crear y **no cambia** después: las URLs y la caché dependen de él.
 * `data-model.md` `categories.name`, `categories.slug`.
 */
export async function createCategory(
  deps: DirectorDeps,
  input: Base & { name: string; description?: string },
): Promise<CategoryRecord> {
  const slug = slugify(input.name);
  if (slug === '') {
    throw new DomainError('VALIDATION_ERROR', 'Los datos enviados no son válidos', [
      { campo: 'name', motivo: 'El nombre debe tener al menos una letra o un número' },
    ]);
  }
  const category: CategoryRecord = {
    id: deps.newId(),
    slug,
    name: input.name,
    description: input.description ?? '',
  };
  await deps.uow.run(async (tx) => {
    await tx.categories.insert(category);
    await tx.audit.record({
      courseId: null,
      actorId: input.directorId,
      action: 'category.created',
      after: { slug, name: category.name },
      requestId: input.requestId,
    });
    await tx.outbox.add([invalidate(input.requestId)]);
  });
  deps.kick();
  return category;
}

export async function updateCategory(
  deps: DirectorDeps,
  input: Base & { categoryId: string; name: string; description?: string },
): Promise<CategoryRecord> {
  const updated = await deps.uow.run(async (tx) => {
    const current = await tx.categories.findById(input.categoryId);
    if (!current) throw new DomainError('NOT_FOUND', 'La categoría no existe');
    const patch = {
      name: input.name,
      ...(input.description !== undefined ? { description: input.description } : {}),
    };
    await tx.categories.update(current.id, patch);
    await tx.audit.record({
      courseId: null,
      actorId: input.directorId,
      action: 'category.updated',
      before: { name: current.name, description: current.description },
      after: patch,
      requestId: input.requestId,
    });
    await tx.outbox.add([invalidate(input.requestId)]);
    return { ...current, ...patch };
  });
  deps.kick();
  return updated;
}
