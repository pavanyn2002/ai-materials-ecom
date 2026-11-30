// Notification choices (docs/design/notification-preferences.md §7): one group of boxes per kind,
// one save; offers and news wait for the person's agreement, given here through Identity. In
// the app's look (TF-UI-40): the groups in one white surface, a `data-ds` root of its own, so it
// sits in the notifications page beside @brand/ui's device list.
import {
  CHANNEL_NAMES,
  channelsOf,
  field,
  isOn,
  KINDS,
  quietHoursText,
  type PreferencesView,
} from '../lib/notifications';
import { CHECK, CHECK_BOX, FIELDSET, HINT, LEGEND, Muted, Surface, cn, hubCta } from './ds';

type Action = (form: FormData) => Promise<void>;

export function NotificationsForm({
  view,
  save,
  agree,
  agreed = false,
}: {
  view: PreferencesView;
  save: Action;
  agree: Action;
  /** Just agreed: Comms has not heard yet, so the way to agree is not offered twice. */
  agreed?: boolean;
}) {
  const channels = channelsOf(view);
  return (
    <Surface>
      <Muted className="text-base">
        Sign-in codes and security alerts always come, at any hour, and so do messages about money.
        Reminders, rewards and offers due between {quietHoursText(view.quietHours)} wait until{' '}
        {view.quietHours.end}. These choices are yours, not the business’s.
      </Muted>
      <form action={save} className="flex min-w-0 flex-col gap-6">
        {KINDS.map((kind) => {
          const locked = kind.category === 'marketing' && !view.marketingConsent;
          return (
            <fieldset
              key={kind.category}
              className={cn(FIELDSET, 'disabled:opacity-60')}
              disabled={locked}
            >
              <legend className={LEGEND}>{kind.title}</legend>
              <p className={HINT}>{kind.hint}</p>
              {channels.map((channel) => (
                <label key={channel} className={CHECK}>
                  {locked ? null : (
                    <input type="hidden" name="shown" value={field(kind.category, channel)} />
                  )}
                  <input
                    type="checkbox"
                    name={field(kind.category, channel)}
                    defaultChecked={isOn(view, kind.category, channel)}
                    className={CHECK_BOX}
                  />
                  <span>{CHANNEL_NAMES[channel]}</span>
                </label>
              ))}
            </fieldset>
          );
        })}
        <button type="submit" className={cn(hubCta('brand'), 'w-full sm:w-auto sm:self-start')}>
          Save
        </button>
      </form>
      {view.marketingConsent || agreed ? null : (
        <form action={agree}>
          <button type="submit" className={hubCta('outline')}>
            Send me offers and news
          </button>
        </form>
      )}
    </Surface>
  );
}
