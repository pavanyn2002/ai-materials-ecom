// The Google Calendar and Meet adapter (docs/design/video-meetings.md §6) against an injected
// fetch: request shapes (Meet conference, a request id stable per booking, invites), the signed
// token exchange, and error mapping. The key pair is made per run; no key material is committed.
import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { eventIdFor, googleMeet, VideoUnavailableError } from '../src/modules/scheduling';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SA = 'meetings-bot@brand-platform.iam.gserviceaccount.com';
const ORGANISER = 'meetings@brand.example';
const BOOKING = 'bkg_01M4T0000000000000000BKG01';
const EVENT = eventIdFor(BOOKING);
const MEET = 'https://meet.google.com/aaa-bbbb-ccc';
const TOKEN_URL = 'https://oauth2.test/token';
const API = 'https://calendar.test/calendar/v3';
const EVENTS = `${API}/calendars/primary/events`;
const startsAt = new Date('2026-10-14T04:30:00.000Z');
const endsAt = new Date('2026-10-14T05:00:00.000Z');
const meeting = { bookingId: BOOKING, startsAt, endsAt, title: 'Video consultation · Brand' };

interface Seen {
  method: string;
  url: URL;
  headers: Record<string, string>;
  body: unknown;
}

type Reply = { status: number; body?: unknown } | Error;

