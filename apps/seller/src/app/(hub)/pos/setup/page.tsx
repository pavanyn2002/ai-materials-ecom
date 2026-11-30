// The counter's set-up (seller-pos.md §4, Q1–Q3): your own series and UPI id, the tablets that
// bill from each shop with the blocks of numbers each holds, and where to open the counter.
// Owners change it; members see it. In the app's look (TF-UI-40): the series and the tablets as
// panels, each tablet a card with its blocks and its way to the counter.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Done,
  FIELD,
  FIELD_ROW,
  HINT,
  HUB_CONTROL,
  HubHead,
  Muted,
  NotDone,
  Page,
  Panel,
  STEP_FORM,
  Surface,
  TEXT_LINK,
  cn,
  hubCta,
} from '../../../../components/ds';
import { locations } from '../../../../lib/api';
import { count, moment } from '../../../../lib/format';
import { errorText, noticeText } from '../../../../lib/messages';
import { coreApi, requireSeller } from '../../../../lib/session';
import { closeBlock, registerDevice, retireDevice, savePosSettings } from '../actions';
import { PosNav } from '../pos-nav';

export const metadata: Metadata = { title: 'Counter set-up' };

type Search = Promise<Record<string, string | undefined>>;

const LEDE =
  'Bill walk-in customers on a tablet from the stock you sell here, in your own invoice series. ' +
  'The money is yours: cash, your UPI id, your card terminal or credit on your book. ' +
  'We never hold it.';

async function read(token: string, orgId: string) {
  const { data } = await coreApi(token).GET('/v1/orgs/{orgId}/pos', {
    params: { path: { orgId } },
  });
  return data;
}

type Pos = NonNullable<Awaited<ReturnType<typeof read>>>;
type Device = Pos['devices'][number];
type Place = Awaited<ReturnType<typeof locations>>[number];

/** One tablet's card inside the panel. */
// i18n-ignore: class names
const TABLET =
  'rounded-container border-border bg-surface-sunken flex min-w-0 flex-col gap-3 border p-4';

function Series({ settings, owner }: { settings: Pos['settings']; owner: boolean }) {
  return (
    <Panel id="pos-series" title="Your series and UPI">
      <form action={savePosSettings} className={STEP_FORM}>
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>Bill prefix</span>
            <input
              name="prefix"
              defaultValue={settings.prefix}
              maxLength={3}
              required
              disabled={!owner}
              className={HUB_CONTROL}
            />
            <small className={cn(HINT, '[overflow-wrap:anywhere]')}>
              Bills read {settings.prefix}/YYYY/000001, credit notes {settings.prefix}R/YYYY/000001.
            </small>
          </label>
          <label className={FIELD}>
            <span>Numbers per block</span>
            <input
              name="blockSize"
              type="number"
              min={10}
              max={500}
              defaultValue={settings.blockSize}
              disabled={!owner}
              className={HUB_CONTROL}
            />
            <small className={HINT}>
              A tablet holds two blocks: twice this many bills with no signal.
            </small>
          </label>
        </div>
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>Your UPI id</span>
            <input
              name="upiId"
              defaultValue={settings.upiId ?? ''}
              placeholder="shop@okbank"
              disabled={!owner}
              className={HUB_CONTROL}
            />
          </label>
          <label className={FIELD}>
            <span>Name it pays</span>
            <input
              name="upiName"
              defaultValue={settings.upiName ?? ''}
              maxLength={60}
              disabled={!owner}
              className={HUB_CONTROL}
            />
          </label>
        </div>
        {owner ? (
          <button type="submit" className={hubCta('brand')}>
            Save counter settings
          </button>
        ) : null}
      </form>
    </Panel>
  );
}

function deviceState(d: Device): string {
  if (d.status === 'retired') return 'Retired';
  return d.lastSyncedAt ? `Synced ${moment(d.lastSyncedAt)}` : 'Not synced yet';
}

