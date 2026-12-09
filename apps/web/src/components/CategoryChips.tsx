import type { Category } from '@/lib/types';
import { Chip } from './ui';

/** Fila de chips de categoría con «Todas»; la seleccionada lleva `aria-current`. */
export function CategoryChips({
  categories,
  selected,
  hrefFor,
  className = '',
}: {
  categories: Category[];
  selected?: string | undefined;
  hrefFor: (slug: string | null) => string;
  className?: string;
}) {
  if (categories.length === 0) return null;
  return (
    <nav aria-label="Categorías" className={className}>
      <ul className="flex flex-wrap gap-2">
        <li>
          <Chip href={hrefFor(null)} selected={!selected}>
            Todas
          </Chip>
        </li>
        {categories.map((c) => (
          <li key={c.id}>
            <Chip href={hrefFor(c.slug)} selected={selected === c.slug}>
              {c.name}
            </Chip>
          </li>
        ))}
      </ul>
    </nav>
  );
}
