// The edition in Workers (docs/design/editions.md §4.3): read at start like every service, and room
// segmentation only with Materials; media, PDFs, exports and analytics run in every edition.
import { DEFAULT_EDITION } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { segmentationOn } from '../src/segmentation';

const env = {
  IDENTITY_URL: 'http://localhost:4001',
  WORKERS_CLIENT_ID: 'svc_workers',
  WORKERS_CLIENT_SECRET: 'x'.repeat(32),
};

describe('the edition in Workers', () => {
  it('reads PLATFORM_EDITION, the default when unset, and refuses anything else', () => {
    expect(loadConfig(env).PLATFORM_EDITION).toBe(DEFAULT_EDITION);
    expect(loadConfig({ ...env, PLATFORM_EDITION: 'projects' }).PLATFORM_EDITION).toBe('projects');
    expect(() => loadConfig({ ...env, PLATFORM_EDITION: 'both' })).toThrow(/PLATFORM_EDITION/);
  });

  it('starts room segmentation only where Materials is', () => {
    expect(segmentationOn('combined')).toBe(true);
    expect(segmentationOn('materials')).toBe(true);
    expect(segmentationOn('projects')).toBe(false);
  });
});