function Tablet({ d, shop, owner }: { d: Device; shop: string; owner: boolean }) {
  return (
    <li className={TABLET}>
      <p className="text-sm [overflow-wrap:anywhere] text-ink">
        <strong className="font-semibold">{d.name}</strong> · {shop} · {deviceState(d)}
      </p>
      {d.blocks.length > 0 ? (
        <ul className="flex flex-col gap-2 text-sm">
          {d.blocks.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 text-ink">
              <span className="[overflow-wrap:anywhere]">
                Numbers {b.first} to {b.last}: {count(b.synced)} synced
              </span>
              {owner ? (
                <form action={closeBlock} className="inline-flex">
                  <input type="hidden" name="blockId" value={b.id} />
                  <button type="submit" className={hubCta('outline', 'sm')}>
                    Close block
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {d.status === 'active' ? (
        <div className="flex flex-wrap items-center gap-3">
          {/* A full page load: the counter is its own app shell, kept by the service worker. */}
          <a className={hubCta('brand', 'sm')} href={`/pos?device=${d.id}`}>
            Open the counter on this tablet
          </a>
          {owner ? (
            <form action={retireDevice} className="inline-flex">
              <input type="hidden" name="deviceId" value={d.id} />
              <button type="submit" className={hubCta('outline', 'sm')}>
                Retire {d.name}
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Register({ open }: { open: readonly Place[] }) {
  return (
    <form action={registerDevice} className={STEP_FORM} aria-label="Register a tablet">
      <div className={FIELD_ROW}>
        <label className={FIELD}>
          <span>Shop</span>
          <select name="locationId" required className={HUB_CONTROL}>
            {open.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.code})
              </option>
            ))}
          </select>
        </label>
        <label className={FIELD}>
          <span>Tablet name</span>
          <input
            name="name"
            maxLength={60}
            required
            placeholder="Counter 1"
            className={HUB_CONTROL}
          />
        </label>
      </div>
      <button type="submit" className={hubCta('outline')} disabled={open.length === 0}>
        Register tablet
      </button>
      {open.length === 0 ? (
        <Muted>
          Add the shop as a{' '}
          <Link href="/locations" className={TEXT_LINK}>
            pickup address
          </Link>{' '}
          first.
        </Muted>
      ) : null}
    </form>
  );
}

function Tablets({ data, places, owner }: { data: Pos; places: readonly Place[]; owner: boolean }) {
  const open = places.filter((p) => p.status === 'active');
  const shop = (id: string) => places.find((p) => p.id === id)?.name ?? 'A closed address';
  return (
    <Panel id="pos-tablets" title="Tablets">
      {data.devices.length === 0 ? <p className="text-sm text-ink">No tablet yet.</p> : null}
      {data.devices.length > 0 ? (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {data.devices.map((d) => (
            <Tablet key={d.id} d={d} shop={shop(d.locationId)} owner={owner} />
          ))}
        </ul>
      ) : null}
      {owner ? <Register open={open} /> : null}
      <Muted>
        Sync a tablet before retiring it: numbers it holds but has not synced are voided and
        reported as cancelled.
      </Muted>
    </Panel>
  );
}

export default async function PosSetupPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/pos/setup');
  const [data, places] = await Promise.all([read(seller.token, seller.org.id), locations(seller)]);
  const owner = seller.isOwner;

  return (
    <Page>
      <Done text={noticeText(params.notice)} />
      <NotDone text={errorText(params.error)} />
      <HubHead title="Counter set-up" lede={LEDE}>
        <PosNav current="/pos/setup" />
      </HubHead>
      {!data ? (
        <NotDone text="The counter is unavailable for a moment; refresh to try again." />
      ) : (
        <>
          {!data.heading ? (
            <Surface>
              <p className="text-sm text-ink">
                Bills carry your GSTIN: finish your{' '}
                <Link href="/onboarding#business" className={TEXT_LINK}>
                  business details
                </Link>{' '}
                first.
              </p>
            </Surface>
          ) : null}
          <Series settings={data.settings} owner={owner} />
          <Tablets data={data} places={places} owner={owner} />
        </>
      )}
    </Page>
  );
}
