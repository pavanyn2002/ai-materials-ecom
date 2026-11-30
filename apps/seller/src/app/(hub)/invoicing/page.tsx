// Business › Invoicing (docs/design/seller-invoicing.md §5; FG-06): the business's invoicing
// settings. The written authority for the platform to issue its tax invoices, credit notes and
// debit notes in its name (accepted, withdrawn, its history), and the turnover band that decides
// whether its invoices to registered businesses get an IRN.
import type { Metadata } from 'next';
import { Done, HubHead, NotDone, Page } from '../../../components/ds';
import { InvoicingPanels } from '../../../components/invoicing-panel';
import { invoicingAuthority } from '../../../lib/api';
import { errorText, noticeText } from '../../../lib/messages';
import { requireSeller } from '../../../lib/session';

export const metadata: Metadata = { title: 'Invoicing' };

type Search = Promise<Record<string, string | undefined>>;

export default async function InvoicingPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/invoicing');
  const view = await invoicingAuthority(seller);
  return (
    <Page>
      <HubHead
        title="Invoicing"
        lede="How we issue your tax invoices to buyers: your written authority, and whether they need an IRN."
      />
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <InvoicingPanels
        view={view}
        owner={seller.isOwner}
        business={view ? seller.org.name : ''}
        from="/invoicing"
      />
    </Page>
  );
}
