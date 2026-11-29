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

test('新器材按类别添加，实验电阻丝可逐项改变材料、长度和横截面积', async ({ page }) => {
  await loadCircuit(page, new CircuitBuilder());
  for (const [group, devices] of [
    ['用电器', ['直流电动机', '电热丝', '电磁铁', '电铃']],
    ['电阻', ['实验电阻丝']],
  ] as const) {
    const section = page.locator('section').filter({ has: page.getByRole('heading', { name: group, exact: true }) });
    for (const name of devices) {
      await section.getByRole('button', { name, exact: true }).click();
      await expect(page.getByTestId('properties').getByRole('heading', { name, exact: true })).toBeVisible();
    }
  }
  const resistance = page.getByTestId('reading-R');
  await expect(page.getByTestId('param-material')).toHaveValue('nichrome');
  await expect(page.getByTestId('param-length')).toHaveValue('1');
  await expect(resistance).toHaveText('2.00 Ω');
  await page.getByTestId('param-length').fill('2');
  await page.getByTestId('param-length').press('Enter');
  await expect(resistance).toHaveText('4.00 Ω');
  await page.getByTestId('param-area').fill('1');
  await page.getByTestId('param-area').press('Enter');
  await expect(resistance).toHaveText('2.00 Ω');
  await page.getByTestId('param-material').selectOption({ label: '铜' });
  for (const view of ['schematic', 'realistic']) {
    await page.getByTestId(`view-${view}`).click();
    await expect(page.getByTestId('canvas').locator('[data-component]')).toHaveCount(5);
    await expect(page.getByTestId('canvas').locator('[data-terminal]')).toHaveCount(10);
    await expect(resistance).toHaveText('0.0344 Ω');
  }
});

test('调整电动机负载和电磁铁铁芯、通断电铃，在两种视图保留反馈', async ({ page }) => {
  const builder = new CircuitBuilder();
  const supply = builder.add('powerSupply', { voltage: 3 }, -240, 0);
  for (const [type, row] of [['motor', -160], ['electromagnet', 0], ['bell', 160]] as const) {
    const device = builder.add(type, {}, 140, row);
    builder.wire(supply, 'pos', device, 'a', [{ x: -60, y: 40 }, { x: -60, y: row }]);
    builder.wire(device, 'b', supply, 'neg', [{ x: 320, y: row }, { x: 320, y: 260 }, { x: -340, y: 260 }, { x: -340, y: 40 }]);
  }
  await loadCircuit(page, builder);
  const motor = page.getByTestId('component-M1');
  const magnet = page.getByTestId('component-EM1');
  const bell = page.getByTestId('component-BL1');
  await motor.click();
  await expect(page.getByTestId('reading-direction')).toHaveText('正转');
  const rpm = page.getByTestId('reading-rpm');
  const ratedRpm = parseFloat(await rpm.innerText());
  await page.getByTestId('param-load').fill('80');
  await page.getByTestId('param-load').press('Enter');
  expect(parseFloat(await rpm.innerText())).toBeLessThan(ratedRpm);
  await magnet.click();
  await expect(page.getByTestId('reading-polarity')).toHaveText('A：N，B：S');
  const strength = page.getByTestId('reading-strength');
  const iron = parseFloat(await strength.innerText());
  await page.getByTestId('param-turns').fill('199.9');
  await page.getByTestId('param-turns').press('Enter');
  await expect(page.getByTestId('param-turns')).toHaveValue('200');
  expect(parseFloat(await strength.innerText())).toBeCloseTo(iron * 2);
  await page.getByTestId('param-ironCore-false').click();
  expect(parseFloat(await strength.innerText())).toBeLessThan(iron);
  await page.getByTestId('toggle-buzzer-sound').click();
  await expect(page.getByTestId('toggle-buzzer-sound')).toHaveAttribute('aria-pressed', 'false');
  for (const view of ['schematic', 'realistic']) {
    await page.getByTestId(`view-${view}`).click();
    await expect(motor.locator('[data-running]')).toHaveAttribute('data-running', 'true');
    await expect(magnet.locator('[data-energized]')).toHaveAttribute('data-energized', 'true');
    await expect(bell.locator('[data-ringing]')).toHaveAttribute('data-ringing', 'true');
  }
  await page.getByTestId('component-U1').click();
  await page.getByTestId('param-on-false').click();
  await expect(motor.locator('[data-running]')).toHaveAttribute('data-running', 'false');
  await expect(magnet.locator('[data-energized]')).toHaveAttribute('data-energized', 'false');
  await expect(bell.locator('[data-ringing]')).toHaveAttribute('data-ringing', 'false');
});

test('电热丝按通电时间累计热量，未选中时也计量，断电保留且可清零', async ({ page }) => {
  await page.clock.install();
  const builder = new CircuitBuilder();
  const supply = builder.add('powerSupply', { voltage: 3, on: false }, -180, 0);
  const heater = builder.add('heater', {}, 140, 0);
  builder.wire(supply, 'pos', heater, 'a');
  builder.wire(heater, 'b', supply, 'neg', [{ x: 260, y: 0 }, { x: 260, y: 140 }, { x: -220, y: 140 }]);
  await loadCircuit(page, builder);
  const sourceBody = page.getByTestId('component-U1');
  const heaterBody = page.getByTestId('component-EH1');
  const heat = page.getByTestId('reading-Q');
  await heaterBody.click();
  await expect(heat).toHaveText('0 J');
  await sourceBody.click();
  await page.getByTestId('param-on-true').click();
  await heaterBody.click();
  await expect(page.getByTestId('reading-P')).toHaveText('0.900 W');
  await expect(heaterBody.locator('[data-heating]')).toHaveAttribute('data-heating', 'true');
  await sourceBody.click();
  await page.clock.fastForward(5000);
  await page.getByTestId('param-on-false').click();
  await heaterBody.click();
  await expect(page.getByTestId('reading-P')).toHaveText('0 W');
  const total = await heat.innerText();
  expect(parseFloat(total)).toBeGreaterThan(4.49);
  await page.clock.fastForward(5000);
  await page.getByTestId('view-schematic').click();
  await expect(heat).toHaveText(total);
  await page.getByRole('button', { name: '将累计热量清零' }).click();
  await expect(heat).toHaveText('0 J');

  await sourceBody.click();
  await page.getByTestId('param-on-true').click();
  await heaterBody.click();
  await page.clock.fastForward(2000);
  await expect(heat).not.toHaveText('0 J');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('import-input').setInputFiles({
    name: '重新开始.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(builder.doc)),
  });
  await expect(page.getByRole('heading', { name: '电路概览' })).toBeVisible();
  await heaterBody.click();
  await expect(heat).toHaveText('0 J');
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
