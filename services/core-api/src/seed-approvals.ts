// `pnpm seed:approvals`: one approval policy per process as a draft (docs/design/adaptability.md
// §6.2, R3-26), equal to the shipped policy (today's flow: the coded approver alone). Policies are
// two-person, so an admin activates the drafts in the console; until then the same shipped policy
// applies. Keys that ever had a revision are left alone.
import { createServiceDb } from '@platform/db-kit';
import { systemClock } from '@platform/kernel';
import { z } from 'zod';
import {
  APPROVAL_POLICY,
  APPROVAL_PROCESSES,
  createCoreCustomise,
  createCoreSettings,
  DB_SCHEMA,
} from './app';
import { seedApprovalPolicies, type ItemKind } from './modules/customise';

const { DATABASE_URL } = z.object({ DATABASE_URL: z.url() }).parse(process.env);
const service = createServiceDb({ connectionString: DATABASE_URL, schema: DB_SCHEMA });
const settings = createCoreSettings({ db: service.db, clock: systemClock });
const customise = createCoreCustomise({ db: service.db, clock: systemClock, settings });
try {
  await settings.start();
  await customise.start();
  const created = await seedApprovalPolicies(
    customise,
    APPROVAL_POLICY as ItemKind,
    APPROVAL_PROCESSES,
  );
  process.stdout.write(`${JSON.stringify({ created })}\n`);
} finally {
  customise.stop();
  settings.stop();
  await service.close();
}
