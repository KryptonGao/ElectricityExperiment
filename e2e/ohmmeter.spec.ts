import { expect, test, type Page } from '@playwright/test';
import { CircuitBuilder } from '../src/circuit/factory';

async function loadCircuit(page: Page, builder: CircuitBuilder) {
  await page.goto('/');
  await expect(page.getByTestId('component-E1')).toBeVisible();
  await page.getByTestId('import-input').setInputFiles({
    name: '欧姆表实验.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(builder.doc)),
  });
  await expect(page.getByTestId('experiment-name')).toHaveValue('导入的实验');
}

test('器材库中的欧姆表支持两种预览和四个可编辑量程', async ({ page }) => {
  await loadCircuit(page, new CircuitBuilder());
  const meters = page.locator('section').filter({ has: page.getByRole('heading', { name: '测量仪表', exact: true }) });
  const libraryMeter = meters.getByRole('button', { name: '欧姆表', exact: true });
  const preview = libraryMeter.locator('svg');
  await expect(preview.getByText('0–200 Ω', { exact: true })).toBeVisible();
  await libraryMeter.click();

  const meter = page.getByTestId('component-OHM1');
  const range = page.getByTestId('param-range');
  const value = page.getByTestId('reading-value');
  await expect(range).toHaveValue('200');
  await expect(range.locator('option')).toHaveCount(4);
  await expect(value).toHaveText('OL');
  await expect(meter.getByText('开路', { exact: true })).toBeVisible();
  await expect(meter.getByText('0–200 Ω', { exact: true })).toBeVisible();
  await expect(meter.locator('[data-action="cycle:range"]')).toBeVisible();

  await page.getByTestId('view-schematic').click();
  await expect(preview.getByText('Ω', { exact: true })).toBeVisible();
  await expect(meter.getByText('Ω', { exact: true })).toBeVisible();
  await expect(meter.locator('[data-action="cycle:range"]')).toHaveCount(0);
  await expect(meter.getByText('开路', { exact: true })).toBeVisible();
  await range.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(range).not.toBeFocused();
  await page.keyboard.press('Tab');
  await expect(range).toBeFocused();
  for (const [option, label] of [['2000', '2 kΩ'], ['20000', '20 kΩ'], ['200', '200 Ω'], ['200000', '200 kΩ']] as const) {
    await range.selectOption(option);
    await expect(range).toHaveValue(option);
    await expect(meter.getByText(`0–${label}`, { exact: true })).toBeVisible();
  }
  await expect(value).toHaveText('OL');

  await page.getByTestId('view-realistic').click();
  await expect(meter.getByText('0–200 kΩ', { exact: true })).toBeVisible();
  await expect(range).toHaveValue('200000');
  await meter.locator('[data-action="cycle:range"]').click();
  await expect(range).toHaveValue('200');
  await expect(meter.getByText('0–200 Ω', { exact: true })).toBeVisible();
});

test('测量独立的 1 kΩ 电阻，面板换档消除超量程且切换视图保留读数', async ({ page }) => {
  const builder = new CircuitBuilder();
  const ohmmeter = builder.add('ohmmeter', {}, 0, -120);
  const resistor = builder.add('resistor', { resistance: 1000 }, 0, 80);
  builder.wire(ohmmeter, 'com', resistor, 'a');
  builder.wire(ohmmeter, 'pos', resistor, 'b');
  await loadCircuit(page, builder);

  const meter = page.getByTestId('component-OHM1');
  const range = page.getByTestId('param-range');
  const value = page.getByTestId('reading-value');
  await meter.click();
  await expect(range).toHaveValue('200');
  await expect(value).toHaveText('OL');
  await expect(meter.getByText('OL', { exact: true })).toBeVisible();
  await expect(meter.getByText('超量程', { exact: true })).toBeVisible();

  await meter.locator('[data-action="cycle:range"]').click();
  for (const view of ['schematic', 'realistic']) {
    await page.getByTestId(`view-${view}`).click();
    await expect(range).toHaveValue('2000');
    await expect(value).toHaveText('1.00 kΩ');
    await expect(meter.getByText('1.00 kΩ', { exact: true })).toBeVisible();
    await expect(meter.getByText('0–2 kΩ', { exact: true })).toBeVisible();
    for (const terminal of ['com', 'pos']) {
      await expect(page.getByTestId(`terminal-${ohmmeter}:${terminal}`)).toBeVisible();
    }
  }
});

test('测量带电端子时，两种视图均显示带电警示', async ({ page }) => {
  const builder = new CircuitBuilder();
  const ohmmeter = builder.add('ohmmeter', {}, 180, 0);
  const source = builder.add('battery', {}, -180, 0);
  builder.wire(ohmmeter, 'com', source, 'neg', [{ x: 120, y: 120 }, { x: -260, y: 120 }]);
  builder.wire(ohmmeter, 'pos', source, 'pos', [{ x: 280, y: 40 }, { x: 280, y: -100 }, { x: -100, y: -100 }]);
  await loadCircuit(page, builder);

  const meter = page.getByTestId('component-OHM1');
  await meter.click();
  for (const view of ['realistic', 'schematic']) {
    await page.getByTestId(`view-${view}`).click();
    await expect(page.getByTestId('reading-value')).toHaveText('带电');
    await expect(meter.getByText('带电', { exact: true })).toBeVisible();
    await expect(meter.getByText('禁止测量', { exact: true })).toBeVisible();
  }
});
