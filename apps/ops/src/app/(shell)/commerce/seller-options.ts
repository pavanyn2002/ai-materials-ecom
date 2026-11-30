// Sellers from Network for the commerce pages' pickers (price lists, offers); staff without
// network:read get null and type the organisation id instead.
import { can, coreApi, type Staff } from '../../../lib/server';

export async function sellerOptions(staff: Staff) {
  if (!can(staff, 'network:read')) return null;
  const res = await coreApi(staff.token).GET('/admin/network/parties', {
    params: { query: { kind: 'seller' } },
  });
  return (res.data?.parties ?? [])
    .map((p) => ({ value: p.orgId, label: `${p.legalName} (${p.status.replace('_', ' ')})` }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
