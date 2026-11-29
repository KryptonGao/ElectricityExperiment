import type { FC } from 'react';
import type { ComponentInstance } from '../../circuit/types';
import type { ViewMode } from '../../store/editorStore';

export interface RendererProps<S = unknown> {
  comp: ComponentInstance;
  view: ViewMode;
  /** Simulation state of the component (undefined in previews). */
  state: S | undefined;
}

export interface ComponentRenderer<S = unknown> {
  realistic: FC<RendererProps<S>>;
  schematic: FC<RendererProps<S>>;
}
