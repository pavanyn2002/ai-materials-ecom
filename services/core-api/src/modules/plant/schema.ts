// Owned plant's tables (docs/design/owned-plant.md §3, FG-26): the business's machines, each
// machine's deployments to its projects with the hours logged on an hourly one, and fuel and
// maintenance costs. Status, utilisation and charges are computed on each read (P3). A project is
// named by its id; its row is Projects'.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { Condition, CostStatus, DeploymentStatus, RateBasis, RunningCostKind } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });
const paise = (name: string) => bigint(name, { mode: 'bigint' });

/** A machine the business owns, with its internal hire rate. */
export const plantMachines = pgTable(
  'plant_machines',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    /** Upper-case, unique per business (P7). */
    code: text('code').notNull(),
    name: text('name').notNull(),
    /** A code from `plant.register.kinds`. */
    kind: text('kind').notNull(),
    purchasedOn: date('purchased_on'),
    purchaseValuePaise: paise('purchase_value_paise').notNull(),
    rateBasis: text('rate_basis').$type<RateBasis>().notNull(),
    ratePaise: paise('rate_paise').notNull(),
    condition: text('condition').$type<Condition>().notNull(),
    conditionSince: ts('condition_since').notNull(),
    /** The owner's own words; never audited. */
    note: text('note'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('plant_machines_code_uq').on(t.orgId, t.code),
    check(
      'plant_machines_ck',
      sql`char_length(${t.code}) between 1 and 20 and char_length(${t.name}) between 2 and 120 and char_length(${t.kind}) between 1 and 30 and ${t.purchaseValuePaise} >= 0 and ${t.rateBasis} in ('day', 'hour') and ${t.ratePaise} > 0 and ${t.condition} in ('working', 'under_repair', 'retired') and (${t.note} is null or char_length(${t.note}) <= 300) and ${t.version} >= 1`,
    ),
  ],
);

/** P1, P2: a machine on one of the business's projects, at the rate it started with. */
export const plantDeployments = pgTable(
  'plant_deployments',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    machineId: text('machine_id')
      .notNull()
      .references(() => plantMachines.id),
    projectId: text('project_id').notNull(),
    fromOn: date('from_on').notNull(),
    toOn: date('to_on'),
    basis: text('basis').$type<RateBasis>().notNull(),
    ratePaise: paise('rate_paise').notNull(),
    status: text('status').$type<DeploymentStatus>().notNull(),
    voidReason: text('void_reason'),
    voidedBy: text('voided_by'),
    voidedAt: ts('voided_at'),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
    version: integer('version').notNull(),
  },
  (t) => [
    uniqueIndex('plant_deployments_key_uq').on(t.orgId, t.requestKey),
    uniqueIndex('plant_deployments_open_uq')
      .on(t.machineId)
      .where(sql`${t.status} = 'open'`),
    index('plant_deployments_machine_idx').on(t.machineId, t.fromOn),
    index('plant_deployments_project_idx').on(t.orgId, t.projectId),
    check(
      'plant_deployments_ck',
      sql`${t.status} in ('open', 'closed', 'voided') and ${t.basis} in ('day', 'hour') and ${t.ratePaise} > 0 and (${t.toOn} is null or ${t.toOn} >= ${t.fromOn}) and (${t.status} <> 'open' or ${t.toOn} is null) and (${t.status} <> 'closed' or ${t.toOn} is not null) and (${t.status} = 'voided') = (${t.voidedAt} is not null) and (${t.voidedAt} is null) = (${t.voidedBy} is null) and (${t.voidedAt} is null) = (${t.voidReason} is null) and (${t.voidReason} is null or char_length(${t.voidReason}) between 3 and 300) and ${t.version} >= 1`,
    ),
  ],
);

/** P9: the hours an hourly machine worked on a day of its deployment. */
export const plantHours = pgTable(
  'plant_hours',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    deploymentId: text('deployment_id')
      .notNull()
      .references(() => plantDeployments.id),
    on: date('on').notNull(),
    hoursTenths: integer('hours_tenths').notNull(),
    setBy: text('set_by').notNull(),
    setAt: ts('set_at').notNull(),
  },
  (t) => [
    uniqueIndex('plant_hours_day_uq').on(t.deploymentId, t.on),
    check('plant_hours_ck', sql`${t.hoursTenths} between 1 and 240`),
  ],
);

/** Fuel and maintenance; charged to the project the machine was on that day, when asked (P5). */
export const plantCosts = pgTable(
  'plant_costs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    machineId: text('machine_id')
      .notNull()
      .references(() => plantMachines.id),
    kind: text('kind').$type<RunningCostKind>().notNull(),
    on: date('on').notNull(),
    amountPaise: paise('amount_paise').notNull(),
    gstPaise: paise('gst_paise').notNull(),
    /** The owner's own words; never audited. */
    notes: text('notes'),
    projectId: text('project_id'),
    deploymentId: text('deployment_id').references(() => plantDeployments.id),
    status: text('status').$type<CostStatus>().notNull(),
    voidReason: text('void_reason'),
    voidedBy: text('voided_by'),
    voidedAt: ts('voided_at'),
    requestKey: text('request_key').notNull(),
    requestHash: text('request_hash').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('plant_costs_key_uq').on(t.orgId, t.requestKey),
    index('plant_costs_machine_idx').on(t.machineId, t.on),
    index('plant_costs_project_idx').on(t.orgId, t.projectId),
    check(
      'plant_costs_ck',
      sql`${t.kind} in ('fuel', 'maintenance') and ${t.status} in ('recorded', 'voided') and ${t.amountPaise} > 0 and ${t.gstPaise} >= 0 and ${t.gstPaise} <= ${t.amountPaise} and (${t.notes} is null or char_length(${t.notes}) <= 300) and (${t.projectId} is null) = (${t.deploymentId} is null) and (${t.status} = 'voided') = (${t.voidedAt} is not null) and (${t.voidedAt} is null) = (${t.voidedBy} is null) and (${t.voidedAt} is null) = (${t.voidReason} is null) and (${t.voidReason} is null or char_length(${t.voidReason}) between 3 and 300)`,
    ),
  ],
);

export type PlantMachine = typeof plantMachines.$inferSelect;
export type PlantDeployment = typeof plantDeployments.$inferSelect;
export type PlantHour = typeof plantHours.$inferSelect;
export type PlantCost = typeof plantCosts.$inferSelect;
