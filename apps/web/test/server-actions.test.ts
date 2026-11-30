// Every server action on the site (sign-in, the lead form, claims, reviews) shares one body limit
// (R1-52 APP-16). Photos go through /api/uploads one at a time, so the limit stays Next's 1 MB.
import { describe, expect, it } from 'vitest';
import config from '../next.config';

describe('server actions', () => {
  it('take at most Next’s default 1 MB body', () => {
    expect(config.experimental?.serverActions?.bodySizeLimit).toBe('1mb');
  });

  it('leave the middleware’s body limit at Next’s default', () => {
    expect(config.experimental ?? {}).not.toHaveProperty('middlewareClientMaxBodySize');
  });
});
