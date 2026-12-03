// Who may send a queued item (R1-52 APP-4): the staff member who wrote it. Field mode's queue
// (field-outbox.ts, Projects) and the upload route every product has (a seller's proof photo, a
// catalogue image) both check it, so it lives apart from the field queue (editions.md §8).

/**
 * Why this session may not send a queued item, as Ops' routes check again: another staff member
 * wrote it. A request that names no one (a seller's proof photo) has nothing to compare.
 */
export function ownerConflict(
  queuedUserId: string | undefined,
  sessionUserId: string,
): 'USER_CHANGED' | null {
  return queuedUserId !== undefined && queuedUserId !== sessionUserId ? 'USER_CHANGED' : null;
}
