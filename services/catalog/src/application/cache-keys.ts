import { createHash } from 'node:crypto';

/** Claves de Redis del catálogo (contracts/redis-and-events.md). Invalidar = incrementar la versión. */
export const LIST_VERSION_KEY = 'courses:list:ver';
export const CATEGORIES_VERSION_KEY = 'catalog:categories:ver';
export const courseVersionKey = (slug: string) => `course:${slug}:ver`;

export const listKey = (version: number, canonicalQuery: string) =>
  `courses:list:v${version}:${createHash('sha1').update(canonicalQuery).digest('hex')}`;
export const detailKey = (slug: string, version: number) => `course:${slug}:v${version}`;
export const reviewsKey = (slug: string, version: number, page: number, pageSize: number) =>
  `course:${slug}:v${version}:reviews:${page}:${pageSize}`;
export const categoriesKey = (version: number) => `catalog:categories:v${version}`;
