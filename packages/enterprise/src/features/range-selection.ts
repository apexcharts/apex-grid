import {
  type ActiveChangeSource,
  type ActiveNode,
  type CellDecoration,
  type CellDecorator,
  type CellDecoratorContext,
  type CellInteraction,
  type CellInteractionHandler,
  type ColumnConfiguration,
  type ExportCellValue,
  escapeCSVCell,
  escapeFormula,
  type GridFeatureModule,
  type GridHost,
  getDisplayColumns,
  isApexGrid,
  isRTL,
  isTouchPointer,
  PIPELINE,
  pressOwned,
  type StateController,
  sameNode,
  TouchHold,
  TouchPanBlocker,
} from 'apex-grid/internal';
import type { ReactiveController } from 'lit';
import { toFiniteNumber as toNumber } from './aggregation.js';
import { coerceText } from './formula/coerce.js';
import { offsetReferences, parseFormula, stringifyFormula } from './formula/parser.js';
import { FORMULA_MODULE_ID, type FormulaController } from './formula/store.js';

export const RANGE_SELECTION_MODULE_ID = 'range-selection';

/** Custom event fired on the grid host whenever the selected range changes. */
export const RANGE_CHANGED_EVENT = 'apex-range-changed';

/**
 * How close (px) to a cell's bottom-right corner counts as grabbing the fill
 * handle. Larger than the 7px dot it draws, so the grab is forgiving.
 *
 * Deliberately below the 24x24 WCAG 2.2 AA target size (2.5.8), which it cannot
 * meet: a 24px corner band would swallow a quarter of every cell's click area
 * and make ordinary cell selection unpredictable. The criterion's exceptions
 * cover this — fill is reachable through controls that do meet 24x24 (copy and
 * paste, and Shift+Arrow range extension plus paste), and the handle's position
 * at the range's corner is essential to what it means.
 */
const FILL_HANDLE_HIT = 10;

// Module scope, not static class members: tsc writes a class alias
// assignment for a static member read through the class name, which bundlers
// keep as a side effect, so the controller could not tree-shake.
/** How close (px) to an edge of the body starts an edge auto-scroll. */
const EDGE_BAND = 28;
/** Max edge auto-scroll speed (px/frame) at the deepest point of the band. */
const MAX_SPEED = 24;

/**
 * Scroll speed (px per frame) along one axis: positive when the pointer is
 * in the band at the `end` edge or beyond it, negative at `start`, zero
 * elsewhere. Between `outerStart` and `start` (or `end` and `outerEnd`)
 * sit pinned columns, cells the pointer is selecting, so a pointer over
 * them does not scroll; past the grid's own edge it does, at full speed.
 */
function edgeSpeed(
  at: number,
  start: number,
  end: number,
  outerStart = start,
  outerEnd = end
): number {
  const band = EDGE_BAND;
  let depth: number;
  if (at > end - band && (at <= end || at > outerEnd)) depth = at - (end - band);
  else if (at < start + band && (at >= start || at < outerStart)) depth = at - (start + band);
  else return 0;
  const intensity = Math.min(1, Math.abs(depth) / band);
  return Math.sign(depth) * (4 + MAX_SPEED * intensity);
}

/** The grid body's visible area in client coordinates (see `#bodyViewport`). */
interface BodyViewport {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly outerLeft: number;
  readonly outerRight: number;
}

/** A cell coordinate within the current page/view (visible-column index). */
interface CellRef {
  /** Row index within `host.pageItems`. */
  readonly row: number;
  /** Index within the visible (display-ordered) columns. */
  readonly col: number;
}

/** What a copy remembers, read from the selection before the clipboard write. */
interface CopyRecord<T> {
  /** The clipboard text, escaped as `escapeFormulas` says. */
  tsv: string;
  /** The same selection unescaped, written back when that text is pasted here. */
  raw: string;
  /** Formula sources of a single-range copy, for re-offsetting on paste. */
  source: { rows: T[]; keys: string[]; data: unknown } | null;
}

/**
 * One value as copied to the clipboard, the text a range copy writes per
 * cell: a Date as ISO, a value holding a tab, a line break or a double quote
 * quoted, and formula-leading text escaped unless `escapeFormulas` is false.
 */
export function clipboardCell(value: unknown, escapeFormulas: boolean): string {
  return escapeCSVCell((escapeFormulas ? escapeFormula(value) : value) as ExportCellValue, '\t');
}

/**
 * Writes `text` with the async Clipboard API. Resolves `false` when the API is
 * unavailable or the write is denied, so no caller leaks a rejection.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The rectangular bounds of a selection, in view coordinates. */
export interface RangeBounds {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/** Aggregate statistics over the values in the current selection. */
export interface RangeStats {
  /** Non-empty cells in the selection. */
  readonly count: number;
  /** Cells whose value is numeric (drives sum/avg/min/max). */
  readonly numericCount: number;
  readonly sum: number;
  readonly average: number;
  readonly min: number;
  readonly max: number;
}

/** Detail payload of the {@link RANGE_CHANGED_EVENT}. */
export interface RangeChangedDetail {
  /** Active range bounds, or `null` when the selection was cleared. */
  readonly bounds: RangeBounds | null;
  /** All selected rectangles (additional Ctrl-click ranges + the active one). */
  readonly ranges: RangeBounds[];
  /** Stats over every selected cell (deduped across ranges; zeroed when empty). */
  readonly stats: RangeStats;
}

const EMPTY_STATS: RangeStats = {
  count: 0,
  numericCount: 0,
  sum: 0,
  average: 0,
  min: 0,
  max: 0,
};

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || value === '';
}

/**
 * One clipboard field: a quoted one (closed right before a tab, a line break or
 * the end, a doubled quote inside being a literal one) or else plain text up to
 * the next tab or line break.
 */
const TSV_FIELD = /"((?:[^"]|"")*)"(?=[\t\n]|$)|[^\t\n]*/y;

/**
 * Splits clipboard text (line breaks already `\n`) into rows of fields: a tab
 * between fields, a line break between rows, and a quoted field kept whole, so
 * a cell holding a tab or a line break survives the trip. A quote that does
 * not open a field, or one never closed, is text.
 */
function parseTSV(text: string): string[][] {
  const lines: string[][] = [[]];
  for (let i = 0; ; ) {
    TSV_FIELD.lastIndex = i;
    const [field, quoted] = TSV_FIELD.exec(text) as RegExpExecArray;
    lines[lines.length - 1].push(quoted === undefined ? field : quoted.replace(/""/g, '"'));
    i = TSV_FIELD.lastIndex;
    if (i >= text.length) return lines;
    if (text[i++] === '\n') lines.push([]);
  }
}

function sameBounds(a: RangeBounds, b: RangeBounds): boolean {
  return a.top === b.top && a.bottom === b.bottom && a.left === b.left && a.right === b.right;
}

/**
 * The grid a node renders in: the nearest grid up its ancestors, crossing
 * shadow roots. For a cell of a master/detail child grid that is the child,
 * not the master it sits in. `null` when a cell being edited comes first:
 * whatever the editor is made of, its keys and clipboard are its own.
 */
function owningGrid(node: Node | null | undefined): Node | null {
  for (let at = node ?? null; at; at = at.parentNode ?? (at as ShadowRoot).host ?? null) {
    if (isApexGrid(at)) return at;
    if ((at as Element).hasAttribute?.('editing')) return null;
  }
  return null;
}

