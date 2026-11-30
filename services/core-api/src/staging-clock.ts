// The fixed-clock hook (docs/design/adaptability.md §10.4, ADR-0021's staging-only hooks, R3-39):
// on staging, a staff member sends `x-staging-clock: <instant>` and that one request runs as if it
// were then, so a dated change (a rate from next month, a stage template from the 1st) can be
// seen before its date. Only that request moves: jobs, the outbox, the audit log, other people and
// other requests keep the real time. It needs `config:read`, and a moved request only reads: a
// write (anything but GET and HEAD, bar the previews below that store nothing) is refused, so no
// record is ever dated at a moved time (an approval's due date, a link's expiry, an idempotency
// key's age) and staging's data stays as it would be.
//
// Default-safe like ADR-0021's hooks: config refuses STAGING_CLOCK_HOOK outside staging, buildApp
// refuses it in production, and an app built without the hook refuses the header, so production
// never runs at another time.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Principal } from '@platform/authz';
import type { ZodApp } from '@platform/http';
import { AppError, type Clock } from '@platform/kernel';
import { z } from 'zod';

/** The request header naming the instant a request runs at; the answer echoes it. */
export const CLOCK_HEADER = 'x-staging-clock';
const DAY_MS = 86_400_000;
/** How far a request may move, either way: two years covers any dated change. */
export const MAX_CLOCK_SHIFT_MS = 731 * DAY_MS;
/** Methods that only read: the only ones a moved request may use. */
const READS: ReadonlySet<string> = new Set(['GET', 'HEAD']);
/** POST routes that compute and store nothing, so a moved request may use them too. */
export const MOVABLE_PREVIEWS: ReadonlySet<string> = new Set([
  '/admin/customise/packages/compare',
  '/admin/pricing/preview',
]);

export interface StagingClock {
  /** What every module reads: the request's moved time inside a moved request, else `base`. */
  readonly clock: Clock;
  /** The real time, never moved. */
  readonly base: Clock;
  /** How far the current request is moved; undefined outside a moved request. */
  offset(): number | undefined;
  /** Runs `fn` (and everything it starts) with the clock moved by `offsetMs`. */
  run<T>(offsetMs: number, fn: () => T): T;
}

export function createStagingClock(base: Clock): StagingClock {
  const shift = new AsyncLocalStorage<number>();
  return {
    base,
    clock: {
      now: () => {
        const now = base.now();
        const offset = shift.getStore();
        return offset === undefined ? now : new Date(now.getTime() + offset);
      },
      // The audit log and the outbox read this (`wallTime`): never moved.
      wallNow: () => base.now(),
    },
    offset: () => shift.getStore(),
    run: (offsetMs, fn) => shift.run(offsetMs, fn),
  };
}

const Instant = z.iso.datetime({ offset: true });

/** How far a request moves, and to when. */
export interface ClockShift {
  offsetMs: number;
  at: Date;
}

/**
 * Whether a request may run at the instant its header names, and how far that moves it; null
 * when it names none. Refused: without the hook (production), a malformed or too distant instant,
 * anyone but staff, staff without `config:read`, and a write (anything but a read or one of
 * MOVABLE_PREVIEWS): nothing is stored at a moved time. Pure.
 */
export function clockShiftOf(input: {
  header: string | string[] | undefined;
  hookOn: boolean;
  method: string;
  /** The matched route's pattern (`request.routeOptions.url`). */
  route: string | undefined;
  principal: Principal | null;
  now: Date;
}): ClockShift | null {
  const { header, principal } = input;
  if (header === undefined) return null;
  if (!input.hookOn) {
    throw new AppError('CLOCK_HOOK_OFF', 400, 'The clock can be moved on staging only.');
  }
  const text = Array.isArray(header) ? null : header.trim();
  if (!text || !Instant.safeParse(text).success) {
    throw new AppError('CLOCK_INVALID', 400, `${CLOCK_HEADER} must be one ISO 8601 instant.`);
  }
  if (principal?.kind !== 'staff') {
    throw new AppError('FORBIDDEN', 403, 'Only staff may move the clock.');
  }
  if (!principal.permissions.includes('config:read')) {
    throw new AppError('FORBIDDEN', 403, 'Moving the clock needs config:read.', {
      permission: 'config:read',
    });
  }
  const method = input.method.toUpperCase();
  const preview =
    method === 'POST' && input.route !== undefined && MOVABLE_PREVIEWS.has(input.route);
  if (!READS.has(method) && !preview) {
    throw new AppError(
      'CLOCK_READ_ONLY',
      400,
      'A request at a moved time only reads; send this one without x-staging-clock.',
    );
  }
  const at = new Date(text);
  const offsetMs = at.getTime() - input.now.getTime();
  if (Math.abs(offsetMs) > MAX_CLOCK_SHIFT_MS) {
    throw new AppError('CLOCK_INVALID', 400, 'The clock moves at most two years either way.');
  }
  return { offsetMs, at };
}

/**
 * On every route, after authorization: a request naming an instant runs at it (staging), or is
 * refused (anywhere without the hook). A request naming none is untouched. `environment` is the
 * deployment's (`APP_ENV`): the hook is refused in production even if wiring passed it.
 */
export function installStagingClockHook(
  app: ZodApp,
  staging: StagingClock | undefined,
  environment?: string,
): void {
  if (staging && environment === 'production') {
    throw new Error('The fixed-clock hook is for staging only (ADR-0021), never production.');
  }
  app.addHook('preHandler', (request, reply, done) => {
    let shift: ClockShift | null;
    try {
      shift = clockShiftOf({
        header: request.headers[CLOCK_HEADER],
        hookOn: staging !== undefined,
        method: request.method,
        route: request.routeOptions.url,
        principal: request.principal,
        now: staging?.base.now() ?? new Date(),
      });
    } catch (error) {
      done(error as Error);
      return;
    }
    if (!shift || !staging) {
      done();
      return;
    }
    reply.header(CLOCK_HEADER, shift.at.toISOString());
    // The handler runs inside: every `clock.now()` it reaches reads the moved time.
    staging.run(shift.offsetMs, () => done());
  });
}

/** Staging only, so absent from the published contract (ADR-0021): what time a request sees. */
export function registerStagingClockRoutes(app: ZodApp, staging: StagingClock): void {
  app.get(
    '/admin/staging/clock',
    {
      config: { auth: { permission: 'config:read', kinds: ['staff'] } },
      schema: {
        operationId: 'getStagingClock',
        tags: ['ops'],
        response: {
          200: z.object({
            /** The time this request runs at. */
            now: z.iso.datetime(),
            realNow: z.iso.datetime(),
            shifted: z.boolean(),
          }),
        },
      },
    },
    async () => ({
      now: staging.clock.now().toISOString(),
      realNow: staging.base.now().toISOString(),
      shifted: staging.offset() !== undefined,
    }),
  );
}
