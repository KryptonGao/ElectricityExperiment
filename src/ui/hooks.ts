import { useEffect, useRef, useState } from 'react';

/**
 * Damped-spring animation towards `target`, imitating a moving-coil meter
 * needle (slightly under-damped: it overshoots a little and settles).
 */
export function useSpring(target: number, { stiffness = 120, damping = 14 } = {}): number {
  const [value, setValue] = useState(target);
  const state = useRef({ x: target, v: 0 });
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000);
      last = now;
      const s = state.current;
      const a = stiffness * (targetRef.current - s.x) - damping * s.v;
      s.v += a * dt;
      s.x += s.v * dt;
      if (Math.abs(targetRef.current - s.x) < 1e-4 && Math.abs(s.v) < 1e-3) {
        s.x = targetRef.current;
        s.v = 0;
        setValue(s.x);
        raf = 0;
        return;
      }
      setValue(s.x);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, stiffness, damping]);

  return value;
}
