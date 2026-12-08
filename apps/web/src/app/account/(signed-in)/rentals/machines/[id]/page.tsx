// One machine for hire (docs/design/equipment-rental.md §3, §4; TX-06 screens): its rates and what
// comes with it, what is taken in the next 30 days (numbers only, I8), and the ask form. The form
// comes back here by GET with the values typed; core-api prices them (I3) and the page offers to
// ask the owner with exactly those values. A refusal of the price is said in words.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AccountHead, AccountPage, Notice, Panel } from '../../../../../../components/account/ds';
import {
  AskForm,
  kindName,
  MachineOffer,
  QuoteAndAsk,
  Taken,
} from '../../../../../../components/account/rental-view';
import { accountRentals } from '../../../../../../i18n/messages/account-rentals';
import { getLocale, getT } from '../../../../../../i18n/server';
import { errorCode, errorText } from '../../../../../../lib/account/messages';
import {
  ASK_FIELDS,
  askFrom,
  busyPeriods,
  MACHINE_ID,
  machinePath,
  MACHINES_PATH,
} from '../../../../../../lib/account/rentals';
import { coreApi, requireCustomer } from '../../../../../../lib/account/session';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(accountRentals);
  return { title: t('browseTitle') };
}

const DAY = 86_400_000;

export default async function MachinePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, search, locale, t] = await Promise.all([
    params,
    searchParams,
    getLocale(),
    getT(accountRentals),
  ]);
  if (!MACHINE_ID.test(id)) notFound();
  const customer = await requireCustomer(machinePath(id));
  const api = coreApi(customer.token);
  const read = await api.GET('/v1/rentals/equipment/{id}', { params: { path: { id } } });
  if (read.response.status === 404 || read.response.status === 403) notFound();
  if (!read.data) throw new Error(`machine failed with HTTP ${read.response.status}`);
  const machine = read.data;
  // Only the ask form's own fields, as text, are read from the query.
  const asked: Record<string, string> = {};
  for (const name of ASK_FIELDS) {
    const value = search[name];
    if (typeof value === 'string') asked[name] = value.trim();
  }
  const body = askFrom((name) => asked[name] ?? '');
  const from = new Date();
  const [calendar, quoted] = await Promise.all([
    api.GET('/v1/rentals/equipment/{id}/availability', {
      params: {
        path: { id },
        query: { from: from.toISOString(), to: new Date(from.getTime() + 30 * DAY).toISOString() },
      },
    }),
    body && typeof body !== 'string'
      ? api.POST('/v1/rentals/equipment/{id}/quote', { params: { path: { id } }, body })
      : Promise.resolve(null),
  ]);
  const error =
    typeof search.error === 'string'
      ? search.error
      : typeof body === 'string'
        ? body
        : quoted && !quoted.data
          ? errorCode(quoted.error)
          : undefined;
  return (
    <AccountPage>
      <AccountHead
        back={{ href: MACHINES_PATH, label: t('browseTitle') }}
        eyebrow={kindName(t, machine.kind)}
        title={machine.title}
        lede={[machine.makeModel, machine.city, machine.locationNote].filter(Boolean).join(' · ')}
      />
      {error ? <Notice tone="danger">{errorText(error, locale)}</Notice> : null}
      {machine.description ? <p className="text-sm text-ink">{machine.description}</p> : null}
      <MachineOffer machine={machine} />
      <Panel id="taken" title={t('takenTitle')}>
        <Taken
          busy={busyPeriods(calendar.data?.segments ?? [], machine.units)}
          units={machine.units}
        />
      </Panel>
      <Panel id="ask" title={t('askTitle')} lede={t('askLede')}>
        <AskForm machine={machine} asked={asked} />
      </Panel>
      {quoted?.data && body && typeof body !== 'string' ? (
        <Panel id="price" title={t('quoteTitle')} tone="raised">
          <QuoteAndAsk machineId={machine.id} body={body} quote={quoted.data} />
        </Panel>
      ) : null}
    </AccountPage>
  );
}
