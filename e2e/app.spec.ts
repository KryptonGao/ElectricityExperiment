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

async function connect(page: Page, a: string, b: string) {
  await page.locator(`[data-terminal="${a}"] circle`).last().click();
  await page.locator(`[data-terminal="${b}"] circle`).last().click();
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
