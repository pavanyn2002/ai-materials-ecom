// The counter (seller-pos.md §4.1). The page itself holds no business data, so the service worker
// may keep it for opening with no signal; the tablet reads its shop, numbers and catalogue from
// its own store and refreshes them through /api/pos when it can.
import type { Metadata } from 'next';
import { Terminal } from '../../../components/pos/terminal';
import { requireSeller } from '../../../lib/session';

export const metadata: Metadata = { title: 'Counter' };

export default async function PosPage() {
  await requireSeller('/pos');
  return <Terminal />;
}
