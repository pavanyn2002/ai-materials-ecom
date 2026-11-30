// Video meetings for bookings (docs/design/scheduling.md §6, docs/design/video-meetings.md), behind
// an interface like every third party (T7): Google Calendar with Meet (google-meet.ts, D37) where
// configured, the mock in local, CI and tests. config.ts refuses the mock in production.

/** A meeting as the provider holds it. */
export interface MeetingDetails {
  /**
   * The meeting's key: the booking it was first made for. A rescheduled booking keeps its
   * meeting, so this stays the first booking's id (video-meetings.md V1).
   */
  bookingId: string;
  startsAt: Date;
  endsAt: Date;
  /** What the invite is called, e.g. "Video consultation · Brand". */
  title: string;
}

export interface VideoMeetings {
  /**
   * Makes the meeting before its booking commits and returns its join link, or throws
   * VideoUnavailableError. Idempotent on `bookingId`: a retry returns the same meeting. Invites
   * nobody yet; `update` does once the booking stands.
   */
  create(meeting: MeetingDetails): Promise<{ joinUrl: string }>;
  /**
   * Brings the meeting in line with its booking (time, title, invitees) and sends the invites or
   * the change to them; makes it if it does not exist. Idempotent on `bookingId`.
   */
  update(meeting: MeetingDetails & { attendees: readonly string[] }): Promise<{ joinUrl: string }>;
  /** Deletes the meeting and tells its invitees; a meeting already gone is not an error. */
  cancel(meeting: { bookingId: string }): Promise<void>;
}

export class VideoUnavailableError extends Error {
  /** The provider's HTTP status when it answered; never its body, which may name attendees. */
  readonly status: number | undefined;
  constructor(status?: number) {
    super(
      status ? `The video provider answered HTTP ${status}.` : 'The video provider is unavailable.',
    );
    this.status = status;
  }
}

interface MockMeeting {
  startsAt: Date;
  endsAt: Date;
  title: string;
  attendees: string[];
}

/** Links on the site itself; `down` lets tests simulate an outage. */
export function mockVideoMeetings(baseUrl: string) {
  const link = (key: string) => `${baseUrl.replace(/\/$/, '')}/consult/${key}`;
  const mock = {
    down: false,
    /** Meetings made and not cancelled, by key. */
    open: new Set<string>(),
    /** Each open meeting as the provider holds it, by key. */
    meetings: new Map<string, MockMeeting>(),
    /** How many times each key's meeting was made: once, whatever the retries. */
    made: new Map<string, number>(),
    /** Every cancel the provider accepted, by key, in order. */
    cancelled: [] as string[],
    reset() {
      mock.down = false;
      mock.open.clear();
      mock.meetings.clear();
      mock.made.clear();
      mock.cancelled.length = 0;
    },
    ensure(meeting: MeetingDetails, attendees: string[] | undefined) {
      if (mock.down) throw new VideoUnavailableError();
      const key = meeting.bookingId;
      const current = mock.meetings.get(key);
      if (!current) mock.made.set(key, (mock.made.get(key) ?? 0) + 1);
      mock.open.add(key);
      mock.meetings.set(key, {
        startsAt: meeting.startsAt,
        endsAt: meeting.endsAt,
        title: meeting.title,
        attendees: attendees ?? current?.attendees ?? [],
      });
      return { joinUrl: link(key) };
    },
    async create(meeting: MeetingDetails) {
      return mock.ensure(meeting, undefined);
    },
    async update(meeting: MeetingDetails & { attendees: readonly string[] }) {
      return mock.ensure(meeting, [...meeting.attendees]);
    },
    async cancel({ bookingId }: { bookingId: string }) {
      if (mock.down) throw new VideoUnavailableError();
      mock.open.delete(bookingId);
      mock.meetings.delete(bookingId);
      mock.cancelled.push(bookingId);
    },
  };
  return mock satisfies VideoMeetings & { down: boolean; open: Set<string> };
}
