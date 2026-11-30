import { expect, test, type Page } from '@playwright/test';

/** Starts from an empty bench (accepting the "discard changes?" prompt). */
async function emptyBench(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('status-bar')).toContainText('MNA 求解正常');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '新建' }).click();
  await expect(page.getByText('实验台是空的')).toBeVisible();
}

/** Drops a component from the library at a world position (world origin = canvas centre after "新建"). */
async function drop(page: Page, type: string, wx: number, wy: number) {
  const canvas = page.getByTestId('canvas');
  const box = (await canvas.boundingBox())!;
  await page.getByTestId(`library-${type}`).dragTo(canvas, { targetPosition: { x: box.width / 2 + wx, y: box.height / 2 + wy } });
}

async function componentId(page: Page, label: string) {
  return (await page.getByTestId(`component-${label}`).getAttribute('data-component'))!;
}

function terminal(page: Page, key: string) {
  return page.getByTestId(`terminal-${key}`).locator('circle').last();
}

async function connect(page: Page, from: string, to: string) {
  await terminal(page, from).click();
  await terminal(page, to).click();
}

test('loads the default series experiment with correct readings', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('status-bar')).toContainText('MNA 求解正常');
  // Two 2.5 V / 0.75 W lamps (8.33 Ω each) in series on 3 V → 0.18 A
  await page.getByTestId('component-A1').click();
  await expect(page.getByTestId('reading-value')).toHaveText('0.180 A');

  // U / I tags on the canvas: each lamp gets half of 3 V
  await expect(page.getByTestId('probe-L1-U')).toHaveText('1.50 V');
  await expect(page.getByTestId('probe-L1-I')).toHaveText('0.180 A');
  await expect(page.getByTestId('probe-E1-U')).toHaveText('3.00 V');
  await expect(page.getByTestId('probe-A1')).toHaveCount(0);
  await page.getByTestId('toggle-probes').click();
  await expect(page.getByTestId('probe-L1')).toHaveCount(0);

  // overview table lists the same values
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('probe-table')).toContainText('L2');
});

test('build a circuit from scratch, read meters, undo/redo and short circuit', async ({ page }) => {
  await emptyBench(page);
  await drop(page, 'battery', -200, -100);
  await drop(page, 'resistor', 100, -100);
  await drop(page, 'ammeter', 0, 140);
  await expect(page.locator('[data-component]')).toHaveCount(3);

  const E = await componentId(page, 'E1');
  const R = await componentId(page, 'R1');
  const A = await componentId(page, 'A1');

  await connect(page, `${E}:pos`, `${R}:a`);
  await connect(page, `${R}:b`, `${A}:0.6`);
  await connect(page, `${A}:neg`, `${E}:neg`);
  await expect(page.locator('[data-wire]')).toHaveCount(3);

  // 3 V / 10 Ω = 0.3 A
  await page.getByTestId('component-A1').click();
  await expect(page.getByTestId('reading-value')).toHaveText('0.300 A');

  // change the resistor to 5 Ω → 0.6 A
  await page.getByTestId('component-R1').click();
  await page.getByTestId('param-resistance').fill('5');
  await page.getByTestId('param-resistance').press('Enter');
  await page.getByTestId('component-A1').click();
  await expect(page.getByTestId('reading-value')).toHaveText('0.600 A');

  // switch to the 3 A range from the property panel
  await page.getByTestId('range-3').click();
  await expect(page.getByTestId('reading-value')).toHaveText('0.600 A');
  expect(await page.locator(`[data-terminal="${A}:3"]`).count()).toBe(1);

  // undo the range switch and the resistance change
  await page.getByTestId('undo').click();
  await page.getByTestId('undo').click();
  await page.getByTestId('component-A1').click();
  await expect(page.getByTestId('reading-value')).toHaveText('0.300 A');
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('reading-value')).toHaveText('0.600 A');

  // short the battery with a wire → danger banner
  await page.keyboard.press('Escape');
  await connect(page, `${E}:pos`, `${E}:neg`);
  await expect(page.getByTestId('fault-banner')).toContainText('短路');
  await page.keyboard.press('Delete'); // the new wire is selected
  await expect(page.getByTestId('fault-banner')).toHaveCount(0);
});

