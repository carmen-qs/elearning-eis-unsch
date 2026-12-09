import { categoryStyle } from '@/lib/category-style';
import type { Category } from '@/lib/types';
import { CategoryIcon } from './CategoryIcon';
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
              <CategoryIcon name={categoryStyle(c.slug).icon} className="h-4 w-4" />
              {c.name}
            </Chip>
          </li>
        ))}
      </ul>
    </nav>
  );
}
