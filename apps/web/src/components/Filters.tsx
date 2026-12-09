import Link from 'next/link';
import { SORTS, SORT_LABELS, type CatalogFilters } from '@/lib/catalog-query';
import type { Category } from '@/lib/types';
import { Button, Field, selectClass } from './ui';

const select = selectClass;

/** Formulario GET: funciona sin JavaScript y deja la URL como fuente de verdad (DA-004). */
export function Filters({
  filters,
  categories,
}: {
  filters: CatalogFilters;
  categories: Category[];
}) {
  return (
    <form
      method="get"
      action="/cursos"
      aria-label="Buscar y filtrar cursos"
      className="space-y-4 rounded-card border border-line bg-surface p-5 shadow-card"
    >
      <Field
        id="q"
        name="q"
        type="search"
        label="Buscar"
        placeholder="Programación, bases de datos…"
        defaultValue={filters.q ?? ''}
        maxLength={100}
      />
      <div>
        <label htmlFor="category" className="block text-base font-semibold">
          Categoría
        </label>
        <select
          id="category"
          name="category"
          defaultValue={filters.category ?? ''}
          className={select}
        >
          <option value="">Todas</option>
          {categories.map((c) => (
            <option key={c.id} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="modality" className="block text-base font-semibold">
          Modalidad
        </label>
        <select
          id="modality"
          name="modality"
          defaultValue={filters.modality ?? ''}
          className={select}
        >
          <option value="">Todas</option>
          <option value="paid">De pago</option>
          <option value="free_limited">Gratuito por tiempo limitado</option>
        </select>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-base font-semibold">Precio (S/)</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field
            id="minPrice"
            name="minPrice"
            type="number"
            min={0}
            inputMode="numeric"
            label="Desde"
            defaultValue={filters.minPrice ?? ''}
          />
          <Field
            id="maxPrice"
            name="maxPrice"
            type="number"
            min={0}
            inputMode="numeric"
            label="Hasta"
            defaultValue={filters.maxPrice ?? ''}
          />
        </div>
      </fieldset>
      <div>
        <label htmlFor="minRating" className="block text-base font-semibold">
          Valoración mínima
        </label>
        <select
          id="minRating"
          name="minRating"
          defaultValue={filters.minRating ? String(filters.minRating) : ''}
          className={select}
        >
          <option value="">Cualquiera</option>
          {[4.5, 4, 3, 2].map((r) => (
            <option key={r} value={r}>
              {String(r).replace('.', ',')} o más
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="sort" className="block text-base font-semibold">
          Ordenar por
        </label>
        <select id="sort" name="sort" defaultValue={filters.sort} className={select}>
          {SORTS.map((s) => (
            <option key={s} value={s}>
              {SORT_LABELS[s]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit">Aplicar filtros</Button>
        <Link href="/cursos" className="inline-flex min-h-11 items-center font-semibold">
          Limpiar filtros
        </Link>
      </div>
    </form>
  );
}