test('finishes a wire on an existing wire to make a conducting branch', async ({ page }) => {
  await emptyBench(page);
  await drop(page, 'battery', -260, -140);
  await drop(page, 'resistor', 200, -140);
  await drop(page, 'resistor', 200, 100);
  const source = await componentId(page, 'E1');
  const load = await componentId(page, 'R1');
  const branchLoad = await componentId(page, 'R2');
  const canvas = (await page.getByTestId('canvas').boundingBox())!;
  const center = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
  const wires = page.locator('[data-wire]');
  const junction = page.getByTestId('component-J1');

  await connect(page, `${source}:pos`, `${load}:a`);
  await terminal(page, `${load}:b`).click();
  await page.mouse.click(center.x + 260, center.y - 240);
  await page.mouse.click(center.x - 340, center.y - 240);
  await terminal(page, `${source}:neg`).click();
  await expect(wires).toHaveCount(2);

  await page.mouse.dblclick(center.x, center.y - 140);
  await expect(page.locator('[data-bend]')).toHaveCount(1);
  await expect(junction).toHaveCount(0);

  await terminal(page, `${branchLoad}:a`).click();
  await page.mouse.move(center.x + 3, center.y - 130);
  await expect(page.getByTestId('junction-preview')).toHaveAttribute('cy', '-140');
  await expect(junction).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('junction-preview')).toHaveCount(0);
  await expect(wires).toHaveCount(2);

  await terminal(page, `${branchLoad}:a`).click();
  await page.mouse.click(center.x + 3, center.y - 130);
  // the branch point snaps onto the wire and, along it, onto the grid
  await expect(junction).toHaveAttribute('transform', /translate\(0,-140\)/);
  await expect(wires).toHaveCount(4);
  await page.getByTestId('undo').click();
  await expect(junction).toHaveCount(0);
  await expect(wires).toHaveCount(2);
  await page.getByTestId('redo').click();
  await expect(junction).toBeVisible();
  await expect(wires).toHaveCount(4);

  await connect(page, `${branchLoad}:b`, `${source}:neg`);
  await page.getByTestId('view-schematic').click();
  await expect(page.getByTestId('probe-R1-I')).toHaveText('0.300 A');
  await expect(page.getByTestId('probe-R2-I')).toHaveText('0.300 A');
  await page.mouse.click(center.x + 3, center.y - 156);
  await expect(page.getByTestId('reading-connections')).toHaveText('3 根');

  await page.mouse.click(center.x + 72, center.y - 20);
  await page.keyboard.press('Delete');
  await expect(junction).toHaveCount(0);
  await expect(wires).toHaveCount(3);
  await expect(page.getByTestId('probe-R1-I')).toHaveText('0.300 A');
  await expect(page.getByTestId('probe-R2-I')).toHaveText('0 A');
  await page.getByTestId('undo').click();
  await expect(junction).toBeVisible();
  await expect(wires).toHaveCount(5);
});

test('places a junction from the library or inserts it by dropping onto a wire', async ({ page }) => {
  await emptyBench(page);
  await page.getByTestId('view-schematic').click();
  await drop(page, 'battery', -240, -120);
  await drop(page, 'resistor', 200, -120);
  const source = await componentId(page, 'E1');
  const load = await componentId(page, 'R1');
  await connect(page, `${source}:pos`, `${load}:a`);
  const wires = page.locator('[data-wire]');

  await drop(page, 'junction', 0, -120);
  await expect(page.getByTestId('component-J1')).toBeVisible();
  await expect(page.getByTestId('reading-connections')).toHaveText('2 根');
  await expect(wires).toHaveCount(2);

  await page.getByTestId('library-junction').click();
  const standalone = await componentId(page, 'J2');
  await expect(page.getByTestId('reading-connections')).toHaveText('0 根');
  const end = (await terminal(page, `${standalone}:node`).boundingBox())!;
  const canvas = (await page.getByTestId('canvas').boundingBox())!;
  await page.mouse.move(canvas.x + canvas.width / 2 - 80, canvas.y + canvas.height / 2 - 120);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
  await expect(wires).toHaveCount(2);
  await page.mouse.up();
  await expect(page.getByTestId('component-J3')).toBeVisible();
  await expect(wires).toHaveCount(4);
});

test('reattaches a selected wire endpoint and merges the old trunk in one undo step', async ({ page }) => {
  await emptyBench(page);
  await drop(page, 'resistor', -240, -140);
  await drop(page, 'resistor', 240, -140);
  await drop(page, 'resistor', -240, 100);
  await drop(page, 'resistor', 240, 100);
  const upperLeft = await componentId(page, 'R1');
  const upperRight = await componentId(page, 'R2');
  const lowerLeft = await componentId(page, 'R3');
  const lowerRight = await componentId(page, 'R4');
  await connect(page, `${upperLeft}:b`, `${upperRight}:a`);
  await connect(page, `${lowerLeft}:b`, `${lowerRight}:a`);
  const wireEnd = page.locator('[data-wire-end="to"]');
  await expect(wireEnd).toHaveAttribute('data-terminal', `${lowerRight}:a`);
  const end = (await terminal(page, `${lowerRight}:a`).boundingBox())!;
  const canvas = (await page.getByTestId('canvas').boundingBox())!;
  const center = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };
  const junction = page.getByTestId('component-J1');
  const wires = page.locator('[data-wire]');

  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
  await page.mouse.down();
  await page.mouse.move(center.x, center.y - 30, { steps: 8 });
  await page.mouse.up();
  await expect(wires).toHaveCount(2);
  await expect(wireEnd).toHaveAttribute('data-terminal', `${lowerRight}:a`);

  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
  await page.mouse.down();
  await page.mouse.move(center.x + 25, center.y - 130, { steps: 8 });
  await expect(page.getByTestId('junction-preview')).toHaveAttribute('cy', '-140');
  await expect(junction).toHaveCount(0);
  await page.mouse.up();
  await expect(junction).toHaveAttribute('transform', /translate\(20,-140\)/);
  await expect(wires).toHaveCount(3);
  const automatic = await componentId(page, 'J1');
  await expect(wireEnd).toHaveAttribute('data-terminal', `${automatic}:node`);

  await page.getByRole('button', { name: '改接终点' }).click();
  await terminal(page, `${lowerRight}:a`).click();
  await expect(wireEnd).toHaveAttribute('data-terminal', `${lowerRight}:a`);
  await expect(junction).toHaveCount(0);
  await expect(wires).toHaveCount(2);
  await page.getByTestId('undo').click();
  await expect(junction).toBeVisible();
  await expect(wires).toHaveCount(3);
});

