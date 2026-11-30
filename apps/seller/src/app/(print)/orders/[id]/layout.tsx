// A project order's printouts (S1): a link between the products (editions.md §5 L11), so they are
// not found where the edition leaves the link out.
import type { ReactNode } from 'react';
import { requirePart } from '../../../../lib/api';

export default async function EditionGuard({ children }: { children: ReactNode }) {
  await requirePart('link.projectMaterials');
  return children;
}
