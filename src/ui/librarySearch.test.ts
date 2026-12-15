import { describe, expect, it } from 'vitest';
import type { ComponentDefinition } from '../circuit/definition';
import { getDefinition, listDefinitions } from '../circuit/registry';
import { matchesLibraryQuery, normalizeLibraryQuery } from './librarySearch';

function definition(type: string): ComponentDefinition<any> {
  const found = getDefinition(type);
  if (!found) throw new Error(`missing test definition: ${type}`);
  return found;
}

describe('library search', () => {
  it('normalizes case, compatibility-width characters, and whitespace', () => {
    expect(normalizeLibraryQuery('　Ｍｕｌｔｉ　Ｍｅｔｅｒ\n')).toBe('multimeter');
    expect(normalizeLibraryQuery(' 万 用 表 ')).toBe('万用表');
  });

  it('matches names, symbol names, types, aliases, and fragments', () => {
    expect(matchesLibraryQuery(definition('multimeter'), '万 用 表')).toBe(true);
    expect(matchesLibraryQuery(definition('ammeter'), '安培表')).toBe(true);
    expect(matchesLibraryQuery(definition('voltmeter'), '伏特表')).toBe(true);
    expect(matchesLibraryQuery(definition('motor'), '马达')).toBe(true);
    expect(matchesLibraryQuery(definition('switch'), '闸刀')).toBe(true);
    expect(matchesLibraryQuery(definition('battery'), '干电池')).toBe(true);
    expect(matchesLibraryQuery(definition('fuse'), '熔断器')).toBe(true);
    expect(matchesLibraryQuery(definition('multimeter'), 'MuLTI')).toBe(true);
    expect(matchesLibraryQuery(definition('voltmeter'), '压表')).toBe(true);
  });

  it('matches an empty query against every built-in definition', () => {
    for (const def of listDefinitions()) expect(matchesLibraryQuery(def, '　 \n')).toBe(true);
  });

  it('does not concatenate separate searchable fields', () => {
    const splitFields = { type: 'meter', name: '安', symbolName: '培' };

    expect(matchesLibraryQuery(splitFields, '安培')).toBe(false);
  });
});
