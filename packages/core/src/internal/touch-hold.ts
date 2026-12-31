import { GRID_CELL_TAG } from './tags.js';

/**
 * How long a finger must rest before its press turns into a drag. Under the
 * platform long press (400ms on recent Android, 500ms before), so the drag is
 * armed before a long-press context menu or text selection could start.
 */
export const TOUCH_HOLD_MS = 350;

/** How far a resting finger may drift before the press counts as a pan. */
export const TOUCH_HOLD_SLOP_PX = 10;

/**
 * Whether a pointer pans the page when it drags: a finger, or a pen on a
 * device with a touch screen (a stylus on a tablet or a touch laptop). A
 * graphics tablet on a desktop moves the cursor and never pans, so its pen
 * drags at once like a mouse (as does a synthetic event with no pointer type).
 */
export function isTouchPointer(event: PointerEvent): boolean {
  if (event.pointerType === 'touch') return true;
  return event.pointerType === 'pen' && (globalThis.navigator?.maxTouchPoints ?? 0) > 0;
}

/**
 * Whether `node` keeps a press, its long press included, for itself: a link,
 * a form control, an editor's control or editable content. Its long press
 * opens the browser's link, paste or spellcheck menu, a finger moving on it
 * places the caret, and a mouse drag on it selects its text.
 */
function ownsPress(node: EventTarget | undefined): boolean {
  return (
    node instanceof Element &&
    ((node as HTMLElement).isContentEditable ||
      node.matches('a[href], input, textarea, select, button, [data-apex-editor]'))
  );
}

/**
 * Whether a press belongs to what it landed on rather than to the drag
 * surface it is in, so no drag starts from it (see {@link ownsPress}). The
 * one rule every drag surface follows: a reorderable header, a row in
 * whole-row reorder mode, a cell under range selection. Walks the press's
 * composed path from the pressed node up to `surface`, exclusive, so
 * nothing outside the surface counts (a grid placed in editable content).
 * A body cell ends the walk with its own answer: a cell whose editor is open
 * keeps every press in it, whatever the editor is made of.
 */
export function pressOwned(path: readonly EventTarget[], surface?: EventTarget): boolean {
  for (const node of path) {
    if (node === surface) return false;
    if ((node as Element).localName === GRID_CELL_TAG) {
      return Boolean((node as { editing?: boolean }).editing);
    }
    if (ownsPress(node)) return true;
  }
  return false;
}

/**
 * The platform context menus a hold has replayed. Two drag surfaces can hold
 * the same press (a whole-row reorder row with range selection on), and the
 * menu opens once.
 */
const replayed = new WeakSet<Event>();

/** The context menus the holds dispatch themselves, which no hold holds back. */
const replays = new WeakSet<Event>();

/** What a move of the pressed pointer makes of a {@link TouchHold}. */
export type TouchHoldPhase = 'pan' | 'wait' | 'drag';

/**
 * A touch press waiting to become a drag: the one long-press rule every touch
 * drag surface follows (a reorderable header, a row in whole-row reorder mode,
 * a cell under range selection).
 *
 * @remarks
 * The surfaces leave `touch-action` at its default so a swipe still scrolls
 * the grid, so a press means nothing until it settles:
 *
 * - Moved past {@link TOUCH_HOLD_SLOP_PX} before {@link TOUCH_HOLD_MS}, it is
 *   a pan ({@link TouchHold.move} says `'pan'`): the browser scrolls, and the
 *   owner drops the press.
 * - Released within the slop before that, it is a tap, which each surface
 *   handles as it always has.
 * - Resting for {@link TOUCH_HOLD_MS}, it arms: `onArm` runs, and from then on
 *   {@link TouchHold.blockPan} cancels the touch moves so the browser never
 *   takes the gesture for a pan (which would cancel the pointer). Armed and
 *   moved, it drags.
 * - Armed and released without moving past the slop, it is no drag. The
 *   platform's long-press context menu, held back while armed so it cannot
 *   open mid-drag, is replayed at the press point by {@link TouchHold.release},
 *   so a context menu module still opens on a long press.
 *
 * While armed, text selection is suppressed for the gesture too. A context
 * menu that arrives before the hold arms (a platform with a shorter long
 * press) wins: the hold is dropped and the menu goes through. One aimed at
 * what keeps its own long press (a text field's paste and spellcheck menu, a
 * link's menu, see {@link pressOwned}) always goes through. A second finger
 * makes the gesture the browser's (a pinch): an armed hold stops holding the
 * touch moves, and the browser cancels the pointer.
 *
 * Built with no `onArm`, the hold never arms: the press is only a tap or a
 * pan, for a press that belongs to what it landed on ({@link pressOwned}).
 */
export class TouchHold {
  readonly #startX: number;
  readonly #startY: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #armed = false;
  #dropped = false;
  #moved = false;
  /** The platform's long-press menu, held back while armed, for a still release. */
  #menu: { source: Event; target: Element; x: number; y: number } | null = null;
  /** The node the press landed on, which every touch event of the press is aimed at. */
  readonly #pressed: EventTarget | undefined;

