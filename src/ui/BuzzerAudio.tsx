import { useLayoutEffect, useRef } from 'react';
import type { BuzzerState } from '../circuit/components/indicators';
import { useEditor } from '../store/editorStore';
import { useSimulation } from './simulation';

const BUZZER_HZ = 620;
const BUZZER_GAIN = 0.035;
const RESUME_TIMEOUT_MS = 1200;
const GESTURES = ['pointerdown', 'pointerup', 'keydown'] as const;

type AudioSession = {
  context: AudioContext;
  oscillator?: OscillatorNode;
  gain?: GainNode;
  timeout?: number;
  onStateChange?: () => void;
};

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
  const enabled = !muted && result.status === 'ok' && components.some((comp) =>
    comp.type === 'buzzer' && (result.components[comp.id]?.state as BuzzerState | undefined)?.sounding === true,
  );
  const activated = useRef(false);

  useLayoutEffect(() => {
    let session: AudioSession | undefined;

    function stop() {
      const current = session;
      if (!current) return;
      session = undefined;
      window.clearTimeout(current.timeout);
      if (current.onStateChange) current.context.removeEventListener('statechange', current.onStateChange);
      current.gain?.disconnect();
      if (current.oscillator) {
        current.oscillator.disconnect();
        try {
          current.oscillator.stop();
        } catch {}
      }
      if (current.context.state !== 'closed') void current.context.close().catch(() => {});
    }

    function start() {
      if (!enabled || document.hidden || session) return;
      const Context = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;

      let context: AudioContext;
      try {
        context = new Context();
      } catch {
        return;
      }
      const current: AudioSession = { context };
      session = current;
      const abort = () => { if (session === current) stop(); };
      current.onStateChange = () => {
        if (context.state === 'closed' || (current.oscillator && context.state !== 'running')) abort();
      };
      try {
        context.addEventListener('statechange', current.onStateChange);
        const play = () => {
          if (session !== current) return;
          window.clearTimeout(current.timeout);
          if (context.state !== 'running' || document.hidden) {
            abort();
            return;
          }
          try {
            current.gain = context.createGain();
            current.gain.gain.value = BUZZER_GAIN;
            current.oscillator = context.createOscillator();
            current.oscillator.type = 'sine';
            current.oscillator.frequency.value = BUZZER_HZ;
            current.oscillator.connect(current.gain);
            current.gain.connect(context.destination);
            current.oscillator.start();
          } catch {
            abort();
          }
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

    for (const gesture of GESTURES) window.addEventListener(gesture, onGesture, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', stop);
    window.addEventListener('pageshow', startIfActivated);
    startIfActivated();
    return () => {
      for (const gesture of GESTURES) window.removeEventListener(gesture, onGesture, true);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', stop);
      window.removeEventListener('pageshow', startIfActivated);
      stop();
    };
  }, [enabled]);

  return null;
}
