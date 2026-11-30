// Saved filters and views (docs/design/templates.md §2): a list route, the filters it accepts,
// the sort and the columns. Rendering checks them against the list and gives the query to run;
// the list route itself still checks permissions.
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { LEAD_STATUSES } from '../../crm';
import { Title, type DocumentType } from './shared';

const Flag = z.enum(['true', 'false']);
const UserId = z.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/);

/** The lists a view can name, with their query parameters, sort fields and columns. */
const RESOURCES = {
  'crm.leads': {
    path: '/admin/crm/leads',
    filters: z.strictObject({
      status: z.enum(LEAD_STATUSES).optional(),
      assignedTo: UserId.optional(),
      overdue: Flag.optional(),
      followUpDue: Flag.optional(),
    }),
    columns: [
      'name',
      'phone',
      'status',
      'source',
      'city',
      'serviceCode',
      'assignedTo',
      'firstResponseDueAt',
      'nextFollowUpAt',
      'updatedAt',
    ],
  },
  'scheduling.calendar': {
    path: '/admin/scheduling/bookings',
    filters: z.strictObject({ resourceId: z.string().regex(/^rsc_[0-9A-HJKMNP-TV-Z]{26}$/) }),
    columns: ['startsAt', 'endsAt', 'type', 'status', 'subjectRef', 'locationRef'],
  },
} as const;
type Resource = keyof typeof RESOURCES;
const RESOURCE_NAMES = Object.keys(RESOURCES) as [Resource, ...Resource[]];

export const ViewContent = z
  .object({
    title: Title,
    resource: z.enum(RESOURCE_NAMES),
    filters: z.record(z.string(), z.string()).default({}),
    sort: z.object({ field: z.string(), direction: z.enum(['asc', 'desc']) }).optional(),
    columns: z.array(z.string()).min(1).max(12),
  })
  .superRefine((view, ctx) => {
    const resource = RESOURCES[view.resource];
    const filters = resource.filters.safeParse(view.filters);
    if (!filters.success) {
      for (const issue of filters.error.issues) {
        ctx.addIssue({ code: 'custom', path: ['filters', ...issue.path], message: issue.message });
      }
    }
    const known = new Set<string>(resource.columns);
    view.columns.forEach((column, i) => {
      if (!known.has(column)) {
        ctx.addIssue({ code: 'custom', path: ['columns', i], message: `No column ${column}.` });
      }
    });
    if (view.sort && !known.has(view.sort.field)) {
      ctx.addIssue({ code: 'custom', path: ['sort', 'field'], message: 'Not a column.' });
    }
  });
export type ViewContent = z.infer<typeof ViewContent>;

export const ViewVariables = z.object({}).loose();
export type ViewVariables = z.infer<typeof ViewVariables>;

export function renderView(content: ViewContent) {
  const resource = RESOURCES[content.resource];
  const parsed = resource.filters.safeParse(content.filters);
  // Content was checked on save; this guards versions saved before a list changed its filters.
  if (!parsed.success)
    throw new AppError('VIEW_OUTDATED', 422, 'The view names a filter its list no longer has.');
  const query = new URLSearchParams(content.filters).toString();
  return {
    title: content.title,
    resource: content.resource,
    path: resource.path,
    query: content.filters,
    href: query ? `${resource.path}?${query}` : resource.path,
    sort: content.sort ?? null,
    columns: content.columns,
  };
}

export const VIEW: DocumentType<ViewContent, ViewVariables, ReturnType<typeof renderView>> = {
  content: ViewContent,
  variables: ViewVariables,
  render: (content) => renderView(content),
};
