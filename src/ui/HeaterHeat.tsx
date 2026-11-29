import { formatSI } from './format';
import { resetMeter, useMeterJoules } from './EnergyMeters';

export function HeaterHeatReading({ id }: { id: string }) {
  const joules = useMeterJoules(id);
  return (
    <div className="rounded-lg bg-slate-50 px-2.5 py-2">
      <div className="flex items-baseline justify-between gap-1 text-[10.5px] text-slate-500">
        <span>累计热量</span>
        <button type="button" aria-label="将累计热量清零" onClick={() => resetMeter(id)} className="rounded px-1 text-blue-700 hover:bg-blue-50 focus-visible:outline-blue-600">清零</button>
      </div>
      <div className="text-[14px] font-semibold tabular-nums text-slate-800" data-testid="reading-Q">{formatSI(joules, 'J')}</div>
    </div>
  );
}
