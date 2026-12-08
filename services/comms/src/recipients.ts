// Who to send to (design §2, §4.1). Users and organisations resolve through Identity's internal
// API at send time, so Communications never keeps addresses; staff lists come from the settings
// register, else config.
import type { createIdentityClient } from '@platform/contracts/clients/identity';
import { shippedCommsSettings, staffLists, type CommsSettings } from './settings';

export interface Recipient {
  /** The reference that was resolved: a user, an organisation, or `list:<name>`. */
  ref: string;
  userId: string | null;
  email: string | null;
  phone: string | null;
  /** The person's language tag from Identity (R3-02); staff lists have none (English). */
  locale?: string | null | undefined;
  /**
   * The kinds of organisation the person is an active member of (`vendor`, `seller`, …), from
   * Identity: a link that differs by app is chosen by it (routing.ts `variablesFor`).
   */
  orgKinds?: string[] | null | undefined;
}

export interface RecipientResolver {
  /** Users resolve to themselves; organisations to their owners; lists to their addresses. */
  resolve(refs: string[]): Promise<Recipient[]>;
}

export const isList = (ref: string) => ref.startsWith('list:');

/** Static staff lists, e.g. `{ finance: ['finance@brand.in'] }` from FINANCE_ALERT_EMAILS. */
export function listRecipients(lists: Record<string, string[]>, ref: string): Recipient[] {
  return (lists[ref.slice('list:'.length)] ?? []).map((email) => ({
    ref,
    userId: null,
    email,
    phone: null,
  }));
}

export function identityResolver(
  identity: ReturnType<typeof createIdentityClient>,
  lists: Record<string, string[]>,
  /** The register's lists (`comms.lists.*`, configuration.md S3), which win when not empty. */
  settings: CommsSettings = shippedCommsSettings,
): RecipientResolver {
  return {
    async resolve(refs) {
      const current = refs.some(isList) ? await staffLists(settings, lists) : lists;
      const fromLists = refs.filter(isList).flatMap((ref) => listRecipients(current, ref));
      const parties = refs.filter((ref) => !isList(ref));
      if (parties.length === 0) return fromLists;
      const { data, response } = await identity.POST('/internal/recipients', {
        body: { refs: parties },
      });
      if (!data) throw new Error(`recipient lookup failed with HTTP ${response.status}`);
      return [...data.recipients, ...fromLists];
    },
  };
}
