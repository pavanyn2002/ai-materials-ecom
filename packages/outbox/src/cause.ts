// What caused the events written while some work runs (docs/design/adaptability.md §6.3,
// D-ADAPT-11): an automation runs each action inside `withEventCause`, and every event any module
// enqueues during it carries `causedBy`, so the automation's consumer never acts on it (one pass).
// Async context, so no module's own code has to pass the cause along.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { EventCause } from '@platform/contracts';

const storage = new AsyncLocalStorage<EventCause>();

/** Runs `work` with every event it enqueues marked as caused by `cause`. */
export const withEventCause = <T>(cause: EventCause, work: () => Promise<T>): Promise<T> =>
  storage.run(cause, work);

/** The cause in force here, if any. */
export const currentEventCause = (): EventCause | undefined => storage.getStore();
