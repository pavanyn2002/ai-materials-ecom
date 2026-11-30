// A shallow render of one client component, for what only happens in a browser (a press, a
// recording, leaving the page) where this suite has no DOM: the component is called as a function,
// its state kept between calls, its effects run once after the first call and cleaned up on
// leaving, and the elements it returns searched for their props. A test file routes React's
// `useState`, `useRef`, `useEffect` and `useActionState` here while `current.shallow` is set
// (see voice-states.test.tsx); React's own hooks run otherwise.
type Effect = () => void | (() => void);
type SetState = (next: unknown) => void;

export interface Shallow {
  useState(initial: unknown): [unknown, SetState];
  useRef(initial: unknown): { current: unknown };
  useEffect(effect: Effect): void;
  useActionState(action: unknown, initial: unknown): [unknown, () => void, boolean];
}

/** The harness of the component being called, if any. */
export const current: { shallow: Shallow | null } = { shallow: null };

export interface Mounted {
  /** Calls the component again with its kept state, as React would after a state change. */
  view(): unknown;
  /** Leaves the page: the effects' clean-ups run. */
  unmount(): void;
}

export function mount<P>(component: (props: P) => unknown, props: P): Mounted {
  const slots: unknown[] = [];
  const effects: Effect[] = [];
  const cleanups: (() => void)[] = [];
  let at = 0;
  let mounted = false;
  const slot = (make: () => unknown): number => {
    const index = at++;
    if (!(index in slots)) slots[index] = make();
    return index;
  };
  const shallow: Shallow = {
    useState(initial) {
      const index = slot(() =>
        typeof initial === 'function' ? (initial as () => unknown)() : initial,
      );
      return [
        slots[index],
        (next) => {
          slots[index] =
            typeof next === 'function' ? (next as (was: unknown) => unknown)(slots[index]) : next;
        },
      ];
    },
    useRef(initial) {
      return slots[slot(() => ({ current: initial }))] as { current: unknown };
    },
    useEffect(effect) {
      if (!mounted) effects.push(effect);
    },
    useActionState(_action, initial) {
      return [slots[slot(() => initial)], () => undefined, false];
    },
  };
  const view = () => {
    at = 0;
    current.shallow = shallow;
    try {
      return component(props);
    } finally {
      current.shallow = null;
    }
  };
  view();
  mounted = true;
  for (const effect of effects) {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  }
  return { view, unmount: () => cleanups.forEach((cleanup) => cleanup()) };
}

export interface Found {
  type: unknown;
  props: { children?: unknown } & Record<string, unknown>;
}

const isElement = (node: unknown): node is Found =>
  typeof node === 'object' && node !== null && 'props' in node && 'type' in node;

/** Every element in a returned tree, outermost first (child components are not called). */
export function elements(node: unknown): Found[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isElement(node)) return [];
  return [node, ...elements(node.props.children)];
}

/** The text a tree shows. */
export function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  return isElement(node) ? textOf(node.props.children) : '';
}
