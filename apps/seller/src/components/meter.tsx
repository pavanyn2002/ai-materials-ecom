// The quality meter (ui-direction.md §2, Seller Hub's signature): ten cells filled to the score,
// with the number and its band in words, so it reads without colour; and a listing's fixes, each
// with who makes it. In the app's look (TF-UI-40): the cells and the fixes on the tokens' roles,
// with no inline styles. Each goes inside a `data-ds` root (a panel or a table's box).
import type { Band, Deduction } from '../lib/quality';
import { cn } from './ds';

export const BAND_WORD: Record<Band, string> = {
  good: 'Good',
  fair: 'Fair',
  poor: 'Poor',
  off: 'Off sale',
};

const CELLS = 10;

/** A filled cell's colour in each band. */
// i18n-ignore: class names
const CELL_ON: Record<Band, string> = {
  good: 'bg-success-fg',
  fair: 'bg-warning-fg',
  poor: 'bg-danger-fg',
  off: 'bg-ink-subtle',
};

/** The band's word, in its colour as well. */
// i18n-ignore: class names
const WORD_TONE: Record<Band, string> = {
  good: 'text-success-fg',
  fair: 'text-warning-fg',
  poor: 'text-danger-fg',
  off: 'text-ink-muted',
};

export function QualityMeter({ score, band }: { score: number | null; band: Band }) {
  if (score === null) {
    return (
      <span data-band="off" className="inline-flex items-center text-sm text-ink-muted">
        <span>{BAND_WORD.off}</span>
      </span>
    );
  }
  const filled = Math.round(score / CELLS);
  return (
    <span
      data-band={band}
      role="img"
      aria-label={`Quality ${score} of 100, ${BAND_WORD[band].toLowerCase()}`}
      className="inline-flex items-center gap-2 whitespace-nowrap"
    >
      <span className="inline-flex gap-0.5" aria-hidden="true">
        {Array.from({ length: CELLS }, (_, i) => (
          <span
            key={i}
            data-on={i < filled || undefined}
            className={cn(
              'h-3 w-2 rounded-sm',
              i < filled ? CELL_ON[band] : 'border border-border bg-surface-sunken',
            )}
          />
        ))}
      </span>
      <span aria-hidden="true" className="font-heading text-sm font-semibold text-ink tabular-nums">
        {score}
      </span>
      <span aria-hidden="true" className={cn('text-xs font-semibold', WORD_TONE[band])}>
        {BAND_WORD[band]}
      </span>
    </span>
  );
}

/** Who fixes a gap: the seller, or our catalogue team. */
// i18n-ignore: class names
const WHO = 'shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap';

/** A listing's fixes: who makes each, what is wrong, the fix, and the points it costs. */
export function QualityFixes({ fixes }: { fixes: readonly Deduction[] }) {
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border">
      {fixes.map((d) => (
        <li key={d.code} className="flex min-w-0 items-start gap-3 py-2 text-sm text-ink">
          <span
            data-who={d.who}
            className={cn(
              WHO,
              d.who === 'you'
                ? 'bg-signal-soft text-signal-ink'
                : 'bg-surface-sunken text-ink-muted',
            )}
          >
            {d.who === 'you' ? 'You' : 'Catalogue'}
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {d.message} <strong className="font-semibold">{d.fix}</strong>{' '}
            <span className="text-danger-fg tabular-nums">−{d.points}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
