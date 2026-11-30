// A new support request (support.md §4): what kind, a title, the message, and what it is about
// (one of the customer's own projects and a stage of it, quick jobs or materials orders). Opened
// from a "Get help with this" link, the page arrives with that chosen. In the site's look
// (TF-UI-12).
import type { Metadata } from 'next';
import {
  AccountHead,
  AccountPage,
  Muted,
  Notice,
  Surface,
} from '../../../../../components/account/ds';
import {
  CONTROL,
  cta,
  FIELD,
  FIELDSET,
  LEGEND,
  TEXT_LINK,
} from '../../../../../components/ds/styles';
import { careSupport } from '../../../../../i18n/messages/care-support';
import { getLocale, getT } from '../../../../../i18n/server';
import { day, SERVICE_FALLBACK } from '../../../../../lib/account/format';
import { whenText } from '../../../../../lib/account/jobs';
import { errorText } from '../../../../../lib/account/messages';
import { serviceNames } from '../../../../../lib/account/services';
import { coreApi, requireCustomer } from '../../../../../lib/account/session';
import {
  aboutOf,
  kindsWith,
  newRequestPath,
  preselect,
  type TicketKind,
} from '../../../../../lib/account/support';
import { storefrontSettings } from '../../../../../lib/site-data';
import { openTicket } from '../actions';
import { runtimeBrand } from '../../../../../lib/brand';
import { edition } from '../../../../../lib/edition';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(careSupport);
  return { title: t('getHelp') };
}

type Search = Promise<Record<string, string | undefined>>;

/** A kind of request as a card: the radio inside is the control; the chosen card says so. */
// i18n-ignore: class names
const KIND_CARD =
  'border-border bg-surface hover:border-border-strong has-checked:border-brand has-checked:bg-brand-soft has-focus-visible:ring-focus-ring flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm has-focus-visible:ring-3';

export default async function NewRequestPage({ searchParams }: { searchParams: Search }) {
  const [locale, t] = await Promise.all([getLocale(), getT(careSupport)]);
  const brand = await runtimeBrand();
  const query = await searchParams;
  const link = preselect(query);
  const customer = await requireCustomer(newRequestPath(link));
  const api = coreApi(customer.token);
  // Only the records of this edition's products may be attached (editions.md §5 L18).
  const { parts } = await edition();
  const [projects, jobs, orders, names, home, settings] = await Promise.all([
    parts.projects ? api.GET('/v1/projects').then((r) => r.data?.projects ?? []) : [],
    parts.projects ? api.GET('/v1/quick-jobs').then((r) => r.data?.jobs ?? []) : [],
    parts['link.projectMaterials']
      ? api.GET('/v1/materials-orders').then((r) => r.data?.orders ?? [])
      : [],
    serviceNames(),
    link.projectId && parts.projects
      ? api
          .GET('/v1/projects/{id}/home', { params: { path: { id: link.projectId } } })
          .then((r) => r.data)
      : undefined,
    storefrontSettings(),
  ]);
  const kinds = kindsWith(settings.grievanceResolveDays, locale);
  const milestones = home?.milestones ?? [];
  const officer = brand.support.grievanceOfficer;
  return (
    <AccountPage narrow>
      <AccountHead
        back={{ href: '/account/support', label: t('yourRequests') }}
        title={t('getHelp')}
        lede={t('lede')}
      />
      {query.error ? <Notice tone="danger">{errorText(query.error, locale)}</Notice> : null}
      <Surface>
        <form action={openTicket} className="flex flex-col gap-5">
          <fieldset className={FIELDSET}>
            <legend className={LEGEND}>{t('kindLegend')}</legend>
            <div className="grid grid-cols-1 gap-2">
              {(Object.keys(kinds) as TicketKind[]).map((kind) => (
                <label key={kind} className={KIND_CARD}>
                  <input
                    className="mt-0.5 size-4 shrink-0 accent-brand"
                    type="radio"
                    name="kind"
                    value={kind}
                    required
                    defaultChecked={kind === 'question'}
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <strong className="font-semibold text-ink">{kinds[kind].label}</strong>
                    <span className="text-ink-muted">{kinds[kind].line}</span>
                  </span>
                </label>
              ))}
            </div>
            <Muted>
              {t.rich('officer', {
                name: officer.name,
                email: officer.email,
                days: settings.grievanceResolveDays,
                mail: (chunks) => (
                  <a href={`mailto:${officer.email}`} className={TEXT_LINK}>
                    {chunks}
                  </a>
                ),
              })}
            </Muted>
          </fieldset>
          <label className={FIELD}>
            <span>{t('aboutLabel')}</span>
            <select className={CONTROL} name="about" defaultValue={aboutOf(link) ?? ''}>
              <option value="">{t('nothingParticular')}</option>
              {projects.length > 0 ? (
                <optgroup label={t('projects')}>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {names.get(p.serviceCode) ?? SERVICE_FALLBACK(p.serviceCode)} · {p.city}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {jobs.length > 0 ? (
                <optgroup label={t('quickJobs')}>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.packageName} · {whenText(j, locale)}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {orders.length > 0 ? (
                <optgroup label={t('materialsOrders')}>
                  {orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {t('fromSeller', { seller: o.seller.name, date: day(o.createdAt) })}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </label>
          {milestones.length > 0 ? (
            <label className={FIELD}>
              <span>{t('stageLabel')}</span>
              <select className={CONTROL} name="milestoneId" defaultValue={link.milestoneId ?? ''}>
                <option value="">{t('wholeProject')}</option>
                {milestones.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className={FIELD}>
            <span>{t('titleLabel')}</span>
            <input className={CONTROL} name="subject" required minLength={3} maxLength={200} />
          </label>
          <label className={FIELD}>
            <span>{t('messageLabel')}</span>
            <textarea
              className={CONTROL}
              name="message"
              rows={5}
              required
              minLength={2}
              maxLength={4000}
            />
          </label>
          <div>
            <button type="submit" className={cta('signal', 'md')}>
              {t('sendRequest')}
            </button>
          </div>
        </form>
      </Surface>
    </AccountPage>
  );
}
