import { describe, expect, it } from 'vitest';
import { computeSnap, DEFAULT_SNAP_SETTINGS, type SnapRequest, type SnapScene, type SnapSettings } from './snapEngine';

const scene: SnapScene = {
  nodes: [
    { key: 'R1:a', ref: { componentId: 'R1', terminalId: 'a' }, pos: { x: 0, y: 0 }, junction: false },
    { key: 'J1:node', ref: { componentId: 'J1', terminalId: 'node' }, pos: { x: 15, y: 0 }, junction: true },
  ],
  wires: [{ id: 'w1', pts: [{ x: 100, y: 100 }, { x: 300, y: 100 }] }],
  guidePoints: [{ x: 500, y: 333 }],
};

function snap(cursor: { x: number; y: number }, extra: Partial<SnapRequest> = {}, settings: Partial<SnapSettings> = {}) {
  return computeSnap({ scene, cursor, zoom: 1, settings: { ...DEFAULT_SNAP_SETTINGS, ...settings }, electrical: true, ...extra });
}

describe('snap engine', () => {
  it('prefers electrical targets: terminal and node over wire and grid', () => {
    expect(snap({ x: 4, y: 3 }).attachment).toEqual({ kind: 'terminal', ref: { componentId: 'R1', terminalId: 'a' } });
    expect(snap({ x: 13, y: 2 }).target).toEqual({ kind: 'node', key: 'J1:node' });
    const onWire = snap({ x: 147, y: 108 });
    expect(onWire.target).toEqual({ kind: 'wire', wireId: 'w1' });
    // compatible aids: the branch point also lands on the grid along the wire
    expect(onWire.pos).toEqual({ x: 140, y: 100 });
    expect(onWire.applied).toEqual(['wire', 'grid']);
  });

  it('honours the individual toggles', () => {
    expect(snap({ x: 4, y: 3 }, {}, { terminal: false }).target).toEqual({ kind: 'node', key: 'J1:node' });
    expect(snap({ x: 10, y: 1 }, {}, { node: false }).target).toEqual({ kind: 'terminal', key: 'R1:a' });
    expect(snap({ x: 147, y: 108 }, {}, { wire: false }).attachment).toBeNull();
    expect(snap({ x: 147, y: 108 }, {}, { wire: false, grid: false, guide: false }).pos).toEqual({ x: 147, y: 108 });
  });

  it('keeps a snap radius constant on screen at every zoom', () => {
    // 10 world units away: inside 12 px at zoom 1, outside at zoom 2 (20 px)
    expect(snap({ x: 147, y: 110 }, { zoom: 1 }).target?.kind).toBe('wire');
    expect(snap({ x: 147, y: 110 }, { zoom: 2 }).target).toBeNull();
    // 20 world units away: outside at zoom 1, inside at zoom 0.5 (10 px)
    expect(snap({ x: 147, y: 120 }, { zoom: 0.5 }).target?.kind).toBe('wire');
  });

  it('holds an engaged target a little longer to avoid flicker', () => {
    const first = snap({ x: 4, y: 0 });
    expect(first.target).toEqual({ kind: 'terminal', key: 'R1:a' });
    // closer to the node now, but still within the hysteresis band of the terminal
    expect(snap({ x: 9, y: 0 }, { previous: first }).target).toEqual({ kind: 'terminal', key: 'R1:a' });
    expect(snap({ x: 9, y: 0 }).target).toEqual({ kind: 'node', key: 'J1:node' });
  });

  it('still connects on a direct hit when snapping is off or bypassed', () => {
    const off = snap({ x: 40, y: 40 }, { hit: { kind: 'terminal', key: 'R1:a' } }, { enabled: false });
    expect(off.attachment).toEqual({ kind: 'terminal', ref: { componentId: 'R1', terminalId: 'a' } });
    expect(snap({ x: 4, y: 3 }, {}, { enabled: false }).attachment).toBeNull();
    const bypass = snap({ x: 147, y: 103 }, { bypass: true, hit: { kind: 'wire', id: 'w1' } });
    expect(bypass.pos).toEqual({ x: 147, y: 100 });
    expect(snap({ x: 401, y: 403 }, { bypass: true }).pos).toEqual({ x: 401, y: 403 });
  });

  it('locks to standard angles and combines with grid or length steps', () => {
    const anchor = { x: 400, y: 400 };
    const diagonal = snap({ x: 503, y: 497 }, { anchor });
    expect(diagonal.applied).toContain('angle');
    expect(diagonal.pos.x - anchor.x).toBeCloseTo(diagonal.pos.y - anchor.y);
    expect(diagonal.pos).toEqual({ x: 500, y: 500 });
    const stepped = snap({ x: 474, y: 403 }, { anchor }, { grid: false, length: true, lengthStep: 25 });
    expect(stepped.pos).toEqual({ x: 475, y: 400 });
    expect(stepped.applied).toEqual(['angle', 'length']);
    expect(snap({ x: 503, y: 470 }, { anchor, freeAngle: true }, { grid: false, guide: false }).pos).toEqual({ x: 503, y: 470 });
  });

  it('aligns with reference points and draws guide lines', () => {
    const aligned = snap({ x: 497, y: 607 }, {}, { grid: false });
    expect(aligned.pos.x).toBe(500);
    expect(aligned.applied).toContain('guide');
    expect(aligned.guides[0]).toMatchObject({ a: { x: 500, y: 333 }, kind: 'guide' });
    // angle ray meets a guide line
    const meet = snap({ x: 506, y: 401 }, { anchor: { x: 400, y: 400 } }, { grid: false });
    expect(meet.pos).toEqual({ x: 500, y: 400 });
    expect(meet.applied).toEqual(['angle', 'guide']);
  });

  it('snaps parallel to nearby diagonal wires and keeps whole-cell spacing', () => {
    const diag: SnapScene = { nodes: [], guidePoints: [], wires: [{ id: 'd', pts: [{ x: 0, y: 0 }, { x: 300, y: 100 }] }] };
    const run = (cursor: { x: number; y: number }, anchor?: { x: number; y: number }) =>
      computeSnap({ scene: diag, cursor, zoom: 1, settings: { ...DEFAULT_SNAP_SETTINGS, grid: false, guide: false }, electrical: false, anchor });
    const parallel = run({ x: 150, y: 95 }, { x: 0, y: 40 });
    expect(parallel.applied).toContain('parallel');
    expect((parallel.pos.y - 40) / parallel.pos.x).toBeCloseTo(1 / 3);
    const spaced = run({ x: 150, y: 72 });
    expect(spaced.applied).toEqual(['parallel']);
    const offset = (spaced.pos.y - spaced.pos.x / 3) * Math.cos(Math.atan(1 / 3));
    expect(Math.abs(offset / 20 - Math.round(offset / 20))).toBeCloseTo(0);
    expect(Math.round(Math.abs(offset) / 20)).toBeGreaterThan(0);
  });

  it('crosses a wire exactly where the angle ray meets it', () => {
    const result = snap({ x: 208, y: 104 }, { anchor: { x: 100, y: 0 } });
    expect(result.target).toEqual({ kind: 'wire', wireId: 'w1' });
    expect(result.pos.x).toBeCloseTo(200);
    expect(result.pos.y).toBeCloseTo(100);
    expect(result.applied).toEqual(['wire', 'angle']);
  });

  it('skips the item being dragged', () => {
    expect(snap({ x: 5, y: 0 }, { skipKeys: new Set(['R1:a']) }).target).toEqual({ kind: 'node', key: 'J1:node' });
    expect(snap({ x: 147, y: 103 }, { skipWires: new Set(['w1']) }).target).toBeNull();
    expect(snap({ x: 147, y: 103 }, { electrical: false }).attachment).toBeNull();
  });
});
