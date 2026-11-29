import { expect, test, type Page } from '@playwright/test';
import { CircuitBuilder } from '../src/circuit/factory';

async function loadCircuit(page: Page, builder: CircuitBuilder) {
  await page.goto('/');
  await expect(page.getByTestId('component-E1')).toBeVisible();
  await page.getByTestId('import-input').setInputFiles({
    name: '接线实验.circuit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(builder.doc)),
  });
  await expect(page.getByTestId('experiment-name')).toHaveValue('导入的实验');
}

test('八种元件均可从器材库添加，并在两种视图间保留端子和参数', async ({ page }) => {
  await loadCircuit(page, new CircuitBuilder());
  const names = ['单刀双掷开关', '双刀双掷开关', '电阻箱', '发光二极管', '蜂鸣器', '示波器', '保险丝', '断路器'];
  for (const name of names) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    if (name === '双刀双掷开关') {
      const body = page.getByTestId('component-S2');
      await body.locator('[data-action="cycle:position"]').first().click();
      await expect(page.getByTestId('param-position')).toHaveValue('2');
    }
  }
  const canvas = page.getByTestId('canvas');
  for (const view of ['schematic', 'realistic']) {
    await page.getByTestId(`view-${view}`).click();
    await expect(canvas.locator('[data-component]')).toHaveCount(8);
    await expect(canvas.locator('[data-terminal]')).toHaveCount(21);
    await expect(canvas).toContainText('S2 2 档');
  }
});

test('换挡切换声光支路，示波器记录电压阶跃，静音不影响电路', async ({ page }) => {
  const builder = new CircuitBuilder();
  const battery = builder.add('battery', {}, -320, 0);
  const changeover = builder.add('spdt', {}, -100, 0);
  const box = builder.add('resistanceBox', { hundreds: 1, tens: 0 }, 160, -160);
  const led = builder.add('led', {}, 400, -180);
  const buzzer = builder.add('buzzer', {}, 160, 80);
  const scope = builder.add('oscilloscope', { secondsPerDiv: 2 }, 400, 60);
  builder.wire(battery, 'pos', changeover, 'com');
  builder.wire(changeover, '1', box, 'a', [{ x: 0, y: -20 }, { x: 0, y: -160 }]);
  builder.wire(box, 'b', led, 'anode');
  builder.wire(changeover, '2', buzzer, 'p', [{ x: 0, y: 20 }, { x: 0, y: 100 }]);
  builder.wire(led, 'cathode', battery, 'neg', [{ x: 480, y: -160 }, { x: 480, y: -280 }, { x: -420, y: -280 }, { x: -420, y: 0 }]);
  builder.wire(buzzer, 'n', battery, 'neg', [{ x: 200, y: 200 }, { x: -420, y: 200 }, { x: -420, y: 0 }]);
  builder.wire(buzzer, 'p', scope, 'ch1', [{ x: 120, y: 160 }, { x: 340, y: 160 }]);
  builder.wire(buzzer, 'n', scope, 'com', [{ x: 260, y: 100 }, { x: 260, y: -40 }, { x: 520, y: -40 }, { x: 520, y: 100 }]);
  await loadCircuit(page, builder);

  const light = page.getByTestId('component-LED1');
  const sounder = page.getByTestId('component-BZ1');
  const display = page.getByTestId('component-OSC1');
  await expect(light.locator('[data-lit]')).toHaveAttribute('data-lit', 'true');
  await expect(sounder.locator('[data-sounding]')).toHaveAttribute('data-sounding', 'false');
  await expect(display).toContainText('0 V');
  await page.getByTestId('component-RB1').locator('[data-action="cycle:ones"]').click();
  await expect(page.getByTestId('param-ones')).toHaveValue('1');
  await expect(page.getByTestId('reading-R')).toHaveText('101 Ω');
  await page.getByTestId('toggle-buzzer-sound').click();
  await expect(page.getByTestId('toggle-buzzer-sound')).toHaveAttribute('aria-pressed', 'false');

  await page.getByTestId('component-S1').locator('[data-action="cycle:position"]').click();
  await expect(light.locator('[data-lit]')).toHaveAttribute('data-lit', 'false');
  await expect(sounder.locator('[data-sounding]')).toHaveAttribute('data-sounding', 'true');
  await expect(display).toContainText('3.00 V');
  await expect(display.getByTestId('scope-trace')).toHaveAttribute('d', /H[^V]+V/);
  await display.locator('[data-action="cycle:voltsPerDiv"]').click();
  await expect(page.getByTestId('param-voltsPerDiv')).toHaveValue('5');
  await expect(page.getByTestId('reading-value')).toHaveText('3.00 V');
  await expect(page.getByTestId('range-ch1')).toHaveCount(0);
  await page.getByTestId('view-schematic').click();
  await expect(display.getByTestId('scope-trace')).toHaveAttribute('d', /H[^V]+V/);
  await page.getByTestId('param-voltsPerDiv').selectOption('0.5');
  await expect(display).toContainText('超出屏幕');
  await expect(page.getByTestId('reading-value')).toHaveText('3.00 V');
  await expect(page.getByTestId('canvas').locator('[data-wire]')).toHaveCount(builder.doc.wires.length);
});

for (const device of [
  { type: 'fuse', label: 'FU1', trip: '已熔断', restore: '更换保险丝' },
  { type: 'circuitBreaker', label: 'QF1', trip: '跳闸', restore: '复位断路器' },
]) {
  test(`${device.restore}：过载时保持断开，排除过载后恢复导通`, async ({ page }) => {
    const builder = new CircuitBuilder();
    const battery = builder.add('battery', {}, -220, -60);
    const protection = builder.add(device.type, { ratedCurrent: 0.2 }, 0, -60);
    const load = builder.add('resistor', {}, 200, -60);
    builder.wire(battery, 'pos', protection, 'a');
    builder.wire(protection, 'b', load, 'a');
    builder.wire(load, 'b', battery, 'neg', [{ x: 280, y: -60 }, { x: 280, y: 80 }, { x: -320, y: 80 }, { x: -320, y: -60 }]);
    await loadCircuit(page, builder);
    const banner = page.getByTestId('fault-banner');
    await expect(banner).toContainText(device.trip);
    await banner.getByRole('button').click();
    await expect(page.getByTestId('reading-I')).toHaveText('0 A');
    await expect(page.getByTestId('repair')).toHaveText(device.restore);
    await page.getByTestId('param-ratedCurrent').fill('1');
    await page.getByTestId('param-ratedCurrent').press('Enter');
    await expect(banner).toContainText(device.trip);
    const body = page.getByTestId(`component-${device.label}`);
    if (device.type === 'circuitBreaker') await body.locator('[data-action="reset-breaker"]').click();
    else await page.getByTestId('repair').click();
    await expect(banner).toHaveCount(0);
    await expect(page.getByTestId('reading-I')).toHaveText('0.300 A');
    if (device.type === 'circuitBreaker') {
      await body.locator('[data-action="toggle"]').click();
      await expect(page.getByTestId('reading-I')).toHaveText('0 A');
      await expect(page.getByTestId('repair')).toHaveCount(0);
      await page.getByTestId('param-closed-true').click();
      await expect(page.getByTestId('reading-I')).toHaveText('0.300 A');
    }
  });
}
