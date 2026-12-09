/**
 * Títulos de los cursos a partir de sus slugs (para «Mis compras»). Consulta cada curso una sola vez;
 * si el catálogo no responde para alguno, se usa su slug como respaldo.
 */
export async function resolveCourseTitles(
  slugs: string[],
  fetchCourse: (slug: string) => Promise<{ title: string }>,
): Promise<Map<string, string>> {
  const unique = [...new Set(slugs)];
  const entries = await Promise.all(
    unique.map(async (slug) => {
      try {
        return [slug, (await fetchCourse(slug)).title] as const;
      } catch {
        return [slug, slug] as const;
      }
    }),
  );
  return new Map(entries);
}