/** The focused element, looked up through open shadow roots. */
function deepActiveElement(): Element | null {
  let el = globalThis.document?.activeElement ?? null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/**
 * Enterprise feature: spreadsheet-style cell **range selection** and the
 * productivity tools built on it — multi-range (Ctrl-click), clipboard
 * copy/paste (TSV), and a drag **fill handle** (copy or numeric series).
 *
 * Wired through the core seams: it implements {@link CellInteractionHandler} (to
 * track drags from forwarded pointer events) and {@link CellDecorator} (to flag
 * in-range cells with `data-range` / `data-range-edge` and the corner with
 * `data-range-handle`, all styled inertly by the core cell via `--apex-range-*`).
 * It also installs host listeners for Escape (clear), Ctrl/Cmd+C (copy), and
 * Ctrl/Cmd+V (paste).
 */
export class RangeSelectionController<T extends object>
  implements ReactiveController, CellDecorator<T>, CellInteractionHandler<T>
{
  /** Whether range selection is active. When `false`, the feature is inert. */
  public enabled = true;

  /**
   * Whether copy prefixes an apostrophe to text a spreadsheet would run as a
   * formula (it starts with `=`, `+`, `-`, `@`, a tab or a carriage return
   * and is not a plain signed decimal), the rule CSV export follows. Range
   * copy and the context menu's Copy item honour it; pasting the grid's own
   * last copy back in still writes the original text. Defaults to `true`.
   */
  public escapeFormulas = true;

  /** The active range's corners. */
  #anchor: CellRef | null = null;
  #focus: CellRef | null = null;
  /** Committed extra rectangles from Ctrl-click (the active range is separate). */
  #additional: RangeBounds[] = [];

  #mode: 'idle' | 'select' | 'fill' = 'idle';
  /** Fill-drag state: the source range and the live preview region. */
  #fillSource: RangeBounds | null = null;
  #fillPreview: RangeBounds | null = null;

  /**
   * Last copy made here, so a paste of the same clipboard text writes the
   * unescaped `raw` text and can re-offset source formulas (a plain-TSV
   * clipboard carries neither). `tsv` gates the match. `source` holds the
   * source row objects and column keys (robust to a later sort/filter) and
   * the data array they came from, so replacing it releases them; it is
   * `null` when no source cell held a formula or the copy spanned multiple
   * ranges.
   */
  #copied: CopyRecord<T> | null = null;

  /** A Ctrl/Cmd+C or V whose native clipboard event has not arrived yet. */
  #clipboardKey: 'copy' | 'paste' | null = null;

  /**
   * Edge auto-scroll state (active only during a select/fill drag). `#dragPointer`
   * is the live pointer position in client coordinates, tracked via a window
   * `pointermove` listener because the core only forwards `over` interactions
   * while the pointer is over a cell, not when it is in the dead zone past the
   * last rendered row. `#autoScrollFrame` is the pending rAF handle (0 = idle).
   */
  #dragPointer: { x: number; y: number } | null = null;
  #autoScrollFrame = 0;
  /** The `pointerId` of the press that started the current drag. */
  #dragPointerId: number | undefined;

  /**
   * A touch press (a finger, or a pen that pans) held back by the core
   * long-press rule ({@link TouchHold}). Released within the slop it is a
   * tap, applied at its pointerup. A pan cancels the pointer or moves it past
   * the slop first and drops it, so scrolling the grid with a finger selects
   * nothing. Resting until the hold arms, it anchors a range on the pressed
   * cell and becomes {@link #touchDrag}.
   */
  #pendingPress: {
    interaction: CellInteraction<T>;
    ref: CellRef;
    pointerId: number;
    hold: TouchHold;
    /** The element the browser captured the touch to (the one it pressed). */
    capture: Element | null;
  } | null = null;

  /**
   * The armed long press driving a select drag: dragging extends the range
   * like a mouse drag, and its touch moves are held so the grid does not pan.
   * Released without moving, it opens the context menu it held back.
   */
  #touchDrag: TouchHold | null = null;

  /** Holds the touch moves of an armed long press, while range selection is on. */
  readonly #panBlocker: TouchPanBlocker;

  /**
   * The cell the last applied press landed on, until the click that follows
   * it (or the next key) has passed. The grid's own click handler moves the
   * active cell there, and that move is the press's, not navigation, so it
   * must not collapse what a Shift-press just extended.
   */
  #pressedCell: CellRef | null = null;

  /**
   * Set when a click on a row's checkbox, expansion toggle or group row put
   * the cursor on a cell outside every range, until the range or the cursor
   * changes again. Shift+Arrow then starts from the cursor, as the next
   * plain arrow does, rather than from a range corner the user left.
   */
  #cursorOff = false;

  /**
   * Whether the grid is in the document. A grid moved while focused puts its
   * active cell back on reconnect, which is not the user navigating.
   */
  #connected = false;

  constructor(
    private host: GridHost<T>,
    private state: StateController<T>
  ) {
    this.#panBlocker = new TouchPanBlocker(host as unknown as HTMLElement, () => this.#touchDrag);
    host.addController(this);
    state.navigation.onActiveChange((to, from, source) => this.#activeMoved(from, to, source));
  }

  // --- lifecycle -----------------------------------------------------------

  public hostConnected(): void {
    this.#connected = true;
    const el = this.host as unknown as HTMLElement;
    el.addEventListener('keydown', this.#onKeydown);
    el.addEventListener('focusin', this.#onFocusIn);
    el.addEventListener('click', this.#onClick);
    // Range extension listens in the *capture* phase, unlike everything else
    // here. The grid's own navigation is bound on `<apex-virtualizer>` inside
    // the shadow root, so a bubbling listener would only see Shift+Arrow after
    // the active cell had already moved; capturing on the host runs first,
    // which is what lets an extension key be claimed outright.
    el.addEventListener('keydown', this.#onExtendKeydown, true);
    // Catch pointer release outside the grid body so a drag always ends, and
    // a cancelled pointer (a touch pan, a native drag of an image or link)
    // so it ends without a pointerup ever arriving.
    globalThis.addEventListener?.('pointerup', this.#onWindowPointerUp);
    globalThis.addEventListener?.('pointercancel', this.#onWindowPointerCancel);
    // With no text selection the browser aims copy and paste at the document,
    // not at the focused grid, so they are heard there.
    globalThis.document?.addEventListener('copy', this.#onClipboard);
    globalThis.document?.addEventListener('paste', this.#onClipboard);
    this.#panBlocker.listen(this.enabled);
  }

  /** Drops the column index each render may have outdated (see #colIndex). */
  public hostUpdate(): void {
    this.#columnIndex = null;
  }

  /** Releases the last copy's source rows once the data they came from is replaced. */
  public hostUpdated(): void {
    if (this.#copied?.source && this.#copied.source.data !== this.host.data) {
      this.#copied.source = null;
    }
    // The blocker makes every touch on the grid wait for the page before it
    // scrolls, so a grid with range selection off does not carry it.
    this.#panBlocker.listen(this.enabled && this.#connected);
  }

  public hostDisconnected(): void {
    this.#connected = false;
    const el = this.host as unknown as HTMLElement;
    el.removeEventListener('keydown', this.#onKeydown);
    el.removeEventListener('focusin', this.#onFocusIn);
    el.removeEventListener('click', this.#onClick);
    el.removeEventListener('keydown', this.#onExtendKeydown, true);
    globalThis.removeEventListener?.('pointerup', this.#onWindowPointerUp);
    globalThis.removeEventListener?.('pointercancel', this.#onWindowPointerCancel);
    globalThis.document?.removeEventListener('copy', this.#onClipboard);
    globalThis.document?.removeEventListener('paste', this.#onClipboard);
    this.#panBlocker.listen(false);
    // A drag cut short by the grid leaving the page is abandoned, not
    // committed: the next pointerup after a reconnect is someone else's.
    this.#abortDrag();
  }

  #onWindowPointerUp = (event: PointerEvent): void => {
    // Another finger lifting leaves a touch press to its own pointer.
    if (this.#touchOwned(event)) return;
    // A held press whose pointerup missed this grid's cells was no tap here.
    if (this.#pendingPress) this.#dropPress();
    // A long press lifted off the cells ends as it would on one.
    if (this.#touchDrag) {
      this.#endTouchDrag();
      return;
    }
    if (this.#mode === 'fill') this.#commitFill();
    this.#mode = 'idle';
    this.#endDrag();
  };

  #onWindowPointerCancel = (event: PointerEvent): void => {
    // Only the pointer that pressed: a touch cancelled elsewhere on the
    // page leaves a mouse drag running.
    if (event.pointerId !== this.#dragPointerId) return;
    // A held touch press (the browser took it for a pan) was never applied:
    // dropping it leaves the selection and active cell as they were. An armed
    // long press ends like a cancelled mouse drag, its context menu dropped.
    if (this.#pendingPress) {
      this.#dropPress();
      return;
    }
    if (this.#mode === 'idle') return;
    this.#abortDrag();
    this.#commit();
  };

  /**
   * Abandons any drag in progress without applying it: back to idle, the
   * fill source and preview dropped (so a stale preview no longer stands in
   * for the selection), a held touch press or armed long press dropped (its
   * context menu with it), pointer tracking and auto-scroll stopped. Every
   * way a drag can end other than its own pointerup goes through here.
   */
  #abortDrag(): void {
    this.#mode = 'idle';
    this.#fillSource = null;
    this.#fillPreview = null;
    this.#dropPress();
    this.#touchDrag?.cancel();
    this.#touchDrag = null;
    this.#endDrag();
  }

  /**
   * Collapses the range onto the active cell when anything other than a
   * range gesture moves it: plain arrows, Home/End, the Page keys,
   * Ctrl/Cmd+Home/End, Tab out of an editor. Copy and paste then act on the
   * cell the user is on, as in a spreadsheet. Shift+Arrow extension never
   * moves the active cell, and a press sets it itself ({@link #pressedCell}).
   * A click on a row's checkbox or expansion toggle (`source` `'row'`) moves
   * the cursor to that row but is no move through the cells: the range
   * stays, as it would for any other control in the row, and the next key
   * collapses it onto the cursor (Shift+Arrow extends from the cursor, see
   * {@link #cursorOff}). On a pinned row or a detail panel, which a range
   * cannot cover, the range clears instead of staying behind on cells the
   * user left.
   */
  #activeMoved(from: ActiveNode<T>, to: ActiveNode<T>, source: ActiveChangeSource): void {
    if (source === 'row') {
      this.#cursorOff = this.hasSelection() && !this.#covers(to);
      return;
    }
    this.#cursorOff = false;
    // A negative row is no cell: the grid let go of its cursor (disconnected,
    // or nothing left to point at).
    if (!this.enabled || !this.#connected || to.row < 0 || sameNode(from, to)) return;
    if (to.band || to.detail) {
      this.clearSelection();
      return;
    }
    const col = this.#keyIndex(to.column);
    if (col < 0) return;
    const pressed = this.#pressedCell;
    if (pressed && pressed.row === to.row && pressed.col === col) return;
    const ref: CellRef = { row: to.row, col };
    const single =
      this.#additional.length === 0 &&
      this.#anchor?.row === ref.row &&
      this.#anchor.col === ref.col &&
      this.#focus?.row === ref.row &&
      this.#focus.col === ref.col;
    if (single) return;
    // A one-cell range stepping to the next cell (holding an arrow key) only
    // changes how those two cells are decorated, so only they are redone.
    const [only, ...more] = this.getRanges();
    const oneCell = !only || (!more.length && only.top === only.bottom && only.left === only.right);
    const changed = only ? [{ row: only.top, col: only.left }, ref] : [ref];
    this.#additional = [];
    this.#anchor = ref;
    this.#focus = ref;
    this.#abortDrag();
    this.#commit(oneCell ? changed : undefined);
  }

  /** Whether a range covers the body cell at `node`. */
  #covers(node: ActiveNode<T>): boolean {
    if (node.band || node.detail || node.row < 0) return false;
    const col = this.#keyIndex(node.column);
    return this.getRanges().some(
      (b) => node.row >= b.top && node.row <= b.bottom && col >= b.left && col <= b.right
    );
  }

  /**
   * A body cell taking focus with no range selected (Tab back into the grid
   * after the range was cleared) seeds a one-cell range at the active cell,
   * so a keyboard user has a selection to copy before ever clicking.
   */
  #onFocusIn = (event: FocusEvent): void => {
    if (!this.enabled || this.hasSelection() || !this.#isOwnBodyEvent(event)) return;
    // The focus a click on a row's checkbox, expansion toggle or group row
    // hands to the row belongs to that click, which selects nothing.
    if (this.state.navigation.focusingRow) return;
    // Only the active cell or the body itself: a pressed cell takes focus
    // before its click moves the active cell there, which settles the range.
    const origin = event.composedPath()[0] as {
      column?: { key: unknown };
      row?: { index: number; band?: unknown };
    };
    const active = this.state.active;
    const onActive =
      origin.column && origin.row
        ? !origin.row.band && origin.row.index === active.row && origin.column.key === active.column
        : origin === this.state.scrollContainer;
    if (onActive && this.#seedFromActive()) this.#commit();
  };

  /** The click after a press has run the grid's handler: the press is over. */
  #onClick = (): void => {
    this.#pressedCell = null;
  };

  /**
   * Keyboard range extension: Shift+Arrows grow or shrink the selection one
   * cell at a time, Shift+Home/End reach the row's edges, and adding
   * Ctrl/Cmd reaches the grid's corners — the spreadsheet key model, and what
   * the ARIA grid pattern reserves Shift+Arrow for.
   *
   * The anchor stays put and only the focus corner moves, so the grid's active
   * cell deliberately does not follow (matching the Shift-click path). With no
   * selection yet, the active cell seeds one, so Shift+Arrow from a freshly
   * focused cell starts a range rather than doing nothing.
   *
   * Runs in the capture phase and claims the event, otherwise the grid's own
   * arrow navigation would move the active cell out from under the range.
   */
  #onExtendKeydown = (event: KeyboardEvent): void => {
    // A key ends whatever press came before it: an active-cell move from here
    // on is the keyboard's.
    this.#pressedCell = null;
    if (!this.enabled || event.altKey) return;
    if (!event.shiftKey) return;
    // Ranges index the body's view rows. With the cursor in a pinned band or
    // on a detail panel there is no body cell to extend from (or to), so the
    // keys are left to the grid's navigation.
    const active = this.state.active;
    if (active.band || active.detail) return;

    const columns = this.#visibleColumns();
    const lastRow = (this.host.pageItems as unknown[]).length - 1;
    const lastCol = columns.length - 1;
    if (lastRow < 0 || lastCol < 0) return;

    if (!this.#isOwnBodyEvent(event)) return;

    const accel = event.ctrlKey || event.metaKey;
    // A row control click that left the cursor outside the range: an extend
    // key starts from the cursor, which drops the range it left. Any other
    // Shift key leaves the range alone.
    const reseed =
      this.#cursorOff &&
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key);
    const from = (reseed ? null : this.#focus) ?? this.#seedFromActive(columns);
    if (!from) return;

    let next: CellRef | null = null;
    switch (event.key) {
      case 'ArrowUp':
        next = { row: Math.max(0, from.row - 1), col: from.col };
        break;
      case 'ArrowDown':
        next = { row: Math.min(lastRow, from.row + 1), col: from.col };
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        // Physical keys: which way is the end of the column order depends
        // on the direction, by the same rule plain arrow navigation uses.
        const step = this.state.navigation.towardsInlineEnd(event.key) ? 1 : -1;
        next = { row: from.row, col: Math.min(lastCol, Math.max(0, from.col + step)) };
        break;
      }
      case 'Home':
        next = accel ? { row: 0, col: 0 } : { row: from.row, col: 0 };
        break;
      case 'End':
        next = accel ? { row: lastRow, col: lastCol } : { row: from.row, col: lastCol };
        break;
      default:
        return;
    }

    // Claim the key even when the focus corner is already against the edge, so
    // holding Shift+ArrowUp at row 0 doesn't start scrolling the active cell.
    event.preventDefault();
    event.stopPropagation();

    if (!this.#anchor) this.#anchor = from;
    if (this.#focus && this.#focus.row === next.row && this.#focus.col === next.col) {
      // Against the edge: a reseed still replaced the range with the cursor.
      if (reseed) {
        this.#abortDrag();
        this.#commit();
      }
      return;
    }
    this.#focus = next;
    this.#abortDrag();
    this.#commit();
    // The focus corner is where the user is looking: keep it on screen the
    // way arrow navigation keeps the active cell there.
    this.state.navigation.revealCell({
      row: next.row,
      column: columns[next.col].key,
    } as ActiveNode<T>);
  };

  /**
   * Whether a key or clipboard event is this grid body's to act on: nothing
   * handled it already, it came from the scroll container or a cell, not
   * from an embedded control or from anywhere inside a cell being edited,
   * and that cell is this grid's own, not one of a grid nested inside it (a
   * master/detail child), whose keys are its own business. `button` admits
   * a focused button, which has no clipboard of its own, so a copy or paste
   * made while a toolbar button holds focus still reaches the range.
   */
  #isOwnBodyEvent(
    event: Event,
    origin: EventTarget | null | undefined = event.composedPath()[0],
    button = false
  ): boolean {
    if (event.defaultPrevented) return false;
    const el = origin as HTMLElement | null | undefined;
    if (!el?.tagName) return false;
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
    if ((tag === 'BUTTON' && !button) || el.isContentEditable) return false;
    return owningGrid(el) === (this.host as unknown as Node);
  }

  /**
   * Seeds anchor and focus at the grid's active cell so a first Shift+Arrow
   * starts a range. Returns `null` when nothing is active, the active cell is
   * on a pinned row or a detail panel (outside the body rows a range indexes),
   * or its column is not currently visible.
   */
  #seedFromActive(columns: ColumnConfiguration<T>[] = this.#visibleColumns()): CellRef | null {
    const active = this.state.active;
    if (!active || active.row < 0 || active.band || active.detail) return null;
    const col = columns.findIndex((column) => String(column.key) === String(active.column));
    if (col < 0) return null;
    const ref: CellRef = { row: active.row, col };
    this.#additional = [];
    this.#anchor = ref;
    this.#focus = ref;
    return ref;
  }

  /**
   * Whether there is a range to act on, seeding a one-cell range at the
   * active cell when there is none, so copy, paste and fill reach the cell
   * the user is on even when nothing was ever selected.
   */
  #ensureRange(): boolean {
    if (this.hasSelection()) return true;
    if (!this.enabled || !this.#seedFromActive()) return false;
    this.#commit();
    return true;
  }

  #onKeydown = (event: KeyboardEvent): void => {
    const key = event.key.toLowerCase();
    const clipboard = (event.ctrlKey || event.metaKey) && (key === 'c' || key === 'v');
    if (!this.enabled || (!clipboard && event.key !== 'Escape')) return;
    if (!this.#isOwnBodyEvent(event)) return;
    if (!clipboard) {
      this.clearSelection();
      return;
    }
    if (!this.#ensureRange()) return;
    // The key is left to the browser: its copy or paste event carries the
    // clipboard with no secure origin or permission needed (#onClipboard).
    // Where none follows (some browsers send none without a text selection),
    // the async Clipboard API takes over on the next task.
    const kind = key === 'c' ? 'copy' : 'paste';
    this.#clipboardKey = kind;
    setTimeout(() => {
      if (this.#clipboardKey !== kind) return;
      this.#clipboardKey = null;
      void (kind === 'copy' ? this.copySelection() : this.pasteFromClipboard());
    });
  };

  /**
   * Native copy and paste while the grid holds focus (or the event comes from
   * inside it) and a range is selected: copy writes the selection's TSV into
   * the event, paste writes the event's text into the grid. An editor or
   * control inside the grid keeps its own clipboard behaviour.
   */
  #onClipboard = (event: ClipboardEvent): void => {
    const data = event.clipboardData;
    const path = event.composedPath();
    if (!this.enabled || !data) return;
    // Aimed at the document rather than the grid, it belongs to whatever
    // holds focus.
    const own = path.includes(this.host as unknown as HTMLElement);
    if (!this.#isOwnBodyEvent(event, own ? path[0] : deepActiveElement(), !own)) return;
    if (!this.#ensureRange()) return;
    this.#clipboardKey = null;
    if (event.type === 'paste') {
      event.preventDefault();
      this.pasteText(data.getData('text/plain'));
      return;
    }
    const copy = this.#capture();
    if (!copy) return;
    event.preventDefault();
    data.setData('text/plain', copy.tsv);
    this.#copiedHere(copy);
  };

  // --- CellInteractionHandler ---------------------------------------------

  public handleCellInteraction(interaction: CellInteraction<T>): void {
    if (!this.enabled) return;
    // A pinned row's index counts within its sticky band, not the body view
    // ranges index into, so its cells take no part in a range.
    const rowPin = this.state.rowPin;
    if (rowPin.enabled && rowPin.isPinned(interaction.row)) return;
    const col = this.#colIndex(interaction.column);
    if (col < 0) return;
    const ref: CellRef = { row: interaction.rowIndex, col };

    switch (interaction.kind) {
      case 'down': {
        const event = interaction.originalEvent;
        // Primary button only; let right-click / middle-click pass through.
        if (event.button !== 0) return;
        const touch = isTouchPointer(event);
        // A second finger while a touch press waits or drags is a browser
        // gesture (a pinch): both presses are dropped, and nothing arms.
        const second =
          touch &&
          (this.#pendingPress !== null || this.#touchDrag !== null) &&
          event.pointerId !== this.#dragPointerId;
        const armed = this.#touchDrag !== null;
        // A new press ends whatever drag came before it without applying it.
        this.#abortDrag();
        if (second) {
          this.#dragPointerId = undefined;
          // The range the long press anchored stands; its drag chrome goes.
          if (armed) this.state.bumpDecoration();
          return;
        }
        this.#dragPointerId = event.pointerId;

        // A finger may be starting a pan: the press waits for the long-press
        // rule to say whether it is a tap, a pan or a range drag.
        if (touch) {
          const path = event.composedPath();
          const origin = path[0];
          this.#pendingPress = {
            interaction,
            ref,
            pointerId: event.pointerId,
            capture: origin instanceof Element ? origin : null,
            // A later press drops this one first, which cancels its hold. On
            // a link, a control, editable content or an open editor (the
            // core rule every drag surface follows) the press is only a tap.
            hold: new TouchHold(event, pressOwned(path) ? null : () => this.#armPress()),
          };
          return;
        }

        // Grabbing the fill handle starts a fill-drag rather than a selection.
        if (this.#isHandleGrab(interaction, ref)) {
          // The click that follows lands on this cell; it is no navigation.
          this.#pressedCell = ref;
          this.#fillSource = this.#activeBounds();
          this.#fillPreview = this.#fillSource;
          this.#mode = 'fill';
          this.#beginDrag();
          this.#commit();
          return;
        }

        this.#press(interaction, ref);
        this.#mode = 'select';
        this.#beginDrag();
        this.#commit();
        return;
      }
      case 'over': {
        // A press still waiting on its hold selects nothing yet; past the
        // slop it is a pan and is dropped. An armed one drags as a mouse does.
        // Another pointer's moves leave a touch press to its own finger.
        if (this.#touchOwned(interaction.originalEvent)) return;
        const pending = this.#pendingPress;
        if (pending) {
          if (pending.hold.move(interaction.originalEvent) === 'pan') this.#dropPress();
          return;
        }
        if (this.#mode === 'fill' && this.#fillSource) {
          this.#fillPreview = this.#computeFillPreview(this.#fillSource, ref);
          this.#commit();
          return;
        }
        if (this.#mode !== 'select') return;
        if (this.#focus && this.#focus.row === ref.row && this.#focus.col === ref.col) return;
        this.#focus = ref;
        this.#commit();
        return;
      }
      case 'up': {
        const event = interaction.originalEvent;
        if (this.#touchOwned(event)) return;
        const pending = this.#pendingPress;
        if (pending) {
          // A tap: the press applies now, as one selection change.
          this.#dropPress();
          if (!pending.hold.travelled(event)) {
            this.#press(pending.interaction, pending.ref);
            this.#commit();
          }
          return;
        }
        if (this.#touchDrag) {
          this.#endTouchDrag();
          return;
        }
        // A touch that panned or was dropped has nothing to end or announce.
        if (isTouchPointer(event) && this.#mode === 'idle') return;
        if (this.#mode === 'fill') this.#commitFill();
        this.#mode = 'idle';
        this.#endDrag();
        this.#commit();
        return;
      }
    }
  }

  /**
   * Applies a press on `ref`: Shift extends from the anchor, Ctrl/Cmd adds a
   * range beside the current ones, anything else starts a new one-cell range.
   */
  #press(interaction: CellInteraction<T>, ref: CellRef): void {
    // The grid's click handler moves the active cell to this cell next, which
    // must not count as navigation (see #activeMoved).
    this.#pressedCell = ref;
    const extend = interaction.shiftKey && this.#anchor;
    // Move the grid's active (focused) cell to the pressed cell so an earlier click's active
    // outline doesn't linger outside the new selection. A Shift-extend keeps the existing
    // anchor active, matching spreadsheet behavior.
    if (!extend) {
      this.state.active = { column: interaction.column.key, row: interaction.rowIndex };
    }

    const additive = (interaction.ctrlKey || interaction.metaKey) && !interaction.shiftKey;
    if (extend) {
      this.#focus = ref;
    } else if (additive) {
      const current = this.#activeBounds();
      if (current) this.#additional.push(current);
      this.#anchor = ref;
      this.#focus = ref;
    } else {
      this.#additional = [];
      this.#anchor = ref;
      this.#focus = ref;
    }
  }

  /** Whether a touch press waits or drags for a pointer other than `event`'s. */
  #touchOwned(event: PointerEvent): boolean {
    return (
      (this.#pendingPress !== null || this.#touchDrag !== null) &&
      event.pointerId !== this.#dragPointerId
    );
  }

  /** Drops a held touch press unapplied, ending its hold. */
  #dropPress(): void {
    this.#pendingPress?.hold.cancel();
    this.#pendingPress = null;
  }

  /**
   * The held press rested until its hold armed: it anchors a range on the
   * pressed cell now (one range event) and drags like a mouse press from
   * here, its touch moves held so the grid does not pan.
   */
  #armPress(): void {
    const press = this.#pendingPress;
    if (!press) return;
    this.#pendingPress = null;
    // Range selection was turned off while the finger rested: no range drag,
    // and nothing held back.
    if (!this.enabled) {
      press.hold.cancel();
      return;
    }
    this.#touchDrag = press.hold;
    // The browser captures a touch to the element it pressed, so every move
    // would name that cell. Released, the moves land on the cells under the
    // finger and extend the range across them.
    try {
      press.capture?.releasePointerCapture(press.pointerId);
    } catch {
      /* the pointer is gone; its pointerup or pointercancel ends the drag */
    }
    this.#press(press.interaction, press.ref);
    // A tap or a mouse press leaves focus on the cell it pressed, through its
    // mousedown and click; a long press fires neither. Focus goes to the
    // active cell now, while it is still under the finger, so a hardware
    // keyboard's arrows and copy shortcut act on the range from here.
    this.state.navigation.focusActiveCell();
    this.#mode = 'select';
    this.#beginDrag();
    this.#commit();
  }

  /**
   * Ends an armed long press at its pointerup. Dragged, it ends as a mouse
   * drag does. Lifted where it rested, the range it anchored stands, and the
   * context menu the platform fired during the hold opens now.
   */
  #endTouchDrag(): void {
    const hold = this.#touchDrag;
    if (!hold) return;
    this.#touchDrag = null;
    this.#mode = 'idle';
    this.#endDrag();
    // Back to idle the fill handle shows again; a still press changed no range.
    if (hold.moved) this.#commit();
    else this.state.bumpDecoration();
    hold.release();
  }

  // --- CellDecorator -------------------------------------------------------

  public decorateCell(ctx: CellDecoratorContext<T>): CellDecoration | null {
    // A pinned-band cell (rowIndex -1) is outside the view ranges index into.
    const row = ctx.rowIndex;
    if (!this.enabled || row < 0) return null;
    // Runs for every rendered cell: settle the row, which is cheap, before
    // looking the column up.
    const ranges = this.getRanges().filter((b) => row >= b.top && row <= b.bottom);
    if (!ranges.length) return null;
    const col = this.#colIndex(ctx.column);
    const container = ranges.find((b) => col >= b.left && col <= b.right);
    if (!container) return null;

    const edges: string[] = [];
    if (row === container.top) edges.push('top');
    if (row === container.bottom) edges.push('bottom');
    if (col === container.left) edges.push('left');
    if (col === container.right) edges.push('right');

    const isFocus = this.#mode !== 'fill' && this.#focus?.row === row && this.#focus?.col === col;
    // The fill handle sits on the bottom-right of the primary range, shown only
    // when idle so it doesn't get in the way of an in-progress drag.
    const primary = this.#fillPreview ?? this.#activeBounds();
    const isHandle =
      this.#mode === 'idle' && !!primary && row === primary.bottom && col === primary.right;

    return {
      attributes: {
        'data-range': isFocus ? 'selected active' : 'selected',
        'data-range-edge': edges.length ? edges.join(' ') : null,
        'data-range-handle': isHandle ? '' : null,
        // The one non-`data-*` attribute this decorator sets, deliberately: the
        // range was visible only as styling, so assistive tech had no way to
        // know a cell was in it. `gridcell` supports `aria-selected` and the
        // cell reflects no attribute by that name, so there is no collision.
        // Absent means "not selected" for a gridcell, so unselected cells stay
        // clean rather than carrying `aria-selected="false"` on every cell.
        'aria-selected': 'true',
      },
    };
  }

  // --- public API ----------------------------------------------------------

  /**
   * Programmatically select a rectangular range by row index and column key
   * (the anchor → focus corners). `to` defaults to `from` for a single cell.
   * Clears any multi-range selection. No-op if disabled or a key isn't visible.
   */
  public selectRange(
    from: { row: number; column: string },
    to: { row: number; column: string } = from
  ): void {
    if (!this.enabled) return;
    const columns = this.#visibleColumns();
    const indexOf = (key: string) => columns.findIndex((column) => String(column.key) === key);
    const anchorCol = indexOf(from.column);
    const focusCol = indexOf(to.column);
    if (anchorCol < 0 || focusCol < 0) return;
    this.#additional = [];
    this.#anchor = { row: from.row, col: anchorCol };
    this.#focus = { row: to.row, col: focusCol };
    this.#abortDrag();
    this.#commit();
  }

  /**
   * Restores selected rectangles from their {@link RangeBounds} (state restore).
   * Bounds are view-coordinate (row indices into `pageItems`, column indices into
   * the visible columns), so this round-trips within a session. The last range
   * becomes the active one; earlier ranges restore as additional (Ctrl-click)
   * selections. An empty list clears the selection.
   *
   * The input is untrusted (a saved state, an AI plan): anything that is not
   * an array is ignored, an entry whose four bounds are not non-negative
   * integers is dropped, and each kept entry is normalised so `top <= bottom`
   * and `left <= right`. Bounds past the current rows or columns are kept, as
   * the view they index into may still be on its way, and are clipped
   * wherever they are read.
   */
  public restoreRanges(ranges: ReadonlyArray<RangeBounds>): void {
    if (!Array.isArray(ranges)) return;
    const valid: RangeBounds[] = [];
    for (const entry of ranges as unknown[]) {
      const { top, bottom, left, right } = (entry ?? {}) as Partial<RangeBounds>;
      const bounds = [top, bottom, left, right] as number[];
      if (!bounds.every((n) => Number.isSafeInteger(n) && n >= 0)) continue;
      valid.push({
        top: Math.min(bounds[0], bounds[1]),
        bottom: Math.max(bounds[0], bounds[1]),
        left: Math.min(bounds[2], bounds[3]),
        right: Math.max(bounds[2], bounds[3]),
      });
    }
    const active = valid.pop();
    if (!active) {
      this.clearSelection();
      return;
    }
    this.#additional = valid;
    this.#anchor = { row: active.top, col: active.left };
    this.#focus = { row: active.bottom, col: active.right };
    this.#abortDrag();
    this.#commit();
  }

  /** Whether any range is currently selected. */
  public hasSelection(): boolean {
    return this.#anchor !== null && this.#focus !== null;
  }

  /** The active range's bounds (view coordinates), or `null`. */
  public getSelectionBounds(): RangeBounds | null {
    return this.#activeBounds();
  }

  /** Every selected rectangle (committed Ctrl-click ranges + the active one). */
  public getRanges(): RangeBounds[] {
    const ranges = [...this.#additional];
    const primary = this.#fillPreview ?? this.#activeBounds();
    if (primary) ranges.push(primary);
    return ranges;
  }

  /**
   * The active range as a labeled grid for charting/inspection: the in-range display columns and
   * their per-row cell values (clipped to existing rows). `null` when nothing is selected. A
   * multi-range selection uses the active (primary) range.
   */
  public getActiveGrid(): { columns: ColumnConfiguration<T>[]; rows: unknown[][] } | null {
    const bounds = this.#activeBounds();
    if (!bounds) return null;
    return {
      columns: this.#visibleColumns().slice(bounds.left, bounds.right + 1),
      rows: this.#matrix(bounds),
    };
  }

  /**
   * The labeled grid (in-range columns + per-row values) for **arbitrary** bounds, like
   * {@link getActiveGrid} but for a caller-supplied rectangle. Used by the in-grid chart-range
   * handle to recompute a linked chart from a resized source range.
   */
  public gridForBounds(bounds: RangeBounds): {
    columns: ColumnConfiguration<T>[];
    rows: unknown[][];
  } {
    return {
      columns: this.#visibleColumns().slice(bounds.left, bounds.right + 1),
      rows: this.#matrix(bounds),
    };
  }

  /**
   * The union client rect of a range's **currently rendered** cells, or `null` when none is rendered
   * (the range is fully scrolled out of the virtualized body). Used to position the chart-range
   * overlay. Traverses each rendered `apex-grid-row`'s shadow root for its `apex-grid-cell`s and
   * matches them against the in-range visible columns by key.
   */
  public boundsClientRect(bounds: RangeBounds): DOMRectReadOnly | null {
    const inRangeKeys = new Set(
      this.#visibleColumns()
        .slice(bounds.left, bounds.right + 1)
        .map((column) => String(column.key))
    );
    let top = Number.POSITIVE_INFINITY;
    let left = Number.POSITIVE_INFINITY;
    let bottom = Number.NEGATIVE_INFINITY;
    let right = Number.NEGATIVE_INFINITY;
    let found = false;
    for (const { index, el } of this.#bodyRows()) {
      if (index < bounds.top || index > bounds.bottom) continue;
      const cells = el.shadowRoot?.querySelectorAll('apex-grid-cell');
      if (!cells) continue;
      for (const cell of cells) {
        const key = (cell as unknown as { column?: { key?: unknown } }).column?.key;
        if (key === undefined || !inRangeKeys.has(String(key))) continue;
        const rect = cell.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        top = Math.min(top, rect.top);
        left = Math.min(left, rect.left);
        bottom = Math.max(bottom, rect.bottom);
        right = Math.max(right, rect.right);
        found = true;
      }
    }
    if (!found) return null;
    return new DOMRectReadOnly(left, top, right - left, bottom - top);
  }

  /**
   * Hit-test a client point to the nearest rendered cell, returned in **view coordinates** (row =
   * `pageItems` index, col = index into the visible columns). Clamps to the nearest row/col when the
   * pointer is past the rendered edge, so a handle drag past the last row still extends. `null` only
   * when no rows are rendered. Used by the chart-range handle drag.
   */
  public cellAtPoint(clientX: number, clientY: number): { row: number; col: number } | null {
    const rows = this.#bodyRows();
    if (!rows.length) return null;
    // Nearest row by vertical distance to the row box.
    let row = rows[0];
    let rowDist = Number.POSITIVE_INFINITY;
    let sampleEl: HTMLElement | null = null;
    for (const candidate of rows) {
      const rect = candidate.el.getBoundingClientRect();
      const dist =
        clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
      if (dist < rowDist) {
        rowDist = dist;
        row = candidate;
      }
      if (dist === 0) sampleEl = candidate.el;
    }
    sampleEl = sampleEl ?? row.el;
    // Nearest visible column by horizontal distance to its rendered cell.
    const visible = this.#visibleColumns();
    const keyToIndex = new Map(visible.map((column, i) => [String(column.key), i]));
    let col = 0;
    let colDist = Number.POSITIVE_INFINITY;
    const cells = sampleEl.shadowRoot?.querySelectorAll('apex-grid-cell');
    for (const cell of cells ?? []) {
      const key = (cell as unknown as { column?: { key?: unknown } }).column?.key;
      if (key === undefined) continue;
      const index = keyToIndex.get(String(key));
      if (index === undefined) continue;
      const rect = cell.getBoundingClientRect();
      const dist =
        clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
      if (dist < colDist) {
        colDist = dist;
        col = index;
      }
    }
    return { row: row.index, col };
  }

  /** Clears the selection and refreshes decoration. */
  public clearSelection(): void {
    if (!this.hasSelection()) return;
    this.#anchor = null;
    this.#focus = null;
    this.#additional = [];
    this.#abortDrag();
    this.#commit();
  }

  /**
   * Aggregate statistics over every selected cell (deduped across ranges).
   *
   * Runs on every selection change, over selections as large as the whole
   * view, so it scans each range in place: a cell is skipped only when an
   * earlier range already covers it, a bounds test against the few ranges
   * before it rather than a per-cell key.
   */
  public getSelectionStats(): RangeStats {
    let count = 0;
    let numericCount = 0;
    let sum = 0;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;

    const keys = this.#visibleColumns().map((column) => String(column.key));
    const items = this.host.pageItems as ReadonlyArray<Record<string, unknown>>;
    const ranges = this.getRanges();
    ranges.forEach((bounds, i) => {
      const earlier = ranges.slice(0, i);
      const bottom = Math.min(bounds.bottom, items.length - 1);
      const right = Math.min(bounds.right, keys.length - 1);
      for (let row = Math.max(0, bounds.top); row <= bottom; row += 1) {
        const record = items[row];
        if (!record) continue;
        const covering = earlier.filter((b) => row >= b.top && row <= b.bottom);
        for (let col = Math.max(0, bounds.left); col <= right; col += 1) {
          if (covering.length && covering.some((b) => col >= b.left && col <= b.right)) continue;
          const value = record[keys[col]];
          if (isBlank(value)) continue;
          count += 1;
          const n = toNumber(value);
          if (n !== null) {
            numericCount += 1;
            sum += n;
            if (n < min) min = n;
            if (n > max) max = n;
          }
        }
      }
    });

    if (numericCount === 0) {
      return { count, numericCount: 0, sum: 0, average: 0, min: 0, max: 0 };
    }
    return { count, numericCount, sum, average: sum / numericCount, min, max };
  }

  /**
   * The selection serialized as TSV (spreadsheet-pasteable). A single range is
   * one matrix; multiple Ctrl-click ranges are emitted as blocks separated by a
   * blank line. A value holding a tab, a line break or a double quote is
   * quoted, as spreadsheets do, so it pastes back as one cell. Formula-leading
   * text is escaped unless `escapeFormulas` (default {@link escapeFormulas})
   * is `false`.
   */
  public getSelectionTSV(escapeFormulas = this.escapeFormulas): string {
    return this.getRanges()
      .map((bounds) =>
        this.#matrix(bounds)
          .map((line) => line.map((value) => clipboardCell(value, escapeFormulas)).join('\t'))
          .join('\n')
      )
      .join('\n\n');
  }

  /**
   * Copies the selection to the clipboard as TSV, the active cell when nothing
   * is selected. Resolves `false` when there is neither or the clipboard API
   * is unavailable/blocked.
   */
  public async copySelection(): Promise<boolean> {
    if (!this.#ensureRange()) return false;
    const copy = this.#capture();
    if (!copy || !(await writeClipboard(copy.tsv))) return false;
    this.#copiedHere(copy);
    return true;
  }

  /**
   * Reads everything a copy remembers from the selection as it is now, before
   * an async clipboard write gives it time to change: the clipboard text, its
   * unescaped twin, and for a single range holding a formula the source row
   * objects and column keys (not view indices, so a later sort/filter does
   * not misalign them). `null` when nothing is selected.
   */
  #capture(): CopyRecord<T> | null {
    const tsv = this.getSelectionTSV();
    if (!tsv) return null;
    const copy: CopyRecord<T> = { tsv, raw: this.getSelectionTSV(false), source: null };
    const bounds = this.#additional.length === 0 ? this.#activeBounds() : null;
    const formulas = this.#formulaController();
    if (!bounds || !formulas) return copy;
    const keys = this.#visibleColumns()
      .slice(bounds.left, bounds.right + 1)
      .map((column) => String(column.key) as keyof T & string);
    const rows = this.#dataRows(bounds.top, bounds.bottom).map(({ record }) => record);
    if (rows.some((row) => keys.some((key) => formulas.getFormula(row, key) !== undefined))) {
      copy.source = { rows, keys, data: this.host.data };
    }
    return copy;
  }

  /** After a copy reached the clipboard: announce it and remember what it held. */
  #copiedHere(copy: CopyRecord<T>): void {
    this.host.announce(this.host.localize('rangeSelection.copied'));
    this.#copied = copy;
  }

  /**
   * Writes a block of TSV (rows split on `\n`, columns on `\t`, quoted fields
   * kept whole) into the grid starting at the active range's top-left cell,
   * then expands the selection to cover the written block. Lines land on data
   * rows only, skipping group headers and totals; a line that lands on a row
   * the server has not sent yet is dropped. Values are coerced to the
   * target column's type. Columns the editing rules do not let the user edit
   * are skipped, and cells beyond the data/columns are clipped. With no range
   * it pastes at the active cell; with neither it does nothing.
   */
  public pasteText(text: string): void {
    if (!this.enabled || !text || !this.#ensureRange()) return;
    const start = this.#activeBounds();
    if (!start) return;

    // The grid's own last copy (line breaks compared the way they are parsed)
    // pastes its unescaped twin, so the round trip is lossless.
    const lf = (value: string) => value.replace(/\r\n?/g, '\n');
    const own = this.#copied && lf(this.#copied.tsv) === lf(text) ? this.#copied : null;
    const matrix = parseTSV(lf(own ? own.raw : text));
    // Drop a trailing empty line (common with copied blocks).
    const tail = matrix[matrix.length - 1];
    if (matrix.length > 1 && tail.length === 1 && tail[0] === '') matrix.pop();

    const columns = this.#visibleColumns();
    const targets = this.#dataRows(start.top, Number.POSITIVE_INFINITY, matrix.length, true);
    let wrote = false;
    let lastRow = start.top;
    let lastCol = start.left;

    // When the clipboard still holds exactly what we copied here, re-offset the
    // source cells' formulas instead of pasting their computed values. All of
    // them are read before anything is written, so a paste that overlaps its
    // own source reads the source as it was.
    const formulas = this.#formulaController();
    const copied = formulas && own?.source;
    const shifted =
      copied &&
      targets.map(({ record }, i) =>
        matrix[i].map((_, j) => {
          const column = columns[start.left + j];
          return column && this.#shiftFormula(copied.rows[i], copied.keys[j], record, column);
        })
      );

    // Coalesce the whole paste into one undo step.
    this.state.history.beginBatch();
    try {
      targets.forEach(({ row, record }, i) => {
        // An unloaded row's line is dropped (see #dataRows).
        if (!this.state.isDataRow(record)) return;
        for (let j = 0; j < matrix[i].length; j += 1) {
          const colIndex = start.left + j;
          const column = columns[colIndex];
          if (!column) continue;
          // The pasted region drives the selection whether or not a given
          // cell's value actually changed.
          lastRow = Math.max(lastRow, row);
          lastCol = Math.max(lastCol, colIndex);
          const current = (record as Record<string, unknown>)[String(column.key)];
          const value = coerceText(matrix[i][j], column, current);
          wrote = this.#write(row, column, record, value, shifted?.[i][j]) || wrote;
        }
      });
    } finally {
      this.state.history.endBatch();
    }
    if (!wrote) return;

    this.#additional = [];
    this.#anchor = { row: start.top, col: start.left };
    this.#focus = { row: lastRow, col: lastCol };
    this.host.requestUpdate(PIPELINE);
    this.#commit();
    this.host.announce(
      this.host.localize('rangeSelection.pasted', {
        rows: matrix.length,
        cols: matrix[0]?.length ?? 0,
      })
    );
  }

  /**
   * Reads the clipboard and pastes it via {@link pasteText}. Resolves `false`
   * if the clipboard API is unavailable/blocked.
   */
  public async pasteFromClipboard(): Promise<boolean> {
    try {
      const text = await navigator.clipboard.readText();
      if (text) this.pasteText(text);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Fills from the active range toward `to` (row + column key) — the
   * programmatic equivalent of dragging the fill handle. Extends along the
   * dominant axis only; numeric source lines extrapolate a linear series,
   * everything else tiles (repeats) the source pattern. With no range the
   * active cell is the source.
   */
  public fillTo(to: { row: number; column: string }): void {
    if (!this.enabled || !this.#ensureRange()) return;
    const source = this.#activeBounds();
    if (!source) return;
    const targetCol = this.#visibleColumns().findIndex((c) => String(c.key) === to.column);
    if (targetCol < 0) return;
    const preview = this.#computeFillPreview(source, { row: to.row, col: targetCol });
    if (sameBounds(preview, source)) return;
    this.#applyFill(source, preview);
    this.#anchor = { row: preview.top, col: preview.left };
    this.#focus = { row: preview.bottom, col: preview.right };
    this.host.requestUpdate(PIPELINE);
    this.#commit();
  }

  // --- internals -----------------------------------------------------------

  #activeBounds(): RangeBounds | null {
    if (!this.#anchor || !this.#focus) return null;
    return {
      top: Math.min(this.#anchor.row, this.#focus.row),
      bottom: Math.max(this.#anchor.row, this.#focus.row),
      left: Math.min(this.#anchor.col, this.#focus.col),
      right: Math.max(this.#anchor.col, this.#focus.col),
    };
  }

  /** Visible columns in display (pinned/reorder) order. */
  #visibleColumns(): ColumnConfiguration<T>[] {
    return getDisplayColumns(this.host.columns).filter((column) => !column.hidden);
  }

  /**
   * Visible column index by key, built at most once per host render: the
   * decorator asks for it from every rendered cell. Rebuilt when the columns
   * array is replaced and dropped before each host update (`hostUpdate`), so
   * a column changed in place is picked up by the render that shows it.
   */
  #columnIndex: { source: ColumnConfiguration<T>[]; index: Map<unknown, number> } | null = null;

  #colIndex(column: ColumnConfiguration<T>): number {
    return this.#keyIndex(column.key);
  }

  /** {@link #colIndex} by column key. */
  #keyIndex(key: unknown): number {
    const source = this.host.columns;
    if (this.#columnIndex?.source !== source) {
      const index = new Map<unknown, number>();
      // The first column with a key wins, as a search would find it.
      this.#visibleColumns().forEach((c, i) => {
        if (!index.has(c.key)) index.set(c.key, i);
      });
      this.#columnIndex = { source, index };
    }
    return this.#columnIndex.index.get(key) ?? -1;
  }

  /** The formula controller, when the formula module is registered on this grid. */
  #formulaController(): FormulaController<T> | undefined {
    return this.state.module<FormulaController<T>>(FORMULA_MODULE_ID);
  }

  /**
   * The 2-D value matrix for a bounds (clipped to existing rows/columns), over
   * its data rows: group headers and totals are left out.
   */
  #matrix(bounds: RangeBounds): unknown[][] {
    const columns = this.#visibleColumns().slice(bounds.left, bounds.right + 1);
    return this.#dataRows(bounds.top, bounds.bottom).map(({ record }) =>
      columns.map((column) => (record as Record<string, unknown>)[String(column.key)])
    );
  }

  /**
   * The data rows among view rows `top..bottom`, at most `limit` of them:
   * rows a feature synthesized (group headers, totals) are skipped, so paste
   * and fill never write to them nor count them as a step. With `unloaded`,
   * a row the infinite or server-side row model has not loaded yet is kept
   * and counts against `limit`: it stands for a record that is not here yet,
   * so a paste drops its line instead of moving it down to the next loaded
   * row.
   */
  #dataRows(top: number, bottom: number, limit = Number.POSITIVE_INFINITY, unloaded = false) {
    const items = this.host.pageItems as T[];
    const out: { row: number; record: T }[] = [];
    const last = Math.min(bottom, items.length - 1);
    const host = this.host as unknown as { isRowLoading?(row: T): boolean };
    for (let row = Math.max(0, top); row <= last && out.length < limit; row += 1) {
      const record = items[row];
      if (!record) continue;
      if (this.state.isDataRow(record) || (unloaded && host.isRowLoading?.(record))) {
        out.push({ row, record });
      }
    }
    return out;
  }

  /**
   * Writes one paste or fill cell through the edit path, so the editing rule,
   * validators, the cancellable `cellValueChanging` and undo history treat it
   * as a typed edit. A `formula` is evaluated first and its value takes that
   * same path; the formula is stored only once the value is accepted. Returns
   * `false` when the column is not editable.
   */
  #write(
    row: number,
    column: ColumnConfiguration<T>,
    record: T,
    value: unknown,
    formula: string | undefined
  ): boolean {
    const editing = this.state.editing;
    if (!editing.isEditable(column)) return false;
    const formulas = formula === undefined ? undefined : this.#formulaController();
    const key = String(column.key) as keyof T & string;
    const address = formulas?.addressFor(record, key);
    if (!formulas || !address || formula === undefined) {
      editing.applyCellEdit(row, column.key, record, value);
      return true;
    }
    const computed = formulas.computeFormula(address, formula);
    const result = editing.applyCellEdit(row, column.key, record, computed);
    // History records values only: an 'unchanged' value makes no entry, so
    // the formula attached here is not undoable until a formula-aware
    // history command exists.
    if (result === 'applied' || result === 'unchanged') formulas.setFormula(record, key, formula);
    return true;
  }

  /**
   * The formula on a source cell shifted to a target cell (relative references
   * move by the data-row and column distance, `$` axes stay), or `undefined`
   * when the source holds none or the target column takes no formulas, so the
   * caller writes the literal value instead.
   */
  #shiftFormula(
    sourceRow: T | undefined,
    sourceKey: string | undefined,
    targetRow: T,
    column: ColumnConfiguration<T>
  ): string | undefined {
    const formulas = this.#formulaController();
    if (!formulas || !column.allowFormula || !sourceRow || sourceKey === undefined) return;
    const key = sourceKey as keyof T & string;
    const src = formulas.getFormula(sourceRow, key);
    const from = src === undefined ? null : formulas.addressFor(sourceRow, key);
    const to = from && formulas.addressFor(targetRow, String(column.key) as keyof T & string);
    if (!src || !from || !to) return;
    return stringifyFormula(
      offsetReferences(parseFormula(src), to.row - from.row, to.col - from.col)
    );
  }

  /** The fill region that extending `source` toward `target` would produce. */
  #computeFillPreview(source: RangeBounds, target: CellRef): RangeBounds {
    const vertical = Math.max(0, source.top - target.row, target.row - source.bottom);
    const horizontal = Math.max(0, source.left - target.col, target.col - source.right);
    if (vertical === 0 && horizontal === 0) return source;
    if (vertical >= horizontal) {
      return {
        top: Math.min(source.top, target.row),
        bottom: Math.max(source.bottom, target.row),
        left: source.left,
        right: source.right,
      };
    }
    return {
      top: source.top,
      bottom: source.bottom,
      left: Math.min(source.left, target.col),
      right: Math.max(source.right, target.col),
    };
  }

  /**
   * Continuation value for `position` (relative to the source start) of a
   * line: a linear series when two or more source values are numbers and the
   * target column is numeric, or is a plain (untyped, so `'string'`) column
   * whose source values are real numbers; numeric-looking text such as a zip
   * code is never counted on. Otherwise the source values tile unchanged.
   */
  #seriesValue(sourceLine: unknown[], position: number, column: ColumnConfiguration<T>): unknown {
    const m = sourceLine.length;
    const numbers = sourceLine.map(toNumber);
    const type = column.type ?? 'string';
    const numeric =
      this.state.isNumericColumn(column) ||
      (type === 'string' && sourceLine.every((v) => typeof v === 'number'));
    if (m >= 2 && numeric && numbers.every((n) => n !== null)) {
      const first = numbers[0] as number;
      return first + (((numbers[m - 1] as number) - first) / (m - 1)) * position;
    }
    return sourceLine[((position % m) + m) % m];
  }

  /**
   * Write the extrapolated/tiled values into the extension cells of `preview`.
   * A source cell that holds a formula is filled as an offset formula (relative
   * references shift by the data-row/column delta); everything else extrapolates
   * or tiles its literal value. Group headers and totals are neither read nor
   * written, and do not count as a step of a series.
   */
  #applyFill(source: RangeBounds, preview: RangeBounds): void {
    const columns = this.#visibleColumns();
    const vertical = preview.top < source.top || preview.bottom > source.bottom;
    const sources = this.#dataRows(source.top, source.bottom);

    // Coalesce the whole fill into one undo step.
    this.state.history.beginBatch();
    try {
      if (vertical) {
        const height = sources.length;
        // Extension rows with their offset from the first source row: below
        // the source counting on from it, above it counting back.
        const targets = [
          ...this.#dataRows(source.bottom + 1, preview.bottom).map((target, k) => ({
            ...target,
            offset: height + k,
          })),
          ...this.#dataRows(preview.top, source.top - 1)
            .reverse()
            .map((target, k) => ({ ...target, offset: -(k + 1) })),
        ];
        for (let col = source.left; col <= source.right && height; col += 1) {
          const column = columns[col];
          if (!column) continue;
          const key = String(column.key);
          const line = sources.map(({ record }) => (record as Record<string, unknown>)[key]);
          for (const { row, record, offset } of targets) {
            // The tiled source cell (same column, wrapped within the source block).
            const from = sources[((offset % height) + height) % height].record;
            this.#write(
              row,
              column,
              record,
              this.#seriesValue(line, offset, column),
              this.#shiftFormula(from, key, record, column)
            );
          }
        }
      } else {
        const width = source.right - source.left + 1;
        for (const { row, record } of sources) {
          const line: unknown[] = [];
          for (let col = source.left; col <= source.right; col += 1) {
            line.push(
              columns[col]
                ? (record as Record<string, unknown>)[String(columns[col].key)]
                : undefined
            );
          }
          for (let col = preview.left; col <= preview.right; col += 1) {
            if (col >= source.left && col <= source.right) continue;
            const column = columns[col];
            if (!column) continue;
            const offset = col - source.left;
            // The tiled source cell (same row, wrapped within the source block).
            const from = columns[source.left + (((offset % width) + width) % width)];
            this.#write(
              row,
              column,
              record,
              this.#seriesValue(line, offset, column),
              from && this.#shiftFormula(record, String(from.key), record, column)
            );
          }
        }
      }
    } finally {
      this.state.history.endBatch();
    }
  }

  /** Apply the in-progress fill-drag and promote the preview to the selection. */
  #commitFill(): void {
    if (this.#fillSource && this.#fillPreview && !sameBounds(this.#fillSource, this.#fillPreview)) {
      const preview = this.#fillPreview;
      this.#applyFill(this.#fillSource, preview);
      this.#anchor = { row: preview.top, col: preview.left };
      this.#focus = { row: preview.bottom, col: preview.right };
      this.host.requestUpdate(PIPELINE);
    }
    this.#fillSource = null;
    this.#fillPreview = null;
  }

  /** Whether a `down` interaction landed on the fill handle's hit area. */
  #isHandleGrab(interaction: CellInteraction<T>, ref: CellRef): boolean {
    if (this.#mode !== 'idle') return false;
    const primary = this.#activeBounds();
    if (!primary || ref.row !== primary.bottom || ref.col !== primary.right) return false;
    const cell = interaction.originalEvent
      .composedPath()
      .find((el) => el instanceof HTMLElement && el.localName === 'apex-grid-cell') as
      | HTMLElement
      | undefined;
    if (!cell) return false;
    const rect = cell.getBoundingClientRect();
    // The handle is drawn at the cell's `inset-inline-end` corner, so under
    // `dir="rtl"` it sits on the physical left and the grab band has to follow
    // it — otherwise the dot and the thing you can grab are on opposite sides.
    const withinInlineEnd = isRTL(cell)
      ? interaction.originalEvent.clientX <= rect.left + FILL_HANDLE_HIT
      : interaction.originalEvent.clientX >= rect.right - FILL_HANDLE_HIT;
    return withinInlineEnd && interaction.originalEvent.clientY >= rect.bottom - FILL_HANDLE_HIT;
  }

  // --- edge auto-scroll ----------------------------------------------------

  /** Begin tracking the pointer for edge auto-scroll (called at drag start). */
  #beginDrag(): void {
    this.#dragPointer = null;
    globalThis.addEventListener?.('pointermove', this.#onWindowPointerMove);
  }

  /** Stop tracking and cancel any pending auto-scroll (called at drag end). */
  #endDrag(): void {
    globalThis.removeEventListener?.('pointermove', this.#onWindowPointerMove);
    this.#dragPointer = null;
    if (this.#autoScrollFrame) {
      globalThis.cancelAnimationFrame?.(this.#autoScrollFrame);
      this.#autoScrollFrame = 0;
    }
  }

  #onWindowPointerMove = (event: PointerEvent): void => {
    if (this.#mode !== 'select' && this.#mode !== 'fill') return;
    if (this.#touchDrag) {
      // Only the long press's own finger drives it; one that moves past the
      // slop is a drag, not a press for the menu.
      if (event.pointerId !== this.#dragPointerId) return;
      this.#touchDrag.move(event);
    }
    this.#dragPointer = { x: event.clientX, y: event.clientY };
    this.#ensureAutoScroll();
  };

  /** Kick off the auto-scroll rAF loop if one isn't already running. */
  #ensureAutoScroll(): void {
    if (this.#autoScrollFrame || !globalThis.requestAnimationFrame) return;
    const step = (): void => {
      this.#autoScrollFrame = 0;
      if ((this.#mode !== 'select' && this.#mode !== 'fill') || !this.#dragPointer) return;
      // Keep looping only while the pointer stays in an edge band with room to scroll.
      if (this.#autoScrollStep()) {
        this.#autoScrollFrame = globalThis.requestAnimationFrame(step);
      }
    };
    this.#autoScrollFrame = globalThis.requestAnimationFrame(step);
  }

  /**
   * One auto-scroll frame: if the pointer is inside an edge band of the body
   * (or past that edge), scroll the body that way and extend the selection
   * to the edge-most visible row or column. Both axes at once in a corner.
   * Returns `true` while it should keep scrolling (in a band with room left).
   */
  #autoScrollStep(): boolean {
    const pointer = this.#dragPointer;
    if (!pointer) return false;
    const viewport = this.#bodyViewport();
    const dy = edgeSpeed(pointer.y, viewport.top, viewport.bottom);
    const dx = edgeSpeed(
      pointer.x,
      viewport.left,
      viewport.right,
      viewport.outerLeft,
      viewport.outerRight
    );
    if (!dy && !dx) return false;

    const scroller = this.#scrollElement();
    const { scrollTop, scrollLeft } = scroller;
    if (dy) {
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      scroller.scrollTop = Math.max(0, Math.min(maxScroll, scrollTop + dy));
    }
    // Physical, like the pointer: under `dir="rtl"` scrollLeft runs from 0
    // down to negative values, and the browser clamps it either way.
    if (dx) scroller.scrollLeft = scrollLeft + dx;

    // Extend to the edge-most visible row or column even when we've hit the
    // scroll limit, so the selection still reaches the first or last one.
    this.#extendToEdge(Math.sign(dy), Math.sign(dx), viewport);
    return scroller.scrollTop !== scrollTop || scroller.scrollLeft !== scrollLeft;
  }

  /**
   * Extend the active selection (or fill preview) to the edge-most visible
   * row (`dy`) and column (`dx`) in the direction of travel. An axis that is
   * not scrolling keeps the focus corner where the pointer put it.
   */
  #extendToEdge(dy: number, dx: number, viewport: BodyViewport): void {
    let row: number | null = null;
    let col: number | null = null;
    for (const body of this.#bodyRows()) {
      const rect = body.el.getBoundingClientRect();
      // Skip rows entirely outside the visible body band.
      if (rect.bottom <= viewport.top || rect.top >= viewport.bottom) continue;
      if (dy && (row === null || (dy > 0 ? body.index > row : body.index < row))) row = body.index;
      if (dx && col === null) col = this.#edgeColumn(body.el, dx, viewport);
    }
    if (row === null && col === null) return;

    if (this.#mode === 'fill' && this.#fillSource) {
      const preview = this.#computeFillPreview(this.#fillSource, {
        row: row ?? this.#fillPreview?.bottom ?? this.#fillSource.bottom,
        col: col ?? this.#fillPreview?.right ?? this.#fillSource.right,
      });
      if (!this.#fillPreview || !sameBounds(this.#fillPreview, preview)) {
        this.#fillPreview = preview;
        this.#commit();
      }
      return;
    }
    const from = this.#focus ?? this.#anchor;
    if (!from) return;
    const next = { row: row ?? from.row, col: col ?? from.col };
    if (this.#focus && this.#focus.row === next.row && this.#focus.col === next.col) return;
    this.#focus = next;
    this.#commit();
  }

  /**
   * The visible column whose cell in `row` reaches furthest towards the
   * physical side `dx` points at (right when positive), among the cells
   * showing between the pinned columns; `null` when none is rendered.
   */
  #edgeColumn(row: HTMLElement, dx: number, viewport: { left: number; right: number }) {
    let col: number | null = null;
    let reach = Number.NEGATIVE_INFINITY;
    for (const cell of row.shadowRoot?.querySelectorAll('apex-grid-cell') ?? []) {
      const column = (cell as unknown as { column?: ColumnConfiguration<T> }).column;
      const index = column ? this.#colIndex(column) : -1;
      if (index < 0) continue;
      const rect = cell.getBoundingClientRect();
      // A pixel of slack keeps a pinned cell that ends right at the edge out.
      if (rect.right <= viewport.left + 1 || rect.left >= viewport.right - 1) continue;
      const at = dx > 0 ? rect.right : -rect.left;
      if (at > reach) {
        reach = at;
        col = index;
      }
    }
    return col;
  }

  /** Rendered body rows (excluding pinned) with their view index. */
  #bodyRows(): { index: number; el: HTMLElement }[] {
    const pinned = this.host.pinnedRows;
    const out: { index: number; el: HTMLElement }[] = [];
    for (const row of this.host.rows) {
      const node = row as unknown as { index: number; data: T } & HTMLElement;
      if (pinned.top.includes(node.data) || pinned.bottom.includes(node.data)) continue;
      out.push({ index: node.index, el: node });
    }
    return out;
  }

  /**
   * The body viewport in client coordinates: the grid host's box minus the sticky
   * chrome (header / filter / pinned rows / paginator) that overlays its edges,
   * and inline minus the pinned columns either side, measured the way keyboard
   * scrolling keeps clear of them. `outerLeft` / `outerRight` are the inline
   * edges of the host's client box, the pinned columns' outer edges.
   */
  #bodyViewport(): BodyViewport {
    const host = this.host as unknown as HTMLElement;
    const rect = host.getBoundingClientRect();
    const inset = this.state.navigation.scrollInsets();
    const inlineStart = rect.left + host.clientLeft;
    let top = rect.top;
    let bottom = rect.bottom;
    const root = host.shadowRoot;
    if (root) {
      for (const sel of ['apex-grid-header-row', 'apex-filter-row', '[part~=pinned-top]']) {
        const el = root.querySelector(sel);
        if (el) top = Math.max(top, el.getBoundingClientRect().bottom);
      }
      for (const sel of ['[part~=pinned-bottom]', 'apex-grid-paginator']) {
        const el = root.querySelector(sel);
        if (el) bottom = Math.min(bottom, el.getBoundingClientRect().top);
      }
    }
    return {
      top,
      bottom,
      left: inlineStart + inset.left,
      right: inlineStart + host.clientWidth - inset.right,
      outerLeft: inlineStart,
      outerRight: inlineStart + host.clientWidth,
    };
  }

  /** The element that actually scrolls the body (the host, per grid CSS). */
  #scrollElement(): HTMLElement {
    const host = this.host as unknown as HTMLElement;
    if (host.scrollHeight - host.clientHeight > 1) return host;
    const virtualizer = host.shadowRoot?.querySelector('apex-virtualizer') as HTMLElement | null;
    if (virtualizer && virtualizer.scrollHeight - virtualizer.clientHeight > 1) return virtualizer;
    return host;
  }

  /**
   * Re-decorate cells and notify listeners (status bar / app) of the change.
   * `cells`, when given, are the only cells whose decoration changed (see
   * #activeMoved), and only they are redone; otherwise every rendered cell is.
   */
  #commit(cells?: readonly CellRef[]): void {
    this.#cursorOff = false;
    if (cells) {
      const columns = this.#visibleColumns();
      this.state.redecorate(
        cells.flatMap(({ row, col }) => (columns[col] ? [{ row, column: columns[col].key }] : []))
      );
    } else {
      this.state.bumpDecoration();
    }
    const bounds = this.#activeBounds();
    const detail: RangeChangedDetail = {
      bounds,
      ranges: this.getRanges(),
      stats: this.hasSelection() ? this.getSelectionStats() : EMPTY_STATS,
    };
    (this.host as unknown as HTMLElement).dispatchEvent(
      new CustomEvent<RangeChangedDetail>(RANGE_CHANGED_EVENT, {
        detail,
        bubbles: true,
        composed: true,
      })
    );
  }
}

/** Feature module registered on the enterprise grid. */
export const rangeSelectionModule: GridFeatureModule = {
  id: RANGE_SELECTION_MODULE_ID,
  create: (host, state) => new RangeSelectionController(host, state),
};
