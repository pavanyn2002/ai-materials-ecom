// Set-offs (docs/design/money-edges.md M2, FG-12): a refund owed to a buyer after its payee was
// paid out. core-api opens one (the buyer refunded from {Brand}'s money, the payee's debt
// recorded); Finance reads them and writes one off with a second person; the payee's next payouts
// recover the rest.
import { idSchema, MoneyWire } from '@platform/kernel';
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import {
  SET_OFF_STATUSES,
  SET_OFF_WRITE_OFF,
  type SetOff,
  type SetOffRecovery,
  type SetOffService,
} from '../releases/set-offs';
import { actor, Id, IdempotencyHeaders, iso, PaiseInput, wire } from './dto';

const STAFF_OR_SERVICE = ['staff', 'service'] as const;
const Params = z.object({ setOffId: Id });
const Note = z.object({ note: z.string().trim().min(3).max(500) });
const WRITE_OFF = { auth: { permission: SET_OFF_WRITE_OFF, kinds: ['staff'] } } as const;

const SetOffDto = z.object({
  id: z.string(),
  payeeRef: z.string(),
  payeeKind: z.enum(['vendor', 'seller']),
  holdId: z.string(),
  /** {Brand}'s own refund to the buyer that the payee owes back. */
  refundId: z.string(),
  sourceRef: z.string(),
  reason: z.string(),
  amount: MoneyWire,
  recovered: MoneyWire,
  writtenOff: MoneyWire,
  /** What the payee still owes: the amount less what was recovered or written off. */
  outstanding: MoneyWire,
  status: z
    .enum(SET_OFF_STATUSES)
    .describe(
      'open: recovered from the payee’s next payouts; recovered; written_off by two Finance people; cancelled: the buyer’s refund failed',
    ),
  writeOffRequestedBy: z.string().nullable(),
  writeOffRequestedAt: z.iso.datetime().nullable(),
  writeOffNote: z.string().nullable(),
  writtenOffBy: z.string().nullable(),
  writtenOffAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

const RecoveryDto = z.object({
  id: z.string(),
  /** The hold whose release paid it back. */
  holdId: z.string(),
  amount: MoneyWire,
  createdAt: z.iso.datetime(),
});

const setOffOut = (s: SetOff): z.infer<typeof SetOffDto> => ({
  id: s.id,
  payeeRef: s.payeeRef,
  payeeKind: s.payeeKind,
  holdId: s.holdId,
  refundId: s.refundId,
  sourceRef: s.sourceRef,
  reason: s.reason,
  amount: wire(s.amountPaise),
  recovered: wire(s.recoveredPaise),
  writtenOff: wire(s.writtenOffPaise),
  outstanding: wire(
    s.status === 'cancelled' ? 0n : s.amountPaise - s.recoveredPaise - s.writtenOffPaise,
  ),
  status: s.status,
  writeOffRequestedBy: s.writeOffRequestedBy,
  writeOffRequestedAt: iso(s.writeOffRequestedAt),
  writeOffNote: s.writeOffNote,
  writtenOffBy: s.writtenOffBy,
  writtenOffAt: iso(s.writtenOffAt),
  createdAt: s.createdAt.toISOString(),
});

const recoveryOut = (r: SetOffRecovery): z.infer<typeof RecoveryDto> => ({
  id: r.id,
  holdId: r.holdId,
  amount: wire(r.amountPaise),
  createdAt: r.createdAt.toISOString(),
});

export function registerSetOffRoutes(app: ZodApp, deps: { setOffs: SetOffService }): void {
  const { setOffs } = deps;

  app.post(
    '/v1/set-offs',
    {
      // core-api only: the buyer is refunded from {Brand}'s money in the same call.
      config: { auth: { permission: 'payments:hold:refund', kinds: ['service'] } },
      schema: {
        operationId: 'openSetOff',
        summary: 'Refund a buyer after the payout and set it off against the payee',
        tags: ['set-offs'],
        headers: IdempotencyHeaders,
        body: z.object({
          holdId: idSchema('hold'),
          payeeRef: idSchema('org'),
          amountPaise: PaiseInput,
          reason: z.string().trim().min(3).max(500),
          sourceRef: z.string().regex(/^[a-z]{2,5}_[0-9A-Za-z]{10,40}$/),
        }),
        response: { 200: SetOffDto },
      },
    },
    async (request) =>
      setOffOut(
        await setOffs.open(
          { ...request.body, amountPaise: BigInt(request.body.amountPaise) },
          actor(request),
          request.headers['idempotency-key'],
        ),
      ),
  );

  app.get(
    '/v1/set-offs',
    {
      config: { auth: { permission: 'payments:hold:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'listSetOffs',
        tags: ['set-offs'],
        querystring: z.object({
          payeeRef: Id.optional(),
          holdId: Id.optional(),
          status: z.enum(SET_OFF_STATUSES).optional(),
        }),
        response: {
          200: z.object({ setOffs: z.array(SetOffDto), outstanding: MoneyWire.nullable() }),
        },
      },
    },
    async (request) => {
      const rows = await setOffs.list(request.query);
      return {
        setOffs: rows.map(setOffOut),
        // What one payee still owes across its open set-offs; null for a list across payees.
        outstanding: request.query.payeeRef
          ? wire(await setOffs.outstandingFor(request.query.payeeRef))
          : null,
      };
    },
  );

  app.get(
    '/v1/set-offs/:setOffId',
    {
      config: { auth: { permission: 'payments:hold:read', kinds: STAFF_OR_SERVICE } },
      schema: {
        operationId: 'getSetOff',
        tags: ['set-offs'],
        params: Params,
        response: { 200: z.object({ setOff: SetOffDto, recoveries: z.array(RecoveryDto) }) },
      },
    },
    async (request) => {
      const { setOff, recoveries } = await setOffs.get(request.params.setOffId);
      return { setOff: setOffOut(setOff), recoveries: recoveries.map(recoveryOut) };
    },
  );

  app.post(
    '/v1/set-offs/:setOffId/write-off',
    {
      config: WRITE_OFF,
      schema: {
        operationId: 'requestSetOffWriteOff',
        summary: 'Ask to write off what a payee still owes; a second Finance person approves',
        tags: ['set-offs'],
        params: Params,
        body: Note,
        response: { 200: SetOffDto },
      },
    },
    async (request) =>
      setOffOut(
        await setOffs.requestWriteOff(request.params.setOffId, request.body.note, actor(request)),
      ),
  );

  app.post(
    '/v1/set-offs/:setOffId/write-off/approve',
    {
      config: WRITE_OFF,
      schema: {
        operationId: 'approveSetOffWriteOff',
        tags: ['set-offs'],
        params: Params,
        response: { 200: SetOffDto },
      },
    },
    async (request) =>
      setOffOut(await setOffs.approveWriteOff(request.params.setOffId, actor(request))),
  );

  app.post(
    '/v1/set-offs/:setOffId/write-off/reject',
    {
      config: WRITE_OFF,
      schema: {
        operationId: 'rejectSetOffWriteOff',
        tags: ['set-offs'],
        params: Params,
        body: Note,
        response: { 200: SetOffDto },
      },
    },
    async (request) =>
      setOffOut(
        await setOffs.rejectWriteOff(request.params.setOffId, request.body.note, actor(request)),
      ),
  );
}
