'use client';
// The install prompt (docs/design/pwa.md §6): where the browser offers installing
// (`beforeinstallprompt`, Chrome on Android and desktop) a quiet bar with Install and Not now; on
// an iPhone's Safari the Share → Add to Home Screen steps, since push reaches only the installed
// app there. Never in the installed app; Not now hides it for 30 days on this browser.
import { useEffect, useRef, useState } from 'react';
import { formatMessage } from '../i18n/format';
import { isIosSafari } from '../pwa/push';
import { Button } from './primitives';

/** The prompt's words, English by default; apps pass their language's (R3-02, i18n.md). */
export const INSTALL_TEXT = {
  label: 'Install {appName}',
  ios: 'Add {appName} to your Home Screen: tap Share, then Add to Home Screen. It opens like an app and can send you notifications.',
  offer:
    'Install {appName} on this device: it opens like an app, works on a weak signal and can send you notifications.',
  install: 'Install',
  notNow: 'Not now',
};
export type InstallText = typeof INSTALL_TEXT;

/** How long Not now keeps the prompt away. */
export const INSTALL_SNOOZE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

interface InstallEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface InstallPromptProps {
  appName: string;
  /** Kept per app, so dismissing one app's prompt leaves the others. */
  storageKey: string;
  now?: () => number;
  /** The words in the page's language (messages with `{appName}`). */
  text?: Partial<InstallText> | undefined;
}

type Offer = 'none' | 'prompt' | 'ios';

const standalone = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  Boolean(window.matchMedia?.('(display-mode: standalone)').matches);

/** Whether Not now was pressed within the snooze; storage may be off (private mode). */
function snoozed(key: string, now: number): boolean {
  try {
    const at = Number(window.localStorage.getItem(key));
    return Number.isFinite(at) && at > 0 && now - at < INSTALL_SNOOZE_DAYS * DAY_MS;
  } catch {
    return false;
  }
}

function snooze(key: string, now: number) {
  try {
    window.localStorage.setItem(key, String(now));
  } catch {
    // Without storage it simply comes back next visit.
  }
}

export function InstallPrompt({ appName, storageKey, now = Date.now, text }: InstallPromptProps) {
  const words = { ...INSTALL_TEXT, ...text };
  const say = (message: string) => formatMessage('en', message, { appName });
  const [offer, setOffer] = useState<Offer>('none');
  const deferred = useRef<InstallEvent | null>(null);

  useEffect(() => {
    if (standalone() || snoozed(storageKey, now())) return;
    if (isIosSafari(navigator.userAgent, navigator.maxTouchPoints)) {
      setOffer('ios');
      return;
    }
    const offered = (event: Event) => {
      event.preventDefault();
      deferred.current = event as InstallEvent;
      setOffer('prompt');
    };
    const installed = () => setOffer('none');
    window.addEventListener('beforeinstallprompt', offered);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', offered);
      window.removeEventListener('appinstalled', installed);
    };
  }, [storageKey, now]);

  if (offer === 'none') return null;

  async function install() {
    const event = deferred.current;
    deferred.current = null;
    setOffer('none');
    if (!event) return;
    await event.prompt();
    if ((await event.userChoice).outcome === 'dismissed') snooze(storageKey, now());
  }

  const notNow = () => {
    snooze(storageKey, now());
    setOffer('none');
  };

  return (
    <aside className="ui-install" aria-label={say(words.label)}>
      <p className="ui-install__text">{say(offer === 'ios' ? words.ios : words.offer)}</p>
      <div className="ui-install__actions">
        {offer === 'prompt' ? (
          <Button size="sm" onClick={() => void install()}>
            {words.install}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={notNow}>
          {words.notNow}
        </Button>
      </div>
    </aside>
  );
}
