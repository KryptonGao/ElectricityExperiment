import type { FC } from 'react';
import type { ComponentInstance } from '../../circuit/types';

export interface RendererProps<S = unknown> {
  comp: ComponentInstance;
  /** Simulation state of the component (undefined in previews). */
  state: S | undefined;
}

export interface ComponentRenderer<S = unknown> {
  realistic: FC<RendererProps<S>>;
  schematic: FC<RendererProps<S>>;
}
