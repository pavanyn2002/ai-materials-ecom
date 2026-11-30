// The public site's lead form and frame (public-site.md §3, W1, W5, Q1): what a form sends to the
// CRM, how a bot and a failure are answered, which page `/<city>/<slug>` is, and the header and
// form as they render.
import { brand as shippedBrand } from '@brand/config';
import { encodeAttribution } from '@platform/attribution';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { served } from './default-edition';
import { renderAsync } from './render-async';

vi.mock('../src/app/actions/lead', () => ({ sendLead: async () => undefined }));
/** The place cookie the header's city reads (cities.md §4.4). */
const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
  }),
}));

const leads = await import('../src/lib/leads');
const site = await import('../src/lib/site');
const { LeadFormView: LeadForm } = await import('../src/components/lead-form');
const { SiteFooter, SiteHeader } = await import('../src/components/site-chrome');
const { MoneyLine, TileWall } = await import('../src/components/showroom');

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};
const visitor = { name: 'Asha Rao', phone: '+91 99000-00002', consent: 'yes' };
const touch = {
  source: 'google',
  medium: 'cpc',
  campaign: 'diwali',
  term: null,
  content: null,
  clickId: null,
  referrerHost: null,
  landingPath: '/bengaluru',
  at: '2026-10-15T04:30:00.000Z',
};

