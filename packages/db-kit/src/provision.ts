// One schema and one login role per service, with no grants across schemas (decision S4).
// Run with an admin connection: locally by `pnpm db:reset`, in AWS by the provisioning job.
import type pg from 'pg';
import { assertIdentifier } from './identifiers';

export interface ProvisionOptions {
  service: string;
  password: string;
}

export const roleFor = (service: string): string => `${service}_rw`;

export async function provisionService(admin: pg.Pool, options: ProvisionOptions): Promise<void> {
  assertIdentifier('service', options.service);
  const schema = options.service;
  const role = roleFor(options.service);
  const client = await admin.connect();
  try {
    const password = client.escapeLiteral(options.password);
    const exists = await client.query('select 1 from pg_roles where rolname = $1', [role]);
    await client.query(
      exists.rowCount
        ? `alter role ${role} with login password ${password}`
        : `create role ${role} with login password ${password}`,
    );
    // Needed on RDS, where the admin is not a superuser, to create a schema owned by the role.
    await client.query(`grant ${role} to current_user`);
    await client.query(`create schema if not exists ${schema} authorization ${role}`);
    await client.query(`alter role ${role} set search_path = ${schema}`);
    // Nobody but the admin may use or create objects in public.
    await client.query('revoke all on schema public from public');
  } finally {
    client.release();
  }
}
