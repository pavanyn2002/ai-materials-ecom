// Custom fields' values on records (docs/design/adaptability.md §6.1, D-ADAPT-9, CD-1, CD-2;
// R3-24): read with every field the caller may not read stripped here, written only with fields
// the caller may write (refused whole otherwise), each value checked; filters on the fields'
// indexes; the activation job that keeps those indexes and purges deleted fields; and the values
// a person's data export and erasure reach. Values live in each record type's `custom` column,
// which no other code reads or writes. Every name in SQL comes from the registry or a checked
// field name.
import { CustomFieldValueSetV1, type CustomFieldValue } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, newId, type Clock } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { sql, type SQL } from 'drizzle-orm';
import { customFieldAnswers, type AnswerBy } from './answer-schema';
import {
  answeredUnder,
  answerRows,
  customerMayEdit,
  historyFor,
  inDisplayOrder,
  type AnsweredUnder,
  type HistoryEntry,
  type StoredAnswer,
} from './field-answers';
import {
  keyParts,
  MAX_FILTERABLE_PER_RECORD_TYPE,
  type Audience,
  type CustomFieldKind,
  type CustomRecordType,
} from './field-kind';
import {
  expressionText,
  filterCondition,
  indexAction,
  indexName,
  indexRetryMs,
  indexShape,
  opsOf,
  type FieldFilter,
  type IndexState,
} from './field-sql';
import {
  auditValue,
  eventValue,
  normalise,
  planWrite,
  mayRead,
  readable,
  valueProblem,
  visibleValues,
  type FieldDef,
  type FieldViewer,
  type RecordFacts,
  type Values,
} from './field-values';
import type { CustomiseReader } from './service';

/** A record as the fields' rules see it. */
interface RecordRow extends RecordFacts {
  id: string;
  customer: string | null;
  vendor: string | null;
  custom: Record<string, unknown>;
}

/** Who acts, for the audit and the event. */
export interface FieldActor {
  type: 'staff' | 'user' | 'system';
  id?: string | undefined;
  requestId?: string | undefined;
}

/** A user's view of a record: as its customer, its vendor, or both. */
export interface PartyCaller {
  userId: string;
  activeOrgId: string | null;
  /** The user's permissions in their active organisation (the vendor audience needs some). */
  permissions: readonly string[];
}

/**
 * The caller's own uploaded files (Media's `attachment` purpose): a customer or vendor sets an
 * attachment field only to a file they uploaded, kept once saved (R3-11 CF-1).
 */
export interface FieldFiles {
  attachmentsOf(userId: string, ids: readonly string[]): Promise<Set<string>>;
  claimAttachments(userId: string, ids: readonly string[]): Promise<void>;
}

/** A page of filtered records. */
export interface SearchPage {
  records: { id: string; values: Values }[];
  next: string | null;
}

/** What one pass of the activation job did; `skipped` when another instance held the job. */
export interface ReconcileResult {
  skipped: boolean;
  created: string[];
  dropped: string[];
  /** Index builds that failed this pass; each is tried again later, waiting longer each time. */
  failed: string[];
  purged: number;
}

/** The session lock the activation job runs under, so one instance at a time runs it. */
export const RECONCILE_LOCK = 'core-api.custom_fields.reconcile';

/** A connection of its own from the database's pool: a session lock lives on one connection. */
interface SessionClient {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
  release(destroy?: boolean): void;
}
const sessionPool = (db: Db) =>
  (db as unknown as { $client: { connect(): Promise<SessionClient> } }).$client;

/** A queue's city condition on raw columns (cities.md C7), when the caller is scoped. */
export type PlaceCondition = (city: SQL, pincode: SQL) => SQL;

const MAX_PAGE = 100;
/** The most changes one history answer lists, newest first. */
export const HISTORY_LIMIT = 200;

/** An answer row as SQL reads it (a type, so it is a `Record` for `execute`). */
type StoredAnswerRow = {
  field: string;
  itemId: string;
  revision: number;
  change: StoredAnswer['change'];
  value: unknown;
  byKind: StoredAnswer['byKind'];
  byId: string | null;
  at: Date | string;
};
const storedOf = (r: StoredAnswerRow): StoredAnswer => ({
  ...r,
  revision: Number(r.revision),
  at: r.at instanceof Date ? r.at : new Date(r.at),
});