describe('the lead form (W1)', () => {
  it('sends the visitor’s number in one form, with the page’s service and city and the campaign', () => {
    const cookie = encodeAttribution({ first: touch, last: touch });
    const parsed = leads.parseLead(
      form({
        ...visitor,
        email: '',
        serviceCode: 'tiling',
        city: 'Bengaluru',
        pincode: '560038',
        message: '  Kitchen floor  ',
        returnTo: '/bengaluru',
      }),
      cookie,
    );
    expect(parsed).toEqual({
      kind: 'lead',
      body: {
        name: 'Asha Rao',
        phone: '+919900000002',
        serviceCode: 'tiling',
        city: 'Bengaluru',
        pincode: '560038',
        message: 'Kitchen floor',
        attribution: { first: touch, last: touch },
        consent: true,
      },
    });
  });

  it('sends no attribution when the visitor came direct, and takes a 0-prefixed number', () => {
    const parsed = leads.parseLead(
      form({ ...visitor, phone: '09900000002', email: 'a@b.in' }),
      undefined,
    );
    expect(parsed).toEqual({
      kind: 'lead',
      body: { name: 'Asha Rao', phone: '+919900000002', email: 'a@b.in', consent: true },
    });
  });

  it('answers a bot as if it worked and refuses a form without consent or a mobile number', () => {
    expect(leads.parseLead(form({ ...visitor, website: 'http://spam' }), undefined)).toEqual({
      kind: 'bot',
    });
    expect(leads.parseLead(form({ ...visitor, consent: '' }), undefined).kind).toBe('invalid');
    expect(leads.parseLead(form({ ...visitor, phone: '12345' }), undefined).kind).toBe('invalid');
    expect(leads.parseLead(form({ ...visitor, email: 'not-mail' }), undefined).kind).toBe(
      'invalid',
    );
  });

  it('says what the CRM’s answer means, and returns to this site only', () => {
    expect(leads.leadOutcome(202)).toBe('sent');
    expect(leads.leadOutcome(429)).toBe('limited');
    expect(leads.leadOutcome(422)).toBe('invalid');
    expect(leads.leadOutcome(503)).toBe('failed');
    expect(leads.leadReturn('/bengaluru/tiling', 'sent')).toBe('/bengaluru/tiling?lead=sent#lead');
    expect(leads.leadReturn('https://evil.example', 'sent')).toBe('/?lead=sent#lead');
    expect(leads.sitePath('//evil.example')).toBe('/');
    expect(leads.sitePath(42)).toBe('/');
    expect(leads.leadStatusText('sent', 'en')).toContain('15 minutes');
    expect(leads.leadStatusText('<b>', 'en')).toBeUndefined();
    expect(leads.leadStatusText('__proto__', 'en')).toBeUndefined();
    expect(leads.leadStatusText('toString', 'en')).toBeUndefined();
    expect(leads.leadStatusText(undefined, 'en')).toBeUndefined();
  });

  it('renders a labelled form with consent, a hidden trap and the page’s city', () => {
    const html = renderToStaticMarkup(
      <LeadForm
        brand={shippedBrand}
        returnTo="/bengaluru"
        services={[{ code: 'tiling', name: 'Tiling' }]}
        serviceCode="tiling"
        city="Bengaluru"
      />,
    );
    expect(html).toContain('id="lead"');
    expect(html).toContain('name="city" value="Bengaluru"');
    expect(html).toContain('<option value="tiling" selected="">Tiling</option>');
    expect(html).toContain('required="" name="consent" value="yes"');
    expect(html).toMatch(
      /aria-hidden="true"><label>Website<input tabindex="-1"[^>]*name="website"/,
    );
    const failed = renderToStaticMarkup(
      <LeadForm brand={shippedBrand} returnTo="/" status="failed" services={[]} />,
    );
    expect(failed).toContain('role="alert"');
    expect(failed).not.toContain('The work');
    expect(failed).not.toContain('name="city"');
  });

  it('replaces the form with the answer once sent', () => {
    const html = renderToStaticMarkup(
      <LeadForm brand={shippedBrand} returnTo="/" status="sent" services={[]} />,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('Received');
    expect(html).not.toContain('<form');
  });

  it('promises the call within CRM’s settings in force (crm.md L3, R2-74)', () => {
    expect(leads.leadStatusText('sent', 'en')).toBe(
      'Thank you. We will call you back within 15 minutes, between 9 am and 9 pm.',
    );
    const promise = leads.leadPromiseOf({
      leadResponseMinutes: 60,
      leadOpenHour: 8,
      leadCloseHour: 20,
    });
    const html = renderToStaticMarkup(
      <LeadForm brand={shippedBrand} returnTo="/" services={[]} promise={promise} />,
    );
    expect(html).toContain('A call from our presales team within 1 hour, 8 am to 8 pm');
    expect(leads.leadStatusText('sent', 'en', promise)).toBe(
      'Thank you. We will call you back within 1 hour, between 8 am and 8 pm.',
    );
    // Hours that do not make a day keep the shipped ones, as CRM's clock does.
    expect(
      leads.leadPromiseOf({ leadResponseMinutes: 30, leadOpenHour: 22, leadCloseHour: 6 }),
    ).toEqual({ responseMinutes: 30, openHour: 9, closeHour: 21 });
    expect([0, 11, 12, 13].map((hour) => leads.hourText(hour, 'en'))).toEqual([
      'midnight',
      '11 am',
      '12 noon',
      '1 pm',
    ]);
  });
});

describe('the site’s rules', () => {
  it('reads one value of a query parameter', () => {
    expect(site.param({ lead: ['sent', 'x'] }, 'lead')).toBe('sent');
    expect(site.param({ lead: 'sent' }, 'lead')).toBe('sent');
    expect(site.param({}, 'lead')).toBeUndefined();
  });

  it('sends a lead’s city only when the visitor chose it, never the fallback', () => {
    expect(site.leadCity({ city: 'Chennai' }, 'Chennai')).toBe('Chennai');
    expect(site.leadCity({}, 'Bengaluru')).toBeUndefined();
    // Asked for a city that is not served: the page shows the launch city, the lead says nothing.
    expect(site.leadCity({ city: 'Pune' }, 'Bengaluru')).toBeUndefined();
  });

  it('offers each service once, by name', () => {
    expect(
      site.serviceOptions([
        { serviceCode: 'tiling', title: 'Tiling' },
        { serviceCode: 'painting', title: 'Painting' },
        { serviceCode: 'tiling', title: 'Floor tiling' },
      ]),
    ).toEqual([
      { code: 'painting', name: 'Painting' },
      { code: 'tiling', name: 'Tiling' },
    ]);
  });

  it('makes `/<city>/<slug>` the city’s locality first, then a service, else nothing (Q1)', () => {
    const own = { city: { id: 1 }, name: 'Indiranagar' };
    const other = { city: 2, name: 'Baner' };
    const page = { title: 'Tiling' };
    expect(site.choosePlace(1, own, page)).toEqual({ kind: 'locality', locality: own });
    expect(site.choosePlace(1, other, page)).toEqual({ kind: 'service', page });
    expect(site.choosePlace(1, null, null)).toEqual({ kind: 'none' });
    expect(site.choosePlace(2, other, null)).toEqual({ kind: 'locality', locality: other });
    expect(site.cityServicePath('bengaluru', 'tiling')).toBe('/bengaluru/tiling');
  });
});

describe('the frame', () => {
  it('names every section, on a phone too, and the customer’s account', async () => {
    const header = await renderAsync(<SiteHeader />);
    // Every section in Combined; a product's tree names its own (the default edition's) alone.
    for (const [label, path] of [
      ['Services', '/services'],
      ['Materials', '/products'],
      ['Cart', '/cart'],
      ['Quick jobs', '/quick-jobs'],
      ['What it costs', '/estimate'],
      ['How payment works', '/#how'],
      ['Your account', '/account'],
    ] as const) {
      // Once, in the phone's menu; the nav bars are the frame's (SiteShell), not the header's.
      expect(header.split(`>${label}</a>`).length - 1).toBe(served(path) ? 1 : 0);
    }
    expect(header).toContain('aria-label="Menu"');
    // The profile menu's button, from `md` (TF-UI-03).
    expect(header).toContain('aria-label="Your account"');
    expect(await renderAsync(<SiteFooter />)).toContain('Your account');
  });

  it('shows the visitor’s city, linking to the chooser (cities.md §4.4)', async () => {
    jar.clear();
    expect(await renderAsync(<SiteHeader />)).toContain('aria-label="Choose your city"');
    jar.set('web_place', 'Hyderabad|500032');
    const header = await renderAsync(<SiteHeader />);
    expect(header).toContain('aria-label="Your city: Hyderabad. Choose another city"');
    expect(header).toContain('href="/cities"');
    // A tampered cookie names no city.
    jar.set('web_place', '<script>|1');
    expect(await renderAsync(<SiteHeader />)).toContain('aria-label="Choose your city"');
    jar.clear();
  });

  it('lays the wall and plays the money line', () => {
    expect(renderToStaticMarkup(<TileWall />).match(/swatch--/g)).toHaveLength(9);
    const line = renderToStaticMarkup(
      <MoneyLine amount="₹40,000" sentence="Held" reached={2} play locale="en" />,
    );
    expect(line).toContain('data-play="true"');
    expect(line.match(/data-done="true"/g)).toHaveLength(2);
  });
});
