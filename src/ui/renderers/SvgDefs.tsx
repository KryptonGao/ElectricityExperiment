/** Shared gradients and filters, referenced by id from every SVG on the page. */
export function SvgDefs() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <defs>
        <linearGradient id="g-metal" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f4f6f8" />
          <stop offset="0.45" stopColor="#b9c1c9" />
          <stop offset="0.55" stopColor="#9aa3ac" />
          <stop offset="1" stopColor="#dfe4e8" />
        </linearGradient>
        <linearGradient id="g-metal-h" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#dfe4e8" />
          <stop offset="0.5" stopColor="#a2abb4" />
          <stop offset="1" stopColor="#eef1f3" />
        </linearGradient>
        <linearGradient id="g-brass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fbe7a6" />
          <stop offset="0.5" stopColor="#c99a35" />
          <stop offset="1" stopColor="#8a6418" />
        </linearGradient>
        <linearGradient id="g-copper" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f6c59a" />
          <stop offset="0.5" stopColor="#c2733d" />
          <stop offset="1" stopColor="#7d4220" />
        </linearGradient>
        <linearGradient id="g-ceramic" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fffdf6" />
          <stop offset="0.6" stopColor="#e9e2cf" />
          <stop offset="1" stopColor="#b9ae93" />
        </linearGradient>
        <linearGradient id="g-plastic-dark" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a5260" />
          <stop offset="1" stopColor="#262b33" />
        </linearGradient>
        <linearGradient id="g-plastic-blue" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3f6fb5" />
          <stop offset="1" stopColor="#1f3f73" />
        </linearGradient>
        <linearGradient id="g-panel" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#eef1f4" />
          <stop offset="1" stopColor="#c9d0d8" />
        </linearGradient>
        <linearGradient id="g-wood" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d9b382" />
          <stop offset="0.5" stopColor="#c49461" />
          <stop offset="1" stopColor="#a87a48" />
        </linearGradient>
        <linearGradient id="g-cell" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3b3b3b" />
          <stop offset="0.35" stopColor="#8a8a8a" />
          <stop offset="0.5" stopColor="#2c2c2c" />
          <stop offset="1" stopColor="#111" />
        </linearGradient>
        <linearGradient id="g-cell-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a8781f" />
          <stop offset="0.35" stopColor="#ffe08a" />
          <stop offset="0.5" stopColor="#c68e1c" />
          <stop offset="1" stopColor="#6e4a0b" />
        </linearGradient>
        <linearGradient id="g-dial" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#eef0ea" />
        </linearGradient>
        <radialGradient id="g-glass" cx="0.38" cy="0.32" r="0.75">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="0.25" stopColor="#eef5fb" stopOpacity="0.55" />
          <stop offset="1" stopColor="#b9cad8" stopOpacity="0.35" />
        </radialGradient>
        <radialGradient id="g-glow">
          <stop offset="0" stopColor="#fff7c2" stopOpacity="1" />
          <stop offset="0.25" stopColor="#ffe27a" stopOpacity="0.85" />
          <stop offset="0.6" stopColor="#ffb938" stopOpacity="0.28" />
          <stop offset="1" stopColor="#ff9d00" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="g-knob" cx="0.4" cy="0.35" r="0.7">
          <stop offset="0" stopColor="#6b7280" />
          <stop offset="1" stopColor="#111827" />
        </radialGradient>
        <radialGradient id="g-post-red" cx="0.35" cy="0.3" r="0.75">
          <stop offset="0" stopColor="#ff8a80" />
          <stop offset="0.6" stopColor="#d32f2f" />
          <stop offset="1" stopColor="#7f1010" />
        </radialGradient>
        <radialGradient id="g-post-black" cx="0.35" cy="0.3" r="0.75">
          <stop offset="0" stopColor="#7a7a7a" />
          <stop offset="0.6" stopColor="#262626" />
          <stop offset="1" stopColor="#050505" />
        </radialGradient>
        <radialGradient id="g-post-brass" cx="0.35" cy="0.3" r="0.75">
          <stop offset="0" stopColor="#fff3c4" />
          <stop offset="0.6" stopColor="#c99a35" />
          <stop offset="1" stopColor="#6e4c10" />
        </radialGradient>
        <filter id="f-shadow" x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="#0b1a2a" floodOpacity="0.28" />
        </filter>
        <filter id="f-soft" x="-10%" y="-10%" width="120%" height="130%">
          <feDropShadow dx="0" dy="1.5" stdDeviation="1.2" floodColor="#000" floodOpacity="0.3" />
        </filter>
        <filter id="f-blur" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" />
        </filter>
      </defs>
    </svg>
  );
}
