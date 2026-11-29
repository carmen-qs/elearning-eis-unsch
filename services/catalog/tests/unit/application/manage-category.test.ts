import { beforeEach, describe, expect, it } from 'vitest';
import {
  createCategory,
  updateCategory,
} from '../../../src/application/use-cases/director/manage-category.js';
import { directorId, makeDirector } from '../../support/director-deps.js';

let d: ReturnType<typeof makeDirector>;
beforeEach(() => {
  d = makeDirector();
});
const create = (name: string, description?: string) =>
  createCategory(d.deps, {
    directorId,
    requestId: 'req-7',
    name,
    ...(description !== undefined ? { description } : {}),
  });

describe('createCategory (data-model.md categories.name, categories.slug)', () => {
  it('deriva el identificador (slug) del nombre sin tildes y deja la descripción vacía por defecto', async () => {
    const c = await create('Bases de Datos');
    expect(c).toMatchObject({ slug: 'bases-de-datos', name: 'Bases de Datos', description: '' });
    expect(d.store.categories.get(c.id)).toBeDefined();
    expect((await create('Ingeniería de Software', 'Requisitos y diseño')).slug).toBe(
      'ingenieria-de-software',
    );
  });

  it('invalida las categorías y el listado (el nombre se ve en cada curso) y despierta al relé', async () => {
    await create('Redes');
    expect(d.store.outbox.rows).toEqual([
      expect.objectContaining({
        kind: 'cache',
        payload: expect.objectContaining({ categories: true, list: true }),
      }),
    ]);
    expect(d.kick).toHaveBeenCalledTimes(1);
    expect(d.store.audit.entries[0]).toMatchObject({
      action: 'category.created',
      actorId: directorId,
      courseId: null,
    });
  });

  it('un nombre repetido (o con el mismo identificador) → CONFLICT y no encola nada', async () => {
    await create('Redes');
    d.store.outbox.rows.length = 0;
    await expect(create('Redes')).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(d.store.outbox.rows).toHaveLength(0);
    expect(d.kick).toHaveBeenCalledTimes(1);
  });

  it('un nombre sin letras ni números no genera identificador → VALIDATION_ERROR', async () => {
    await expect(create('¿¿??')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: [expect.objectContaining({ campo: 'name' })],
    });
  });
});

describe('updateCategory', () => {
  it('cambia el nombre y la descripción pero conserva el identificador (las URLs y la caché dependen de él)', async () => {
    const c = await create('Redes');
    const res = await updateCategory(d.deps, {
      directorId,
      requestId: 'r',
      categoryId: c.id,
      name: 'Redes y Comunicaciones',
      description: 'Protocolos',
    });
    expect(res).toMatchObject({
      id: c.id,
      slug: 'redes',
      name: 'Redes y Comunicaciones',
      description: 'Protocolos',
    });
    expect(d.store.audit.entries.at(-1)).toMatchObject({
      action: 'category.updated',
      before: { name: 'Redes' },
      after: { name: 'Redes y Comunicaciones' },
    });
    expect(d.store.outbox.rows).toHaveLength(2);
  });

  it('si no se informa la descripción, se conserva', async () => {
    const c = await create('Redes', 'Descripción original');
    const res = await updateCategory(d.deps, {
      directorId,
      requestId: 'r',
      categoryId: c.id,
      name: 'Redes 2',
    });
    expect(res.description).toBe('Descripción original');
  });

  it('una categoría inexistente → NOT_FOUND; un nombre ya usado por otra → CONFLICT', async () => {
    await expect(
      updateCategory(d.deps, { directorId, requestId: 'r', categoryId: 'no-existe', name: 'X Y' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await create('Redes');
    const other = await create('Seguridad');
    await expect(
      updateCategory(d.deps, { directorId, requestId: 'r', categoryId: other.id, name: 'Redes' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});
