// Dependencies for building the app without a database or real keys, e.g. to export its
// OpenAPI document. Nothing here connects anywhere until a route is called.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServiceDb } from '@platform/db-kit';
import { systemClock } from '@platform/kernel';
import type { IdentityDeps } from './app';
import { createServiceTokenSigner } from './auth/service-tokens';
import { createCrypto } from './crypto';
import { memoryMessenger } from './messenger';

export async function offlineDeps(): Promise<{ deps: IdentityDeps; close(): Promise<void> }> {
  const service = createServiceDb({
    connectionString: 'postgres://offline@127.0.0.1:9/offline',
    schema: 'identity',
  });
  const key = () => randomBytes(32).toString('base64');
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    deps: {
      db: service.db,
      crypto: createCrypto({ hmacKey: key(), dataKey: key() }),
      clock: systemClock,
      messenger: memoryMessenger(),
      signer: await createServiceTokenSigner(pem, systemClock),
    },
    close: () => service.close(),
  };
}
