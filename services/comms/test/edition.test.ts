// The edition in Comms (docs/design/editions.md §4.3): project threads only with Projects. The
// routing cases of both products stay (an absent product sends no events); Combined is the
// messaging suite's own run (E4).
import type { Edition } from '@platform/kernel';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});

const PROJECT = 'prj_01M4T000000000000000000ED1';
const MESSAGE = 'cmg_01M4T000000000000000000ED1';
const auth = { authorization: 'Bearer svc-core-api' };

async function inEdition(edition: Edition, use: (app: Harness['app']) => Promise<void>) {
  const app = await buildApp({ ...h.deps, edition });
  try {
    await use(app);
  } finally {
    await app.close();
  }
}

describe('project threads per edition', () => {
  it('refuses every project-thread route in Materials with FEATURE_OFF', async () => {
    await inEdition('materials', async (app) => {
      const responses = [
        await app.inject({
          method: 'GET',
          url: `/internal/project-threads/${PROJECT}/messages`,
          headers: auth,
        }),
        await app.inject({
          method: 'POST',
          url: `/internal/project-threads/${PROJECT}/messages`,
          headers: auth,
          payload: {
            participants: { customerId: 'usr_01M4T000000000000000000CST', vendorOrgId: null },
            author: { kind: 'customer', ref: 'usr_01M4T000000000000000000CST' },
            body: 'Hello',
            clientId: '00000000-0000-4000-8000-0000000000e1',
          },
        }),
        await app.inject({
          method: 'POST',
          url: `/internal/project-threads/messages/${MESSAGE}/withhold`,
          headers: auth,
          payload: {},
        }),
      ];
      for (const res of responses) {
        expect(res.statusCode, res.body).toBe(403);
        expect(res.json().error).toMatchObject({
          code: 'FEATURE_OFF',
          details: { part: 'projects' },
        });
      }
    });
  });

  it('answers project threads in Projects', async () => {
    await inEdition('projects', async (app) => {
      const read = await app.inject({
        method: 'GET',
        url: `/internal/project-threads/${PROJECT}/messages`,
        headers: auth,
      });
      expect(read.statusCode, read.body).toBe(200);
      expect(read.json()).toEqual({ conversationId: null, messages: [] });
    });
  });
});
