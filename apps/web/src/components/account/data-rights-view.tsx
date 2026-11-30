// The customer's data rights on their privacy page (docs/design/data-rights.md §6): download
// everything, erase the account, every consent recorded, and the Grievance Officer. In the site's
// look (TF-UI-12).
import Link from 'next/link';
import {
  cancelErasure,
  downloadExport,
  startDataRequest,
} from '../../app/account/(signed-in)/privacy/actions';
import { accountPrivacy } from '../../i18n/messages/account-privacy';
import { serverT } from '../../i18n/server';
import type { ConsentRow, DownloadState, ErasureState } from '../../lib/account/data-rights';
import { newRequestPath } from '../../lib/account/support';
import { cta, TEXT_LINK } from '../ds/styles';
import { Actions, Bullets, Facts, Muted, Panel } from './ds';

export interface DataRightsProps {
  download: DownloadState;
  erasure: ErasureState;
  consents: ConsentRow[];
  grievance: { name: string; email: string };
}

function DownloadSection({ download }: { download: DownloadState }) {
  const t = serverT(accountPrivacy);
  return (
    <Panel id="download" title={t('downloadTitle')}>
      <p className="text-sm leading-relaxed text-ink">{download.text}</p>
      <Actions>
        {download.downloadId ? (
          <form action={downloadExport}>
            <input type="hidden" name="id" value={download.downloadId} />
            <button type="submit" className={cta('brand', 'md')}>
              {t('downloadZip')}
            </button>
          </form>
        ) : null}
        {download.canAsk ? (
          <form action={startDataRequest}>
            <input type="hidden" name="kind" value="export" />
            <button type="submit" className={cta('outline', 'md')}>
              {download.downloadId ? t('downloadFresh') : t('downloadMine')}
            </button>
          </form>
        ) : null}
      </Actions>
    </Panel>
  );
}

function ErasureSection({ erasure }: { erasure: ErasureState }) {
  const t = serverT(accountPrivacy);
  return (
    <Panel id="erase" title={t('eraseTitle')}>
      <p className="text-sm leading-relaxed text-ink">{erasure.text}</p>
      {erasure.waitingFor.length > 0 ? <Bullets items={erasure.waitingFor} /> : null}
      {erasure.cancelId ? (
        <form action={cancelErasure}>
          <input type="hidden" name="id" value={erasure.cancelId} />
          <button type="submit" className={cta('brand', 'md')}>
            {t('keepAccount')}
          </button>
        </form>
      ) : null}
      {erasure.canAsk ? (
        <>
          <Muted>{t('eraseExplain')}</Muted>
          <form action={startDataRequest}>
            <input type="hidden" name="kind" value="erasure" />
            <button type="submit" className={cta('danger', 'md')}>
              {t('eraseMine')}
            </button>
          </form>
        </>
      ) : null}
    </Panel>
  );
}

export function DataRightsView({ download, erasure, consents, grievance }: DataRightsProps) {
  const t = serverT(accountPrivacy);
  return (
    <>
      <DownloadSection download={download} />
      <ErasureSection erasure={erasure} />
      <Panel id="consents" title={t('consentsTitle')}>
        {consents.length === 0 ? (
          <Muted>{t('consentsNone')}</Muted>
        ) : (
          <Facts
            items={consents.map((c) => ({ key: c.purpose, label: c.label, value: c.state }))}
          />
        )}
      </Panel>
      <Panel id="grievance" title={t('grievanceTitle')}>
        <p className="text-sm leading-relaxed text-ink">
          {t.rich('grievanceBody', {
            name: grievance.name,
            email: grievance.email,
            ask: (chunks) => (
              <Link href={newRequestPath({})} className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
            officer: (chunks) => (
              <Link href="/support#grievance" className={TEXT_LINK}>
                {chunks}
              </Link>
            ),
            mail: (chunks) => (
              <a href={`mailto:${grievance.email}`} className={TEXT_LINK}>
                {chunks}
              </a>
            ),
          })}
        </p>
      </Panel>
    </>
  );
}
