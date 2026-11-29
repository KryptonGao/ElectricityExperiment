import { useLayoutEffect, useRef } from 'react';
import type { BuzzerState } from '../circuit/components/indicators';
import type { BellState } from '../circuit/components/labLoads';
import { useEditor } from '../store/editorStore';
import { useSimulation } from './simulation';

const BUZZER_HZ = 620;
const BUZZER_GAIN = 0.035;
const BELL_PERIOD_SECONDS = 0.56;
const BELL_RING_SECONDS = 0.36;
const RESUME_TIMEOUT_MS = 1200;
const GESTURES = ['pointerdown', 'pointerup', 'keydown'] as const;
const SOUNDS = ['buzzer', 'bell'] as const;

type Sound = (typeof SOUNDS)[number];
type Sounds = Record<Sound, boolean>;
type AudioVoice = { source?: AudioScheduledSourceNode; gain?: GainNode };
type AudioSession = {
  context: AudioContext;
  voices: Partial<Record<Sound, AudioVoice>>;
  bellBuffer?: AudioBuffer;
  playing?: boolean;
  timeout?: number;
  onStateChange?: () => void;
};

function createBellBuffer(context: AudioContext): AudioBuffer {
  const { sampleRate } = context;
  const buffer = context.createBuffer(1, Math.round(sampleRate * BELL_PERIOD_SECONDS), sampleRate);
  const samples = buffer.getChannelData(0);
  const ringFrames = Math.round(sampleRate * BELL_RING_SECONDS);
  for (let frame = 0; frame < ringFrames; frame++) {
    const time = frame / sampleRate;
    const phase = 2 * Math.PI * time;
    const envelope = Math.min(1, time / 0.004, (BELL_RING_SECONDS - time) / 0.025);
    samples[frame] = envelope * (
      0.020 * Math.exp(-11 * time) * Math.sin(860 * phase) +
      0.009 * Math.exp(-20 * time) * Math.sin(1510 * phase) +
      0.005 * Math.exp(-34 * time) * Math.sin(2260 * phase)
    );
  }
  return buffer;
}

function stopVoice(voice?: AudioVoice) {
  voice?.gain?.disconnect();
  const source = voice?.source;
  if (!source) return;
  source.disconnect();
  try {
    source.stop();
  } catch {}
}

function isActivation(event: PointerEvent | KeyboardEvent): boolean {
  if (!event.isTrusted) return false;
  if (event.type === 'keydown') {
    const key = event as KeyboardEvent;
    return !key.repeat && !key.ctrlKey && !key.metaKey && !key.altKey && key.key !== 'Escape';
  }
  const pointer = event as PointerEvent;
  return event.type === (pointer.pointerType === 'mouse' ? 'pointerdown' : 'pointerup');
}

export function BuzzerAudio({ muted = false }: { muted?: boolean }) {
  const result = useSimulation();
  const components = useEditor((state) => state.doc.components);
  const reliable = !muted && result.status === 'ok';
  const buzzing = reliable && components.some((comp) =>
    comp.type === 'buzzer' && (result.components[comp.id]?.state as BuzzerState | undefined)?.sounding === true,
  );
  const ringing = reliable && components.some((comp) =>
    comp.type === 'bell' && (result.components[comp.id]?.state as BellState | undefined)?.ringing === true,
  );
  const activated = useRef(false);
  const updateSounds = useRef<(sounds: Sounds) => void>(null);

  useLayoutEffect(() => {
    let session: AudioSession | undefined;
    let sounds: Sounds = { buzzer: false, bell: false };
    let focused = true;
    let pageShown = true;

    function canPlay() {
      return (sounds.buzzer || sounds.bell) && focused && pageShown && !document.hidden;
    }

    function stop() {
      const current = session;
      if (!current) return;
      session = undefined;
      window.clearTimeout(current.timeout);
      if (current.onStateChange) current.context.removeEventListener('statechange', current.onStateChange);
      for (const sound of SOUNDS) stopVoice(current.voices[sound]);
      if (current.context.state !== 'closed') void current.context.close().catch(() => {});
    }

    function syncVoices(current: AudioSession) {
      const { context, voices } = current;
      try {
        for (const sound of SOUNDS) {
          const existing = voices[sound];
          if (!sounds[sound]) {
            stopVoice(existing);
            delete voices[sound];
          } else if (!existing) {
            const voice: AudioVoice = {};
            voices[sound] = voice;
            if (sound === 'buzzer') {
              const gain = voice.gain = context.createGain();
              gain.gain.value = BUZZER_GAIN;
              const oscillator = voice.source = context.createOscillator();
              oscillator.type = 'sine';
              oscillator.frequency.value = BUZZER_HZ;
              oscillator.connect(gain);
              gain.connect(context.destination);
              oscillator.start();
            } else {
              const bell = voice.source = context.createBufferSource();
              bell.buffer = current.bellBuffer ??= createBellBuffer(context);
              bell.loop = true;
              bell.connect(context.destination);
              bell.start();
            }
          }
        }
      } catch {
        stop();
      }
    }

    function start() {
      if (!canPlay()) return;
      if (session) {
        if (session.playing) syncVoices(session);
        return;
      }
      const Context = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;

      let context: AudioContext;
      try {
        context = new Context();
      } catch {
        return;
      }
      const current: AudioSession = { context, voices: {} };
      session = current;
      const abort = () => { if (session === current) stop(); };
      current.onStateChange = () => {
        if (context.state === 'closed' || (current.playing && context.state !== 'running')) abort();
      };
      try {
        context.addEventListener('statechange', current.onStateChange);
        const play = () => {
          if (session !== current) return;
          window.clearTimeout(current.timeout);
          current.timeout = undefined;
          if (context.state !== 'running' || !canPlay()) {
            abort();
            return;
          }
          current.playing = true;
          syncVoices(current);
        };
        if (context.state === 'running') play();
        else {
          current.timeout = window.setTimeout(abort, RESUME_TIMEOUT_MS);
          void context.resume().then(play, abort);
        }
      } catch {
        abort();
      }
    }

    function startIfActivated() {
      if (navigator.userActivation?.hasBeenActive ?? activated.current) start();
    }

    function onGesture(event: PointerEvent | KeyboardEvent) {
      if (!isActivation(event)) return;
      activated.current = true;
      startIfActivated();
    }

    function onVisibilityChange() {
      if (document.hidden) stop();
      else startIfActivated();
    }

    function onBlur() {
      focused = false;
      stop();
    }

    function onFocus() {
      focused = true;
      startIfActivated();
    }

    function onPageHide() {
      pageShown = false;
      stop();
    }

    function onPageShow() {
      pageShown = true;
      startIfActivated();
    }

    updateSounds.current = (next) => {
      sounds = next;
      if (!canPlay()) stop();
      else startIfActivated();
    };
    for (const gesture of GESTURES) window.addEventListener(gesture, onGesture, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      updateSounds.current = null;
      for (const gesture of GESTURES) window.removeEventListener(gesture, onGesture, true);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      stop();
    };
  }, []);

  useLayoutEffect(() => {
    updateSounds.current?.({ buzzer: buzzing, bell: ringing });
  }, [buzzing, ringing]);

  return null;
}