const notFound = () => new AppError('NOT_FOUND', 404, 'No such record.');
const forbidden = (fields: string[]) =>
  new AppError('CUSTOM_FIELD_FORBIDDEN', 403, 'You cannot change some of these fields.', {
    fields,
  });
const lockedAnswers = () =>
  new AppError(
    'CUSTOM_FIELD_LOCKED',
    409,
    'These answers can no longer be changed at this stage. Ask us if something is wrong.',
  );
const invalid = (problems: Record<string, string>) =>
  new AppError('CUSTOM_FIELD_INVALID', 422, 'Some of these values do not fit their fields.', {
    problems,
  });

const id = (name: string) => sql.identifier(name);
/** Answers of fields outside `keep` (all of them when it is empty). */
const notKept = (keep: ReadonlySet<string>): SQL =>
  keep.size === 0
    ? sql``
    : sql`and a."field" not in (${sql.join(
        [...keep].map((f) => sql`${f}`),
        sql`, `,
      )})`;
/** Reads and writes in a transaction or not. */
type Executor = Pick<Db, 'execute'>;
const column = (name: string | null) => (name ? sql`${id(name)}::text` : sql`null::text`);

export function createCustomFields(deps: {
  db: Db;
  clock: Clock;
  reader: Pick<CustomiseReader, 'active' | 'pinned'>;
  kind: CustomFieldKind;
  records: readonly CustomRecordType[];
  /** Without it, a customer's or vendor's attachment value is refused (CF-1). */
  files?: FieldFiles | undefined;
  logger?: Logger | false | undefined;
}) {
  const { db, clock, reader, kind, logger } = deps;
  const byName = new Map(deps.records.map((r) => [r.name, r]));

  const recordType = (name: string): CustomRecordType => {
    const found = byName.get(name);
    if (!found) throw new AppError('NOT_FOUND', 404, 'No such kind of record.');
    return found;
  };

  /** Every field in force by record type, deleted ones included (the job purges them). */
  function allDefs(): Map<string, FieldDef[]> {
    const out = new Map<string, FieldDef[]>();
    for (const item of reader.active(kind)) {
      const parts = keyParts(item.key);
      if (!parts) continue;
      const def: FieldDef = {
        key: item.key,
        field: parts.field,
        itemId: item.itemId,
        revision: item.revision,
        body: item.body,
      };
      out.set(parts.recordType, [...(out.get(parts.recordType) ?? []), def]);
    }
    return out;
  }

  /** The fields in force on a record type, not deleted, in their display order (TP-20 G6). */
  const defsOf = (name: string): FieldDef[] =>
    inDisplayOrder((allDefs().get(name) ?? []).filter((d) => !d.body.deleted));

  /** One record's facts, locked in the caller's transaction when it writes. */
  async function load(
    on: Executor,
    record: CustomRecordType,
    recordId: string,
    lock: boolean,
  ): Promise<RecordRow | null> {
    const result = await on.execute<{
      id: string;
      state: string;
      service: string | null;
      customer: string | null;
      vendor: string | null;
      custom: Record<string, unknown>;
    }>(sql`select ${id(record.idColumn)}::text as "id", ${id(record.stateColumn)}::text as "state",
      ${column(record.serviceColumn)} as "service", ${column(record.customerColumn)} as "customer",
      ${column(record.vendorOrgColumn)} as "vendor", "custom"
      from ${id(record.name)} where ${id(record.idColumn)} = ${recordId}
      ${lock ? sql`for update` : sql``}`);
    const row = result.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      state: row.state,
      serviceCode: row.service,
      customer: row.customer,
      vendor: row.vendor,
      custom: row.custom ?? {},
    };
  }

  /**
   * The audiences a user has on a record; none means it is not theirs (answered 404). The vendor
   * is the active organisation working on it, holding the record type's vendor read permission,
   * while the record is in a state its vendor sees (an order once paid).
   */
  function audiencesOf(record: CustomRecordType, row: RecordRow, caller: PartyCaller): Audience[] {
    const out: Audience[] = [];
    if (record.customerColumn && row.customer === caller.userId) out.push('customer');
    if (
      record.vendorOrgColumn &&
      record.vendorRead &&
      caller.activeOrgId &&
      row.vendor === caller.activeOrgId &&
      caller.permissions.includes(record.vendorRead) &&
      (record.vendorStates === null || record.vendorStates.includes(row.state))
    ) {
      out.push('vendor');
    }
    return out;
  }

  /**
   * Who writes: the reader, less the vendor audience when the caller lacks the record type's
   * vendor write permission (a member who reads an order but does not manage it), and less the
   * customer audience once the record is past the customer's cut-off (TP-20 G8: a project once
   * contracted).
   */
  function writerOf(
    record: CustomRecordType,
    viewer: FieldViewer,
    caller: FieldViewer | PartyCaller,
    state: string,
  ): FieldViewer {
    if (viewer.kind === 'staff' || 'kind' in caller) return viewer;
    const mayWriteAsVendor =
      record.vendorWrite !== null && caller.permissions.includes(record.vendorWrite);
    const mayWriteAsCustomer = customerMayEdit(record, state);
    return {
      kind: 'party',
      audiences: viewer.audiences.filter(
        (a) => (a !== 'vendor' || mayWriteAsVendor) && (a !== 'customer' || mayWriteAsCustomer),
      ),
    };
  }

  /** The record and the caller's view of it, or 404 for a user it is not theirs. */
  async function viewOf(
    on: Executor,
    record: CustomRecordType,
    recordId: string,
    caller: FieldViewer | PartyCaller,
    lock: boolean,
  ): Promise<{ row: RecordRow; viewer: FieldViewer }> {
    const row = await load(on, record, recordId, lock);
    if (!row) throw notFound();
    if ('kind' in caller) return { row, viewer: caller };
    const audiences = audiencesOf(record, row, caller);
    if (audiences.length === 0) throw notFound();
    return { row, viewer: { kind: 'party', audiences } };
  }

  /** G6: each field's newest answer on a record: the revision its value was given under. */
  async function pinsOf(record: CustomRecordType, recordId: string): Promise<StoredAnswer[]> {
    const rows = await db.execute<StoredAnswerRow>(
      sql`select distinct on ("field") "field", "item_id" as "itemId", "revision", "change",
        null::jsonb as "value", "by_kind" as "byKind", "by_id" as "byId", "at"
        from "custom_field_answers"
        where "record_type" = ${record.name} and "record_id" = ${recordId}
        order by "field", "at" desc, "id" desc`,
    );
    return rows.rows.map(storedOf);
  }

  /** The label of the revision an answer was given under, from the register's history. */
  const labelAt = (def: FieldDef, pin: StoredAnswer): string | null =>
    reader.pinned(kind, {
      kind: kind.kind,
      key: def.key,
      itemId: pin.itemId,
      revision: pin.revision,
    })?.body.label ?? null;

  /** The audit's actor. */
  const auditActor = (a: FieldActor) =>
    a.type === 'system'
      ? { type: 'system' as const }
      : { type: a.type, ...(a.id ? { id: a.id } : {}) };

  /** Who a write is by, as the event and the answers' history name them. */
  const byOf = (viewer: FieldViewer, actor: FieldActor): AnswerBy =>
    actor.type === 'system'
      ? 'system'
      : viewer.kind === 'staff'
        ? 'staff'
        : viewer.audiences.includes('customer')
          ? 'customer'
          : 'vendor';

  async function announce(
    tx: Tx,
    record: CustomRecordType,
    row: RecordRow,
    def: FieldDef,
    value: unknown,
    viewer: FieldViewer,
    actor: FieldActor,
  ) {
    const by = byOf(viewer, actor);
    await enqueueEvent(
      tx,
      CustomFieldValueSetV1,
      {
        data: {
          recordType: record.name,
          recordId: row.id,
          field: def.key,
          itemId: def.itemId,
          revision: def.revision,
          personalData: def.body.personalData,
          // A personal value never leaves core-api: consumers learn it changed, not what it is.
          ...eventValue(def.body.personalData, (value ?? null) as CustomFieldValue),
          by,
        },
        producer: 'core-api',
        ...(actor.requestId ? { requestId: actor.requestId } : {}),
      },
      clock,
    );
  }

  /**
   * R3-11 CF-1: an attachment a customer or vendor sets is a file they uploaded themselves (as a
   * stage document's is), never another person's Media id; kept past the unclaimed-upload expiry
   * once checked, as a replay's claim is.
   */
  async function assertOwnFiles(
    userId: string,
    plan: { next: Record<string, unknown>; changed: FieldDef[] },
  ): Promise<void> {
    const set = plan.changed.flatMap((d) => {
      const value = plan.next[d.field];
      return d.body.type === 'attachment' && typeof value === 'string'
        ? [{ field: d.field, id: value }]
        : [];
    });
    if (set.length === 0) return;
    const ids = set.map((s) => s.id);
    const owned = deps.files ? await deps.files.attachmentsOf(userId, ids) : new Set<string>();
    const foreign = set.filter((s) => !owned.has(s.id));
    if (foreign.length > 0) {
      throw invalid(Object.fromEntries(foreign.map((s) => [s.field, 'upload the file first'])));
    }
    await deps.files!.claimAttachments(userId, ids);
  }

  /**
   * §6.1: a patch written in the caller's transaction, the record locked; the audit keeps values
   * of fields without personal data and only a "changed" mark for the rest; each changed field
   * exposed in events is announced (a personal value redacted). Returns what the caller now reads.
   */
  async function writeIn(
    tx: Tx,
    input: {
      recordType: string;
      recordId: string;
      caller: FieldViewer | PartyCaller;
      values: Readonly<Record<string, CustomFieldValue>>;
      actor: FieldActor;
    },
  ): Promise<Values> {
    const record = recordType(input.recordType);
    const { row, viewer } = await viewOf(tx, record, input.recordId, input.caller, true);
    const writer = writerOf(record, viewer, input.caller, row.state);
    if (writer.kind === 'party' && writer.audiences.length === 0) {
      // G8: the customer's own record past their cut-off answers why, not just "forbidden".
      const locked =
        viewer.kind === 'party' &&
        viewer.audiences.includes('customer') &&
        !customerMayEdit(record, row.state);
      throw locked ? lockedAnswers() : forbidden(Object.keys(input.values));
    }
    const defs = defsOf(record.name);
    const plan = planWrite({
      defs,
      viewer: writer,
      record: row,
      stored: row.custom,
      patch: input.values,
    });
    if (!plan.ok) {
      throw plan.code === 'CUSTOM_FIELD_FORBIDDEN'
        ? forbidden(plan.fields)
        : invalid(plan.problems);
    }
    if (!('kind' in input.caller)) await assertOwnFiles(input.caller.userId, plan);
    if (plan.changed.length > 0) {
      await tx.execute(
        sql`update ${id(record.name)} set "custom" = ${JSON.stringify(plan.next)}::jsonb
          where ${id(record.idColumn)} = ${row.id}`,
      );
      const trail = (values: Record<string, unknown>) =>
        Object.fromEntries(
          plan.changed.map((d) => [d.field, auditValue(d.body.personalData, values[d.field])]),
        );
      await writeAudit(
        tx,
        {
          actor: auditActor(input.actor),
          action: 'customise.field_value.set',
          aggregate: { type: record.name, id: row.id },
          before: trail(row.custom),
          after: trail(plan.next),
          ...(input.actor.requestId ? { requestId: input.actor.requestId } : {}),
        },
        clock,
      );
      // G6 and G8: each changed answer pinned to its revision, with who and when, in this
      // transaction; its value only where the audit keeps one.
      const rows = answerRows({
        recordType: record.name,
        recordId: row.id,
        changed: plan.changed,
        next: plan.next,
        by: byOf(writer, input.actor),
        byId: input.actor.type === 'system' ? null : (input.actor.id ?? null),
        at: clock.now(),
      });
      await tx.insert(customFieldAnswers).values(rows.map((r) => ({ id: newId('cfa'), ...r })));
      for (const def of plan.changed.filter((d) => d.body.exposeInEvents)) {
        await announce(tx, record, row, def, plan.next[def.field], writer, input.actor);
      }
    }
    return visibleValues(defs, plan.next, viewer, row);
  }

  /**
   * A search's filters, checked: each field readable, filterable and given a fitting value,
   * normalised as values are stored (an email in lower case, a phone as +91…); a field scoped to
   * services matches only records of those services, as reads show it.
   */
  function filterSql(
    record: CustomRecordType,
    defs: readonly FieldDef[],
    viewer: FieldViewer,
    filters: FieldFilter[],
  ): SQL[] {
    const byField = new Map(defs.map((d) => [d.field, d]));
    return filters.flatMap((f) => {
      const def = byField.get(f.field);
      // A field the caller cannot read is never a filter: it would answer what it holds.
      if (!def || !def.body.filterable || !mayRead(def, viewer)) throw forbidden([f.field]);
      if (!opsOf(def.body).includes(f.op)) {
        throw invalid({ [f.field]: `${f.op} does not apply to a ${def.body.type} field` });
      }
      // A multiselect is filtered one option at a time, as a select's value.
      const one =
        def.body.type === 'multiselect' ? { ...def.body, type: 'select' as const } : def.body;
      const values = (Array.isArray(f.value) ? f.value : [f.value]).map((v) => normalise(one, v));
      const bad = values.map((v) => valueProblem(one, v)).find((p) => p !== null);
      if (bad || values.length === 0 || values.length > 50) {
        throw invalid({ [f.field]: bad ?? 'between 1 and 50 values' });
      }
      const condition = filterCondition(def.body, {
        ...f,
        value: Array.isArray(f.value) ? values : values[0]!,
      });
      const services = def.body.serviceCodes;
      if (services.length === 0 || !record.serviceColumn) return [condition];
      return [
        condition,
        sql`${id(record.serviceColumn)} in (${sql.join(
          services.map((s) => sql`${s}`),
          sql`, `,
        )})`,
      ];
    });
  }

  /** Index builds that failed, by index: how many times in a row, and when to try again (ms). */
  const failures = new Map<string, { count: number; retryAt: number }>();

  /** One record type's wanted indexes, by name, with their expressions. */
  function wantedIndexes(record: CustomRecordType, defs: readonly FieldDef[]) {
    const wanted = new Map<string, string>();
    for (const def of defs
      .filter((d) => d.body.filterable && !d.body.deleted)
      .sort((a, b) => (a.key < b.key ? -1 : 1))
      .slice(0, MAX_FILTERABLE_PER_RECORD_TYPE)) {
      const shape = indexShape(def.body.type);
      if (shape !== 'text' && shape !== 'number') continue;
      wanted.set(indexName(record.name, def.field, shape), expressionText(def.field, shape));
    }
    return wanted;
  }

  /** Builds one index; a failure is logged and the index waits longer before each next try. */
  async function build(record: CustomRecordType, name: string, expression: string, now: number) {
    try {
      await db.execute(
        sql`create index concurrently if not exists ${id(name)} on ${id(record.name)} (${sql.raw(expression)})`,
      );
      failures.delete(name);
      return true;
    } catch (err) {
      const count = (failures.get(name)?.count ?? 0) + 1;
      failures.set(name, { count, retryAt: now + indexRetryMs(count) });
      if (logger) {
        logger.error(
          { err, index: name, retryInMs: indexRetryMs(count) },
          'custom field index build failed',
        );
      }
      return false;
    }
  }

  /** The activation job's pass, its lock held. */
  async function reconcileHeld(): Promise<Omit<ReconcileResult, 'skipped'>> {
    const created: string[] = [];
    const dropped: string[] = [];
    const failed: string[] = [];
    let purged = 0;
    const all = allDefs();
    const now = clock.now().getTime();
    const backingOff = (name: string) => (failures.get(name)?.retryAt ?? 0) > now;
    for (const record of deps.records) {
      const defs = all.get(record.name) ?? [];
      const wanted = wantedIndexes(record, defs);
      // An index being built (here or by anyone) shows in pg_stat_progress_create_index.
      const existing = await db.execute<IndexState>(
        sql`select c.relname as "name", i.indisvalid as "valid",
            exists (select 1 from pg_stat_progress_create_index p
              where p.index_relid = i.indexrelid) as "building"
          from pg_index i
          join pg_class c on c.oid = i.indexrelid join pg_class t on t.oid = i.indrelid
          join pg_namespace n on n.oid = t.relnamespace
          where n.nspname = current_schema() and t.relname = ${record.name}
            and c.relname like 'cfx\\_%'`,
      );
      const present = new Set<string>();
      for (const index of existing.rows) {
        const action = indexAction(index, wanted.has(index.name), backingOff(index.name));
        if (action !== 'drop') {
          present.add(index.name);
          continue;
        }
        // Not wanted, or left invalid by a build that failed: built again below if wanted.
        await db.execute(sql`drop index concurrently if exists ${id(index.name)}`);
        dropped.push(index.name);
        if (!wanted.has(index.name)) failures.delete(index.name);
      }
      for (const [name, expression] of wanted) {
        if (present.has(name) || backingOff(name)) continue;
        ((await build(record, name, expression, now)) ? created : failed).push(name);
      }
      for (const def of defs.filter((d) => d.body.deleted)) {
        const result = await db.execute(
          sql`update ${id(record.name)} set "custom" = "custom" - ${def.field}::text
            where "custom" ? ${def.field}::text`,
        );
        purged += result.rowCount ?? 0;
        // Its answers' kept values go with it; the rows (who, when, which revision) stay.
        await db.execute(
          sql`update "custom_field_answers" set "value" = null
            where "record_type" = ${record.name} and "field" = ${def.field} and "value" is not null`,
        );
      }
    }
    if (logger && (created.length > 0 || dropped.length > 0 || purged > 0)) {
      logger.info({ created, dropped, failed, purged }, 'custom field indexes reconciled');
    }
    return { created, dropped, failed, purged };
  }

  return {
    /** The record types that take custom fields. */
    recordTypes: (): readonly CustomRecordType[] => deps.records,

    /** The fields a viewer reads on a record type (for a service, when given). */
    definitions(name: string, viewer: FieldViewer, serviceCode?: string | null): FieldDef[] {
      const defs = defsOf(recordType(name).name);
      if (serviceCode === undefined) return defs.filter((d) => mayRead(d, viewer));
      return readable(defs, viewer, { serviceCode, state: '' });
    },

    /**
     * §6.1: a record's values the caller may read; nothing else leaves the server. `writer` is who
     * the caller writes as (a field's `writable`).
     */
    async read(
      name: string,
      recordId: string,
      caller: FieldViewer | PartyCaller,
    ): Promise<{
      values: Values;
      fields: FieldDef[];
      viewer: FieldViewer;
      writer: FieldViewer;
      /** G6: for staff, the revision each answer was given under; empty for anyone else. */
      answered: Record<string, AnsweredUnder>;
    }> {
      const record = recordType(name);
      const { row, viewer } = await viewOf(db, record, recordId, caller, false);
      const defs = defsOf(record.name);
      const values = visibleValues(defs, row.custom, viewer, row);
      const fields = readable(defs, viewer, row);
      const answered =
        viewer.kind === 'staff'
          ? answeredUnder(await pinsOf(record, row.id), fields, values, labelAt)
          : {};
      return {
        values,
        fields,
        viewer,
        writer: writerOf(record, viewer, caller, row.state),
        answered,
      };
    },

    /**
     * G8: the changes to a record's answers, newest first (at most HISTORY_LIMIT), as the caller
     * sees them: only fields they read; values only of fields holding no personal data; a person's
     * id only for staff. A record that is not the user's answers 404.
     */
    async history(
      name: string,
      recordId: string,
      caller: FieldViewer | PartyCaller,
    ): Promise<HistoryEntry[]> {
      const record = recordType(name);
      const { row, viewer } = await viewOf(db, record, recordId, caller, false);
      const fields = readable(defsOf(record.name), viewer, row);
      if (fields.length === 0) return [];
      const rows = await db.execute<StoredAnswerRow>(
        sql`select "field", "item_id" as "itemId", "revision", "change", "value",
          "by_kind" as "byKind", "by_id" as "byId", "at"
          from "custom_field_answers"
          where "record_type" = ${record.name} and "record_id" = ${row.id}
          order by "at" desc, "id" desc limit ${HISTORY_LIMIT}`,
      );
      return historyFor(rows.rows.map(storedOf), fields, viewer.kind);
    },

    /** A patch in its own transaction. */
    write: (input: Parameters<typeof writeIn>[1]) => db.transaction((tx) => writeIn(tx, input)),

    writeIn,

    /**
     * Records of a type whose fields match every filter, on the fields' indexes, a page at a time
     * after a record id; a field the caller cannot read cannot be filtered on.
     */
    async search(
      name: string,
      viewer: FieldViewer,
      query: { filters: FieldFilter[]; after?: string | undefined; limit?: number | undefined },
      place?: PlaceCondition | undefined,
    ): Promise<SearchPage> {
      const record = recordType(name);
      const defs = defsOf(record.name);
      const conditions = filterSql(record, defs, viewer, query.filters);
      if (query.after) conditions.push(sql`${id(record.idColumn)} > ${query.after}`);
      if (place && record.placeColumns) {
        conditions.push(
          place(sql`${id(record.placeColumns.city)}`, sql`${id(record.placeColumns.pincode)}`),
        );
      }
      const limit = Math.min(Math.max(query.limit ?? 50, 1), MAX_PAGE);
      const where = conditions.length > 0 ? sql.join(conditions, sql` and `) : sql`true`;
      const result = await db.execute<{
        id: string;
        state: string;
        service: string | null;
        custom: Record<string, unknown>;
      }>(sql`select ${id(record.idColumn)}::text as "id", ${id(record.stateColumn)}::text as "state",
        ${column(record.serviceColumn)} as "service", "custom"
        from ${id(record.name)} where ${where}
        order by ${id(record.idColumn)} limit ${limit + 1}`);
      const rows = result.rows.slice(0, limit);
      return {
        records: rows.map((r) => ({
          id: r.id,
          values: visibleValues(defs, r.custom ?? {}, viewer, {
            serviceCode: r.service,
            state: r.state,
          }),
        })),
        next: result.rows.length > limit ? (rows[rows.length - 1]?.id ?? null) : null,
      };
    },

    /**
     * The activation job (§6.1): each record type's filterable fields have their index (at most
     * ten, by key), indexes of fields no longer filterable go, and deleted fields' values are
     * purged. Idempotent; runs at boot and every few seconds after, and in tests. One instance at
     * a time, under a session lock on a connection of its own; another instance's pass skips.
     */
    async reconcile(): Promise<ReconcileResult> {
      const client = await sessionPool(db).connect();
      // A connection whose lock state is unknown is closed, not pooled: closing frees the lock.
      let destroy = false;
      try {
        const got = await client
          .query('select pg_try_advisory_lock(hashtextextended($1, 0)) as "ok"', [RECONCILE_LOCK])
          .catch((error: unknown) => {
            destroy = true;
            throw error;
          });
        if ((got.rows[0] as { ok?: boolean } | undefined)?.ok !== true) {
          return { skipped: true, created: [], dropped: [], failed: [], purged: 0 };
        }
        try {
          return { skipped: false, ...(await reconcileHeld()) };
        } finally {
          await client
            .query('select pg_advisory_unlock(hashtextextended($1, 0))', [RECONCILE_LOCK])
            .catch((err: unknown) => {
              destroy = true;
              if (logger) logger.error({ err }, 'custom field job lock release failed');
            });
        }
      } finally {
        client.release(destroy);
      }
    },

    /**
     * DPDP export (§6.1): the person's values of every field that is not in force as holding no
     * personal data (a retired field's values count as personal), with each field's label.
     */
    async exportOf(userId: string): Promise<Record<string, unknown>[]> {
      const all = allDefs();
      const out: Record<string, unknown>[] = [];
      for (const record of deps.records) {
        if (!record.subjectColumn) continue;
        const defs = new Map((all.get(record.name) ?? []).map((d) => [d.field, d]));
        const rows = await db.execute<{ id: string; custom: Record<string, unknown> }>(
          sql`select ${id(record.idColumn)}::text as "id", "custom" from ${id(record.name)}
            where ${id(record.subjectColumn)} = ${userId} and "custom" <> '{}'::jsonb
            order by ${id(record.idColumn)}`,
        );
        for (const row of rows.rows) {
          for (const [field, value] of Object.entries(row.custom ?? {})) {
            const def = defs.get(field);
            if (def && def.body.personalData === 'none') continue;
            out.push({
              recordType: record.name,
              recordId: row.id,
              field,
              label: def?.body.label ?? field,
              personalData: def?.body.personalData ?? 'retired',
              value,
            });
          }
        }
        // Earlier answers kept in the history whose fields now count as personal (TP-20).
        const kept = await db.execute<{ id: string; field: string; value: unknown; at: Date }>(
          sql`select a."record_id" as "id", a."field", a."value", a."at"
            from "custom_field_answers" a join ${id(record.name)} r
              on a."record_id" = r.${id(record.idColumn)}::text
            where a."record_type" = ${record.name} and r.${id(record.subjectColumn)} = ${userId}
              and a."value" is not null
            order by a."record_id", a."at"`,
        );
        for (const answer of kept.rows) {
          const def = defs.get(answer.field);
          if (def && def.body.personalData === 'none' && !def.body.deleted) continue;
          out.push({
            recordType: record.name,
            recordId: answer.id,
            field: answer.field,
            label: def?.body.label ?? answer.field,
            personalData: def?.body.personalData ?? 'retired',
            value: answer.value,
            answeredAt: new Date(answer.at).toISOString(),
          });
        }
      }
      return out;
    },

    /**
     * DPDP erasure (§6.1): the person's values of every field not in force as holding no personal
     * data are removed from their records; the records themselves are their modules'. Returns the
     * records changed by type; a second erasure changes nothing.
     */
    async eraseOf(userId: string, requestId: string): Promise<Record<string, number>> {
      const all = allDefs();
      const counts: Record<string, number> = {};
      await db.transaction(async (tx) => {
        for (const record of deps.records) {
          if (!record.subjectColumn) continue;
          const keep = new Set(
            (all.get(record.name) ?? [])
              .filter((d) => d.body.personalData === 'none' && !d.body.deleted)
              .map((d) => d.field),
          );
          const rows = await tx.execute<{ id: string; custom: Record<string, unknown> }>(
            sql`select ${id(record.idColumn)}::text as "id", "custom" from ${id(record.name)}
              where ${id(record.subjectColumn)} = ${userId} and "custom" <> '{}'::jsonb
              for update`,
          );
          for (const row of rows.rows) {
            const custom = row.custom ?? {};
            const erased = Object.keys(custom).filter((field) => !keep.has(field));
            if (erased.length === 0) continue;
            const next = Object.fromEntries(Object.entries(custom).filter(([f]) => keep.has(f)));
            await tx.execute(
              sql`update ${id(record.name)} set "custom" = ${JSON.stringify(next)}::jsonb
                where ${id(record.idColumn)} = ${row.id}`,
            );
            await writeAudit(
              tx,
              {
                actor: { type: 'system' },
                action: 'customise.field_value.erased',
                aggregate: { type: record.name, id: row.id },
                // The fields' names, never their values.
                after: { requestId, fields: erased.sort() },
              },
              clock,
            );
            counts[record.name] = (counts[record.name] ?? 0) + 1;
          }
          // Values kept in the person's answers' history for fields not in force as holding no
          // personal data (a field raised to personal since it was answered, or retired) go too.
          await tx.execute(
            sql`update "custom_field_answers" a set "value" = null
              from ${id(record.name)} r
              where a."record_type" = ${record.name}
                and a."record_id" = r.${id(record.idColumn)}::text
                and r.${id(record.subjectColumn)} = ${userId}
                and a."value" is not null
                ${notKept(keep)}`,
          );
        }
      });
      return counts;
    },
  };
}

export type CustomFields = ReturnType<typeof createCustomFields>;
