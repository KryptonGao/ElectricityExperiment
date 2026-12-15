import type { ComponentDefinition } from '../circuit/definition';

type SearchableDefinition = Pick<ComponentDefinition, 'name' | 'symbolName' | 'type' | 'aliases'>;

export function normalizeLibraryQuery(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
}

export function matchesLibraryQuery(def: SearchableDefinition, query: string): boolean {
  const normalizedQuery = normalizeLibraryQuery(query);
  if (!normalizedQuery) return true;

  return [def.name, def.symbolName, def.type, ...(def.aliases ?? [])]
    .some((field) => normalizeLibraryQuery(field).includes(normalizedQuery));
}
