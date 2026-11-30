// A lead's projects (docs/design/crm.md §12, TP-14): what a project starts from, the
// project recorded on the lead's timeline, a customer's own request joining their number's lead
// (L1), and the stages project events move the lead to (L8). Projects owns the handoff and asks
// through these, wired in src/lead-handoff-ports.ts; no project table is read here.
import { keyedHash } from '@platform/db-kit';
import { normaliseContact, type Clock } from '@platform/kernel';
import type { Db } from '@platform/outbox';
import { eq, inArray } from 'drizzle-orm';
import type { Actor, Lead, Leads, Tx } from './leads';
import {
  isOpen,
  PROJECT_CANCELLED_REASON,
  QUALIFIED_STATUSES,
  stageFromProject,
  type BudgetBand,
  type LeadStatus,
  type ProjectSignal,
  type PropertyType,
  type Qualification,
} from './rules';
import { crmLeads } from './schema';

/** A lead as a project starts from it. The brief travels only as the request's scope. */
export interface LeadForProject {
  id: string;
  status: LeadStatus;
  open: boolean;
  /** L7: a qualification on record and a qualified stage, as a booking needs. */
  qualified: boolean;
  /** The customer's account, once an agent booked for them or a project linked it. */
  userId: string | null;
  /** The presales agent working the lead. */
  assignedTo: string | null;
  /** The services the lead is about: its own first, then the qualification's, once each. */
  serviceCodes: string[];
  /** The qualification as a project's request (the brief is its scope); null without one. */
  request: {
    scope: string;
    budgetBand: BudgetBand;
    timeline: Qualification['timeline'];
    propertyType: PropertyType;
  } | null;
}

/** A customer's own project request, as their number's lead records it. */
export interface RequestContact {
  phone: string;
  serviceCode: string;
  city: string;
  pincode: string;
  projectId: string;
  customerId: string;
}

function forProject(lead: Lead): LeadForProject {
  const q = lead.qualification;
  return {
    id: lead.id,
    status: lead.status,
    open: isOpen(lead.status),
    qualified: q !== null && QUALIFIED_STATUSES.includes(lead.status),
    userId: lead.userId,
    assignedTo: lead.assignedTo,
    serviceCodes: [
      ...new Set([...(lead.serviceCode ? [lead.serviceCode] : []), ...(q?.services ?? [])]),
    ],
    request: q
      ? {
          scope: q.brief,
          budgetBand: q.budgetBand,
          timeline: q.timeline,
          propertyType: q.propertyType,
        }
      : null,
  };
}

