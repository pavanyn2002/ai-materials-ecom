// EMI on the shop's pages (financing.md §5): the product page's line opening to every plan, and
// the cart's plans. Core-api's options and the account's financing are in financing.test.tsx.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EmiPlans, EmiTeaser } from '../src/components/storefront/emi-options';
import { NO_EMI } from '../src/lib/storefront/emi';
import { OPTIONS } from './emi-fixtures';

describe('EMI options (financing.md §5)', () => {
  it('shows the product page’s line opening to every plan, and the cart’s plans', () => {
    const teaser = renderToStaticMarkup(<EmiTeaser options={OPTIONS} brandName="Brand" />);
    expect(teaser).toContain('EMI from ₹9,010.03/month · No-cost EMI on 6 months');
    expect(teaser).toContain('HDFC Bank');
    expect(teaser).toContain('data-no-cost="true"');
    expect(teaser).toContain('10% off with HDFC Bank cards');
    expect(teaser).toContain('Pay Later (mock)');
    expect(renderToStaticMarkup(<EmiTeaser options={NO_EMI} brandName="Brand" />)).toBe('');
    const plans = renderToStaticMarkup(<EmiPlans options={OPTIONS} brandName="Brand" />);
    expect(plans).toContain('₹1,00,000');
    expect(plans).toContain('you repay the bank');
    expect(renderToStaticMarkup(<EmiPlans options={NO_EMI} brandName="Brand" />)).toBe('');
  });
});
