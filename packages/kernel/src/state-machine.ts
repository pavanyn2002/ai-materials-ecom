// Explicit transition tables for aggregates (PRD §14.3 rule 3).
import { AppError } from './errors';

export interface StateMachine<S extends string> {
  readonly name: string;
  readonly states: readonly S[];
  can(from: S, to: S): boolean;
  /** Throws `INVALID_TRANSITION` (409) when `from → to` is not declared. */
  assert(from: S, to: S): void;
}

export function stateMachine<S extends string>(
  name: string,
  transitions: Readonly<Record<S, readonly NoInfer<S>[]>>,
): StateMachine<S> {
  const states = Object.keys(transitions) as S[];
  for (const from of states) {
    for (const to of transitions[from]) {
      if (!(to in transitions)) {
        throw new Error(`State machine "${name}": "${from}" targets undeclared state "${to}"`);
      }
    }
  }
  const can = (from: S, to: S): boolean => transitions[from]?.includes(to) ?? false;
  return {
    name,
    states,
    can,
    assert(from, to) {
      if (!can(from, to)) {
        throw new AppError('INVALID_TRANSITION', 409, `Cannot move ${name} from ${from} to ${to}`, {
          machine: name,
          from,
          to,
        });
      }
    },
  };
}
