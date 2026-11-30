// The states of the records both products name (editions.md §4.2, FE-02): a project, its
// milestones and quick jobs (Projects), and a goods return (Materials). Their state machines stay
// in the module that owns each record; the lists live here so that one product's code, or a shared
// module, can name the other's states without importing it. Each list is in its machine's order.

/** A project's states (projects.md §3). */
export const PROJECT_STATUSES = [
  'requested',
  'inspected',
  'shortlisted',
  'quoting',
  'contracted',
  'completed',
  'cancelled',
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

/** A milestone's states (milestones.md §3). */
export const MILESTONE_STATUSES = [
  'pending',
  'funding',
  'funded',
  'completed',
  'approved',
  'issue',
  /** A split approved: its refund asked for, the rest released once it is done (R2-06). */
  'settling',
  'refunding',
  'released',
  'cancelled',
  'refunded',
  'superseded',
] as const;
export type MilestoneStatus = (typeof MILESTONE_STATUSES)[number];

/** A quick job's states (quick-jobs.md §3). */
export const QUICK_JOB_STATUSES = [
  'pending_payment',
  // An installation paid with its goods, waiting for their delivery and a time (installation.md).
  'unscheduled',
  'paid',
  'assigned',
  'accepted',
  'completed',
  'approved',
  'issue',
  // A split approved: its refund asked for, the rest released once it is done (R2-06).
  'settling',
  'released',
  'refunding',
  'refunded',
  'cancelled',
] as const;
export type QuickJobStatus = (typeof QUICK_JOB_STATUSES)[number];

/** A goods return's states (returns.md). */
export const RETURN_STATUSES = [
  'requested',
  'picked_up',
  'received',
  'refunding',
  'refunded',
  'replacing',
  'replaced',
  'settled',
  'withdrawn',
] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];
