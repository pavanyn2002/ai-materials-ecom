'use client';
// FG-06's banner (docs/design/seller-invoicing.md §5): the written authority or turnover band to
// act on, shown where it matters (`bannerShowsOn`): the overview, Invoicing, and the order pages
// while dispatch is stopped. On Invoicing itself the link to it is left out.
import { Alert } from '@brand/site-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { bannerShowsOn, INVOICING_PATH } from '../lib/invoicing';

export function InvoicingBanner({
  text,
  blocksDispatch,
}: {
  text: string;
  blocksDispatch: boolean;
}) {
  const path: string | null = usePathname();
  if (path === null || !bannerShowsOn(path, blocksDispatch)) return null;
  return (
    <Alert tone="warning" role="note" data-testid="invoicing-banner">
      {text}
      {path === INVOICING_PATH ? null : (
        <>
          {' '}
          <Link href={INVOICING_PATH} className="font-medium underline underline-offset-4">
            Open Invoicing
          </Link>
        </>
      )}
    </Alert>
  );
}