test('leaves a crossing open unless joined, then accepts additional branches on the same node', async ({ page }) => {
  await emptyBench(page);
  await page.getByTestId('view-schematic').click();
  await drop(page, 'resistor', -240, 0);
  await drop(page, 'resistor', 240, 0);
  await drop(page, 'resistor', -60, -180);
  await drop(page, 'resistor', 60, 180);
  await drop(page, 'resistor', -240, 180);
  const left = await componentId(page, 'R1');
  const right = await componentId(page, 'R2');
  const top = await componentId(page, 'R3');
  const bottom = await componentId(page, 'R4');
  const extra = await componentId(page, 'R5');
  await connect(page, `${left}:b`, `${right}:a`);
  await connect(page, `${top}:b`, `${bottom}:a`);
  const wires = page.locator('[data-wire]');
  const junction = page.getByTestId('component-J1');
  const canvas = (await page.getByTestId('canvas').boundingBox())!;
  const center = { x: canvas.x + canvas.width / 2, y: canvas.y + canvas.height / 2 };

  await page.mouse.click(center.x, center.y);
  await expect(junction).toHaveCount(0);
  await expect(wires).toHaveCount(2);
  await page.keyboard.down('Shift');
  await page.mouse.click(center.x, center.y);
  await page.keyboard.up('Shift');
  await expect(junction).toBeVisible();
  await expect(wires).toHaveCount(4);
  await expect(page.getByTestId('reading-connections')).toHaveText('4 根');

  const node = await componentId(page, 'J1');
  await connect(page, `${extra}:b`, `${node}:node`);
  await expect(wires).toHaveCount(5);
  await page.mouse.click(center.x + 15, center.y + 15);
  await expect(page.getByTestId('reading-connections')).toHaveText('5 根');
});

test('switch toggling, schematic view and rheostat slider drag', async ({ page }) => {
  await page.goto('/');
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('menu-book').click();
  await page.getByTestId('template-voltammetry').click();
  await page.getByTestId('fit').click();

  // switch is open → no current
  await page.getByTestId('component-A1').click();
  await expect(page.getByTestId('reading-value')).toHaveText('0 A');

  // close the knife switch by clicking its blade
  await page.getByTestId('component-S1').locator('[data-action="toggle"]').click();
  await page.getByTestId('component-A1').click();
  // 3 V across 10 Ω + 20 Ω (slider at max) = 0.1 A
  await expect(page.getByTestId('reading-value')).toHaveText('0.100 A');

  // drag the slider all the way to the B end → only 10 Ω
  const slider = page.getByTestId('component-RP1').locator('[data-action="slider"]');
  const sb = (await slider.boundingBox())!;
  const rp = (await page.getByTestId('component-RP1').boundingBox())!;
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(rp.x + rp.width - 5, sb.y + sb.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.getByTestId('component-A1').click();
  await expect(page.getByTestId('reading-value')).toHaveText('0.300 A');
  await page.getByTestId('component-V1').click();
  await expect(page.getByTestId('reading-value')).toHaveText('3.00 V');

  // schematic view keeps the same simulation
  await page.getByTestId('view-schematic').click();
  await expect(page.getByTestId('status-bar')).toContainText('电路图视图');
  await expect(page.getByTestId('reading-value')).toHaveText('3.00 V');
});

test('save to the archive and reopen after reload', async ({ page }) => {
  await page.goto('/');
  const name = `存档测试 ${Date.now()}`;
  await page.getByTestId('experiment-name').fill(name);
  await page.getByTestId('save').click();
  await expect(page.getByTestId('toast').first()).toContainText('已保存');

  await page.reload();
  // autosave restored the session name
  await expect(page.getByTestId('experiment-name')).toHaveValue(name);
  await page.getByTestId('open-archive').click();
  await expect(page.getByTestId('archive-dialog')).toContainText(name);
});

test('export and import an experiment file', async ({ page }) => {
  await page.goto('/');
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export').click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(download.suggestedFilename()).toMatch(/\.circuit\.json$/);

  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: '新建' }).click();
  await expect(page.locator('[data-component]')).toHaveCount(0);
  page.once('dialog', (d) => d.accept());
  await page.getByTestId('import-input').setInputFiles(path);
  await expect(page.locator('[data-component]')).toHaveCount(5);
  await page.getByTestId('component-A1').click();
  await expect(page.getByTestId('reading-value')).toHaveText('0.180 A');
});