/** A fake Google: the token endpoint answers by default; calendar replies come from a queue. */
function fakeGoogle(replies: Reply[], options: { token?: Reply } = {}) {
  const seen: Seen[] = [];
  const queue = [...replies];
  let clock = Date.parse('2026-10-13T06:00:00Z');
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const raw = init?.body === undefined ? undefined : String(init.body);
    const body =
      raw === undefined
        ? undefined
        : url.href === TOKEN_URL
          ? Object.fromEntries(new URLSearchParams(raw))
          : JSON.parse(raw);
    seen.push({
      method: init?.method ?? 'GET',
      url,
      headers: init?.headers as Record<string, string>,
      body,
    });
    const reply =
      url.href === TOKEN_URL
        ? (options.token ?? { status: 200, body: { access_token: 'token-1', expires_in: 3600 } })
        : queue.shift();
    if (!reply) throw new Error(`no reply queued for ${init?.method} ${url.href}`);
    if (reply instanceof Error) throw reply;
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  const adapter = googleMeet({
    serviceAccountEmail: SA,
    privateKey: PEM,
    calendarUser: ORGANISER,
    fetch: fetchImpl,
    now: () => clock,
    apiUrl: API,
    tokenUrl: TOKEN_URL,
  });
  return {
    adapter,
    seen,
    calendar: () => seen.filter((s) => s.url.href !== TOKEN_URL),
    tokens: () => seen.filter((s) => s.url.href === TOKEN_URL),
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

const withLink = { status: 200, body: { id: EVENT, hangoutLink: MEET } };

describe('the signed token exchange', () => {
  it('signs an RS256 assertion for the organiser with the events scope, and reuses the token', async () => {
    const g = fakeGoogle([withLink, withLink]);
    await g.adapter.create(meeting);
    await g.adapter.update({ ...meeting, attendees: [] });
    expect(g.tokens()).toHaveLength(1);
    const [token] = g.tokens();
    expect(token!.method).toBe('POST');
    const form = token!.body as Record<string, string>;
    expect(form.grant_type).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [header, claims, signature] = form.assertion!.split('.');
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
    const iat = Date.parse('2026-10-13T06:00:00Z') / 1000;
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toEqual({
      iss: SA,
      sub: ORGANISER,
      scope: 'https://www.googleapis.com/auth/calendar.events',
      aud: TOKEN_URL,
      iat,
      exp: iat + 3600,
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${claims}`),
        publicKey,
        Buffer.from(signature!, 'base64url'),
      ),
    ).toBe(true);
    expect(g.calendar().map((c) => c.headers.authorization)).toEqual([
      'Bearer token-1',
      'Bearer token-1',
    ]);
  });

  it('signs a new token shortly before the old one expires, and after a 401', async () => {
    const g = fakeGoogle([withLink, withLink, { status: 401 }, withLink]);
    await g.adapter.create(meeting);
    g.advance(3_600_000 - 30_000);
    await g.adapter.create(meeting);
    expect(g.tokens()).toHaveLength(2);
    await expect(g.adapter.cancel({ bookingId: BOOKING })).rejects.toMatchObject({ status: 401 });
    await g.adapter.create(meeting);
    expect(g.tokens()).toHaveLength(3);
  });

  it('accepts a key with escaped newlines, as an env file holds it', async () => {
    const escaped = googleMeet({
      serviceAccountEmail: SA,
      privateKey: PEM.replace(/\n/g, '\\n'),
      calendarUser: ORGANISER,
      fetch: (async (input: string | URL) =>
        new Response(
          JSON.stringify(
            String(input) === TOKEN_URL
              ? { access_token: 'token-2', expires_in: 3600 }
              : { hangoutLink: MEET },
          ),
        )) as typeof fetch,
      tokenUrl: TOKEN_URL,
      apiUrl: API,
    });
    expect(await escaped.create(meeting)).toEqual({ joinUrl: MEET });
  });

  it('is unavailable when Google refuses the assertion', async () => {
    const g = fakeGoogle([], { token: { status: 400, body: { error: 'unauthorized_client' } } });
    await expect(g.adapter.create(meeting)).rejects.toMatchObject({ status: 400 });
    expect(g.calendar()).toHaveLength(0);
  });
});

describe('making the meeting', () => {
  it('inserts an event keyed by the booking with a Meet conference and no invites yet', async () => {
    const g = fakeGoogle([withLink]);
    expect(await g.adapter.create(meeting)).toEqual({ joinUrl: MEET });
    const [insert] = g.calendar();
    expect(insert!.method).toBe('POST');
    expect(`${insert!.url.origin}${insert!.url.pathname}`).toBe(EVENTS);
    expect(Object.fromEntries(insert!.url.searchParams)).toEqual({
      conferenceDataVersion: '1',
      sendUpdates: 'none',
    });
    expect(insert!.body).toEqual({
      id: EVENT,
      summary: 'Video consultation · Brand',
      start: { dateTime: startsAt.toISOString(), timeZone: 'Asia/Kolkata' },
      end: { dateTime: endsAt.toISOString(), timeZone: 'Asia/Kolkata' },
      guestsCanInviteOthers: false,
      conferenceData: {
        createRequest: { requestId: BOOKING, conferenceSolutionKey: { type: 'hangoutsMeet' } },
      },
    });
  });

  it('returns the same meeting when an earlier attempt made it (409)', async () => {
    const g = fakeGoogle([{ status: 409 }, withLink]);
    expect(await g.adapter.create(meeting)).toEqual({ joinUrl: MEET });
    expect(g.calendar().map((c) => [c.method, c.url.pathname])).toEqual([
      ['POST', '/calendar/v3/calendars/primary/events'],
      ['GET', `/calendar/v3/calendars/primary/events/${EVENT}`],
    ]);
  });

  it('asks for the conference again when the event came back without a link, with the same request id', async () => {
    const entry = { entryPoints: [{ entryPointType: 'video', uri: MEET }] };
    const g = fakeGoogle([
      { status: 200, body: { id: EVENT } },
      { status: 200, body: { conferenceData: entry } },
    ]);
    expect(await g.adapter.create(meeting)).toEqual({ joinUrl: MEET });
    const patch = g.calendar()[1]!;
    expect(patch.method).toBe('PATCH');
    expect(patch.body).toEqual({
      conferenceData: {
        createRequest: { requestId: BOOKING, conferenceSolutionKey: { type: 'hangoutsMeet' } },
      },
    });
  });

  it('is unavailable while the conference is still pending', async () => {
    const g = fakeGoogle([
      { status: 200, body: { id: EVENT } },
      { status: 200, body: {} },
    ]);
    await expect(g.adapter.create(meeting)).rejects.toBeInstanceOf(VideoUnavailableError);
  });

  it('keeps the request id and event id stable for a booking, and the event id within Google’s alphabet', () => {
    expect(eventIdFor(BOOKING)).toBe(eventIdFor(BOOKING));
    expect(eventIdFor(BOOKING)).toMatch(/^[0-9a-v]{5,1024}$/);
    expect(eventIdFor(BOOKING)).not.toBe(eventIdFor('bkg_01M4T0000000000000000BKG02'));
  });
});

describe('moving the meeting and sending the invites', () => {
  const attendees = ['customer@example.in', 'presales@brand.example'];

  it('patches time, title and invitees, and tells them', async () => {
    const g = fakeGoogle([withLink]);
    expect(await g.adapter.update({ ...meeting, attendees })).toEqual({ joinUrl: MEET });
    const [patch] = g.calendar();
    expect(patch!.method).toBe('PATCH');
    expect(patch!.url.pathname).toBe(`/calendar/v3/calendars/primary/events/${EVENT}`);
    expect(Object.fromEntries(patch!.url.searchParams)).toEqual({
      conferenceDataVersion: '1',
      sendUpdates: 'all',
    });
    expect(patch!.body).toMatchObject({
      summary: meeting.title,
      start: { dateTime: startsAt.toISOString(), timeZone: 'Asia/Kolkata' },
      attendees: [{ email: attendees[0] }, { email: attendees[1] }],
      status: 'confirmed',
    });
  });

  it('makes the meeting with its invites when it was never made', async () => {
    const g = fakeGoogle([{ status: 404 }, withLink]);
    expect(await g.adapter.update({ ...meeting, attendees })).toEqual({ joinUrl: MEET });
    const insert = g.calendar()[1]!;
    expect(insert.method).toBe('POST');
    expect(insert.url.searchParams.get('sendUpdates')).toBe('all');
    expect(insert.body).toMatchObject({
      id: EVENT,
      attendees: [{ email: attendees[0] }, { email: attendees[1] }],
      conferenceData: { createRequest: { requestId: BOOKING } },
    });
  });

  it('is unavailable when the insert races another (409), so the sync tries again', async () => {
    const g = fakeGoogle([{ status: 404 }, { status: 409 }]);
    await expect(g.adapter.update({ ...meeting, attendees })).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe('cancelling the meeting', () => {
  it('deletes it and tells the invitees; a meeting already gone is fine', async () => {
    const g = fakeGoogle([{ status: 204 }, { status: 410 }, { status: 404 }]);
    for (let i = 0; i < 3; i++) await g.adapter.cancel({ bookingId: BOOKING });
    expect(g.calendar().map((c) => [c.method, c.url.searchParams.get('sendUpdates')])).toEqual([
      ['DELETE', 'all'],
      ['DELETE', 'all'],
      ['DELETE', 'all'],
    ]);
  });
});

describe('errors', () => {
  it('maps outages to VideoUnavailableError with the status, never the body', async () => {
    const leaky = { status: 503, body: { error: { message: 'customer@example.in is busy' } } };
    const g = fakeGoogle([leaky, { status: 500 }, { status: 429 }]);
    const failure = await g.adapter.update({ ...meeting, attendees: [] }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(VideoUnavailableError);
    expect(failure).toMatchObject({ status: 503 });
    expect(String((failure as Error).message)).not.toContain('example.in');
    await expect(g.adapter.cancel({ bookingId: BOOKING })).rejects.toMatchObject({ status: 500 });
    await expect(g.adapter.create(meeting)).rejects.toMatchObject({ status: 429 });
  });

  it('maps a network failure or timeout to VideoUnavailableError without a status', async () => {
    const g = fakeGoogle([new TypeError('fetch failed')]);
    const failure = await g.adapter.create(meeting).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(VideoUnavailableError);
    expect((failure as VideoUnavailableError).status).toBeUndefined();
  });

  it('refuses a malformed private key at startup', () => {
    expect(() =>
      googleMeet({ serviceAccountEmail: SA, privateKey: 'not a key', calendarUser: ORGANISER }),
    ).toThrow();
  });
});
