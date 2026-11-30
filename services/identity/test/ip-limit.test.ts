import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness({ otpPolicy: { perIp: { max: 3, windowMs: 3_600_000 } } });
});
afterAll(async () => {
  await h?.close();
});

describe('per-IP OTP limit', () => {
  it('stops one address from requesting codes for many numbers', async () => {
    const statuses: number[] = [];
    for (const n of [1, 2, 3, 4]) {
      const res = await h.client().POST('/v1/auth/otp/request', {
        body: { kind: 'phone', value: `+9199000000${n.toString().padStart(2, '0')}` },
      });
      statuses.push(res.response.status);
      if (n === 4) expect(res.error?.error.code).toBe('OTP_RATE_LIMITED');
    }
    expect(statuses).toEqual([200, 200, 200, 429]);

    h.clock.advance(3_600_001);
    const later = await h.client().POST('/v1/auth/otp/request', {
      body: { kind: 'phone', value: '+919900000099' },
    });
    expect(later.response.status).toBe(200);
  });
});
