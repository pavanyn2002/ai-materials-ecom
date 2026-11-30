// pnpm staff:create --email asha@example.in --name "Asha" --roles admin
// Creates the first admin (or any staff account) before Ops exists. They sign in with the IdP.
import { createServiceDb } from '@platform/db-kit';
import { systemClock } from '@platform/kernel';
import { SERVICE_NAME } from './app';
import { loadConfig, staffSsoConfig } from './config';
import { createCrypto } from './crypto';
import { isStaffRole, type StaffRole } from './roles';
import { provisionStaff } from './staff/service';

const arg = (flag: string) => {
  const index = process.argv.indexOf(flag);
  return index > -1 ? process.argv[index + 1] : undefined;
};
const email = arg('--email');
const displayName = arg('--name');
const roles = (arg('--roles') ?? '').split(',').filter(Boolean);
if (!email || !displayName || roles.length === 0 || !roles.every(isStaffRole)) {
  process.stderr.write(
    'usage: pnpm staff:create --email <email> --name <name> --roles admin[,finance,...]\n',
  );
  process.exit(2);
}

const config = loadConfig();
const service = createServiceDb({ connectionString: config.DATABASE_URL, schema: SERVICE_NAME });
try {
  const domains = staffSsoConfig(config)?.emailDomains;
  const created = await provisionStaff(
    service.db,
    createCrypto({ hmacKey: config.IDENTITY_HMAC_KEY, dataKey: config.IDENTITY_DATA_KEY }),
    { email, displayName, roles: roles as StaffRole[] },
    systemClock,
    domains ? { emailDomains: domains } : {},
  );
  process.stdout.write(`${JSON.stringify(created)}\n`);
} finally {
  await service.close();
}
