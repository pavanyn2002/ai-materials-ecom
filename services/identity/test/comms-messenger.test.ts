import { fixedClock } from '@platform/kernel';
import { describe, expect, it } from 'vitest';
import { createServiceTokenSigner } from '../src/auth/service-tokens';
import { commsMessenger } from '../src/comms-messenger';
import { testSigningKey } from './harness';

describe('commsMessenger', () => {
  it('sends codes and invitations to Communications with a self-signed service token', async () => {
    const signer = await createServiceTokenSigner(testSigningKey(), fixedClock(new Date()));
    const calls: { authorization: string | null; body: unknown }[] = [];
    const messenger = commsMessenger({
      commsUrl: 'http://comms.test',
      signer,
      invitationsUrl: 'https://brand.example/invitations',
      fetch: async (request) => {
        calls.push({
          authorization: request.headers.get('authorization'),
          body: await request.json(),
        });
        return new Response(
          JSON.stringify({ notificationId: 'ntf_1', channel: 'sms', status: 'sent' }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        );
      },
    });

    await messenger.sendOtp({
      kind: 'phone',
      to: '+919900000001',
      code: '123456',
      purpose: 'login',
    });
    await messenger.sendInvite({
      kind: 'email',
      to: 'a@b.in',
      orgName: 'Sharma',
      role: 'member',
      inviterName: null,
      days: 14,
    });

    expect(calls.map((c) => c.body)).toEqual([
      {
        templateKey: 'otp.login',
        to: { kind: 'phone', value: '+919900000001' },
        variables: { code: '123456' },
      },
      {
        templateKey: 'org.invite',
        to: { kind: 'email', value: 'a@b.in' },
        // The invitation's life as Identity applied it, which the message states (S3).
        variables: {
          orgName: 'Sharma',
          role: 'member',
          link: 'https://brand.example/invitations',
          settings: { identity: { invites: { ttl_days: 14 } } },
        },
      },
    ]);
    const token = calls[0]?.authorization?.replace('Bearer ', '') as string;
    expect(await signer.verify(token)).toEqual({
      kind: 'service',
      clientId: 'identity',
      permissions: ['comms:send:direct'],
    });
  });

  it('throws when Communications refuses, so OTP delivery fails visibly', async () => {
    const signer = await createServiceTokenSigner(testSigningKey(), fixedClock(new Date()));
    const messenger = commsMessenger({
      commsUrl: 'http://comms.test',
      signer,
      invitationsUrl: 'https://brand.example/invitations',
      fetch: async () =>
        new Response(
          JSON.stringify({ error: { code: 'DELIVERY_FAILED', message: 'x', requestId: 'r' } }),
          {
            status: 502,
            headers: { 'content-type': 'application/json' },
          },
        ),
    });
    await expect(
      messenger.sendOtp({ kind: 'phone', to: '+919900000001', code: '123456', purpose: 'login' }),
    ).rejects.toThrow(/DELIVERY_FAILED/);
  });
});