  constructor(
    event: PointerEvent,
    private readonly onArm: (() => void) | null
  ) {
    this.#startX = event.clientX;
    this.#startY = event.clientY;
    if (!onArm) return;
    this.#pressed = event.composedPath()[0];
    this.#timer = setTimeout(this.#arm, TOUCH_HOLD_MS);
    document.addEventListener('contextmenu', this.#onContextMenu, true);
    document.addEventListener('selectstart', this.#onSelectStart, true);
  }

  /** Whether the press rested long enough and now drives a drag. */
  public get armed(): boolean {
    return this.#armed;
  }

  /** Whether the armed press has moved past the slop: a drag, not a still long press. */
  public get moved(): boolean {
    return this.#moved;
  }

  /** Whether `event` is further than the slop from where the press began. */
  public travelled(event: PointerEvent): boolean {
    return (
      Math.hypot(event.clientX - this.#startX, event.clientY - this.#startY) > TOUCH_HOLD_SLOP_PX
    );
  }

  /**
   * Reads a move of the pressed pointer. Before the hold arms it is a `'pan'`
   * once it drifts past the slop (or the platform's long press took the
   * gesture), else the press `'wait'`s. Once armed every move is a `'drag'`,
   * and one past the slop gives up the context menu held back for a still
   * release.
   */
  public move(event: PointerEvent): TouchHoldPhase {
    if (this.#armed) {
      if (!this.#moved && this.travelled(event)) {
        this.#moved = true;
        this.#menu = null;
      }
      return 'drag';
    }
    return this.#dropped || this.travelled(event) ? 'pan' : 'wait';
  }

  /**
   * Non-passive `touchmove` listener body: cancels the move while armed, so
   * the drag keeps the gesture. It only works because the drag surface
   * registered a listener before the touch began (see {@link TouchPanBlocker}).
   * A move with a second finger down is left to the browser (a pinch), which
   * then cancels the pointer and so ends the drag.
   */
  public blockPan(event: TouchEvent): void {
    if (this.#armed && event.cancelable && (event.touches?.length ?? 1) < 2) {
      event.preventDefault();
    }
  }

  /** Ends the hold: clears the timer and the listeners. */
  public cancel(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#pressed?.removeEventListener('touchmove', this.#blockPressed);
    document.removeEventListener('contextmenu', this.#onContextMenu, true);
    document.removeEventListener('selectstart', this.#onSelectStart, true);
  }

  /**
   * Ends the hold at the pointer's release (never at a `pointercancel`, which
   * is no long press). A still long press gets the context menu the platform
   * fired while it was armed, dispatched again at the press point so a menu
   * module opens it. The owner calls this after its own teardown, so the menu
   * opens on a grid that is no longer dragging.
   */
  public release(): void {
    this.cancel();
    const menu = this.#menu;
    this.#menu = null;
    if (!menu || replayed.has(menu.source) || !menu.target.isConnected) return;
    replayed.add(menu.source);
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      composed: true,
      cancelable: true,
      button: 2,
      clientX: menu.x,
      clientY: menu.y,
    });
    replays.add(event);
    menu.target.dispatchEvent(event);
  }

  #arm = () => {
    this.#timer = undefined;
    this.#armed = true;
    // The browser keeps aiming the touch moves at the node the finger first
    // touched, even once it has left the document (a row the virtualizer let
    // go of while the drag scrolled the grid), and then the surface's
    // blocker no longer hears them. A listener on the node itself still
    // does, and as the surface's blocker was in place when the touch began,
    // the moves are still cancelable.
    this.#pressed?.addEventListener('touchmove', this.#blockPressed, { passive: false });
    this.onArm?.();
  };

  #blockPressed = (event: Event) => this.blockPan(event as TouchEvent);

  #onContextMenu = (event: Event) => {
    if (replays.has(event)) return;
    const target = event.composedPath()[0];
    // What keeps its own press (a text field, a link) keeps the browser's
    // own menu, armed or not.
    if (this.#armed && !ownsPress(target)) {
      event.preventDefault();
      event.stopPropagation();
      if (!this.#moved && target instanceof Element) {
        const { clientX, clientY } = event as MouseEvent;
        this.#menu = { source: event, target, x: clientX, y: clientY };
      }
      return;
    }
    this.#dropped = true;
    clearTimeout(this.#timer);
  };

  #onSelectStart = (event: Event) => {
    if (this.#armed) event.preventDefault();
  };
}

/**
 * The non-passive `touchmove` listener a long-press drag needs to keep its
 * gesture once armed ({@link TouchHold.blockPan}). Browsers decide whether
 * touch moves can be cancelled when the touch starts, so it has to be in
 * place before the press. It also makes every touch on `target` wait for the
 * page before scrolling, so a surface carries it only while it can drag.
 */
export class TouchPanBlocker {
  #listening = false;

  constructor(
    private readonly target: EventTarget,
    private readonly hold: () => TouchHold | null | undefined
  ) {}

  /** Registers the listener when `on`, removes it otherwise. */
  public listen(on: boolean): void {
    if (on === this.#listening) return;
    this.#listening = on;
    if (on) this.target.addEventListener('touchmove', this.#block, { passive: false });
    else this.target.removeEventListener('touchmove', this.#block);
  }

  #block = (event: Event) => this.hold()?.blockPan(event as TouchEvent);
}
