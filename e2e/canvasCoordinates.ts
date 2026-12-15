/// <reference lib="dom" />
import type { Page } from '@playwright/test';

export async function worldToScreen(page: Page) {
  const matrix = await page.getByTestId('canvas-world').evaluate((layer: SVGGElement) => {
    const transform = layer.getScreenCTM();
    if (!transform) throw new Error('Canvas world layer has no screen transform');
    return { a: transform.a, b: transform.b, c: transform.c, d: transform.d, e: transform.e, f: transform.f };
  });
  return (worldX: number, worldY: number) => ({
    x: matrix.a * worldX + matrix.c * worldY + matrix.e,
    y: matrix.b * worldX + matrix.d * worldY + matrix.f,
  });
}

export async function dropAtWorld(page: Page, type: string, worldX: number, worldY: number) {
  const at = await worldToScreen(page);
  const point = at(worldX, worldY);
  const canvas = page.getByTestId('canvas');
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Canvas is not visible');
  await page.getByTestId(`library-${type}`).dragTo(canvas, {
    targetPosition: { x: point.x - bounds.x, y: point.y - bounds.y },
  });
}
