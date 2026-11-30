// A record type of a product this deployment's edition leaves out is not found (editions.md §4.4):
// its records' own list is, so their fields are too. Unknown types are each page's to refuse.
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { recordTypeOf } from '../../../../lib/custom-fields';
import { opsPathOn } from '../../../../lib/edition';
import { edition } from '../../../../lib/server';

export default async function RecordTypeLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ recordType: string }>;
}) {
  const record = recordTypeOf((await params).recordType);
  if (record && !opsPathOn(await edition(), record.list)) notFound();
  return children;
}
