// A person on a record by name, never by raw `usr_…` id: the name `peopleNames` found, else a
// short label ("Customer · ending 7QX5"). The id stays on hover for whoever needs to search it.
import { personLabel, trailActor, type Names } from '../lib/people';

export function Person({
  id,
  names,
  role = 'Staff',
}: {
  id: string;
  names: Names;
  role?: 'Staff' | 'Customer' | 'Person';
}) {
  return <span title={id}>{personLabel(id, names, role)}</span>;
}

/** Who did a step in a record's trail: staff by name, a customer, or the system. */
export function TrailActor({
  actorType,
  actorId,
  names,
}: {
  actorType: string;
  actorId: string | null;
  names: Names;
}) {
  return <span title={actorId ?? undefined}>{trailActor(actorType, actorId, names)}</span>;
}
