import { useState } from 'react';

const DEFAULTS = {
  favorites: ['battery', 'powerSupply', 'switch', 'rheostat', 'resistor', 'lamp', 'ammeter', 'voltmeter'],
  collapsed: [],
};

type Preference = keyof typeof DEFAULTS;

export function toggleMember(values: ReadonlySet<string>, value: string): Set<string> {
  const next = new Set(values);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

function loadPreference(key: string, defaults: readonly string[]): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Array.isArray(stored) && stored.every((entry) => typeof entry === 'string')) return new Set(stored);
  } catch {
    return new Set(defaults);
  }
  return new Set(defaults);
}

export function useLibraryPreference(preference: Preference) {
  const key = `electricity-lab:library-${preference}`;
  const [values, setValues] = useState(() => loadPreference(key, DEFAULTS[preference]));
  const toggle = (value: string) => {
    const next = toggleMember(values, value);
    setValues(next);
    try {
      localStorage.setItem(key, JSON.stringify([...next]));
    } catch {
      return;
    }
  };
  return [values, toggle] as const;
}
