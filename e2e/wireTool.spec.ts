import { expect, test, type Page } from '@playwright/test';

async function emptyBench(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('status-bar')).toContainText('MNA 求解正常');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '新建' }).click();
  await expect(page.getByText('实验台是空的')).toBeVisible();
}

async function drop(page: Page, type: string, wx: number, wy: number) {
  const canvas = page.getByTestId('canvas');
  const box = (await canvas.boundingBox())!;
  await page.getByTestId(`library-${type}`).dragTo(canvas, { targetPosition: { x: box.width / 2 + wx, y: box.height / 2 + wy } });
}

async function componentId(page: Page, label: string) {
  return (await page.getByTestId(`component-${label}`).getAttribute('data-component'))!;
}

/** Screen position of a world point (world origin = canvas centre at 100 % after "新建"). */
async function screen(page: Page) {
  const box = (await page.getByTestId('canvas').boundingBox())!;
  return (wx: number, wy: number) => ({ x: box.x + box.width / 2 + wx, y: box.y + box.height / 2 + wy });
}

async function terminalCenter(page: Page, key: string) {
  const b = (await page.getByTestId(`terminal-${key}`).locator('circle').last().boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

const wires = (page: Page) => page.locator('[data-wire]');
const dangling = (page: Page) => page.locator('[data-dangling]');

test('draws a continuous route from empty space, keeps loose ends and undoes segment by segment', async ({ page }) => {
  await emptyBench(page);
  const at = await screen(page);
  await page.keyboard.press('w');
  await expect(page.getByTestId('canvas')).toHaveAttribute('data-tool', 'wire');

  await page.mouse.click(at(-100, 0).x, at(-100, 0).y);
  await page.mouse.move(at(42, 4).x, at(42, 4).y);
  await expect(page.getByTestId('wire-preview')).toBeVisible();
  await expect(page.getByTestId('wire-preview-info')).toContainText('7.0 格 · 0°');
  await page.mouse.click(at(42, 4).x, at(42, 4).y);
  await page.mouse.click(at(42, 100).x, at(42, 100).y);
  await page.mouse.click(at(140, 100).x, at(140, 100).y);
  await page.mouse.click(at(140, 120).x, at(140, 120).y, { button: 'right' });

  await expect(wires(page)).toHaveCount(1);
  await expect(dangling(page)).toHaveCount(2);
  await expect(page.getByTestId('wire-preview')).toHaveCount(0);
  await expect(page.getByTestId('canvas')).toHaveAttribute('data-tool', 'wire');

  // three segments were three undo steps
  await page.getByTestId('undo').click();
  await expect(wires(page)).toHaveCount(1);
  await page.getByTestId('undo').click();
  await page.getByTestId('undo').click();
  await expect(wires(page)).toHaveCount(0);
  await expect(dangling(page)).toHaveCount(0);
  await page.getByTestId('redo').click();
  await expect(dangling(page)).toHaveCount(2);

  // Esc cancels the pending preview and leaves the tool
  await page.mouse.click(at(-200, -100).x, at(-200, -100).y);
  await page.mouse.move(at(-100, -100).x, at(-100, -100).y);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('wire-preview')).toHaveCount(0);
  await expect(page.getByTestId('canvas')).toHaveAttribute('data-tool', 'select');
  await expect(wires(page)).toHaveCount(1);
});

test('wires a circuit with the tool, branches off a wire body and continues from a loose end', async ({ page }) => {
  await emptyBench(page);
  await drop(page, 'battery', -240, -120);
  await drop(page, 'resistor', 200, -120);
  await drop(page, 'resistor', 200, 100);
  const E = await componentId(page, 'E1');
  const R1 = await componentId(page, 'R1');
  const R2 = await componentId(page, 'R2');
  const at = await screen(page);

  await page.getByTestId('tool-wire').click();
  // battery + → R1 a, finishing on the terminal and ending with a right-click
  const pos = await terminalCenter(page, `${E}:pos`);
  const r1a = await terminalCenter(page, `${R1}:a`);
  await page.mouse.click(pos.x, pos.y);
  await page.mouse.move(r1a.x + 6, r1a.y + 5);
  await expect(page.getByTestId('snap-target')).toBeVisible();
  await page.mouse.click(r1a.x + 6, r1a.y + 5);
  await page.mouse.click(r1a.x, r1a.y + 80, { button: 'right' });
  await expect(wires(page)).toHaveCount(1);

  // R1 b → down and back to battery − through two clicks on empty space (orthogonal route)
  await page.getByTestId('wire-mode-orthogonal').click();
  const r1b = await terminalCenter(page, `${R1}:b`);
  const neg = await terminalCenter(page, `${E}:neg`);
  await page.mouse.click(r1b.x, r1b.y);
  await page.mouse.click(at(320, -40).x, at(320, -40).y);
  await page.mouse.click(neg.x, neg.y + 80);
  await page.mouse.click(neg.x, neg.y);
  await page.mouse.click(neg.x, neg.y, { button: 'right' });
  await expect(wires(page)).toHaveCount(2);
  await expect(dangling(page)).toHaveCount(0);

  await page.keyboard.press('Escape');
  await page.getByTestId('view-schematic').click();
  await expect(page.getByTestId('probe-R1-I')).toHaveText('0.300 A');

  // branch from the middle of the top wire to a loose end, then continue to R2 a later
  await page.keyboard.press('w');
  await page.getByTestId('wire-mode-straight').click();
  await page.mouse.click(at(0, -118).x, at(0, -118).y);
  await expect(page.getByTestId('component-J1')).toHaveCount(0);
  await page.mouse.click(at(0, 100).x, at(0, 100).y);
  await page.mouse.click(at(0, 100).x, at(0, 100).y, { button: 'right' });
  await expect(wires(page)).toHaveCount(4);
  await expect(dangling(page)).toHaveCount(1);
  await expect(page.getByTestId('probe-R2-I')).toHaveCount(0); // a loose branch powers nothing

  await page.mouse.click(at(0, 100).x, at(0, 100).y);
  const r2a = await terminalCenter(page, `${R2}:a`);
  await page.mouse.click(r2a.x, r2a.y);
  await page.mouse.click(r2a.x, r2a.y, { button: 'right' });
  await expect(dangling(page)).toHaveCount(0);
  await expect(wires(page)).toHaveCount(4);
  // R2 b back to battery − to close the second branch
  const r2b = await terminalCenter(page, `${R2}:b`);
  await page.mouse.click(r2b.x, r2b.y);
  await page.mouse.click(at(320, 200).x, at(320, 200).y);
  await page.mouse.click(at(-300, 200).x, at(-300, 200).y);
  await page.mouse.click(neg.x, neg.y);
  await page.mouse.click(neg.x, neg.y, { button: 'right' });
  await expect(page.getByTestId('probe-R2-I')).toHaveText('0.300 A');
  await expect(page.getByTestId('probe-E1-I')).toHaveText('0.600 A');
});

test('crossings stay open until joined; a joined crossing can be disconnected again', async ({ page }) => {
  await emptyBench(page);
  await page.getByTestId('view-schematic').click();
  const at = await screen(page);
  await page.keyboard.press('w');
  await page.mouse.click(at(-160, 0).x, at(-160, 0).y);
  await page.mouse.click(at(160, 0).x, at(160, 0).y);
  await page.mouse.click(at(160, 0).x, at(160, 0).y, { button: 'right' });
  // the second wire crosses the first: snapping onto the first wire is off, so no node is created
  await page.getByTestId('snap-wire').click();
  await page.mouse.click(at(0, -120).x, at(0, -120).y);
  await page.mouse.click(at(0, 120).x, at(0, 120).y);
  await page.mouse.click(at(0, 120).x, at(0, 120).y, { button: 'right' });
  await expect(wires(page)).toHaveCount(2);
  await expect(page.locator('[data-crossing]')).toHaveCount(1);
  await expect(page.getByTestId('component-J5')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await page.keyboard.down('Shift');
  await page.mouse.click(at(0, 0).x, at(0, 0).y);
  await page.keyboard.up('Shift');
  await expect(wires(page)).toHaveCount(4);
  await expect(page.locator('[data-crossing]')).toHaveCount(0);
  await expect(page.getByTestId('reading-connections')).toHaveText('4 根');

  await page.getByTestId('junction-dissolve').click();
  await expect(wires(page)).toHaveCount(2);
  await expect(page.locator('[data-crossing]')).toHaveCount(1);
  await page.getByTestId('undo').click();
  await expect(wires(page)).toHaveCount(4);
  await page.getByTestId('snap-wire').click();
});

test('drags a loose end onto a terminal, moves a selected wire and tidies its route', async ({ page }) => {
  await emptyBench(page);
  await drop(page, 'resistor', 200, -100);
  const R = await componentId(page, 'R1');
  const at = await screen(page);
  await page.keyboard.press('w');
  await page.mouse.click(at(-200, -100).x, at(-200, -100).y);
  await page.mouse.click(at(0, -100).x, at(0, -100).y);
  await page.mouse.click(at(0, -100).x, at(0, -100).y, { button: 'right' });
  await page.keyboard.press('v');
  await expect(dangling(page)).toHaveCount(2);

  // drag the loose end at (0,-100) onto R1 a (grabbing the node just beside its dot)
  const ra = await terminalCenter(page, `${R}:a`);
  const grab = at(0, -100);
  await page.mouse.move(grab.x + 14, grab.y + 10);
  await page.mouse.down();
  await page.mouse.move(ra.x + 4, ra.y + 4, { steps: 10 });
  await expect(page.getByTestId('snap-target')).toBeVisible();
  await page.mouse.up();
  await expect(dangling(page)).toHaveCount(1);
  await page.getByTestId('undo').click();
  await expect(dangling(page)).toHaveCount(2);
  await page.getByTestId('redo').click();
  await expect(dangling(page)).toHaveCount(1);

  // select the wire, drag its body down: the loose end follows, the terminal end gets a vertical leg
  const mid = at(-100, -100);
  await page.mouse.click(mid.x, mid.y);
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x, mid.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('[data-bend]')).toHaveCount(1);
  await expect(page.locator('[data-dangling]')).toHaveCount(1);
  await page.getByTestId('wire-straighten').click();
  await expect(page.locator('[data-bend]')).toHaveCount(0);
  await page.getByTestId('wire-orthogonalize').click();
  await expect(page.locator('[data-bend]')).toHaveCount(1);
  await page.getByTestId('undo').click();
  await page.getByTestId('undo').click();
  await expect(page.locator('[data-bend]')).toHaveCount(1);
  await page.getByTestId('undo').click();
  await expect(page.locator('[data-bend]')).toHaveCount(0);
});

test('snap settings: master switch, toggles, threshold and zoom-independent range', async ({ page }) => {
  await emptyBench(page);
  await drop(page, 'resistor', 0, 0);
  const R = await componentId(page, 'R1');
  const at = await screen(page);
  await page.keyboard.press('w');

  // with snapping off a free point is not rounded to the grid…
  await page.getByTestId('snap-enabled').click();
  await page.mouse.click(at(-203, -97).x, at(-203, -97).y);
  await page.mouse.move(at(-103, -97).x, at(-103, -97).y);
  await expect(page.getByTestId('wire-preview-info')).toContainText('5.0 格');
  await expect(page.getByTestId('snap-feedback')).toHaveAttribute('data-snap', '');
  // …but a direct click on a terminal still connects
  const ra = await terminalCenter(page, `${R}:a`);
  await page.mouse.click(ra.x, ra.y);
  await page.mouse.click(ra.x, ra.y, { button: 'right' });
  await expect(wires(page)).toHaveCount(1);
  await page.getByTestId('snap-enabled').click();

  // the snap range is measured on screen: 10 px away snaps at 100 % and at 200 %
  const rb = await terminalCenter(page, `${R}:b`);
  await page.mouse.move(rb.x + 10, rb.y);
  await expect(page.getByTestId('snap-target')).toBeVisible();
  await page.mouse.move(rb.x + 40, rb.y + 40);
  await page.getByTestId('zoom-level').click();
  await page.getByRole('button', { name: '放大' }).click();
  await page.getByRole('button', { name: '放大' }).click();
  await page.getByRole('button', { name: '放大' }).click();
  const zoomed = await terminalCenter(page, `${R}:b`);
  await page.mouse.move(zoomed.x + 10, zoomed.y);
  await expect(page.getByTestId('snap-target')).toBeVisible();
  await page.mouse.move(zoomed.x + 16, zoomed.y);
  await expect(page.getByTestId('snap-target')).toBeVisible(); // still engaged (hysteresis)
  await page.mouse.move(zoomed.x + 30, zoomed.y);
  await expect(page.getByTestId('snap-target')).toHaveCount(0);

  // threshold setting widens the range
  await page.getByTestId('snap-settings-toggle').click();
  await page.getByTestId('snap-threshold').fill('30');
  await page.mouse.move(zoomed.x + 25, zoomed.y);
  await expect(page.getByTestId('snap-target')).toBeVisible();
  await page.getByTestId('snap-threshold').fill('12');
});

test('floating bars use icons with tooltips, can be dragged, remember their place and reset on double-click', async ({ page }) => {
  await page.goto('/');
  const bar = page.getByTestId('snap-toolbar');
  const angle = page.getByTestId('snap-angle');
  await expect(angle).toHaveAttribute('title', /角度吸附/);
  await expect(angle).toHaveText('');
  const before = (await bar.boundingBox())!;
  const grip = (await page.getByTestId('snap-toolbar-grip').boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + 200, grip.y + 160, { steps: 6 });
  await page.mouse.up();
  const after = (await bar.boundingBox())!;
  expect(after.x - before.x).toBeCloseTo(200 - grip.width / 2, 0);
  expect(after.y - before.y).toBeCloseTo(160 - grip.height / 2, 0);

  await page.reload();
  await expect.poll(async () => (await bar.boundingBox())!.x).toBeCloseTo(after.x, 0);
  await page.getByTestId('snap-toolbar-grip').dblclick();
  await expect.poll(async () => (await bar.boundingBox())!.x).toBeCloseTo(before.x, 0);
});
