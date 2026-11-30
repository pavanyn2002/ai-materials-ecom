// A style profile in words (docs/design/style-quiz.md §1): the styles, best first, and the rooms,
// or a plain line when the answers showed no clear favourite. Shown after the quiz and on the
// account's style page. In the site's look (TF-UI-40): its own `data-ds` root, ruled in the signal
// colour; `data-slot="style-result-title"` is the title's stable hook.
import Link from 'next/link';
import { TEXT_LINK } from '../ds/styles';
import { discoverStyle } from '../../i18n/messages/discover-style';
import { serverHref, serverT } from '../../i18n/server';
import { STYLE_PATH } from '../../lib/storefront/style';

interface Term {
  code: string;
  label: string;
}

// i18n-ignore: class names
const BOX = 'border-signal flex max-w-prose min-w-0 flex-col gap-3 border-l-4 pl-4';

// i18n-ignore: class names
const TITLE =
  'font-heading text-ink text-2xl leading-tight font-bold tracking-tight text-balance [overflow-wrap:anywhere] sm:text-3xl';

export function StyleResult({
  styles,
  rooms,
  headingLevel: Heading = 'h2',
}: {
  styles: readonly Term[];
  rooms: readonly Term[];
  headingLevel?: 'h2' | 'h3';
}) {
  const t = serverT(discoverStyle);
  if (styles.length === 0 && rooms.length === 0) {
    return (
      <div data-ds className={BOX}>
        <Heading data-slot="style-result-title" className={TITLE}>
          {t('noFavourite')}
        </Heading>
        <p className="text-sm leading-relaxed text-ink-muted">
          {t.rich('passedMost', {
            link: (chunks) => (
              <Link href={serverHref(`${STYLE_PATH}?retake=1`)} className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
          })}
        </p>
      </div>
    );
  }
  return (
    <div data-ds className={BOX}>
      <Heading data-slot="style-result-title" className={TITLE}>
        {styles.length > 0 ? styles.map((s) => s.label).join(' · ') : t('yourRooms')}
      </Heading>
      <dl className="flex flex-col gap-2 text-sm">
        {styles.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            <dt className="text-ink-muted">{t('stylesBest')}</dt>
            <dd className="font-medium text-ink">{styles.map((s) => s.label).join(', ')}</dd>
          </div>
        ) : null}
        {rooms.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            <dt className="text-ink-muted">{t('roomsLiked')}</dt>
            <dd className="font-medium text-ink">{rooms.map((r) => r.label).join(', ')}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}