export function createProjectLinks(deps: { db: Db; clock: Clock; hmacKey: string; leads: Leads }) {
  const { db, clock, leads } = deps;
  const actorId = (actor: Actor) => actor.id ?? actor.type;

  /** Keeps the customer's account on the lead (data rights find it by it); one set stays. */
  async function keepCustomer(tx: Tx, lead: Lead, customerId: string) {
    if (lead.userId) return;
    await tx
      .update(crmLeads)
      .set({ userId: customerId, version: lead.version + 1, updatedAt: clock.now() })
      .where(eq(crmLeads.id, lead.id));
  }

  return {
    /** The lead's facts before any transaction; null when there is no such lead. */
    async read(id: string): Promise<LeadForProject | null> {
      const [lead] = await db.select().from(crmLeads).where(eq(crmLeads.id, id));
      return lead ? forProject(lead) : null;
    },

    /** Locks the lead in `tx` (a handoff's serialisation point) and reads it again. */
    async lockIn(tx: Tx, id: string): Promise<LeadForProject> {
      return forProject(await leads.lock(tx, id));
    },

    /** Whether `phone` is the lead's number (L1's keyed hash; the number itself is not read). */
    async isNumberOf(id: string, phone: string): Promise<boolean> {
      const normalised = normaliseContact('phone', phone);
      if (!normalised) return false;
      const [lead] = await db
        .select({ phoneHash: crmLeads.phoneHash })
        .from(crmLeads)
        .where(eq(crmLeads.id, id));
      return lead?.phoneHash === keyedHash(deps.hmacKey, normalised);
    },

    /**
     * A project started from the lead by Ops: on its timeline once (the project's id is the
     * activity's ref), audited, and the customer's account kept on the lead.
     */
    async linked(
      tx: Tx,
      id: string,
      link: { projectId: string; customerId: string; summary: string },
      actor: Actor,
    ): Promise<void> {
      const lead = await leads.lock(tx, id);
      const added = await leads.record(tx, id, 'project', actorId(actor), {
        summary: link.summary,
        ref: `project:${link.projectId}`,
      });
      if (!added) return;
      await keepCustomer(tx, lead, link.customerId);
      await leads.audit(tx, actor, 'crm.lead.project_linked', id, {
        projectId: link.projectId,
        by: 'staff',
      });
    },

    /**
     * A customer's own project request (L1): joins their number's open lead or opens one, as a
     * web form without contact consent (the request page shows no notice yet, Q11.3), in `tx`.
     * Returns the lead's id; null for a number that is not one we can call.
     */
    async forRequest(tx: Tx, contact: RequestContact, actor: Actor): Promise<string | null> {
      if (!normaliseContact('phone', contact.phone)) return null;
      const ref = `project:${contact.projectId}`;
      const { lead } = await leads.ingest(
        {
          channel: 'web_form',
          phone: contact.phone,
          serviceCode: contact.serviceCode,
          city: contact.city,
          pincode: contact.pincode,
          // The system's words: the request's scope stays on the project.
          message: `Project requested (${contact.projectId}), ${contact.serviceCode}`,
          ref,
        },
        actor,
        tx,
      );
      const locked = await leads.lock(tx, lead.id);
      await keepCustomer(tx, locked, contact.customerId);
      await leads.audit(tx, actor, 'crm.lead.project_linked', lead.id, {
        projectId: contact.projectId,
        by: 'customer',
      });
      return lead.id;
    },

    /**
     * L8: a project event moves its lead (stageFromProject), once: the move's activity carries
     * the event's ref, so a replay finds it and changes nothing. Not an agent's action, so it is
     * no first response (L4). A lead gone missing is left alone.
     */
    async follow(
      tx: Tx,
      id: string,
      signal: ProjectSignal,
      move: { ref: string; projectId: string; otherLiveProjects: boolean },
    ): Promise<LeadStatus | null> {
      const [lead] = await tx.select().from(crmLeads).where(eq(crmLeads.id, id)).for('update');
      if (!lead) return null;
      const to = stageFromProject(lead.status, signal, {
        qualified: lead.qualification !== null,
        otherLiveProjects: move.otherLiveProjects,
      });
      if (!to) return null;
      const added = await leads.record(tx, id, 'status', 'system', {
        summary: `${lead.status} → ${to}: project ${move.projectId}`,
        ref: move.ref,
      });
      if (!added) return null;
      const closes = !isOpen(to);
      await tx
        .update(crmLeads)
        .set({
          status: to,
          lostReason: to === 'lost' ? PROJECT_CANCELLED_REASON : null,
          ...(closes ? { nextFollowUpAt: null } : {}),
          version: lead.version + 1,
          updatedAt: clock.now(),
        })
        .where(eq(crmLeads.id, id));
      await leads.audit(tx, { type: 'system' }, 'crm.lead.status_changed', id, {
        from: lead.status,
        to,
        reasonLength: null,
        projectId: move.projectId,
      });
      return to;
    },

    /** Each lead's stage, for showing a project's lead. */
    async stages(ids: readonly string[]): Promise<Map<string, LeadStatus>> {
      if (ids.length === 0) return new Map();
      const rows = await db
        .select({ id: crmLeads.id, status: crmLeads.status })
        .from(crmLeads)
        .where(inArray(crmLeads.id, [...ids]));
      return new Map(rows.map((r) => [r.id, r.status]));
    },
  };
}

export type ProjectLinks = ReturnType<typeof createProjectLinks>;
