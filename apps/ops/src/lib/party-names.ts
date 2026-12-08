// Businesses' legal names by org id, for screens that would otherwise show a raw `org_…` id
// (FI-07): a payout's payee is a vendor or a seller, and an invoice's recipient may be either.
// Only those who may read the network get names; everyone else sees ids. Never throws: an outage
// leaves the ids.
import 'server-only';
import { cache } from 'react';
import { can, coreApi, type Staff } from './server';

/** Vendors', sellers' and trade buyers' legal names by org id; empty without network:read. */
export const partyNames = cache(async (staff: Staff): Promise<Map<string, string>> => {
  if (!can(staff, 'network:read')) return new Map();
  try {
    const { data } = await coreApi(staff.token).GET('/admin/network/parties', {
      params: { query: {} },
    });
    return new Map((data?.parties ?? []).map((p) => [p.orgId, p.legalName]));
  } catch {
    return new Map();
  }
});
