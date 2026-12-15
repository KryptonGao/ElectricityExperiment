import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function openLibrary(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('component-E1')).toBeVisible();
  return page.getByTestId('library');
}

test('searches names and aliases, combines scope, and restores category browsing', async ({ page }) => {
  const panel = await openLibrary(page);
  const search = panel.getByRole('searchbox', { name: '搜索器材名称或别名' });
  const source = panel.getByRole('button', { name: '电源', exact: true });

  await expect(panel).toBeVisible();
  await source.click();
  await expect(source).toHaveAttribute('aria-expanded', 'false');

  await search.fill('电池组');
  await expect(panel.getByTestId('library-battery')).toBeVisible();
  await expect(source).toHaveAttribute('aria-expanded', 'true');
  await search.fill('');
  await expect(source).toHaveAttribute('aria-expanded', 'false');

  await search.fill('干电池');
  await expect(panel.getByTestId('library-battery')).toBeVisible();
  await panel.getByRole('button', { name: '当前实验', exact: true }).click();
  await expect(panel.getByTestId('library-battery')).toBeVisible();
  await expect(panel.getByRole('status')).toContainText('1 种');

  const before = await page.locator('[data-component]').count();
  await panel.getByTestId('library-battery').click();
  await expect(page.locator('[data-component]')).toHaveCount(before + 1);

  await search.fill('万用表');
  await expect(panel.getByText('没有匹配的器材')).toBeVisible();
  await panel.getByRole('button', { name: '在全部器材中搜索' }).click();
  await expect(search).toHaveValue('万用表');
  await expect(panel.getByTestId('library-multimeter')).toBeVisible();
});

test('persists favorite changes across refresh without placing a component', async ({ page }) => {
  const panel = await openLibrary(page);
  const star = panel.getByRole('button', { name: '常用器材：继电器', exact: true });
  const favorites = panel.getByRole('button', { name: '常用器材', exact: true });
  const relay = panel.getByTestId('library-relay');
  const components = page.locator('[data-component]');
  const before = await components.count();

  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await star.click();
  await favorites.click();
  await expect(relay).toBeVisible();
  await expect(components).toHaveCount(before);
  await expect(page.getByTestId('undo')).toBeDisabled();

  await page.reload();
  await favorites.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await star.click();
  await expect(relay).toHaveCount(0);
  await page.reload();
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  await expect(components).toHaveCount(before);
});

test('deduplicates current experiment types and follows canvas history and templates', async ({ page }) => {
  const panel = await openLibrary(page);
  await page.getByRole('button', { name: '新建' }).click();
  await expect(page.getByText('实验台是空的')).toBeVisible();

  await panel.getByRole('button', { name: '当前实验', exact: true }).click();
  await expect(panel.getByText('当前实验还没有器材')).toBeVisible();
  await panel.getByRole('button', { name: '查看全部器材', exact: true }).click();
  await expect(panel.getByRole('button', { name: '全部', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await panel.getByTestId('library-battery').click();
  await panel.getByTestId('library-battery').click();
  await panel.getByRole('button', { name: '当前实验', exact: true }).click();
  await expect(panel.getByTestId('library-battery')).toHaveCount(1);
  await expect(panel.getByRole('status')).toContainText('1 种');

  await page.getByTestId('delete').click();
  await expect(panel.getByTestId('library-battery')).toBeVisible();
  await page.getByTestId('component-E1').click();
  await page.getByTestId('delete').click();
  await expect(panel.getByText('当前实验还没有器材')).toBeVisible();

  await page.getByTestId('undo').click();
  await expect(panel.getByTestId('library-battery')).toBeVisible();
  await page.getByTestId('redo').click();
  await expect(panel.getByText('当前实验还没有器材')).toBeVisible();

  await page.getByTestId('menu-book').click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('template-voltammetry').click();
  await expect(panel.getByRole('status')).toContainText('6 种');
  await expect(panel.getByTestId('library-powerSupply')).toBeVisible();
  await expect(panel.getByTestId('library-resistor')).toBeVisible();
  await expect(panel.getByTestId('library-rheostat')).toBeVisible();
  await expect(panel.getByTestId('library-battery')).toHaveCount(0);
});
