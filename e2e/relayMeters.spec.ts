import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { CircuitBuilder } from '../src/circuit/factory';
import { parseExperimentFile } from '../src/circuit/serialize';

async function loadCircuit(page: Page, builder: CircuitBuilder) {
  await page.goto('/');
  await expect(page.getByTestId('component-E1')).toBeVisible();
  await page.getByTestId('import-input').setInputFiles({
    name: '仪表实验.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(builder.doc)),
  });
  await expect(page.getByTestId('experiment-name')).toHaveValue('导入的实验');
}

test('从对应分组添加四件器材，默认档位、读数与端子在两种视图一致', async ({ page }) => {
  await loadCircuit(page, new CircuitBuilder());
  const library = page.locator('aside').filter({ has: page.getByRole('heading', { name: '实验器材' }) });
  const controls = library.locator('section').filter({ hasText: '控制与调节' });
  const meters = library.locator('section').filter({ hasText: '测量仪表' });
  const value = page.getByTestId('reading-value');
  await controls.getByRole('button', { name: '继电器', exact: true }).click();
  await expect(page.getByTestId('reading-contact')).toHaveText('COM–NC');
  await meters.getByRole('button', { name: '电能表', exact: true }).click();
  await expect(value).toHaveText('0 kWh');
  await meters.getByRole('button', { name: '功率表', exact: true }).click();
  await expect(value).toHaveText('0 W');
  await meters.getByRole('button', { name: '多用电表', exact: true }).click();
  const mode = page.getByTestId('param-mode');
  await expect(mode.locator('option:checked')).toHaveText('直流电压档');
  for (const view of ['schematic', 'realistic']) {
    await page.getByTestId(`view-${view}`).click();
    await expect(page.getByTestId('canvas').locator('[data-terminal]')).toHaveCount(15);
    await expect(page.getByTestId('component-Wh1')).toContainText('0 kWh');
    await expect(page.getByTestId('component-W1')).toContainText('0 W');
  }
  await page.getByTestId('component-DMM1').locator('[data-action="cycle:mode"]').click();
  await expect(mode.locator('option:checked')).toHaveText('直流电流档');
});

test('线圈切换负载；多用电表从并联测压换到断电测阻、通断', async ({ page }) => {
  const builder = new CircuitBuilder();
  const supply = builder.add('powerSupply', { voltage: 5, on: false }, -240, -120);
  const relay = builder.add('relay', {}, 0, -120);
  const load = builder.add('resistor', { resistance: 10 }, 200, 100);
  const multimeter = builder.add('multimeter', {}, -60, 160);
  builder.wire(supply, 'pos', relay, 'coilA', [{ x: -180, y: -80 }, { x: -180, y: -160 }]);
  builder.wire(supply, 'neg', relay, 'coilB', [{ x: -280, y: -40 }, { x: -100, y: -40 }]);
  builder.wire(supply, 'pos', relay, 'com', [{ x: -200, y: -220 }, { x: 120, y: -220 }, { x: 120, y: -120 }]);
  builder.wire(relay, 'no', load, 'a', [{ x: 140, y: -80 }]);
  builder.wire(load, 'b', supply, 'neg', [{ x: 300, y: 100 }, { x: 300, y: 300 }, { x: -360, y: 300 }, { x: -360, y: -80 }]);
  builder.wire(load, 'a', multimeter, 'pos', [{ x: 120, y: 100 }, { x: 120, y: 220 }]);
  builder.wire(multimeter, 'com', load, 'b', [{ x: -100, y: 260 }, { x: 280, y: 260 }, { x: 280, y: 100 }]);
  await loadCircuit(page, builder);
  const source = page.getByTestId('component-U1');
  const contact = page.getByTestId('component-K1');
  const meter = page.getByTestId('component-DMM1');
  const meterFace = () => meter.click({ position: { x: 25, y: 26 } });
  await expect(contact).toContainText('COM → NC');
  await source.click();
  await page.getByTestId('param-on-true').click();
  await expect(contact).toContainText('COM → NO');
  await meterFace();
  await expect(page.getByTestId('reading-value')).toHaveText('5.00 V');
  await page.getByTestId('param-mode').selectOption('resistance');
  await expect(page.getByTestId('reading-value')).toHaveText('带电');
  await source.click();
  await page.getByTestId('param-on-false').click();
  await page.getByTestId('view-schematic').click();
  await expect(contact).toContainText('COM → NC');
  await meterFace();
  await expect(page.getByTestId('reading-value')).toHaveText('10.0 Ω');
  await page.getByTestId('param-mode').selectOption('continuity');
  await expect(page.getByTestId('reading-value')).toHaveText('导通');
});

test('电能表根据负载功率随时间计量；断电、切换视图及重新导入保留表底', async ({ page }) => {
  await page.clock.install();
  const builder = new CircuitBuilder();
  const source = builder.add('powerSupply', { voltage: 10, on: false }, -260, -120);
  const load = builder.add('resistor', { resistance: 10 }, 240, -120);
  const energy = builder.add('energyMeter', {}, -160, 100);
  const watt = builder.add('wattmeter', {}, 120, 100);
  builder.wire(source, 'pos', energy, 'iPlus', [{ x: -240, y: -80 }]);
  builder.wire(energy, 'iMinus', watt, 'iPlus');
  builder.wire(watt, 'iMinus', load, 'a', [{ x: 200, y: -60 }, { x: 180, y: -60 }]);
  builder.wire(load, 'b', source, 'neg', [{ x: 340, y: -120 }, { x: 340, y: -220 }, { x: -340, y: -220 }, { x: -340, y: -80 }]);
  for (const meter of [energy, watt]) {
    builder.wire(load, 'a', meter, 'vPlus', [{ x: 0, y: -120 }, { x: 0, y: 180 }]);
    builder.wire(load, 'b', meter, 'vMinus', [{ x: 320, y: -120 }, { x: 320, y: 200 }]);
  }
  await loadCircuit(page, builder);
  const energyBody = page.getByTestId('component-Wh1');
  const wattBody = page.getByTestId('component-W1');
  const sourceBody = page.getByTestId('component-U1');
  const primary = page.getByTestId('reading-value');
  await expect(energyBody).toContainText('0 kWh');
  await sourceBody.click();
  await page.getByTestId('param-on-true').click();
  await wattBody.click();
  await expect(primary).toHaveText('10.0 W');
  await page.clock.fastForward(3_600_000);
  await sourceBody.click();
  await page.getByTestId('param-on-false').click();
  await energyBody.click();
  const total = await primary.innerText();
  expect(parseFloat(total)).toBeCloseTo(0.01, 5);
  await page.clock.fastForward(3_600_000);
  await page.getByTestId('view-schematic').click();
  await expect(primary).toHaveText(total);
  await expect(energyBody).toContainText(total);
  await expect(wattBody).toContainText('0 W');

  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export').click();
  const path = await (await downloadPromise).path();
  const file = await readFile(path!);
  const saved = parseExperimentFile(file.toString()).doc.components.find((comp) => comp.id === energy)!;
  expect(saved.params.energyKWh).toBeCloseTo(parseFloat(total), 9);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('import-input').setInputFiles({ name: '读数.json', mimeType: 'application/json', buffer: file });
  await expect(page.getByRole('heading', { name: '电路概览' })).toBeVisible();
  await energyBody.click();
  await expect(primary).toHaveText(total);
});
