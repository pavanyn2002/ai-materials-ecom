// Trade events (docs/design/trade-events.md §3, §4; R2-63): the upcoming/past split, the RSVP as
// a lead whose latest touch is the event (E2, E3), the form closed once the event has ended (E1),
// the `Event` structured data and the sitemap entries.
import { brand } from '@brand/config';
import { encodeAttribution, type Touch } from '@platform/attribution';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RsvpForm } from '../src/components/rsvp-form';
import { sitemapEntries } from '../src/lib/sitemap';
import { event as eventLd } from '../src/lib/structured-data';
import {
  eventPath,
  eventPlace,
  eventTime,
  eventTouch,
  hasEnded,
  parseRsvp,
  rsvpAttribution,
  rsvpReturn,
  rsvpStatusText,
  splitEvents,
} from '../src/lib/trade-events';

vi.mock('../src/app/actions/rsvp', () => ({ sendRsvp: async () => undefined }));

const SITE = 'https://brand.example';
const NOW = new Date('2026-11-20T13:00:00.000Z');
const LAUNCH = {
  slug: 'tile-launch',
  title: 'Tile launch evening',
  startsAt: '2026-11-20T12:30:00.000Z',
  endsAt: '2026-11-20T15:30:00.000Z',
};

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const filled = {
  name: 'Asha Rao',
  phone: '98450 12345',
  email: 'asha@studio.example',
  business: 'Rao Interiors',
  consent: 'yes',
  website: '',
};

const campaignTouch: Touch = {
  source: 'google',
  medium: 'cpc',
  campaign: 'tiles-q4',
  term: null,
  content: null,
  clickId: null,
  referrerHost: null,
  landingPath: '/products',
  at: '2026-11-01T10:00:00.000Z',
};

describe('the upcoming and past events (§3, E1)', () => {
  it('lists upcoming events soonest first, one under way included, and past ones latest first', () => {
    const at = (start: string, end: string) => ({ slug: start, startsAt: start, endsAt: end });
    const running = at('2026-11-20T12:00:00.000Z', '2026-11-20T14:00:00.000Z');
    const later = at('2026-12-05T12:00:00.000Z', '2026-12-05T14:00:00.000Z');
    const soon = at('2026-11-25T12:00:00.000Z', '2026-11-25T14:00:00.000Z');
    const old = at('2026-09-01T12:00:00.000Z', '2026-09-01T14:00:00.000Z');
    const recent = at('2026-11-01T12:00:00.000Z', '2026-11-01T14:00:00.000Z');
    const { upcoming, past } = splitEvents([later, old, running, recent, soon], NOW);
    expect(upcoming).toEqual([running, soon, later]);
    expect(past).toEqual([recent, old]);
  });

  it('counts an event as ended from its end time', () => {
    expect(hasEnded(LAUNCH, NOW)).toBe(false);
    expect(hasEnded(LAUNCH, new Date(LAUNCH.endsAt))).toBe(true);
  });

  it('says when and where in words, in IST', () => {
    expect(eventTime(LAUNCH.startsAt)).toMatch(/20 Nov 2026.*6:00\s?pm/i);
    expect(eventPlace({ online: true, venue: 'X', city: 'Pune' }, 'en')).toBe('Online');
    expect(eventPlace({ online: false, venue: 'Experience centre', city: 'Bengaluru' }, 'en')).toBe(
      'Experience centre, Bengaluru',
    );
    expect(eventPlace({ online: false, venue: null, city: 'Pune' }, 'en')).toBe('Pune');
    expect(eventPlace({}, 'en')).toBe('Venue to be announced');
  });
});

