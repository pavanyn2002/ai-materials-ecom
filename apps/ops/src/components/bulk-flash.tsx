// A bulk action's result (ops-operations.md §4.5, O3): "3 confirmed, 1 failed: …", built from
// the counts, ids and codes the action redirected with. Announced; red when anything failed.
import { Alert } from '@brand/site-ui';
import { LEGACY_GAP } from './ds';
import { bulkText, readBulk } from '../lib/bulk';
import { one } from './flash';

export function BulkFlash({ query }: { query: Record<string, string | string[] | undefined> }) {
  const result = readBulk({
    bulk: one(query.bulk),
    done: one(query.done),
    failed: one(query.failed),
    more: one(query.more),
  });
  if (!result) return null;
  const failed = result.failed.length + result.more > 0;
  return (
    <Alert tone={failed ? 'danger' : 'success'} data-slot="flash" className={LEGACY_GAP}>
      <strong>{!failed ? 'Done.' : result.done > 0 ? 'Partly done.' : 'Not done.'}</strong>{' '}
      {bulkText(result)}
    </Alert>
  );
}
