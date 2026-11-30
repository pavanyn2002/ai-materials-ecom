// The Settings console's reads (configuration.md §4.1): the registry once per request, since the
// navigation and every page are generated from it. The folder imports only lib/server.ts, its
// pure rules and @brand/ui, so it can be lifted into an app of its own (Q2). Reads never throw: a
// core-api outage comes back as `failed` (or the `settings_unavailable` code), so a page says the
// settings are unavailable instead of "not found" or a crash.
import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { errorCode } from '../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../lib/server';
import type { SettingDefinition } from '../../../lib/settings';

/**
 * The settings pages' viewer: staff holding config:read. The layout also admits staff who read
 * only Customise (customise:read, adaptability.md §3); they see Customise and Approvals alone, and
 * any other settings page sends them to Customise. Every other staff member is sent to Approvals.
 */
export async function requireSettingsReader() {
  const staff = await requireStaff();
  if (!can(staff, 'config:read')) {
    if (can(staff, 'customise:read')) redirect('/settings/customise');
    redirect('/settings/approvals');
  }
  return staff;
}

/** The Customise pages' viewer (customise:read); anyone else has only Approvals here (R3-27). */
export async function requireCustomiseReader() {
  const staff = await requireStaff();
  if (!can(staff, 'customise:read')) notFound();
  return staff;
}

export const registry = cache(
  async (token: string): Promise<{ definitions: SettingDefinition[]; failed: boolean }> => {
    try {
      const { data } = await coreApi(token).GET('/admin/settings/registry');
      return { definitions: data?.settings ?? [], failed: !data };
    } catch {
      return { definitions: [], failed: true };
    }
  },
);

/** One key's definition; `failed` when the registry could not be read, so absence means nothing. */
export async function definitionOf(token: string, key: string) {
  const { definitions, failed } = await registry(token);
  return { definition: definitions.find((d) => d.key === key), failed };
}

/** A core-api read with its refusal as a code; an unreachable core-api is `settings_unavailable`. */
export async function attempt<T>(
  call: () => Promise<{ data?: T; error?: unknown }>,
): Promise<{ data: T | undefined; error: string | undefined }> {
  try {
    const { data, error } = await call();
    return data === undefined ? { data, error: errorCode(error) } : { data, error: undefined };
  } catch {
    return { data: undefined, error: 'settings_unavailable' };
  }
}
