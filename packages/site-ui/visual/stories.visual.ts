// Every story of @brand/site-ui, screenshot and axe (ADR-0025 D7): no serious or critical
// violation, and the look matches the reviewed baseline.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

interface IndexEntry {
  id: string;
  type: string;
  title: string;
  name: string;
}

const index = JSON.parse(
  readFileSync(fileURLToPath(new URL('../dist/storybook/index.json', import.meta.url)), 'utf8'),
) as { entries: Record<string, IndexEntry> };
const stories = Object.values(index.entries).filter((entry) => entry.type === 'story');

test('the Storybook build has stories', () => {
  expect(stories.length).toBeGreaterThan(0);
});

for (const story of stories) {
  test(`${story.title} / ${story.name}`, async ({ page }) => {
    await page.goto(`/iframe.html?id=${encodeURIComponent(story.id)}&viewMode=story`);
    // Rendered: the root has an element (a skeleton story has no text, so not "not empty").
    await expect(page.locator('#storybook-root > *').first()).toBeAttached();
    await page.evaluate(() => document.fonts.ready);

    await expect.soft(page).toHaveScreenshot(`${story.id}.png`, { fullPage: true });

    const { violations } = await new AxeBuilder({ page }).include('#storybook-root').analyze();
    const serious = violations
      .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
      .map(
        (violation) => `${violation.id}: ${violation.nodes.map((node) => node.target).join(', ')}`,
      );
    expect(serious, 'serious or critical axe violations').toEqual([]);
  });
}
