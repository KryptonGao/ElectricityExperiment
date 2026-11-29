// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimulationResult } from '../circuit/simulate';
import { BuzzerAudio } from './BuzzerAudio';

const model = vi.hoisted(() => ({
  result: { status: 'ok', components: {} } as Pick<SimulationResult, 'status' | 'components'>,
  doc: { components: [{ id: 'buzzer-a', type: 'buzzer' }, { id: 'buzzer-b', type: 'buzzer' }] },
}));

vi.mock('./simulation', () => ({ useSimulation: () => model.result }));
vi.mock('../store/editorStore', () => ({ useEditor: (select: (state: typeof model) => unknown) => select(model) }));

class FakeAudioContext extends EventTarget {
  static instances: FakeAudioContext[] = [];
  static initialState: 'running' | 'suspended' = 'running';
  state: string = FakeAudioContext.initialState;
  destination = {};
  oscillator = { type: '', frequency: { value: 0 }, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
  gain = { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() };
  createOscillator = vi.fn(() => this.oscillator);
  createGain = vi.fn(() => this.gain);
  resolve?: () => void;
  reject?: (reason: Error) => void;
  resume = vi.fn(() => new Promise<void>((resolve, reject) => { this.resolve = resolve; this.reject = reject; }));
  close = vi.fn(async () => { this.state = 'closed'; });

  constructor() {
    super();
    FakeAudioContext.instances.push(this);
  }
}

const activation = { hasBeenActive: false };
let hidden = false;
let root: Root;
let mount: HTMLDivElement;

function sounding(...ids: string[]) {
  model.result.components = Object.fromEntries(ids.map((id) => [id, { state: { sounding: true }, readings: [], faults: [] }]));
}

async function render(muted = false) {
  await act(async () => root.render(createElement(BuzzerAudio, { muted })));
}

beforeEach(() => {
  FakeAudioContext.instances = [];
  FakeAudioContext.initialState = 'running';
  activation.hasBeenActive = false;
  hidden = false;
  model.result = { status: 'ok', components: {} };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: activation });
  mount = document.createElement('div');
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(async () => {
  await act(async () => root.unmount());
  mount.remove();
  Reflect.deleteProperty(navigator, 'userActivation');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('buzzer audio', () => {
  it('does not create audio before activation, on synthetic events, or for inactive and muted circuits', async () => {
    sounding('buzzer-a');
    await render();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(FakeAudioContext.instances).toHaveLength(0);
    activation.hasBeenActive = true;
    await render(true);
    sounding();
    await render();
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  it('plays one quiet oscillator and releases it on mute and when the last buzzer stops', async () => {
    activation.hasBeenActive = true;
    sounding('buzzer-a', 'buzzer-b');
    await render();
    const [context] = FakeAudioContext.instances;
    expect(context.oscillator.start).toHaveBeenCalledOnce();
    expect(context.gain.gain.value).toBeGreaterThan(0);
    expect(context.gain.gain.value).toBeLessThan(0.05);
    sounding('buzzer-b');
    await render();
    expect(FakeAudioContext.instances).toHaveLength(1);
    await render(true);
    expect(context.oscillator.stop).toHaveBeenCalledOnce();
    expect(context.oscillator.disconnect).toHaveBeenCalledOnce();
    expect(context.gain.disconnect).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
    await render();
    const latest = FakeAudioContext.instances[1];
    sounding();
    await render();
    expect(latest.oscillator.stop).toHaveBeenCalledOnce();
    expect(latest.close).toHaveBeenCalledOnce();
  });

  it('stops on visibility loss and page close, and does not play an unreliable solve', async () => {
    activation.hasBeenActive = true;
    sounding('buzzer-a');
    await render();
    const [first] = FakeAudioContext.instances;
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(first.close).toHaveBeenCalledOnce();
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    const second = FakeAudioContext.instances[1];
    window.dispatchEvent(new Event('pagehide'));
    expect(second.close).toHaveBeenCalledOnce();
    model.result.status = 'not-converged';
    await render();
    window.dispatchEvent(new Event('pageshow'));
    expect(FakeAudioContext.instances).toHaveLength(2);
  });

  it('does not start a stale pending resume after mute', async () => {
    activation.hasBeenActive = true;
    FakeAudioContext.initialState = 'suspended';
    sounding('buzzer-a');
    await render();
    const [context] = FakeAudioContext.instances;
    expect(context.resume).toHaveBeenCalledOnce();
    expect(context.createOscillator).not.toHaveBeenCalled();
    await render(true);
    expect(context.close).toHaveBeenCalledOnce();
    context.state = 'running';
    context.resolve?.();
    await Promise.resolve();
    expect(context.createOscillator).not.toHaveBeenCalled();
  });

  it('plays only after a suspended context resumes and releases it on component unmount', async () => {
    activation.hasBeenActive = true;
    FakeAudioContext.initialState = 'suspended';
    sounding('buzzer-a');
    await render();
    const [context] = FakeAudioContext.instances;
    expect(context.createOscillator).not.toHaveBeenCalled();
    context.state = 'running';
    context.resolve?.();
    await Promise.resolve();
    expect(context.oscillator.start).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    expect(context.oscillator.stop).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('closes rejected or stalled resume attempts without creating an oscillator', async () => {
    vi.useFakeTimers();
    activation.hasBeenActive = true;
    FakeAudioContext.initialState = 'suspended';
    sounding('buzzer-a');
    await render();
    const [rejected] = FakeAudioContext.instances;
    rejected.reject?.(new Error('Playback blocked'));
    await Promise.resolve();
    expect(rejected.createOscillator).not.toHaveBeenCalled();
    expect(rejected.close).toHaveBeenCalledOnce();
    await render(true);
    await render();
    const stalled = FakeAudioContext.instances[1];
    vi.advanceTimersByTime(2000);
    expect(stalled.createOscillator).not.toHaveBeenCalled();
    expect(stalled.close).toHaveBeenCalledOnce();
  });
});
