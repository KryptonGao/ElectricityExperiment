// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type MockResult } from 'vitest';
import type { SimulationResult } from '../circuit/simulate';
import { BuzzerAudio } from './BuzzerAudio';

const model = vi.hoisted(() => ({
  result: { status: 'ok', components: {} } as Pick<SimulationResult, 'status' | 'components'>,
  doc: { components: [{ id: 'buzzer-a', type: 'buzzer' }, { id: 'buzzer-b', type: 'buzzer' }, { id: 'bell-a', type: 'bell' }] },
}));

vi.mock('./simulation', () => ({ useSimulation: () => model.result }));
vi.mock('../store/editorStore', () => ({ useEditor: (select: (state: typeof model) => unknown) => select(model) }));

function fakeSource() {
  return { connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
}

type FakeAudioBuffer = { getChannelData: () => Float32Array };

function returned<T>(result: MockResult<T>): T {
  if (result?.type !== 'return') throw new Error('Expected the audio factory to return a node or buffer');
  return result.value;
}

class FakeAudioContext extends EventTarget {
  static instances: FakeAudioContext[] = [];
  static initialState: 'running' | 'suspended' = 'running';
  state: string = FakeAudioContext.initialState;
  destination = {};
  sampleRate = 48000;
  oscillator = { type: '', frequency: { value: 0 }, ...fakeSource() };
  gain = { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() };
  createOscillator = vi.fn(() => this.oscillator);
  createGain = vi.fn(() => this.gain);
  createBuffer = vi.fn((_channels: number, length: number, _sampleRate: number) => {
    const samples = new Float32Array(length);
    return { getChannelData: () => samples };
  });
  createBufferSource = vi.fn(() => ({ buffer: null as FakeAudioBuffer | null, loop: false, ...fakeSource() }));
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

function setStates(states: Record<string, { sounding?: boolean; ringing?: boolean }>) {
  model.result.components = Object.fromEntries(Object.entries(states).map(([id, state]) => [id, { state, readings: [], faults: [] }]));
}

function sounding(...ids: string[]) {
  setStates(Object.fromEntries(ids.map((id) => [id, { sounding: true }])));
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

describe('bell audio', () => {
  it('plays a quiet repeating strike only for a ringing bell in a successful solve after activation', async () => {
    vi.useFakeTimers();
    setStates({ 'bell-a': { ringing: true } });
    await render();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(FakeAudioContext.instances).toHaveLength(0);
    activation.hasBeenActive = true;
    model.result.status = 'not-converged';
    await render();
    expect(FakeAudioContext.instances).toHaveLength(0);
    model.result.status = 'ok';
    await render();

    const [context] = FakeAudioContext.instances;
    const bell = returned(context.createBufferSource.mock.results[0]);
    const buffer = returned(context.createBuffer.mock.results[0]);
    expect(context.createOscillator).not.toHaveBeenCalled();
    expect(bell.buffer).toBe(buffer);
    expect(bell.loop).toBe(true);
    expect(bell.start).toHaveBeenCalledOnce();
    const samples = buffer.getChannelData();
    const peak = samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
    expect(peak).toBeGreaterThan(0.005);
    expect(peak).toBeLessThan(0.05);
    expect(samples.slice(-context.sampleRate / 10).every((sample) => sample === 0)).toBe(true);

    vi.advanceTimersByTime(60_000);
    expect(context.createBuffer).toHaveBeenCalledOnce();
    expect(context.createBufferSource).toHaveBeenCalledOnce();
    setStates({ 'bell-a': { ringing: false } });
    await render();
    expect(bell.stop).toHaveBeenCalledOnce();
    expect(bell.disconnect).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('plays both voices together and stops either without restarting the other', async () => {
    activation.hasBeenActive = true;
    const both = { 'bell-a': { ringing: true }, 'buzzer-a': { sounding: true } };
    setStates(both);
    await render();
    expect(FakeAudioContext.instances).toHaveLength(1);
    const [context] = FakeAudioContext.instances;
    const firstBell = returned(context.createBufferSource.mock.results[0]);
    expect(firstBell.start).toHaveBeenCalledOnce();
    expect(context.oscillator.start).toHaveBeenCalledOnce();

    sounding('buzzer-a');
    await render();
    expect(firstBell.stop).toHaveBeenCalledOnce();
    expect(firstBell.disconnect).toHaveBeenCalledOnce();
    expect(context.oscillator.stop).not.toHaveBeenCalled();
    setStates(both);
    await render();
    const secondBell = returned(context.createBufferSource.mock.results[1]);
    expect(secondBell.start).toHaveBeenCalledOnce();
    expect(secondBell.buffer).toBe(firstBell.buffer);
    expect(context.oscillator.start).toHaveBeenCalledOnce();

    setStates({ 'bell-a': { ringing: true } });
    await render();
    expect(context.oscillator.stop).toHaveBeenCalledOnce();
    expect(secondBell.stop).not.toHaveBeenCalled();
    expect(context.close).not.toHaveBeenCalled();
    setStates({});
    await render();
    expect(secondBell.stop).toHaveBeenCalledOnce();
    expect(context.close).toHaveBeenCalledOnce();
  });

  it('mutes both voices with the shared setting and releases them again on unmount', async () => {
    activation.hasBeenActive = true;
    setStates({ 'bell-a': { ringing: true }, 'buzzer-a': { sounding: true } });
    await render(true);
    expect(FakeAudioContext.instances).toHaveLength(0);
    await render();
    const [first] = FakeAudioContext.instances;
    const firstBell = returned(first.createBufferSource.mock.results[0]);
    await render(true);
    expect(firstBell.stop).toHaveBeenCalledOnce();
    expect(first.oscillator.stop).toHaveBeenCalledOnce();
    expect(first.close).toHaveBeenCalledOnce();

    await render();
    const second = FakeAudioContext.instances[1];
    const secondBell = returned(second.createBufferSource.mock.results[0]);
    expect(secondBell.start).toHaveBeenCalledOnce();
    expect(second.oscillator.start).toHaveBeenCalledOnce();
    await act(async () => root.render(null));
    expect(secondBell.stop).toHaveBeenCalledOnce();
    expect(second.oscillator.stop).toHaveBeenCalledOnce();
    expect(second.close).toHaveBeenCalledOnce();
  });

  it('stops on blur and stays silent while hidden even after focus returns', async () => {
    activation.hasBeenActive = true;
    setStates({ 'bell-a': { ringing: true } });
    await render();
    const [first] = FakeAudioContext.instances;
    window.dispatchEvent(new Event('blur'));
    expect(returned(first.createBufferSource.mock.results[0]).stop).toHaveBeenCalledOnce();
    expect(first.close).toHaveBeenCalledOnce();
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    expect(FakeAudioContext.instances).toHaveLength(1);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    const second = FakeAudioContext.instances[1];
    const bell = returned(second.createBufferSource.mock.results[0]);
    expect(bell.start).toHaveBeenCalledOnce();
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(bell.stop).toHaveBeenCalledOnce();
    expect(second.close).toHaveBeenCalledOnce();
  });
});
