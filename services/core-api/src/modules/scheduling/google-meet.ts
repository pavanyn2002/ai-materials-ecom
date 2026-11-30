// Google Calendar with Meet (docs/design/video-meetings.md, D37): a booking's meeting is an event
// on one Workspace calendar, reached through a service account with domain-wide delegation. Plain
// fetch and a small RS256 signer; the private key comes from the environment only and is never
// logged. Error bodies are never read into messages: they can name attendees.
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { VideoUnavailableError, type MeetingDetails, type VideoMeetings } from './video';

const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Events only: the service account cannot read or change anything else on the calendar. */
const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const ASSERTION_TTL_S = 3_600;
/** A cached token is renewed this long before it expires. */
const RENEW_EARLY_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 10_000;
/** India has one time zone (scheduling.md S3); invites show times in it. */
const TIME_ZONE = 'Asia/Kolkata';

export interface GoogleMeetOptions {
  /** The service account's `client_email`. */
  serviceAccountEmail: string;
  /** The service account's PEM private key; `\n` escapes from an env file are accepted. */
  privateKey: string;
  /** The Workspace user the service account acts as: the meetings' organiser. */
  calendarUser: string;
  /** The calendar the events live on; the organiser's own by default. */
  calendarId?: string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
  apiUrl?: string;
  tokenUrl?: string;
  timeoutMs?: number;
}

/**
 * Google's event ids are 5–1024 characters of base32hex (a–v, 0–9); the key's hex fits, is
 * stable for the booking (V2) and can be read back to the booking id.
 */
export const eventIdFor = (key: string): string => Buffer.from(key, 'utf8').toString('hex');

interface GoogleEvent {
  status?: string;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
}

const joinLinkOf = (event: GoogleEvent | undefined): string | undefined =>
  event?.hangoutLink ??
  event?.conferenceData?.entryPoints?.find((e) => e.entryPointType === 'video')?.uri;

const b64url = (value: string | Buffer) => Buffer.from(value).toString('base64url');

/** The key as the environment holds it: real newlines, or `\n` escapes from an env file. */
export function parsePrivateKey(pem: string): KeyObject {
  return createPrivateKey(pem.includes('\\n') ? pem.replace(/\\n/g, '\n') : pem);
}

