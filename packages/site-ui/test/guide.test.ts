// The product guide's step captures: the parts that need no browser. The captures themselves run in
// the apps' guide specs (apps/<app>/e2e/guide, GUIDE=1).
import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { guideDir, guideFile, guideRoute, guideStep, productPhotoName } from '../e2e';

const info = { project: { outputDir: '/repo/apps/web/test-results' } } as TestInfo;
const step = { app: 'web', flow: 'hire-a-professional', step: 1, title: 'Pick', caption: 'Pick.' };

describe('guide steps', () => {
  it('are named by their number and title', () => {
    expect(guideFile(3, 'Compare the quotes')).toBe('03-compare-the-quotes.jpg');
    expect(guideFile(12, 'Pay into escrow — ₹ 4,500!')).toBe('12-pay-into-escrow-4-500.jpg');
    expect(guideFile(1, '¿¿')).toBe('01-step.jpg');
    expect(guideFile(2, 'a'.repeat(80))).toBe(`02-${'a'.repeat(60)}.jpg`);
  });

  it('go into the suite’s own test results, by app and flow', () => {
    expect(guideDir(info, 'web', 'hire-a-professional')).toBe(
      join('/repo/apps/web/test-results', 'guide', 'web', 'hire-a-professional'),
    );
  });

  it('show a route with its ids as :id', () => {
    expect(
      guideRoute('http://localhost:3000/account/projects/prj_01M8HK0RA7644GYK0Z826HSVAS'),
    ).toBe('/account/projects/:id');
    expect(guideRoute('http://localhost:3003/orders/123456?tab=lines')).toBe('/orders/:id');
    expect(guideRoute('http://localhost:3000/services/tiling')).toBe('/services/tiling');
  });

  it('refuse a bad name, number or empty words before touching the page', async () => {
    const page = {} as Page;
    await expect(guideStep(page, info, { ...step, flow: 'Hire Pro' })).rejects.toThrow(
      'kebab-case',
    );
    await expect(guideStep(page, info, { ...step, step: 0 })).rejects.toThrow('1 to 99');
    await expect(guideStep(page, info, { ...step, step: 1.5 })).rejects.toThrow('1 to 99');
    await expect(guideStep(page, info, { ...step, caption: ' ' })).rejects.toThrow('a caption');
  });
});

describe('product photos', () => {
  it('are picked by what the product is, an ivory tile when nothing matches', () => {
    expect(productPhotoName('Polymer tile adhesive 20 kg')).toBe('adhesive');
    expect(productPhotoName('Single-lever basin mixer')).toBe('mixer');
    expect(productPhotoName('BWP marine plywood, 18 mm')).toBe('plywood');
    expect(productPhotoName('Satin grey vitrified floor tile 600 x 600')).toBe('tile-grey');
    expect(productPhotoName('Slate grey wall tile, 300 x 600 mm')).toBe('tile-slate');
    expect(productPhotoName('Teak Wood Plank 600x600')).toBe('tile-oak');
    expect(productPhotoName('Vitrified floor tile 600 x 600')).toBe('tile-ivory');
  });

  it('each name a drawn file', () => {
    const names = [
      'Polymer tile adhesive',
      'basin mixer',
      'plywood',
      'Terrazzo floor tile',
      'Kota stone floor tile',
      'Athangudi patterned tile',
      'Oak-look wooden plank tile',
      'Anti-skid bathroom floor tile',
      'Heavy-duty parking tile',
      'Terracotta Rustic',
      'Charcoal Stone',
      'Ocean Blue Glossy',
      'Slate grey',
      'Satin grey',
      'Porcelain slab tile',
      'Glazed ceramic wall tile',
      'Ivory matt',
    ].map(productPhotoName);
    for (const name of new Set(names)) {
      // The suite runs from the package (its tests' environment has no file URL for itself).
      expect(existsSync(join(process.cwd(), 'e2e', 'fixtures', 'products', `${name}.png`))).toBe(
        true,
      );
    }
  });
});
