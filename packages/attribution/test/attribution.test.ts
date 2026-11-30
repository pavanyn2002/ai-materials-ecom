// Attribution (docs/design/content.md C5): which touches credit a visit, first and last touch,
// personal data dropped, and the cookie round trip.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  attributionProps,
  decodeAttribution,
  encodeAttribution,
  nextAttribution,
  touchFrom,
  type Touch,
} from '../src';

const AT = new Date('2026-10-14T06:00:00.000Z');
const visit = (path: string, referrer: string | null = null) =>
  touchFrom(new URL(`https://brand.example${path}`), referrer, AT);

describe('touches', () => {
  it('credits campaign tags, keeping the landing path without its query', () => {
    expect(
      visit(
        '/services/tiling?utm_source=google&utm_medium=cpc&utm_campaign=blr-tiling&utm_term=floor+tiles&utm_content=ad1',
      ),
    ).toEqual({
      source: 'google',
      medium: 'cpc',
      campaign: 'blr-tiling',
      term: 'floor tiles',
      content: 'ad1',
      clickId: null,
      referrerHost: null,
      landingPath: '/services/tiling',
      at: AT.toISOString(),
    });
  });

  it('infers the source and medium from click ids and referrers', () => {
    expect(visit('/?gclid=abc123')).toMatchObject({
      source: 'google',
      medium: 'cpc',
      clickId: { kind: 'gclid', value: 'abc123' },
    });
    expect(visit('/?fbclid=x')).toMatchObject({ source: 'facebook', medium: 'cpc' });
    expect(visit('/?msclkid=x')).toMatchObject({ source: 'bing', medium: 'cpc' });
    expect(visit('/', 'https://www.google.co.in/')).toMatchObject({
      source: 'www.google.co.in',
      medium: 'organic',
      referrerHost: 'www.google.co.in',
    });
    expect(visit('/', 'https://l.instagram.com/x')).toMatchObject({ medium: 'social' });
    expect(visit('/', 'https://houzz.in/ideas')).toMatchObject({ medium: 'referral' });
  });

  it('credits nobody for direct visits and moves within the site', () => {
    expect(visit('/ideas/kitchens')).toBeNull();
    expect(visit('/ideas/kitchens', 'https://brand.example/')).toBeNull();
    expect(visit('/', 'not a url')).toBeNull();
  });

  it('drops tags that look like an email or a phone number', () => {
    const touch = visit(
      '/?utm_source=newsletter&utm_campaign=ravi%40example.com&utm_term=%2B91%2098450%2012345&utm_content=ok',
    );
    expect(touch).toMatchObject({ campaign: null, term: null, content: 'ok' });
    expect(visit('/?utm_source=ravi%40example.com')).toBeNull();
  });
});

describe('first and last touch', () => {
  it('keeps the first touch and moves the last', () => {
    const google = visit('/?utm_source=google&utm_campaign=a') as Touch;
    const meta = visit('/?utm_source=meta&utm_campaign=b') as Touch;
    const once = nextAttribution(null, google);
    expect(once).toEqual({ first: google, last: google });
    expect(nextAttribution(once, meta)).toEqual({ first: google, last: meta });
  });

  it('flattens into analytics props', () => {
    const google = visit('/?gclid=abc') as Touch;
    expect(attributionProps(nextAttribution(null, google))).toEqual({
      first_source: 'google',
      first_medium: 'cpc',
      first_campaign: null,
      first_click: 'gclid',
      last_source: 'google',
      last_medium: 'cpc',
      last_campaign: null,
      last_click: 'gclid',
    });
    expect(attributionProps(null)).toMatchObject({ first_source: null, last_click: null });
  });
});

describe('the cookie', () => {
  it('round-trips, and treats anything else as no attribution', () => {
    const attribution = nextAttribution(null, visit('/?utm_source=google&utm_campaign=ā') as Touch);
    const cookie = encodeAttribution(attribution);
    expect(cookie).toMatch(/^[\w-]+$/);
    expect(decodeAttribution(cookie)).toEqual(attribution);
    expect(decodeAttribution(undefined)).toBeNull();
    expect(decodeAttribution('not-base64-json')).toBeNull();
    expect(decodeAttribution(btoa(JSON.stringify({ first: 1 })))).toBeNull();
    expect(decodeAttribution('x'.repeat(3000))).toBeNull();
  });

  it('stays under 2 KB by dropping long click ids', () => {
    const long = visit(
      `/?gclid=${'g'.repeat(200)}&utm_source=${'s'.repeat(100)}&utm_campaign=${'c'.repeat(100)}&utm_term=${'t'.repeat(100)}&utm_content=${'k'.repeat(100)}`,
    ) as Touch;
    const referred = { ...long, referrerHost: 'r'.repeat(253), landingPath: `/${'p'.repeat(299)}` };
    const cookie = encodeAttribution({ first: referred, last: referred });
    expect(cookie.length).toBeLessThanOrEqual(2048);
    expect(decodeAttribution(cookie)?.last.clickId).toBeNull();
  });

  it('never fails on arbitrary query strings', () => {
    fc.assert(
      fc.property(
        fc.webQueryParameters(),
        fc.option(fc.webUrl(), { nil: null }),
        (query, referrer) => {
          const touch = touchFrom(new URL(`https://brand.example/x?${query}`), referrer, AT);
          if (touch)
            expect(
              decodeAttribution(encodeAttribution(nextAttribution(null, touch))),
            ).not.toBeNull();
        },
      ),
    );
  });
});
