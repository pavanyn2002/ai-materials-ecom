// `pnpm migrate`: applies the CMS's Payload migrations, as `payload migrate` does. Payload's CLI
// loads the config through tsx's async loader, which on Node 22 now and then never settles and
// exits 0 having done nothing (3 runs in 10 on a Codespace); imported statically under tsx, it
// migrates every time.
import { getPayload } from 'payload';
import config from './payload.config';

process.env.PAYLOAD_MIGRATING = 'true';
const payload = await getPayload({ config, disableOnInit: true });
try {
  await payload.db.migrate();
  payload.logger.info('Done.');
} finally {
  await payload.destroy();
}
// Payload leaves timers behind (as its CLI does, it exits rather than wait for them).
process.exit(0);
