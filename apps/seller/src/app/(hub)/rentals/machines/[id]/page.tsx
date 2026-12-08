// One machine for hire (equipment-rental.md §2, §4; TX-06 screens): its details to edit (under the
// version read), list, pause or retire it, and the periods its units are out of hire, to add or
// remove. Only the business's own machines are found. Owners change; members read.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CELL_SUB,
  Done,
  Field,
  FIELD_ROW,
  FORM,
  HUB_CONTROL,
  HubHead,
  NotDone,
  Page,
  Panel,
  StateBadge,
  hubCta,
} from '../../../../../components/ds';
import { MachineForm } from '../../../../../components/rental-forms';
import { moment } from '../../../../../lib/format';
import {
  errorOf,
  kindLabel,
  LIMITS,
  MACHINE_ID,
  MACHINE_MOVES,
  MACHINE_STATE,
  noticeOf,
  ratesText,
} from '../../../../../lib/rentals';
import { coreApi, requireSeller } from '../../../../../lib/session';
import { addBlock, editMachine, removeBlock, setMachineStatus } from '../../actions';

export const metadata: Metadata = { title: 'Machine for hire' };

type Params = Promise<{ id: string }>;
type Search = Promise<{ notice?: string; error?: string }>;

export default async function MachinePage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  const [{ id }, search] = await Promise.all([params, searchParams]);
  if (!MACHINE_ID.test(id)) notFound();
  const seller = await requireSeller(`/rentals/machines/${id}`);
  const api = coreApi(seller.token);
  const list = await api.GET('/v1/orgs/{orgId}/rentals/equipment', {
    params: { path: { orgId: seller.org.id } },
  });
  // A failed read is the error page, never "not found" for a machine that is there.
  if (!list.data) throw new Error(`rental equipment: HTTP ${list.response.status}`);
  const machine = list.data?.equipment.find((m) => m.id === id);
  if (!machine) notFound();
  const blocks = await api.GET('/v1/orgs/{orgId}/rentals/equipment/{id}/blocks', {
    params: { path: { orgId: seller.org.id, id } },
  });
  const state = MACHINE_STATE[machine.status];
  const live = seller.isOwner && machine.status !== 'retired';
  return (
    <Page>
      <HubHead
        back={{ href: '/rentals', label: 'Machines for hire' }}
        title={machine.title}
        lede={`${kindLabel(machine.kind)} · ${machine.units} ${machine.units === 1 ? 'unit' : 'units'} · ${ratesText(machine)}`}
      >
        <StateBadge tone={state.tone}>{state.label}</StateBadge>
      </HubHead>
      <Done text={noticeOf(search.notice)} />
      <NotDone text={errorOf(search.error)} />
      {seller.isOwner && MACHINE_MOVES[machine.status].length > 0 ? (
        <div className="flex flex-wrap gap-3" data-slot="machine-moves">
          {MACHINE_MOVES[machine.status].map((move) => (
            <form key={move.status} action={setMachineStatus}>
              <input type="hidden" name="machineId" value={machine.id} />
              <input type="hidden" name="status" value={move.status} />
              <button
                type="submit"
                className={hubCta(move.status === 'listed' ? 'brand' : 'outline')}
              >
                {move.label}
              </button>
            </form>
          ))}
        </div>
      ) : null}
      {live ? (
        <Panel id="details" title="Details and rates">
          <MachineForm action={editMachine} machine={machine} submit="Save changes" />
        </Panel>
      ) : null}
      <Panel
        id="blocks"
        title="Out of hire"
        lede="Units you keep back for a period (maintenance, your own use): renters cannot book them then."
      >
        {(blocks.data?.blocks ?? []).length === 0 ? (
          <p className="text-sm text-ink-muted">None.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {(blocks.data?.blocks ?? []).map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm text-ink">
                  {moment(b.startsAt)} to {moment(b.endsAt)}: {b.units}{' '}
                  {b.units === 1 ? 'unit' : 'units'}
                  <span className={CELL_SUB}>{b.reason}</span>
                </span>
                {seller.isOwner ? (
                  <form action={removeBlock}>
                    <input type="hidden" name="machineId" value={machine.id} />
                    <input type="hidden" name="blockId" value={b.id} />
                    <button type="submit" className={hubCta('ghost', 'sm')}>
                      Remove<span className="sr-only"> the block from {moment(b.startsAt)}</span>
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {live ? (
          <form action={addBlock} className={FORM}>
            <input type="hidden" name="machineId" value={machine.id} />
            <div className={FIELD_ROW}>
              <Field label="From (India time)">
                <input type="datetime-local" name="startsAt" required className={HUB_CONTROL} />
              </Field>
              <Field label="Until (India time)">
                <input type="datetime-local" name="endsAt" required className={HUB_CONTROL} />
              </Field>
              <Field label="Units">
                <input
                  type="number"
                  name="units"
                  required
                  min={1}
                  max={machine.units}
                  defaultValue={machine.units}
                  className={HUB_CONTROL}
                />
              </Field>
              <Field label="Why">
                <input
                  name="reason"
                  required
                  maxLength={LIMITS.blockReason}
                  placeholder="Servicing"
                  className={HUB_CONTROL}
                />
              </Field>
            </div>
            <button type="submit" className={hubCta('outline')}>
              Keep these units back
            </button>
          </form>
        ) : null}
      </Panel>
    </Page>
  );
}
