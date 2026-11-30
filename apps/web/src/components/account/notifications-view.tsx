// The customer's notification choices (docs/design/notification-preferences.md §7): a box per
// kind and channel, one save; marketing's boxes wait for consent on the privacy page. In the site's
// look (TF-UI-12).
import { cn } from '@brand/site-ui';
import Link from 'next/link';
import { savePreferences } from '../../app/account/(signed-in)/notifications/actions';
import { accountNotifications } from '../../i18n/messages/account-notifications';
import { requestLocale, serverT } from '../../i18n/server';
import {
  channelName,
  channelsOf,
  field,
  isOn,
  notificationKinds,
  quietHoursText,
  type PreferencesView,
} from '../../lib/account/notifications';
import { CHECK_BOX, cta, TEXT_LINK } from '../ds/styles';
import { Muted, Panel, Surface, TABLE, TableBox } from './ds';

export function NotificationsView({ view }: { view: PreferencesView }) {
  const t = serverT(accountNotifications);
  const locale = requestLocale();
  const channels = channelsOf(view);
  return (
    <>
      <Panel id="always" title={t('alwaysTitle')}>
        <p className="text-sm leading-relaxed text-ink">
          {t('alwaysBody', {
            hours: quietHoursText(view.quietHours, locale),
            end: view.quietHours.end,
          })}
        </p>
      </Panel>
      <Surface>
        <form
          action={savePreferences}
          className="flex flex-col gap-4"
          aria-label={t('choicesLabel')}
        >
          <TableBox label={t('messages')}>
            <table className={TABLE.table}>
              <thead>
                <tr>
                  <th scope="col" className={TABLE.th}>
                    {t('messages')}
                  </th>
                  {channels.map((channel) => (
                    <th key={channel} scope="col" className={cn(TABLE.th, 'text-center')}>
                      {channelName(channel, locale)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {notificationKinds(locale).map((kind) => {
                  const locked = kind.category === 'marketing' && !view.marketingConsent;
                  return (
                    <tr key={kind.category}>
                      <th scope="row" className={cn(TABLE.rowHead, 'min-w-48')}>
                        {kind.title}
                        <span className="block text-xs font-normal text-ink-muted">
                          {kind.hint}
                        </span>
                      </th>
                      {channels.map((channel) => (
                        <td key={channel} className={cn(TABLE.td, 'text-center')}>
                          {locked ? null : (
                            <input
                              type="hidden"
                              name="shown"
                              value={field(kind.category, channel)}
                            />
                          )}
                          <input
                            type="checkbox"
                            className={cn(CHECK_BOX, 'mt-0 size-5 disabled:opacity-50')}
                            name={field(kind.category, channel)}
                            aria-label={t('boxLabel', {
                              kind: kind.title,
                              channel: channelName(channel, locale),
                            })}
                            defaultChecked={isOn(view, kind.category, channel)}
                            disabled={locked}
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableBox>
          {view.marketingConsent ? null : (
            <Muted>
              {t.rich('consentFirst', {
                link: (chunks) => (
                  <Link href="/account/privacy" className={TEXT_LINK}>
                    {chunks}
                  </Link>
                ),
              })}
            </Muted>
          )}
          <div>
            <button type="submit" className={cta('brand', 'md')}>
              {t('save')}
            </button>
          </div>
        </form>
      </Surface>
    </>
  );
}
