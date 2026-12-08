// Sends Identity's messages through Communications (R0-07). Identity signs its own short-lived
// service token for the call, so it needs no client credentials of its own.
import { appLink, type AppDomains } from '@platform/contracts';
import { createCommsClient } from '@platform/contracts/clients/comms';
import type { ServiceTokenSigner } from './auth/service-tokens';
import type { Messenger } from './messenger';

interface SendBody {
  templateKey: string;
  to: { kind: 'phone' | 'email'; value: string };
  variables: Record<string, unknown>;
}

export function commsMessenger(options: {
  commsUrl: string;
  signer: ServiceTokenSigner;
  /** This deployment's app addresses: an invitation opens the app its business is joined in. */
  domains: AppDomains;
  fetch?: (request: Request) => Promise<Response>;
}): Messenger {
  const comms = createCommsClient({
    baseUrl: options.commsUrl,
    getToken: () =>
      options.signer.sign({ clientId: 'identity', permissions: ['comms:send:direct'] }),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });

  async function send(body: SendBody) {
    const { error, response } = await comms.POST('/internal/send', { body });
    if (!response.ok) {
      throw new Error(
        `Communications refused the message: ${error?.error.code ?? response.status}`,
      );
    }
  }

  return {
    sendOtp: ({ kind, to, code, purpose }) =>
      send({ templateKey: `otp.${purpose}`, to: { kind, value: to }, variables: { code } }),
    sendInvite: ({ kind, to, orgName, orgKind, role, days }) =>
      send({
        templateKey: 'org.invite',
        to: { kind, value: to },
        variables: {
          orgName,
          role,
          link: appLink(options.domains, { kind: 'invitation', orgKind }),
          // The life this invitation was given, which the message states (configuration.md S3).
          settings: { identity: { invites: { ttl_days: days } } },
        },
      }),
  };
}
