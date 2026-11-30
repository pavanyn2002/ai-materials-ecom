// The style quiz on the page (docs/design/style-quiz.md §1; shared, editions.md E-D6): one photo at
// a time, liked or passed by button, arrow key or swipe, a double-tap answering once, the progress
// announced, finishing early once enough are answered, undo, and the save's refusal and pending
// state. The component is called as a function (shallow.ts) with its state kept between calls.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { current, elements, mount, textOf, type Found } from './shallow';

const hooks = vi.hoisted(() => ({
  /** What the save's `useActionState` shows instead of the harness's own, when set. */
  saved: null as null | { state: unknown; pending: boolean },
}));

vi.mock('react', async (importOriginal) => {
  const real = await importOriginal<typeof import('react')>();
  return {
    ...real,
    useState: (initial: unknown) =>
      current.shallow ? current.shallow.useState(initial) : real.useState(initial),
    useRef: (initial: unknown) =>
      current.shallow ? current.shallow.useRef(initial) : real.useRef(initial),
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) =>
      current.shallow ? current.shallow.useEffect(effect) : real.useEffect(effect, deps),
    useActionState: (action: never, initial: unknown) => {
      if (hooks.saved) return [hooks.saved.state, () => undefined, hooks.saved.pending];
      return current.shallow
        ? current.shallow.useActionState(action, initial)
        : real.useActionState(action, initial);
    },
  };
});
// Called outside React's render, the component reads English from here.
vi.mock('../src/i18n/client', async () => {
  const { translator } = await import('../src/i18n/catalogue');
  return {
    useLocale: () => 'en',
    useT: (catalogue: Parameters<typeof translator>[1]) => translator('en', catalogue),
  };
});
vi.mock('../src/app/actions/style', () => ({ saveStyleQuiz: async () => null }));

const { StyleQuiz } = await import('../src/components/storefront/style-quiz');
type DeckImage = import('../src/components/storefront/style-quiz').DeckImage;

const deck = (n: number): DeckImage[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `img_${i + 1}`,
    url: `https://media.example/${i + 1}.webp`,
    alt: `Room ${i + 1}`,
  }));

const buttons = (tree: unknown) => elements(tree).filter((el) => el.type === 'button');
const button = (tree: unknown, words: string) =>
  buttons(tree).find((el) => textOf(el.props.children).includes(words));
const answersOf = (tree: unknown) =>
  JSON.parse(String(elements(tree).find((el) => el.props.name === 'answers')!.props.value)) as {
    imageId: string;
    liked: boolean;
  }[];
const click = (el: Found | undefined, event: object = {}) =>
  (el!.props.onClick as (e: object) => void)(event);
const section = (tree: unknown) => elements(tree).find((el) => el.type === 'section')!;
const card = (tree: unknown) =>
  elements(tree).find((el) => el.props['data-slot'] === 'style-quiz-card');

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  hooks.saved = null;
});

