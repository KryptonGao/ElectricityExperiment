import type { PanelVisibility } from '../store/editorStore';

/**
 * The side panels float over the canvas. These are the canvas edges they cover
 * (panel width + its outer gap), so fitting, centring and the canvas overlays
 * stay within the area the user can actually see.
 */
export const SIDEBAR_GAP = 12;
export const LIBRARY_WIDTH = 240;
export const PROPERTIES_WIDTH = 288;
export const ASSISTANT_WIDTH = 400;

/** Canvas edges covered by the panels that are currently shown. */
export function canvasInsets(panels: PanelVisibility) {
  return {
    left: panels.library ? LIBRARY_WIDTH + SIDEBAR_GAP : 0,
    right: (panels.properties ? PROPERTIES_WIDTH + SIDEBAR_GAP : 0) + (panels.assistant ? ASSISTANT_WIDTH + SIDEBAR_GAP : 0),
  };
}

/** The properties panel sits to the left of the assistant panel when both are shown. */
export function propertiesRight(panels: PanelVisibility): number {
  return SIDEBAR_GAP + (panels.assistant ? ASSISTANT_WIDTH + SIDEBAR_GAP : 0);
}

/** Shared easing for the panel slide and the overlay strip that follows it. */
export const PANEL_EASE = 'duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none';

/** Shared frosted-glass surface for the floating side panels. */
export const GLASS_PANEL = `absolute bottom-3 top-3 z-20 flex flex-col rounded-2xl border border-white/60 bg-white/60 shadow-[0_8px_32px_rgba(15,23,42,0.12)] ring-1 ring-slate-900/5 backdrop-blur-xl backdrop-saturate-150 transition-[translate,opacity] ${PANEL_EASE}`;

/** Slide a panel out past its own edge (plus the gap) and fade it while hidden. */
export function panelMotion(side: 'left' | 'right', open: boolean) {
  if (open) return 'translate-x-0 opacity-100';
  return `${side === 'left' ? '-translate-x-[calc(100%+12px)]' : 'translate-x-[calc(100%+12px)]'} pointer-events-none opacity-0`;
}

/** The part of a canvas rect that is not covered by the shown side panels. */
export function visibleCanvasRect(width: number, height: number, panels: PanelVisibility) {
  const { left, right } = canvasInsets(panels);
  return { x: left, y: 0, width: Math.max(1, width - left - right), height };
}
