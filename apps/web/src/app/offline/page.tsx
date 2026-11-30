// Shown by the service worker when a page is opened without a signal (public-site.md W6). Static,
// with nothing personal, so it can be kept on the phone. In the language of the request that
// stored it. In the site's look (TF-UI-40): a gate, one centred panel with the missing tile.
import type { Metadata } from 'next';
import { Muted } from '../../components/account/ds';
import { TEXT_LINK } from '../../components/ds/styles';
import { Gate, GATE_MARK, GATE_TITLE } from '../../components/gate';
import { Swatch } from '../../components/showroom';
import { TileMark } from '../../components/site-chrome';
import { TILE_GAP, TILE_WALL } from '../../components/public/page-parts';
import { publicFallback } from '../../i18n/messages/public-fallback';
import { getT } from '../../i18n/server';
import { runtimeBrand } from '../../lib/brand';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(publicFallback);
  return { title: t('offlineTitle'), robots: { index: false } };
}

export default async function OfflinePage() {
  const [brand, t] = await Promise.all([runtimeBrand(), getT(publicFallback)]);
  return (
    <Gate labelledBy="offline-title">
      <p className={GATE_MARK}>
        <TileMark />
        {brand.names.product}
      </p>
      <div className={TILE_WALL} aria-hidden="true">
        <Swatch material="travertine" index={0} />
        <span className={TILE_GAP} />
        <Swatch material="travertine" index={1} />
      </div>
      <h1 id="offline-title" className={GATE_TITLE}>
        {t('offlineTitle')}
      </h1>
      <Muted>{t('offlineText')}</Muted>
      <p className="text-sm leading-relaxed text-ink">
        {t.rich('urgent', {
          phone: brand.support.phone,
          link: (chunks) => (
            <a href={`tel:${brand.support.phone}`} className={TEXT_LINK}>
              {chunks}
            </a>
          ),
        })}
      </p>
    </Gate>
  );
}
