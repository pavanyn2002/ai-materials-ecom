// Under a list core-api caps (lib/account/list-caps.ts): when it came back full, says that only
// the newest are shown, so a customer never takes it for all there is.
import { accountCommonWidgets } from '../../i18n/messages/account-common-widgets';
import { getT } from '../../i18n/server';
import { isFull } from '../../lib/account/list-caps';
import { Muted } from './ds';

export async function NewestOnly({ count, cap }: { count: number; cap: number }) {
  if (!isFull(count, cap)) return null;
  const t = await getT(accountCommonWidgets);
  return <Muted role="note">{t('newestOnly', { n: cap })}</Muted>;
}
