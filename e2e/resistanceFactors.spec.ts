import { expect, test } from '@playwright/test';

test('从示例菜单完成电阻丝的三组单变量对照实验', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('component-E1')).toBeVisible();
  await page.getByTestId('menu-book').click();
  await page.getByRole('button', { name: /探究电阻的影响因素/ }).click();
  await expect(page.getByTestId('experiment-name')).toHaveValue('探究电阻的影响因素');
  const canvas = page.getByTestId('canvas');
  await expect(canvas.locator('[data-component]')).toHaveCount(4);
  await expect(canvas.locator('[data-wire]')).toHaveCount(4);

  const panel = page.getByTestId('properties');
  const guideTitle = panel.locator('summary', { hasText: '实验操作说明' });
  const steps = panel.locator('details ol');
  await expect(steps).toBeVisible();
  for (const factor of ['材料', '长度', '横截面积']) await expect(steps).toContainText(factor);
  await guideTitle.press('Space');
  await expect(steps).toBeHidden();
  await guideTitle.press('Enter');
  await expect(steps).toBeVisible();

  const resistanceWire = page.getByTestId('component-RW1');
  const ammeter = page.getByTestId('component-A1');
  const switchBlade = page.getByTestId('component-S1').locator('[data-action="toggle"]');
  const expectMeasurements = async (resistance: string, current: string) => {
    await resistanceWire.click();
    await expect(panel.getByTestId('reading-R')).toHaveText(resistance);
    await expect(panel.getByTestId('reading-I')).toHaveText(current);
    await ammeter.click();
    await expect(panel.getByTestId('reading-value')).toHaveText(current);
  };
  await expectMeasurements('10.0 Ω', '0 A');
  await switchBlade.click();
  await expectMeasurements('10.0 Ω', '0.0500 A');

  for (const [material, length, area, resistance, current] of [
    ['copper', '1', '0.1', '0.172 Ω', '2.89 A'],
    ['nichrome', '2', '0.1', '20.0 Ω', '0.0250 A'],
    ['nichrome', '1', '0.2', '5.00 Ω', '0.100 A'],
  ]) {
    await switchBlade.click();
    await resistanceWire.click();
    await panel.getByTestId('param-material').selectOption(material);
    for (const [field, value] of [['length', length], ['area', area]]) {
      const input = panel.getByTestId(`param-${field}`);
      await input.fill(value);
      await input.press('Enter');
    }
    await switchBlade.click();
    await expectMeasurements(resistance, current);
    await expect(page.getByTestId('fault-banner')).toHaveCount(0);
  }

  await page.getByTestId('experiment-name').fill('我的电阻对照实验');
  await page.getByTestId('save').click();
  await expect(page.getByTestId('toast').filter({ hasText: '已保存' })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('experiment-name')).toHaveValue('我的电阻对照实验');
  await expect(steps).toBeVisible();
  await page.getByTestId('menu-book').click();
  await page.getByTestId('template-series').click();
  await expect(guideTitle).toHaveCount(0);
});
