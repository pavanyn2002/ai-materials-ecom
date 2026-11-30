// Supplier-led onboarding in the storefront (docs/design/supplier-invites.md V1–V3, V5; R2-53): the
// invite link's code, the cookie that keeps it through sign-in, the claim once signed in (forgotten
// whatever the answer), and what the Trade page says for each outcome.
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The cookies the glue sets, reads and clears, and the calls it sends, as the tests set them. */
const jar = new Map<string, string>();
const set: unknown[] = [];
const deleted: unknown[] = [];
const calls: { method: string; path: string; init?: unknown }[] = [];
let answer: () => Promise<{ response: { status: number }; error?: unknown }> = async () => ({
  response: { status: 200 },
});
let mine: () => Promise<{
  data?: { attribution: { sellerName: string | null } | null };
}> = async () => ({ data: { attribution: null } });

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string, options: unknown) => {
      set.push({ name, value, options });
      jar.set(name, value);
    },
    delete: (options: { name: string }) => {
      deleted.push(options);
      jar.delete(options.name);
    },
  }),
}));
vi.mock('../src/lib/account/session', () => ({
  coreApi: () => ({
    POST: async (path: string, init: unknown) => {
      calls.push({ method: 'POST', path, init });
      return answer();
    },
    GET: async (path: string) => {
      calls.push({ method: 'GET', path });
      return mine();
    },
  }),
}));

const {
  INVITE_COOKIE,
  INVITE_DAYS,
  inviteRefusals,
  inviteCode,
  inviteCookie,
  invitedBy,
  invitedPath,
  inviteNotices,
  inviteOutcome,
  inviteOutcomeOf,
} = await import('../src/lib/account/supplier-invite');
const { claimInvite, claimKeptInvite, forgetInvite, keepInvite, myInvite } =
  await import('../src/lib/account/supplier-invite-claim');

const refused = (code: string) => ({ error: { code, message: code } });

beforeEach(() => {
  jar.clear();
  set.length = 0;
  deleted.length = 0;
  calls.length = 0;
  answer = async () => ({ response: { status: 200 } });
  mine = async () => ({ data: { attribution: null } });
});

describe('the invite code', () => {
  it('takes Growth’s 8 capitals and digits from 2, in any case and trimmed', () => {
    expect(inviteCode('K7MP3QXA')).toBe('K7MP3QXA');
    expect(inviteCode(' k7mp3qxa ')).toBe('K7MP3QXA');
  });

  it('refuses anything else', () => {
    expect(inviteCode('K7MP3QX')).toBeNull();
    expect(inviteCode('K7MP3QXA9')).toBeNull();
    expect(inviteCode('K7MP3QX0')).toBeNull();
    expect(inviteCode('K7MP3QX1')).toBeNull();
    expect(inviteCode('K7MP-3QX')).toBeNull();
    expect(inviteCode(undefined)).toBeNull();
    expect(inviteCode(null)).toBeNull();
    expect(inviteCode(12345678)).toBeNull();
  });
});