describe('one photo at a time', () => {
  it('shows the first photo with its progress, and no undo or finish yet', () => {
    // Arrange
    const quiz = mount(StyleQuiz, { images: deck(3) });

    // Act
    const tree = quiz.view();

    // Assert
    const text = textOf(tree);
    expect(text).toContain('Photo 1 of 3');
    expect(text).toContain('Photo 1 of 3: Room 1');
    expect(elements(tree).find((el) => el.type === 'img')!.props.src).toContain('/1.webp');
    expect(button(tree, 'Undo')).toBeUndefined();
    expect(button(tree, 'See my style')).toBeUndefined();
  });

  it('answers with the buttons, a double-tap answering only once until it settles', () => {
    // Arrange
    const quiz = mount(StyleQuiz, { images: deck(3) });

    // Act
    click(button(quiz.view(), 'Like'));
    click(button(quiz.view(), 'Pass'));
    const settling = quiz.view();
    vi.advanceTimersByTime(400);
    click(button(quiz.view(), 'Pass'));
    const tree = quiz.view();

    // Assert
    expect(button(settling, 'Like')!.props['aria-disabled']).toBe(true);
    expect(answersOf(tree)).toEqual([
      { imageId: 'img_1', liked: true },
      { imageId: 'img_2', liked: false },
    ]);
    expect(textOf(tree)).toContain('Passed.');
    vi.advanceTimersByTime(400);
    expect(button(quiz.view(), 'Like')!.props['aria-disabled']).toBeUndefined();
  });

  it('answers with the arrow keys, ignoring held keys and other keys', () => {
    // Arrange
    const quiz = mount(StyleQuiz, { images: deck(2) });
    const press = (key: string, repeat = false) => {
      const preventDefault = vi.fn();
      (section(quiz.view()).props.onKeyDown as (e: object) => void)({
        key,
        repeat,
        preventDefault,
      });
      return preventDefault;
    };

    // Act
    const other = press('Enter');
    press('ArrowRight');
    press('ArrowLeft', true);
    press('ArrowLeft');
    const after = press('ArrowRight');

    // Assert
    expect(other).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalled();
    expect(answersOf(quiz.view())).toEqual([
      { imageId: 'img_1', liked: true },
      { imageId: 'img_2', liked: false },
    ]);
  });

  it('answers a long enough swipe by its direction, and nothing for a short or other one', () => {
    // Arrange
    const quiz = mount(StyleQuiz, { images: deck(3) });
    const on = (name: string, pointerId: number, clientX: number) =>
      (card(quiz.view())!.props[name] as (e: object) => void)({ pointerId, clientX });

    // Act: a short drag, a second finger, a cancelled one, then a swipe right and one left.
    on('onPointerDown', 1, 100);
    on('onPointerDown', 2, 0);
    on('onPointerUp', 2, 300);
    on('onPointerUp', 1, 120);
    on('onPointerDown', 3, 100);
    on('onPointerCancel', 4, 100);
    on('onPointerCancel', 3, 100);
    on('onPointerUp', 3, 300);
    on('onPointerDown', 5, 100);
    on('onPointerUp', 5, 300);
    vi.advanceTimersByTime(400);
    on('onPointerDown', 6, 300);
    on('onPointerUp', 6, 100);

    // Assert
    expect(answersOf(quiz.view())).toEqual([
      { imageId: 'img_1', liked: true },
      { imageId: 'img_2', liked: false },
    ]);
  });
});

describe('finishing', () => {
  it('offers finishing early once enough are answered, and undoes the last answer', () => {
    // Arrange
    const quiz = mount(StyleQuiz, { images: deck(14) });
    const press = (key: string) =>
      (section(quiz.view()).props.onKeyDown as (e: object) => void)({
        key,
        repeat: false,
        preventDefault: () => undefined,
      });

    // Act
    for (let i = 0; i < 12; i += 1) press(i % 3 === 0 ? 'ArrowLeft' : 'ArrowRight');
    const early = quiz.view();
    click(button(early, 'Undo'));
    const undone = quiz.view();

    // Assert
    expect(button(early, 'Finish now and see my style')!.props.type).toBe('submit');
    expect(answersOf(undone)).toHaveLength(11);
    expect(button(undone, 'Finish now')).toBeUndefined();
  });

  it('says how many were liked once the deck ends, and undoes back to none', () => {
    // Arrange
    const quiz = mount(StyleQuiz, { images: deck(1) });

    // Act
    click(button(quiz.view(), 'Like'));
    const done = quiz.view();
    click(button(done, 'Undo'));
    const none = quiz.view();

    // Assert
    expect(textOf(done)).toContain('All 1 photos answered');
    expect(textOf(done)).toContain('All answered.');
    expect(textOf(done)).toContain('You liked 1 of 1 rooms.');
    expect(card(done)).toBeUndefined();
    expect(answersOf(none)).toEqual([]);
  });

  it('shows the refusal and keeps the answers while saving, one save at a time', () => {
    // Arrange
    hooks.saved = { state: { error: 'quiz' }, pending: true };
    const quiz = mount(StyleQuiz, { images: deck(12) });
    const press = (key: string) =>
      (section(quiz.view()).props.onKeyDown as (e: object) => void)({
        key,
        repeat: false,
        preventDefault: () => undefined,
      });
    for (let i = 0; i < 12; i += 1) press('ArrowRight');

    // Act
    const tree = quiz.view();
    const finish = button(tree, 'Saving');
    const preventDefault = vi.fn();
    click(finish, { preventDefault });
    hooks.saved = { state: { error: 'NOT_A_NOTICE' }, pending: false };
    const idle = quiz.view();
    const again = vi.fn();
    click(button(idle, 'See my style'), { preventDefault: again });
    quiz.unmount();

    // Assert
    expect(textOf(tree)).toContain('Answer at least 12 photos, then finish.');
    expect(finish!.props['aria-disabled']).toBe(true);
    expect(preventDefault).toHaveBeenCalled();
    expect(again).not.toHaveBeenCalled();
    expect(textOf(idle)).not.toContain('Answer at least 12');
  });

  it('starts finished with an empty deck', () => {
    const tree = mount(StyleQuiz, { images: [] }).view();
    expect(textOf(tree)).toContain('All 0 photos answered');
  });
});
