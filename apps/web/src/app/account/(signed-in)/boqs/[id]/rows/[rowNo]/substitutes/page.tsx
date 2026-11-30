// A BOQ row's substitutes (docs/design/grounded-assistance.md §3.1; plan TD-20): the row's
// product, the interchangeable products offered at the visitor's place now with their recorded
// differences, the buyer's approval of one, and an AI note on the differences that the buyer may
// ask for. The table needs no AI; the note never replaces it. For a business's BOQ the business
// is the one in the link (`for`), made the session's as the BOQ's own page does.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  AccountHead,
  AccountPage,
  Notice,
  Panel,
} from '../../../../../../../../components/account/ds';
import { NotePanel } from '../../../../../../../../components/account/note-panel';
import {
  approvalFormId,
  SubstitutesReview,
} from '../../../../../../../../components/account/substitutes-view';
import { tradeAssist } from '../../../../../../../../i18n/messages/trade-assist';
import { getT } from '../../../../../../../../i18n/server';
import { BOQ_ID, rowNoOf, substitutionErrorKey } from '../../../../../../../../lib/account/assist';
import { coreApi, requireCustomer } from '../../../../../../../../lib/account/session';
import { visitorPlace } from '../../../../../../../../lib/site-data';
import { explainSubstitutes } from '../../../../substitutes-actions';
import { boqOrgsOf } from '../../../../org';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(tradeAssist);
  return { title: t('metaTitle') };
}

export default async function BoqRowSubstitutesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; rowNo: string }>;
  searchParams: Promise<{ for?: string; done?: string; error?: string }>;
}) {
  const [{ id, rowNo: rawRowNo }, search, t, { place }] = await Promise.all([
    params,
    searchParams,
    getT(tradeAssist),
    visitorPlace(),
  ]);
  const rowNo = rowNoOf(rawRowNo);
  if (!BOQ_ID.test(id) || rowNo === null) notFound();
  const customer = await requireCustomer(`/account/boqs/${id}/rows/${rowNo}/substitutes`);
  if (search.for) await boqOrgsOf(customer.token, search.for);
  const { data: view, response } = await coreApi(customer.token).GET(
    '/v1/boqs/{id}/rows/{rowNo}/substitutes',
    {
      params: {
        path: { id, rowNo },
        query: { city: place.city, ...(place.pincode ? { pincode: place.pincode } : {}) },
      },
    },
  );
  // A row with no product yet, or whose product is no longer on sale (422), has no substitutes
  // page: the BOQ's own page says what to do.
  if (response.status === 404 || response.status === 409 || response.status === 422) notFound();
  // i18n-ignore: a developer error for the logs, never shown
  if (!view) throw new Error(`substitutes failed with HTTP ${response.status}`);
  const problem = substitutionErrorKey(search.error);
  const boqHref = `/account/boqs/${id}${
    search.for ? `?${new URLSearchParams({ for: search.for }).toString()}` : ''
  }`;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: boqHref, label: t('backLabel') }}
        title={t('title', { rowNo })}
        lede={t('lede')}
      />
      {search.done ? <Notice tone="success">{t('done')}</Notice> : null}
      {problem ? <Notice tone="danger">{t(problem)}</Notice> : null}
      {view.enabled ? (
        <>
          <SubstitutesReview view={view} city={place.city} orgId={search.for ?? null} />
          {view.notes && view.substitutes.length > 0 ? (
            <Panel id="substitutes-note" title={t('noteTitle')}>
              <NotePanel
                action={explainSubstitutes}
                fields={{ boqId: id, rowNo: String(rowNo) }}
                variant="substitutes"
                approvalForms={view.substitutes.map((s) => approvalFormId(s.product.variantId))}
              />
            </Panel>
          ) : null}
        </>
      ) : (
        <Notice tone="info">{t('off')}</Notice>
      )}
    </AccountPage>
  );
}
