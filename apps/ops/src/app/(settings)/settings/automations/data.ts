// The automations console's reads (adaptability.md §6.3, R3-29): what a rule may start on, the
// staff to assign to, the rules and endpoints on the register, once per request. Reads never
// throw: an outage comes back empty with a code for the page.
import 'server-only';
import { cache } from 'react';
import { errorCode } from '../../../../lib/messages';
import { can, coreApi, identity, type Staff } from '../../../../lib/server';

export interface TriggerChoice {
  type: string;
  label: string;
}

export interface StaffChoice {
  userId: string;
  name: string;
}

/** The events rules start on and the core fields they set (`GET /admin/automations/triggers`). */
export const automationTriggers = cache(
  async (
    token: string,
  ): Promise<{ events: TriggerChoice[]; coreFields: { field: string; label: string }[] }> => {
    try {
      const { data } = await coreApi(token).GET('/admin/automations/triggers');
      return { events: data?.events ?? [], coreFields: data?.coreFields ?? [] };
    } catch {
      return { events: [], coreFields: [] };
    }
  },
);

/** Staff to pick for assignments and tasks: Identity's list, for those who manage staff. */
export const staffChoices = cache(async (staff: Staff): Promise<StaffChoice[]> => {
  if (!can(staff, 'staff:manage')) return [];
  try {
    const { data } = await identity(staff.token).GET('/admin/staff');
    return (data?.staff ?? [])
      .map((s) => ({ userId: s.userId, name: s.displayName ?? s.userId }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
});

/** A kind's definitions on the register: drafts and those in force. */
export async function itemsOf(token: string, kind: 'automation' | 'webhook_endpoint') {
  try {
    const { data, error } = await coreApi(token).GET('/admin/customise/items', {
      params: { query: { kind } },
    });
    return data
      ? { items: data.items.filter((i) => i.status !== 'disabled'), error: undefined }
      : { items: [], error: errorCode(error) };
  } catch {
    return { items: [], error: 'automations_unavailable' };
  }
}

/** The keys of webhook endpoints in force, for a rule's `call_webhook`. */
export async function endpointsInForce(token: string): Promise<string[]> {
  const { items } = await itemsOf(token, 'webhook_endpoint');
  return items.filter((i) => i.status === 'active').map((i) => i.key);
}
