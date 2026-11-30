// Projects rules (docs/design/projects.md §3): the project's states and the request's shape.
import { PROJECT_STATUSES, type ProjectStatus } from '@platform/contracts/statuses';
import { stateMachine } from '@platform/kernel';

export { PROJECT_STATUSES, type ProjectStatus };
export type ProjectPath = 'quote' | 'package';
/**
 * How a project came (vendor-workspaces.md §2, public-directory.md D8): Ops' matching, a vendor's
 * own client, or a client who found the vendor through the directory.
 */
export const PROJECT_SOURCES = ['operator', 'vendor_brought', 'directory'] as const;
export type ProjectSource = (typeof PROJECT_SOURCES)[number];
/** The sources of a workspace (a vendor's own client): every one but Ops' matching. */
export type WorkspaceSource = Exclude<ProjectSource, 'operator'>;

/** D8: a vendor's own client's project, from a workspace: never matched (W5), quotes at once (V4). */
export const isOwnClient = (source: ProjectSource): boolean => source !== 'operator';

/** §3. `requested` → `shortlisted` is the package path only; the service checks the path. */
export const PROJECT = stateMachine<ProjectStatus>('project', {
  requested: ['inspected', 'shortlisted', 'cancelled'],
  inspected: ['shortlisted', 'cancelled'],
  shortlisted: ['quoting', 'contracted', 'cancelled'],
  quoting: ['contracted', 'cancelled'],
  // A contracted project's held milestones are refunded first (milestones.md M6).
  contracted: ['cancelled', 'completed'],
  // The handover milestone was released (milestones.md M5).
  completed: [],
  cancelled: [],
});

/** Still open: not yet contracted, completed or cancelled. */
export const isOpen = (status: ProjectStatus) =>
  status !== 'contracted' && status !== 'completed' && status !== 'cancelled';

/** The inspection checklist a service's projects use (templates.md, Q4). */
export const inspectionChecklistKey = (serviceCode: string) =>
  `checklist.inspection.${serviceCode}`;
