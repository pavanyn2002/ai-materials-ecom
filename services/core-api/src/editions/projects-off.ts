// Projects off (editions.md §4.2, §5; E7): what the shared modules and Materials get in place of
// Projects' builder when the edition leaves Projects out, and all that is left of it in a product
// cut without Projects (FE-06 keeps this file). Each reader answers as if Projects held nothing.
import { featureOff } from '../edition-links';
import type { Wiring } from '../module-bag';
import type { ProjectsLinks, ProjectsRegistry } from './links';
import { projectsReadersOff } from './readers';

/** Projects' registry entries with Projects cut: none. */
export const PROJECTS_OFF_REGISTRY: ProjectsRegistry = {
  prompts: { inspection: [], quotes: [] },
  settings: {
    projects: [],
    enquiry: [],
    feedback: [],
    toolkitLimit: [],
    scorecard: [],
    design: [],
    late: [],
  },
  groups: { projects: [] },
  approvals: { projects: [], late: [] },
  documents: [],
  adapters: [],
  kinds: { stageTemplate: [], enquiryLine: [], late: [] },
  draftChecks: () => ({}),
  customRecords: [],
};

/** Projects' readers with Projects off: nothing found. */
export function projectsOff(w: Wiring): ProjectsLinks {
  return {
    ...projectsReadersOff(w),
    statementSubjects: async () => new Map(),
    projectServices: async () => new Map(),
    support: {
      placeOfProject: async () => null,
      placeOfQuickJob: async () => null,
      projectCustomer: async () => undefined,
      milestoneProject: async () => undefined,
      quickJobCustomer: async () => undefined,
      raiseIssue: async () => {
        throw featureOff('projects');
      },
    },
  };
}