describe('the RSVP as a lead (E2, E3)', () => {
  it('sends name, number, email and the event in the message, with consent', () => {
    const parsed = parseRsvp(form(filled), LAUNCH, undefined, NOW);
    expect(parsed).toEqual({
      kind: 'lead',
      body: {
        name: 'Asha Rao',
        phone: '+919845012345',
        email: 'asha@studio.example',
        message: `RSVP: Tile launch evening on ${eventTime(LAUNCH.startsAt)} (business: Rao Interiors)`,
        attribution: {
          first: eventTouch('tile-launch', NOW),
          last: eventTouch('tile-launch', NOW),
        },
        consent: true,
      },
    });
  });

  it('leaves out an email and business not given', () => {
    const parsed = parseRsvp(form({ ...filled, email: '', business: ' ' }), LAUNCH, undefined, NOW);
    expect(parsed.kind === 'lead' && parsed.body).toMatchObject({
      message: `RSVP: Tile launch evening on ${eventTime(LAUNCH.startsAt)}`,
    });
    expect(parsed.kind === 'lead' && 'email' in parsed.body).toBe(false);
  });

  it('keeps the visitor’s first touch and makes the event the latest campaign', () => {
    const cookie = encodeAttribution({ first: campaignTouch, last: campaignTouch });
    expect(rsvpAttribution(cookie, 'tile-launch', NOW)).toEqual({
      first: campaignTouch,
      last: {
        source: 'event',
        medium: 'rsvp',
        campaign: 'event:tile-launch',
        term: null,
        content: null,
        clickId: null,
        referrerHost: null,
        landingPath: '/trade/events/tile-launch',
        at: NOW.toISOString(),
      },
    });
    // An unreadable cookie counts as none: the event is both touches.
    expect(rsvpAttribution('not-a-cookie', 'tile-launch', NOW).first.campaign).toBe(
      'event:tile-launch',
    );
  });

  it('needs consent and a mobile number; a filled honeypot is a bot, never sent', () => {
    expect(parseRsvp(form({ ...filled, consent: '' }), LAUNCH, undefined, NOW)).toEqual({
      kind: 'invalid',
    });
    expect(parseRsvp(form({ ...filled, phone: '12345' }), LAUNCH, undefined, NOW)).toEqual({
      kind: 'invalid',
    });
    expect(parseRsvp(form({ ...filled, email: 'nope' }), LAUNCH, undefined, NOW)).toEqual({
      kind: 'invalid',
    });
    expect(parseRsvp(form({ ...filled, website: 'x.example' }), LAUNCH, undefined, NOW)).toEqual({
      kind: 'bot',
    });
  });

  it('takes no RSVP once the event has ended (E1)', () => {
    const after = new Date('2026-11-20T15:30:00.000Z');
    expect(parseRsvp(form(filled), LAUNCH, undefined, after)).toEqual({ kind: 'closed' });
  });

  it('answers with fixed words, never whether the number was known (L6)', () => {
    expect(rsvpStatusText('sent', 'en')).toMatch(/We have your RSVP/);
    expect(rsvpStatusText('closed', 'en')).toMatch(/has ended/);
    expect(rsvpStatusText('invalid', 'en')).toMatch(/tick the box/);
    expect(rsvpStatusText('limited', 'en')).toMatch(/Too many requests/);
    expect(rsvpStatusText('failed', 'en')).toMatch(/try again/i);
    expect(rsvpStatusText('other', 'en')).toBeUndefined();
    expect(rsvpStatusText(undefined, 'en')).toBeUndefined();
    expect(rsvpReturn('tile-launch', 'sent')).toBe('/trade/events/tile-launch?rsvp=sent#rsvp');
  });
});

describe('the RSVP form', () => {
  const render = (props: { status?: string; closed: boolean }) =>
    renderToStaticMarkup(
      createElement(RsvpForm, { brand, slug: 'tile-launch', title: LAUNCH.title, ...props }),
    );

  it('asks for consent with a required box and carries the event and the honeypot', () => {
    const html = render({ closed: false });
    expect(html).toContain('<form');
    expect(html).toMatch(/name="event" value="tile-launch"/);
    expect(html).toMatch(/type="checkbox" required="" name="consent" value="yes"/);
    expect(html).toContain('name="website"');
    expect(render({ closed: false, status: 'failed' })).toContain('role="alert"');
  });

  it('is closed once the event has ended, and says only that an RSVP arrived', () => {
    const closed = render({ closed: true });
    expect(closed).not.toContain('<form');
    expect(closed).toContain('RSVPs are closed.');
    const sent = render({ closed: false, status: 'sent' });
    expect(sent).not.toContain('<form');
    expect(sent).toContain('We have your RSVP');
  });
});

describe('structured data and the sitemap', () => {
  it('builds an Event at its venue, or online', () => {
    const page = {
      title: LAUNCH.title,
      summary: 'Large-format tiles, laid and lit.',
      path: eventPath('tile-launch'),
      startsAt: LAUNCH.startsAt,
      endsAt: LAUNCH.endsAt,
      venue: 'Experience centre',
      city: 'Bengaluru',
      image: 'https://cdn/x.webp',
    };
    expect(eventLd(SITE, { ...page, online: false }, 'en')).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: LAUNCH.title,
      url: 'https://brand.example/trade/events/tile-launch',
      startDate: LAUNCH.startsAt,
      endDate: LAUNCH.endsAt,
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      location: {
        '@type': 'Place',
        name: 'Experience centre',
        address: { '@type': 'PostalAddress', addressLocality: 'Bengaluru', addressCountry: 'IN' },
      },
      organizer: { '@type': 'Organization' },
      image: ['https://cdn/x.webp'],
    });
    expect(
      eventLd(SITE, { ...page, online: true, venue: null, city: null, image: null }, 'en'),
    ).toMatchObject({
      eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode',
      location: {
        '@type': 'VirtualLocation',
        url: 'https://brand.example/trade/events/tile-launch',
      },
    });
    expect(eventLd(SITE, { ...page, online: false, venue: '', city: null }, 'en')).toMatchObject({
      location: { name: 'To be announced', address: { addressCountry: 'IN' } },
    });
  });

  it('lists /trade and each published event', () => {
    const at = '2026-10-20T00:00:00.000Z';
    const urls = sitemapEntries(SITE, {
      pages: {},
      cities: [],
      localities: [],
      services: [],
      events: [{ slug: 'tile-launch', updatedAt: at }],
    }).map((e) => e.url.replace(SITE, ''));
    expect(urls).toContain('/trade');
    expect(urls).toContain('/trade/events/tile-launch');
  });
});
