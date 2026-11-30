// Who may do what in the CMS (docs/design/content.md C1, C6). Anyone may read published content,
// which is what `web` renders; drafts and versions need content:edit; publishing needs
// content:publish, checked in a hook because Payload has no separate publish access.
import { APIError, type Access, type FieldAccess } from 'payload';
import { EDIT, PUBLISH } from './auth/staff';

type WithUser = { req: { user?: unknown } };

const permissionsOf = ({ req }: WithUser): string[] =>
  (req.user as { permissions?: string[] } | null | undefined)?.permissions ?? [];

export const isEditor = (args: WithUser) => permissionsOf(args).includes(EDIT);
export const isPublisher = (args: WithUser) => permissionsOf(args).includes(PUBLISH);

export const editors: Access = (args) => isEditor(args);
/** Changes that take effect on the live site at once (redirects, deleting a page) need publish. */
export const publishers: Access = (args) => isPublisher(args);

/** C1: the public sees published documents only. */
export const publishedOrEditor: Access = (args) =>
  isEditor(args) ? true : { _status: { equals: 'published' } };

export const editorsOnlyField: FieldAccess = (args) => isEditor(args);

/**
 * Saving a draft, including a new draft of a published page, needs content:edit; making a
 * version live needs content:publish.
 */
export const requirePublisher = <T extends { _status?: unknown }>({
  data,
  req,
}: {
  data: T;
  req: { user?: unknown };
}): T => {
  if (data._status === 'published' && !isPublisher({ req })) {
    throw new APIError('Publishing needs the content:publish permission.', 403, undefined, true);
  }
  return data;
};
