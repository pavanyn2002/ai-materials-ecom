// A seller's samples of an offer (docs/design/samples.md S1, §4): the form read into the API's
// body within its limits, and the one line saying what the samples are now.
import { describe, expect, it } from 'vitest';
import { citiesText, nextDayCitiesFrom, sampleBody, sampleSummary } from '../src/lib/samples';

const form = (over: Record<string, string> = {}) => ({
  samplePrice: '300',
  sampleStock: '12',
  sampleNextDay: 'on',
  sampleActive: 'on',
  ...over,
});

describe('the sample form (S1)', () => {
  it('reads the price in rupees, the stock and both choices', () => {
    expect(sampleBody(form())).toEqual({
      body: { pricePaise: '30000', stock: 12, nextDay: true, active: true },
    });
    expect(sampleBody(form({ sampleNextDay: '', sampleActive: '', sampleStock: '0' }))).toEqual({
      body: { pricePaise: '30000', stock: 0, nextDay: false, active: false },
    });
    expect(sampleBody(form({ samplePrice: '₹4,999.50' }))).toMatchObject({
      body: { pricePaise: '499950' },
    });
  });

  it('refuses a price above ₹5,000 or none, and stock that is not a whole number', () => {
    expect(sampleBody(form({ samplePrice: '5000.01' }))).toEqual({ error: 'sample_price' });
    expect(sampleBody(form({ samplePrice: '0' }))).toEqual({ error: 'sample_price' });
    expect(sampleBody(form({ samplePrice: '' }))).toEqual({ error: 'sample_price' });
    expect(sampleBody(form({ sampleStock: '' }))).toEqual({ error: 'sample_stock' });
    expect(sampleBody(form({ sampleStock: '1.5' }))).toEqual({ error: 'sample_stock' });
    expect(sampleBody(form({ sampleStock: '100001' }))).toEqual({ error: 'sample_stock' });
  });
});

describe('what the samples are now', () => {
  it('says the price, what is left and the promise; paused first', () => {
    expect(sampleSummary({ pricePaise: '30000', stock: 12, nextDay: true, status: 'active' })).toBe(
      '₹300 a sample before GST · 12 left · next working day in Bengaluru.',
    );
    expect(sampleSummary({ pricePaise: '30000', stock: 0, nextDay: false, status: 'paused' })).toBe(
      'Paused: ₹300 a sample before GST · none left · with your usual dispatch days.',
    );
    expect(sampleSummary(null)).toContain('No samples offered');
    // R2-75: the next-day cities are a setting.
    const next = { pricePaise: '30000', stock: 12, nextDay: true, status: 'active' } as const;
    expect(sampleSummary(next, ['Bengaluru', 'Chennai'])).toContain(
      'next working day in Bengaluru or Chennai.',
    );
    expect(citiesText(['A', 'B', 'C'])).toBe('A, B or C');
    expect(nextDayCitiesFrom({ 'commerce.samples.next_day_cities': ['Pune'] })).toEqual(['Pune']);
    expect(nextDayCitiesFrom({ 'commerce.samples.next_day_cities': [] })).toEqual(['Bengaluru']);
    expect(nextDayCitiesFrom({})).toEqual(['Bengaluru']);
  });
});
