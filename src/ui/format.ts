const PREFIXES: [number, string][] = [
  [1e6, 'M'],
  [1e3, 'k'],
  [1, ''],
  [1e-3, 'm'],
  [1e-6, 'µ'],
];

/** Formats a physical value with an SI prefix and ~3 significant digits. */
export function formatSI(value: number, unit: string, digits = 3): string {
  if (Number.isNaN(value)) return `— ${unit}`;
  if (!Number.isFinite(value)) return `∞ ${unit}`;
  const abs = Math.abs(value);
  if (abs < 1e-9) return `0 ${unit}`;
  // Keep amps/volts in base units for typical classroom magnitudes.
  const usePrefix = unit === 'Ω' ? abs >= 1e3 : abs < 0.01 || abs >= 1e4;
  let scale = 1;
  let prefix = '';
  if (usePrefix) {
    for (const [s, p] of PREFIXES) {
      if (abs >= s) {
        scale = s;
        prefix = p;
        break;
      }
      scale = s;
      prefix = p;
    }
  }
  const scaled = Number((value / scale).toPrecision(digits));
  const intDigits = Math.floor(Math.log10(Math.abs(scaled)) + 1e-9) + 1;
  const decimals = Math.min(6, Math.max(0, digits - intDigits));
  return `${scaled.toFixed(decimals)} ${prefix}${unit}`;
}

const kWhFormat = new Intl.NumberFormat('zh-CN', { useGrouping: false, maximumFractionDigits: 9 });

export function formatKWh(value: number): string {
  return `${kWhFormat.format(value)} kWh`;
}

/** Fixed-decimals formatting used on meter readouts (e.g. 0.30 A). */
export function formatMeter(value: number, full: number): string {
  const decimals = full <= 0.6 ? 3 : full <= 3 ? 2 : 1;
  return value.toFixed(decimals);
}

/** Compact magnitude for on-canvas U / I tags. */
export function formatProbe(value: number, unit: 'V' | 'A'): string {
  if (unit === 'A' && Math.abs(value) >= 100) return '极大';
  return formatSI(Math.abs(value), unit);
}

/** Readings for the property panel: absurd short-circuit magnitudes are shown qualitatively. */
export function formatReading(value: number, unit: string, shorted = false): string {
  if (unit === 'kWh') return formatKWh(value);
  if (unit === 'r/min') return `${Math.round(value)} r/min`;
  if (!unit) return String(Number(value.toPrecision(3)));
  if (shorted && ((unit === 'A' && Math.abs(value) >= 100) || (unit === 'W' && Math.abs(value) >= 1000))) return '极大（短路）';
  return formatSI(value, unit);
}
