// AI assists (ai-gateway.md, ai-assists-ops.md; R2-01, R2-61): each assist with its status and
// its calls today and over the last week; ai:manage switches one on or off and sets its daily
// quota.
// In the admin's look (TF-UI-40): the head, the assists in a list card, each row's change as
// a small form in its row.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CHECK, CHECK_BOX, CODE, HINT, ListCard, OpsHead, Page } from '../../../../components/ds';
import { Badge, Button, EmptyState, Input, TableScroll } from '../../../../components/kit';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { errorCode } from '../../../../lib/messages';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { updatePurpose } from './actions';

export const metadata: Metadata = { title: 'AI assists' };

type Counts = Record<'ok' | 'invalid_output' | 'refused' | 'failed' | 'quota' | 'disabled', number>;

/** What came of the calls: drafts, and every way of not drafting, in words. */
function calls(counts: Counts) {
  const missed = counts.invalid_output + counts.refused + counts.failed;
  const parts = [`${counts.ok} drafted`];
  if (missed) parts.push(`${missed} without a draft`);
  if (counts.quota) parts.push(`${counts.quota} over quota`);
  if (counts.disabled) parts.push(`${counts.disabled} while off`);
  return parts.join(', ');
}

export default async function AiPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'ai:read')) notFound();
  const query = await searchParams;
  const { data, error } = await coreApi(staff.token).GET('/admin/ai/purposes');
  const items = data?.items ?? [];
  const canManage = can(staff, 'ai:manage');
  return (
    <Page>
      <OpsHead
        title="AI assists"
        lede="Each assist drafts something a person checks before it is used: nothing AI-made is sent or saved by itself. Switching one off takes effect on its next use; its screens then work without drafts. Quotas count each organisation’s drafts per day (IST)."
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (error ? errorCode(error) : undefined)}
      />
      <ListCard>
        {items.length === 0 ? (
          <EmptyState
            title="No AI assists yet"
            body="Each assist arrives with its feature and is listed here."
          />
        ) : (
          <TableScroll label={`AI assists: ${items.length}`}>
            <table>
              <caption>AI assists: {items.length}</caption>
              <thead>
                <tr>
                  <th scope="col">Assist</th>
                  <th scope="col">Status</th>
                  <th scope="col">Today</th>
                  <th scope="col">Last 7 days</th>
                  <th scope="col">{canManage ? 'Change' : 'Daily quota'}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.purpose} id={item.purpose}>
                    <td>
                      <span className="font-semibold">{item.description}</span>
                      <span className={`mt-1 block ${HINT}`}>
                        <code className={CODE}>{item.purpose}</code> · prompt {item.promptVersion}
                      </span>
                    </td>
                    <td>
                      {item.available ? (
                        <Badge tone={item.enabled ? 'success' : 'neutral'}>
                          {item.enabled ? 'On' : 'Off'}
                        </Badge>
                      ) : (
                        <Badge title="No AI provider is configured in this environment">
                          Unavailable here
                        </Badge>
                      )}
                    </td>
                    <td>{calls(item.today)}</td>
                    <td>{calls(item.lastSevenDays)}</td>
                    <td>
                      {canManage ? (
                        <form
                          action={updatePurpose}
                          className="flex min-w-72 flex-wrap items-end gap-3"
                        >
                          <input type="hidden" name="purpose" value={item.purpose} />
                          <input type="hidden" name="version" value={item.version ?? 0} />
                          <label className={`${CHECK} min-h-9 items-center`}>
                            <input
                              type="checkbox"
                              name="enabled"
                              defaultChecked={item.enabled}
                              aria-label={`${item.description}: on`}
                              className={CHECK_BOX}
                            />
                            <span>On</span>
                          </label>
                          <Input
                            label={`Daily quota for ${item.description}`}
                            name="dailyQuota"
                            inputMode="numeric"
                            defaultValue={String(item.dailyQuota)}
                            hint={`Default ${item.defaultDailyQuota} per organisation`}
                            required
                            fieldClassName="w-full sm:w-48"
                          />
                          <Button type="submit" variant="secondary" size="sm">
                            Save
                          </Button>
                        </form>
                      ) : (
                        `${item.dailyQuota} per organisation`
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