export function googleMeet(options: GoogleMeetOptions): VideoMeetings {
  const key = parsePrivateKey(options.privateKey);
  const fetchImpl = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const apiUrl = (options.apiUrl ?? CALENDAR_API).replace(/\/$/, '');
  const tokenUrl = options.tokenUrl ?? TOKEN_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const events = `${apiUrl}/calendars/${encodeURIComponent(options.calendarId ?? 'primary')}/events`;

  let cached: { token: string; renewAt: number } | undefined;
  let pending: Promise<string> | undefined;

  /** The JWT bearer assertion (RFC 7523) Google exchanges for an access token. */
  function assertion(): string {
    const iat = Math.floor(now() / 1000);
    const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = b64url(
      JSON.stringify({
        iss: options.serviceAccountEmail,
        sub: options.calendarUser,
        scope: SCOPE,
        aud: tokenUrl,
        iat,
        exp: iat + ASSERTION_TTL_S,
      }),
    );
    const signature = sign('sha256', Buffer.from(`${header}.${claims}`), key);
    return `${header}.${claims}.${b64url(signature)}`;
  }

  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new VideoUnavailableError();
    }
  }

  async function fetchToken(): Promise<string> {
    const response = await send(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: assertion(),
      }).toString(),
    });
    if (!response.ok) throw new VideoUnavailableError(response.status);
    const body = (await response.json().catch(() => undefined)) as
      { access_token?: string; expires_in?: number } | undefined;
    if (!body?.access_token) throw new VideoUnavailableError(response.status);
    const lifetimeMs = (body.expires_in ?? ASSERTION_TTL_S) * 1000;
    cached = { token: body.access_token, renewAt: now() + lifetimeMs - RENEW_EARLY_MS };
    return body.access_token;
  }

  /** One token request at a time; the token is reused until shortly before it expires. */
  async function accessToken(): Promise<string> {
    if (cached && now() < cached.renewAt) return cached.token;
    pending ??= fetchToken().finally(() => {
      pending = undefined;
    });
    return pending;
  }

  async function call(
    method: string,
    path: string,
    query: Record<string, string>,
    body?: unknown,
  ): Promise<{ status: number; event: GoogleEvent | undefined }> {
    const token = await accessToken();
    const response = await send(`${events}${path}?${new URLSearchParams(query).toString()}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // A revoked or expired token: the next attempt signs a new one.
    if (response.status === 401) cached = undefined;
    const event =
      response.status === 204
        ? undefined
        : ((await response.json().catch(() => undefined)) as GoogleEvent | undefined);
    return { status: response.status, event };
  }

  const ok = (status: number) => status >= 200 && status < 300;

  const conference = (meetingKey: string) => ({
    // Stable per booking: Google ignores a repeated request id, so retries make one meeting (V2).
    createRequest: { requestId: meetingKey, conferenceSolutionKey: { type: 'hangoutsMeet' } },
  });

  const eventBody = (meeting: MeetingDetails, attendees?: readonly string[]) => ({
    summary: meeting.title,
    start: { dateTime: meeting.startsAt.toISOString(), timeZone: TIME_ZONE },
    end: { dateTime: meeting.endsAt.toISOString(), timeZone: TIME_ZONE },
    guestsCanInviteOthers: false,
    ...(attendees ? { attendees: attendees.map((email) => ({ email })) } : {}),
  });

  /** The event's join link, asking Google for the Meet conference if the event has none yet. */
  async function linkOf(
    eventId: string,
    meetingKey: string,
    event: GoogleEvent | undefined,
  ): Promise<string> {
    const known = joinLinkOf(event);
    if (known) return known;
    const fixed = await call(
      'PATCH',
      `/${eventId}`,
      { conferenceDataVersion: '1', sendUpdates: 'none' },
      { conferenceData: conference(meetingKey) },
    );
    const link = ok(fixed.status) ? joinLinkOf(fixed.event) : undefined;
    // Still pending at Google: the meeting sync asks again (video-meetings.md §7).
    if (!link) throw new VideoUnavailableError(fixed.status);
    return link;
  }

  async function insert(meeting: MeetingDetails, attendees?: readonly string[]) {
    const eventId = eventIdFor(meeting.bookingId);
    return call(
      'POST',
      '',
      { conferenceDataVersion: '1', sendUpdates: attendees ? 'all' : 'none' },
      {
        id: eventId,
        ...eventBody(meeting, attendees),
        conferenceData: conference(meeting.bookingId),
      },
    );
  }

  return {
    async create(meeting) {
      const eventId = eventIdFor(meeting.bookingId);
      const made = await insert(meeting);
      if (made.status === 409) {
        // Made by an earlier attempt for this booking: the same meeting comes back.
        const existing = await call('GET', `/${eventId}`, {});
        if (!ok(existing.status)) throw new VideoUnavailableError(existing.status);
        return { joinUrl: await linkOf(eventId, meeting.bookingId, existing.event) };
      }
      if (!ok(made.status)) throw new VideoUnavailableError(made.status);
      return { joinUrl: await linkOf(eventId, meeting.bookingId, made.event) };
    },

    async update(meeting) {
      const eventId = eventIdFor(meeting.bookingId);
      const patched = await call(
        'PATCH',
        `/${eventId}`,
        { conferenceDataVersion: '1', sendUpdates: 'all' },
        // `confirmed` brings back an event deleted by hand while its booking stands.
        { ...eventBody(meeting, meeting.attendees), status: 'confirmed' },
      );
      if (ok(patched.status)) {
        return { joinUrl: await linkOf(eventId, meeting.bookingId, patched.event) };
      }
      if (patched.status !== 404) throw new VideoUnavailableError(patched.status);
      // Never made (the provider was down when the booking was): make it now, with the invites.
      const made = await insert(meeting, meeting.attendees);
      if (!ok(made.status)) throw new VideoUnavailableError(made.status);
      return { joinUrl: await linkOf(eventId, meeting.bookingId, made.event) };
    },

    async cancel({ bookingId }) {
      const gone = await call('DELETE', `/${eventIdFor(bookingId)}`, { sendUpdates: 'all' });
      // Already deleted, or never made: the meeting is gone either way.
      if (ok(gone.status) || gone.status === 404 || gone.status === 410) return;
      throw new VideoUnavailableError(gone.status);
    },
  };
}