describe('the cookie through sign-in (V3)', () => {
  it('is httpOnly, Lax, site-wide and kept for a week', () => {
    expect(inviteCookie('K7MP3QXA', true)).toEqual({
      name: 'trade_invite',
      value: 'K7MP3QXA',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 86_400,
    });
    expect(INVITE_DAYS).toBe(7);
    expect(inviteCookie('K7MP3QXA', false).secure).toBe(false);
  });

  it('keeps the code in the cookie', async () => {
    await keepInvite('K7MP3QXA');
    expect(jar.get(INVITE_COOKIE)).toBe('K7MP3QXA');
    expect(set).toEqual([
      {
        name: INVITE_COOKIE,
        value: 'K7MP3QXA',
        options: expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/' }),
      },
    ]);
  });

  it('claims the kept code once at sign-in and forgets it whatever the answer', async () => {
    jar.set(INVITE_COOKIE, 'K7MP3QXA');
    answer = async () => ({ response: { status: 409 }, error: refused('ALREADY_INVITED') });
    expect(await claimKeptInvite('tok')).toBe('already');
    expect(calls).toEqual([
      { method: 'POST', path: '/v1/me/supplier-invite', init: { body: { code: 'K7MP3QXA' } } },
    ]);
    expect(jar.has(INVITE_COOKIE)).toBe(false);
    expect(deleted).toEqual([{ name: INVITE_COOKIE, path: '/' }]);
    expect(await claimKeptInvite('tok')).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('drops a cookie that is not a code without claiming anything', async () => {
    jar.set(INVITE_COOKIE, 'not-a-code');
    expect(await claimKeptInvite('tok')).toBeNull();
    expect(calls).toHaveLength(0);
    expect(jar.has(INVITE_COOKIE)).toBe(false);
  });

  it('forgets nothing when there is no cookie', async () => {
    await forgetInvite();
    expect(deleted).toHaveLength(0);
  });
});

describe('the claim', () => {
  it('answers each of core-api’s outcomes', async () => {
    const cases: [number, string | undefined, string][] = [
      [200, undefined, 'invited'],
      [401, 'UNAUTHENTICATED', 'signed_out'],
      [404, 'INVITE_UNKNOWN', 'unknown'],
      [409, 'ALREADY_INVITED', 'already'],
      [409, 'INVITE_SELF', 'self'],
      [409, 'INVITE_EXISTING_ACCOUNT', 'existing'],
      [400, 'VALIDATION', 'unknown'],
      [404, undefined, 'unknown'],
      [409, 'SOMETHING_NEW', 'unavailable'],
      [503, undefined, 'unavailable'],
    ];
    for (const [status, code, outcome] of cases) {
      expect(inviteOutcome(status, code ? refused(code) : undefined)).toBe(outcome);
    }
  });

  it('says unavailable when core-api cannot be reached', async () => {
    answer = async () => {
      throw new Error('down');
    };
    expect(await claimInvite('tok', 'K7MP3QXA')).toBe('unavailable');
  });

  it('reads the attribution, or null when there is none or core-api cannot answer', async () => {
    mine = async () => ({ data: { attribution: { sellerName: 'Tiles & Co' } } });
    expect(await myInvite('tok')).toEqual({ sellerName: 'Tiles & Co' });
    mine = async () => ({ data: { attribution: null } });
    expect(await myInvite('tok')).toBeNull();
    mine = async () => ({});
    expect(await myInvite('tok')).toBeNull();
    mine = async () => {
      throw new Error('down');
    };
    expect(await myInvite('tok')).toBeNull();
    expect(calls.every((c) => c.method === 'GET' && c.path === '/v1/me/supplier-invite')).toBe(
      true,
    );
  });
});

describe('the Trade page’s notices', () => {
  it('carries the outcome to the Trade page and reads back only ours', () => {
    expect(invitedPath('already')).toBe('/account/trade?invited=already#application');
    expect(inviteOutcomeOf('invited')).toBe('invited');
    expect(inviteOutcomeOf('existing')).toBe('existing');
    expect(inviteOutcomeOf('hasOwnProperty')).toBeNull();
    expect(inviteOutcomeOf('<b>hi</b>')).toBeNull();
    expect(inviteOutcomeOf(undefined)).toBeNull();
  });

  it('names the seller and the fast track once invited', () => {
    expect(inviteNotices('invited', { sellerName: 'Tiles & Co' }, true, 'en')).toEqual([
      'Invited by Tiles & Co: your application is fast-tracked.',
    ]);
  });

  it('says so from the attribution alone, as on a later visit', () => {
    expect(inviteNotices(null, { sellerName: 'Tiles & Co' }, true, 'en')).toEqual([
      invitedBy('Tiles & Co', 'en'),
    ]);
  });

  it('says a supplier invited them when the name or the attribution is not to hand', () => {
    const line = 'Invited by a supplier you buy from: your application is fast-tracked.';
    expect(inviteNotices(null, { sellerName: null }, true, 'en')).toEqual([line]);
    expect(inviteNotices('invited', null, true, 'en')).toEqual([line]);
  });

  it('keeps the first seller and says the new link was not added', () => {
    expect(inviteNotices('already', { sellerName: 'Tiles & Co' }, true, 'en')).toEqual([
      invitedBy('Tiles & Co', 'en'),
      inviteRefusals('en').already,
    ]);
  });

  it('says gently why a link was not added, never blocking the application', () => {
    for (const outcome of ['existing', 'unknown', 'self', 'unavailable', 'signed_out'] as const) {
      const notes = inviteNotices(outcome, null, true, 'en');
      expect(notes).toEqual([inviteRefusals('en')[outcome]]);
      expect(notes[0]).toMatch(/apply as usual\.$/);
    }
    expect(inviteRefusals('en').existing).toContain('older');
    expect(inviteRefusals('en').unknown).toContain('could not find');
  });

  it('drops the fast track once the application is decided (V5)', () => {
    expect(inviteNotices(null, { sellerName: 'Tiles & Co' }, false, 'en')).toEqual([]);
    expect(inviteNotices('invited', { sellerName: 'Tiles & Co' }, false, 'en')).toEqual([]);
  });

  it('says nothing without an invite', () => {
    expect(inviteNotices(null, null, true, 'en')).toEqual([]);
  });
});
