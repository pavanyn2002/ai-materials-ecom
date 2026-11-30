// The city chooser follows the edition (editions.md §4.4): with the services catalogue a live
// city's page opens; without it (Materials) the place is kept and the store's home opens.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const jar = { get: vi.fn(() => undefined), set: vi.fn() };
const parts = { 'catalogue.services': true };
vi.mock('next/headers', () => ({ cookies: async () => jar }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock('../src/i18n/server', () => ({ getLocale: async () => 'en' }));
vi.mock('../src/i18n/routing', () => ({ localeHref: (_l: string, href: string) => href }));
vi.mock('../src/lib/edition', () => ({
  partOn: async (part: keyof typeof parts) => parts[part],
}));
vi.mock('../src/lib/cities', () => ({
  registryCities: async () => [
    { slug: 'bengaluru', name: 'Bengaluru', status: 'live', pincodePrefixes: ['560'] },
    { slug: 'mysuru', name: 'Mysuru', status: 'soon', pincodePrefixes: ['570'] },
  ],
}));

const { chooseCity } = await import('../src/app/actions/cities');
const choose = (city: string) => {
  const form = new FormData();
  form.set('city', city);
  return chooseCity(form);
};

describe('chooseCity by edition', () => {
  beforeEach(() => {
    jar.set.mockClear();
  });

  it('opens a live city page where the services catalogue is on', async () => {
    parts['catalogue.services'] = true;
    await expect(choose('bengaluru')).rejects.toThrow('redirect:/bengaluru');
    expect(jar.set).toHaveBeenCalledOnce();
  });

  it('keeps the place and opens the store without city pages (Materials)', async () => {
    parts['catalogue.services'] = false;
    await expect(choose('bengaluru')).rejects.toThrow('redirect:/');
    expect(jar.set).toHaveBeenCalledOnce();
  });

  it('sends a city not yet live to the cities list without city pages', async () => {
    parts['catalogue.services'] = false;
    await expect(choose('mysuru')).rejects.toThrow('redirect:/cities');
    parts['catalogue.services'] = true;
    await expect(choose('mysuru')).rejects.toThrow('redirect:/mysuru');
  });
});
