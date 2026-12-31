import type { ReactiveController } from 'lit';
import type ApexGridRow from '../components/row.js';
import { revealWithin, type ScrollInsets } from '../components/virtualizer.js';
import { SENTINEL_NODE } from '../internal/constants.js';
import type { PresentedRow, RowAria } from '../internal/feature-module.js';
import { GRID_BODY, GRID_CELL_TAG, GRID_ROW_TAG } from '../internal/tags.js';
import type { ActiveNode, ColumnConfiguration, GridHost, Keys } from '../internal/types.js';
import { getDisplayColumns, isRTL } from '../internal/utils.js';
import type { StateController } from './state.js';

/** Keys that move the active cell relative to where it is. */
const RELATIVE_KEYS = new Set([
  'ArrowDown',
  'ArrowUp',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

/** The focused element, through every open shadow root on the way down. */
export function deepActiveElement(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/** A pinned band: rows lifted out of the body into a sticky strip. */
export type RowBand = 'top' | 'bottom';

/**
 * What moved the active cell, as {@link NavigationController.onActiveChange}
 * reports it: `'keyboard'` for the grid's own navigation keys, `'row'` for a
 * click on a row's controls outside its cells (its selection checkbox, its
 * expansion toggle, a group row) that made it the active row, and `'api'`
 * for every other write through {@link NavigationController.active}: a
 * cell click, a feature module, Tab out of an editor, a moved grid putting
 * its cursor back.
 */
export type ActiveChangeSource = 'keyboard' | 'row' | 'api';

/**
 * Told after each write of the active cell, with the node written, the node
 * it replaced and what wrote it.
 */
export type ActiveChangeListener<T> = (
  to: ActiveNode<T>,
  from: ActiveNode<T>,
  source: ActiveChangeSource
) => void;

/**
 * Builds an {@link ActiveNode}, leaving `band` and `detail` out unless set, so
 * a body cell's node keeps the plain `{ column, row }` shape.
 */
export function activeNodeAt<T>(
  column: Keys<T>,
  row: number,
  band?: RowBand,
  detail = false
): ActiveNode<T> {
  const node: ActiveNode<T> = { column, row };
  if (band) node.band = band;
  if (detail) node.detail = true;
  return node;
}

/** Whether `a` and `b` name the same position, pinned band and detail panel included. */
export function sameNode<T>(a: ActiveNode<T>, b: ActiveNode<T>): boolean {
  return (
    a.row === b.row &&
    a.column === b.column &&
    a.band === b.band &&
    Boolean(a.detail) === Boolean(b.detail)
  );
}

/** Expands or collapses a row a feature module owns, when it can and is not already so. */
function setModuleExpanded(row: PresentedRow | RowAria, expand: boolean): void {
  if (typeof row.expanded === 'boolean' && row.expanded !== expand) row.setExpanded?.(expand);
}

/** Whether `el` is the container of a pinned band (of any grid). */
function isBandContainer(el: Element): boolean {
  return el.localName === 'div' && Boolean(el.part?.contains('pinned-rows'));
}

/** Elements the browser puts in the tab order by default, for Enter on a detail panel. */
const TABBABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), ' +
  'select:not([disabled]), textarea:not([disabled]), [contenteditable=""], ' +
  '[contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/**
 * The first element inside `root` that Tab would reach, in the order the
 * browser walks it: into open shadow roots (a nested grid, a control inside a
 * web component) and through the elements slotted there. Hidden, inert and
 * unrendered elements are skipped.
 */
function firstTabbable(root: Element): HTMLElement | null {
  const visit = (el: Element): HTMLElement | null => {
    if (el instanceof HTMLElement) {
      if (el.hidden || el.inert) return null;
      if (el.matches(TABBABLE) && (el.checkVisibility?.() ?? true)) return el;
    }
    if (el instanceof HTMLSlotElement) return walk(el.assignedElements({ flatten: true }));
    return walk(el.shadowRoot ? el.shadowRoot.children : el.children);
  };
  const walk = (nodes: Iterable<Element>): HTMLElement | null => {
    for (const el of nodes) {
      const found = visit(el);
      if (found) return found;
    }
    return null;
  };
  return walk(root.children);
}

export class NavigationController<T extends object> implements ReactiveController {
  protected handlers = new Map(
    Object.entries({
      ArrowDown: this.arrowDown,
      ArrowUp: this.arrowUp,
      ArrowLeft: this.arrowLeft,
      ArrowRight: this.arrowRight,
      Home: this.home,
      End: this.end,
      PageUp: this.pageUp,
      PageDown: this.pageDown,
      ' ': this.toggleSelection,
    })
  );

  protected get virtualizer() {
    // @ts-expect-error - Protected member access
    return this.host.scrollContainer;
  }

  /**
   * The active cell of this grid. Instance state on purpose: every grid on a
   * page, including one nested in another grid's detail panel, keeps its own.
   */
  protected _active = SENTINEL_NODE as ActiveNode<T>;

  protected get nextNode() {
    return this._active === SENTINEL_NODE
      ? this.nodeAt(0, this.firstColumn)
      : ({ ...this._active } as ActiveNode<T>);
  }

  /**
   * The record the active cell stood on at the last render, so the cursor can
   * follow it when it is pinned or unpinned (see {@link hostUpdate}).
   */
  #activeRecord: T | null = null;

  protected get state() {
    // @ts-expect-error - protected member access
    return this.host.stateController as StateController<T>;
  }

  /** The rows of each pinned band in display order (none while pinning is off). */
  protected get bands(): { top: T[]; bottom: T[] } {
    return this.state.rowPin.pinnedRows;
  }

  /**
   * Every row the keyboard can reach, in the order they are shown and in
   * `aria-rowindex` order: the top band, the body's page, the bottom band.
   */
  protected get rowCount(): number {
    const { top, bottom } = this.bands;
    return top.length + this.host.pageItems.length + bottom.length;
  }

  /** The position of `node`'s row in keyboard order (see {@link rowCount}). */
  protected orderOf(node: ActiveNode<T>): number {
    if (node.band === 'top') return node.row;
    const top = this.bands.top.length;
    if (node.band === 'bottom') return top + this.host.pageItems.length + node.row;
    return top + node.row;
  }

  /** The node for the row at `order` in keyboard order (see {@link rowCount}). */
  protected nodeAt(order: number, column: Keys<T>): ActiveNode<T> {
    const top = this.bands.top.length;
    if (order < top) return activeNodeAt(column, order, 'top');
    const body = this.host.pageItems.length;
    if (order < top + body) return activeNodeAt(column, order - top);
    return activeNodeAt(column, order - top - body, 'bottom');
  }

  /** The record `node` stands on, or `undefined` when it names no row. */
  public recordAt(node: ActiveNode<T>): T | undefined {
    if (node === SENTINEL_NODE || node.row < 0) return undefined;
    const rows = node.band ? this.bands[node.band] : this.host.pageItems;
    return rows[node.row];
  }

  /** Whether the row at `node` shows an expanded detail panel. */
  protected hasDetail(node: ActiveNode<T>): boolean {
    const data = this.recordAt(node);
    if (!data || typeof this.host.expansion?.detailTemplate !== 'function') return false;
    return this.state.expansion.isExpanded(data) && !this.isPresentedRow(node);
  }

  protected get columns(): Array<{ key: Keys<T>; hidden?: boolean }> {
    return getDisplayColumns(this.host.columns) as unknown as Array<{
      key: Keys<T>;
      hidden?: boolean;
    }>;
  }

  protected get visibleColumns() {
    return this.columns.filter((column) => !column.hidden);
  }

  protected get firstColumn(): Keys<T> {
    const first = this.visibleColumns.at(0);
    return (first?.key ?? (this.host.columns[0]?.key as Keys<T>)) as Keys<T>;
  }

  /** Whether there is any cell to move to: a row (body or pinned) and a visible column. */
  protected get navigable(): boolean {
    return this.rowCount > 0 && this.visibleColumns.length > 0;
  }

  protected getPreviousColumn(key: Keys<T>): Keys<T> {
    const columns = this.visibleColumns;
    const idx = columns.findIndex((column) => column.key === key);
    return columns[Math.max(idx - 1, 0)]?.key ?? key;
  }

  protected getNextColumn(key: Keys<T>): Keys<T> {
    const columns = this.visibleColumns;
    const idx = columns.findIndex((column) => column.key === key);
    return columns[Math.min(idx + 1, columns.length - 1)]?.key ?? key;
  }

  /** The container of a pinned band in this grid's shadow root, when it renders. */
  protected bandContainer(band: RowBand): HTMLElement | null {
    const root = (this.host as unknown as HTMLElement).shadowRoot;
    return root?.querySelector<HTMLElement>(`[part~="pinned-${band}"]`) ?? null;
  }

  /**
   * The rendered row at `index`: a body row when the virtualizer has it in
   * the DOM, or with `band` the row at that position in the pinned band.
   */
  protected findRow(index: number, band?: RowBand) {
    const container = band ? this.bandContainer(band) : this.virtualizer;
    if (!container) return undefined;
    return Array.from(container.querySelectorAll(GRID_ROW_TAG)).find(
      (row) => (row as unknown as ApexGridRow<T>).index === index
    ) as unknown as ApexGridRow<T> | undefined;
  }

  /**
   * The element that stands for `node` in the DOM: the cell, the row's
   * detail panel for a node on it, or for a row a feature module renders full
   * width (a group header, a total row) the row's single focus target,
   * whatever the column.
   */
  protected findCell(node: ActiveNode<T>): HTMLElement | undefined {
    const row = this.findRow(node.row, node.band);
    if (!row) return undefined;
    if (node.detail) return row.detailPanel ?? undefined;
    return (
      row.presentedCell ??
      (row.cells.find((cell) => cell.column.key === node.column) as HTMLElement | undefined)
    );
  }

  protected scrollToCell(node: ActiveNode<T>) {
    const cell = this.findCell(node);
    if (!cell) return;
    if (node.band) {
      this.#revealInline(cell);
      return;
    }
    revealWithin(this.host as unknown as HTMLElement, cell, {
      block: 'nearest',
      inline: 'nearest',
      insets: this.scrollInsets(),
    });
  }

  /**
   * Scrolls a pinned band's cell into view sideways only. The bands are
   * sticky, so they are always in view vertically, and a block scroll aimed
   * at a sticky element would move the body for nothing. A cell in a pinned
   * column sticks too and is left alone.
   */
  #revealInline(cell: HTMLElement): void {
    const pinned = cell.getAttribute('data-pinned');
    if (pinned === 'start' || pinned === 'end' || cell.part.contains('detail-panel')) return;
    const host = this.host as unknown as HTMLElement;
    const { left, right } = this.scrollInsets();
    const box = host.getBoundingClientRect();
    const start = box.left + host.clientLeft + left;
    const end = box.left + host.clientLeft + host.clientWidth - right;
    const rect = cell.getBoundingClientRect();
    if (rect.left < start) {
      host.scrollLeft -= start - rect.left;
    } else if (rect.right > end) {
      // A cell wider than the room left shows its start.
      host.scrollLeft += Math.min(rect.right - end, rect.left - start);
    }
  }

  /**
   * Scrolls the row `node` moved to (from `from`, or entering the grid) into
   * view. A body row scrolls clear of the sticky chrome, and a detail panel
   * (its row is rendered, the cursor came from it or the row below) is
   * revealed itself. A pinned band is always in view, so moving into one
   * from elsewhere scrolls the body to the end next to it instead (its first
   * row for the top band, its last for the bottom band), so what is shown
   * follows the keyboard order. Moving within a band scrolls nothing.
   */
  protected scrollToNode(node: ActiveNode<T>, from?: ActiveNode<T>) {
    if (node.band) {
      if (from && from !== SENTINEL_NODE && from.band === node.band) return;
      const rows = this.host.pageItems.length;
      if (rows) this.scrollToRow(node.band === 'top' ? 0 : rows - 1);
      return;
    }
    if (node.detail && this.findCell(node)) {
      this.scrollToCell(node);
      return;
    }
    this.scrollToRow(node.row);
  }

  /** Scrolls body row `index` into view, rendered or not. */
  protected scrollToRow(index: number) {
    this.virtualizer
      .element(index)
      ?.scrollIntoView({ block: 'nearest', insets: this.scrollInsets() });
  }

  /** The cell {@link revealCell} last asked for, so a late reveal yields to a newer one. */
  #revealing: ActiveNode<T> | null = null;

  /**
   * Scrolls the cell at `node` into view clear of the sticky chrome without
   * moving the active cell: the cell itself when it is rendered, else its row
   * first and the cell once the virtualizer has rendered it. For a feature
   * that moves something other than the active cell with the keyboard (range
   * extension), so it scrolls the way arrow navigation does.
   */
  public revealCell(node: ActiveNode<T>): void {
    this.#revealing = node;
    if (this.findCell(node)) {
      this.scrollToCell(node);
      return;
    }
    this.scrollToRow(node.row);
    void this.virtualizer.settled().then(() => {
      if (this.#revealing === node) this.scrollToCell(node);
    });
  }

  /**
   * Whether ArrowLeft or ArrowRight steps towards the end of the column
   * order: ArrowRight in a left-to-right grid, ArrowLeft in a right-to-left
   * one. The rule every inline arrow key on this grid follows.
   */
  public towardsInlineEnd(key: string): boolean {
    return isRTL(this.host as unknown as Element) === (key === 'ArrowLeft');
  }

  /**
   * How much of the scroll container's scrollport the sticky chrome covers
   * (toolbar, headers and the pinned-top band above, the pinned-bottom band
   * and the paginator below, pinned columns on either side). Keyboard scrolls
   * use it as scroll-padding, so a row or cell the keyboard moves to is never
   * parked underneath that chrome. Measured right before each keyboard scroll
   * because any of those bands can change size between key presses. Public
   * so a feature scrolling the body itself (drag auto-scroll) measures the
   * same chrome.
   */
  public scrollInsets(): ScrollInsets {
    const host = this.host as unknown as HTMLElement;
    const root = host.shadowRoot;
    if (!root) return { top: 0, right: 0, bottom: 0, left: 0 };
    const box = host.getBoundingClientRect();
    const top = box.top + host.clientTop;
    const left = box.left + host.clientLeft;
    const bottom = top + host.clientHeight;
    const right = left + host.clientWidth;

    let insetTop = 0;
    for (const el of root.querySelectorAll('apex-grid-header-row, [part~="pinned-top"]')) {
      insetTop = Math.max(insetTop, el.getBoundingClientRect().bottom - top);
    }
    let insetBottom = 0;
    for (const el of root.querySelectorAll('apex-grid-paginator, [part~="pinned-bottom"]')) {
      insetBottom = Math.max(insetBottom, bottom - el.getBoundingClientRect().top);
    }

    let insetLeft = 0;
    let insetRight = 0;
    const headerRow = root.querySelector('apex-grid-header-row');
    const pinned = headerRow?.shadowRoot?.querySelectorAll(
      '[data-pinned="start"], [data-pinned="end"]'
    );
    if (pinned?.length) {
      const rtl = isRTL(host);
      for (const el of pinned) {
        const rect = el.getBoundingClientRect();
        const atLeft = (el.getAttribute('data-pinned') === 'start') !== rtl;
        if (atLeft) insetLeft = Math.max(insetLeft, rect.right - left);
        else insetRight = Math.max(insetRight, right - rect.left);
      }
    }

    const clamp = (inset: number) => Math.max(0, Math.round(inset));
    return {
      top: clamp(insetTop),
      right: clamp(insetRight),
      bottom: clamp(insetBottom),
      left: clamp(insetLeft),
    };
  }

  /**
   * Moves real DOM focus to the active cell (the grid body's roving tab stop),
   * so screen readers track keyboard navigation. Waits for the host render to
   * commit the cell's `active` state and, when the cell is not in the DOM yet
   * (a long jump), for the virtualizer to finish laying out the new range.
   * No-op while no cell is active (the scroll container keeps focus as the
   * entry point).
   *
   * @param reveal - also scroll the cell into view once it exists, for jumps
   * whose target row was not rendered when the scroll started.
   */
  public focusActiveCell(reveal = false): void {
    void this.#focusActive(reveal);
  }

  /**
   * {@link focusActiveCell}, settling once the focus moved or was given up.
   * `fromRow` marks the focus call as {@link focusRow}'s (see {@link focusingRow}).
   */
  async #focusActive(reveal = false, fromRow = false): Promise<void> {
    const node = this._active;
    if (node === SENTINEL_NODE) return;
    await this.host.updateComplete;
    let cell = this.findCell(node);
    if (!cell) {
      await this.virtualizer.settled();
      cell = this.findCell(node);
    }
    if (!cell) {
      await new Promise(requestAnimationFrame);
      cell = this.findCell(node);
    }
    // An estimated scroll missed the row (stale size estimates): wait for the
    // virtualizer's corrected scrolls to render it.
    if (!cell && this._active === node) {
      await this.virtualizer.revealed();
      cell = this.findCell(node);
    }
    // The user moved on while this was waiting: leave focus to the newer move.
    if (!cell || this._active !== node) return;
    if (reveal) this.scrollToCell(node);
    this.#focusingRow = fromRow;
    try {
      cell.focus({ preventScroll: true });
    } finally {
      this.#focusingRow = false;
    }
  }

  /** See {@link focusingRow}. */
  #focusingRow = false;

  /**
   * Whether the focus call running now is {@link focusRow} handing focus to
   * the row it made active (a click on the row's checkbox, its expansion
   * toggle or a group row). The focus events that call fires are dispatched
   * inside it, so a listener can tell this focus, which follows a click on a
   * control, from focus the user moved into the grid.
   */
  public get focusingRow(): boolean {
    return this.#focusingRow;
  }

  /**
   * Makes row `index` (of `band`, for a pinned row) the active row and
   * focuses it: the cell in the active column (the first visible one when
   * nothing was active), or the row's single focus target for a row a
   * feature module renders full width. For a click on a control of the row
   * that is not a cell, such as its selection checkbox or expansion toggle.
   */
  public focusRow(index: number, band?: RowBand): void {
    const column = this._active === SENTINEL_NODE ? this.firstColumn : this._active.column;
    this.#writeAs('row', () => {
      this.active = activeNodeAt(this.#nearestVisibleColumn(column), index, band);
    });
    this.#refocusAfterToggle(true);
  }

  /**
   * Focuses the active cell once a row toggle has run its pipeline and the
   * body has rendered the result. A module that rebuilds its rows (grouping
   * makes new header records) leaves record-keyed rows with a new element
   * for the row, so focusing any sooner would land on the element about to
   * go. Yields when the cursor moved meanwhile, or focus went somewhere
   * outside this body. `fromRow` is set for {@link focusRow}.
   */
  #refocusAfterToggle(fromRow = false): void {
    const node = this._active;
    void (async () => {
      // @ts-expect-error - protected member access
      await (this.host.pipelineSettled() as Promise<void>);
      await this.virtualizer.rendered();
      if (this._active !== node) return;
      const focused = deepActiveElement();
      if (focused && focused !== document.body && !this.#locate(focused)) return;
      await this.#focusActive(false, fromRow);
    })();
  }

  public get active() {
    return this._active;
  }

  public set active(node: ActiveNode<T>) {
    const from = this._active;
    this._active = node;
    this.#activeRecord = this.recordAt(node) ?? null;
    this.host.requestUpdate();
    for (const listener of this.#activeListeners) listener(node, from, this.#source);
  }

  /** Subscribers to active-cell writes; see {@link onActiveChange}. */
  #activeListeners = new Set<ActiveChangeListener<T>>();

  /** What the write in progress through {@link active} comes from. */
  #source: ActiveChangeSource = 'api';

  /**
   * Calls `listener` after every write of the active cell through
   * {@link active}, with what made it (see {@link ActiveChangeSource}), so a
   * feature that follows the cursor (a range selection) can tell a key from
   * a click on a row's checkbox. What this controller keeps up to date on
   * its own before a render (the cursor clamped to a row that still exists
   * after a data change, see {@link hostUpdate}) is no write and is not told.
   * Returns a function that unsubscribes.
   */
  public onActiveChange(listener: ActiveChangeListener<T>): () => void {
    this.#activeListeners.add(listener);
    return () => this.#activeListeners.delete(listener);
  }

  /** Runs `write` with the active-cell writes it makes reported as `source`. */
  #writeAs(source: ActiveChangeSource, write: () => void): void {
    const outer = this.#source;
    this.#source = source;
    try {
      write();
    } finally {
      this.#source = outer;
    }
  }

  constructor(protected host: GridHost<T>) {
    this.host.addController(this);
  }

  /**
   * Whether this grid's body holds focus: the body itself, one of its cells
   * or an editor in one, not a grid nested in a detail panel. Tracked from
   * the body's focus events ({@link focusEntered}, {@link focusLeft}). A
   * focus loss a re-bind caused (it removed the focused editor while a
   * reconcile is running) keeps it until that reconcile has run, so it can
   * put focus back under row recycling. Any other loss clears it: a click
   * elsewhere, the window losing focus, a template removing its own focused
   * element, the grid leaving the document. Focus is never taken back once
   * it left the grid.
   */
  public get ownsFocus(): boolean {
    this.#settleLoss();
    return this.#ownsFocus;
  }

  #ownsFocus = false;

  /**
   * Clears {@link ownsFocus} when focus went nowhere with nothing pending to
   * repair it. Chromium reports a focused element removed or moved in the
   * DOM with a `focusout` ({@link focusLeft} decides then); Firefox and
   * WebKit drop focus silently, so the loss is noticed here, the next time
   * anything asks.
   */
  #settleLoss(): void {
    if (!this.#ownsFocus || this.#reconciling || this.#parked || this.#detached) return;
    if (this.#lost()) this.#ownsFocus = false;
  }

  /** The record the focused row showed when focus arrived, for the reconcile. */
  #focusedRecord: T | null = null;

  /** The element focus arrived on and the row it stood in, for the reconcile. */
  #focusTarget: { el: Element; row: ApexGridRow<T> | undefined } | null = null;

  /**
   * The element that lost focus to nowhere in this task, until a microtask
   * tells a removal (no longer in the document) from a blur (still there).
   */
  #blurred: Element | null = null;

  /**
   * An element that lost focus by moving into another row with its record
   * while a reconcile was running, for the reconcile to focus again.
   */
  #moved: Element | null = null;

  /** Bumped by every {@link reconcileFocus}, so only the latest one acts. */
  #reconcile = 0;

  /** The token of the reconcile still to run, or 0 when none is. */
  #reconciling = 0;

  /** Set while a page change holds focus in the body (see {@link parkFocus}). */
  #parked: { record: T | null } | null = null;

  /** Set while this controller focuses the body itself, which must not forward. */
  #focusingBody = false;

  /** A focused grid's active cell when it was detached, until it is re-attached. */
  #detached: { node: ActiveNode<T> } | null = null;

  /**
   * Whether focus arriving on the body itself should move on to the active
   * cell (the roving tab stop). Not while a page change holds focus in the
   * body, or while this controller puts it there.
   */
  public get forwardsBodyFocus(): boolean {
    return !this.#parked && !this.#focusingBody;
  }

  /**
   * Focus arrived in the body. `owned` is whether the event is this grid's
   * rather than a nested grid's (the grid's `ownsEvent`).
   */
  public focusEntered(event: FocusEvent, owned: boolean): void {
    this.#blurred = null;
    this.#moved = null;
    this.#ownsFocus = owned;
    const el = event.composedPath()[0] as Element;
    const row = owned ? this.#locate(el)?.row : undefined;
    this.#focusedRecord = row?.data ?? null;
    this.#focusTarget = owned ? { el, row } : null;
  }

  /**
   * Focus left something in the body. Focus moving to another element is
   * followed by its `focusin`, which sets {@link ownsFocus} again when that
   * element is this body's. Focus going nowhere is a blur when the element
   * is still in the document a microtask later, and a removal otherwise. A
   * removal keeps {@link ownsFocus} only while a reconcile is running, which
   * then decides; with none, nothing would repair it, so a later reconcile
   * must not either.
   */
  public focusLeft(event: FocusEvent, owned: boolean): void {
    if (!owned) return;
    if (event.relatedTarget) {
      this.#ownsFocus = false;
      return;
    }
    const target = event.composedPath()[0] as Element;
    const from = this.#locate(target)?.row;
    this.#blurred = target;
    queueMicrotask(() => {
      if (this.#blurred !== target) return;
      this.#blurred = null;
      if (!this.#reconciling) {
        this.#ownsFocus = false;
        return;
      }
      if (!target.isConnected) return;
      // Still in the document but in another row: a detail panel's content
      // followed its record there (see DetailRoots in row.ts), which the
      // browser treats as a blur. The reconcile puts focus back on it.
      const to = this.#locate(target)?.row;
      if (to && to !== from) this.#moved = target;
      else this.#ownsFocus = false;
    });
  }

  /**
   * Row recycling: after the rows re-render, puts focus back in the body when
   * the render took it away. A re-bind keeps every row element in place, so
   * focus usually stays where it was, on the cell at the active position; it
   * is lost only when the focused element left the document (an editor whose
   * slot now shows another record) or stands on a row that now shows another
   * record without being active. Then focus goes to the edited record's
   * editor when it is rendered, else the active cell when its row is, else
   * the body. Acts only while the body owns focus, so it never takes focus
   * back from outside the grid or off a nested grid. A loss it leaves
   * unrepaired clears {@link ownsFocus}.
   */
  public reconcileFocus(): void {
    this.#settleLoss();
    if (!this.#ownsFocus || !this.host.rowRecycling) return;
    const token = ++this.#reconcile;
    this.#reconciling = token;
    void (async () => {
      try {
        // A range change commits its rows right after its listeners return.
        await Promise.resolve();
        await this.virtualizer.rendered();
        if (token !== this.#reconcile || this.#parked) return;
        if (!this.#ownsFocus || !this.host.isConnected) return;
        const focused = deepActiveElement();
        if (focused && focused !== document.body) {
          const at = this.#locate(focused);
          if (!at?.row) return;
          const active = this._active;
          const onActive =
            at.row.index === active.row &&
            at.row.band === active.band &&
            (!at.cell || at.cell.column.key === active.column);
          if (onActive || at.row.data === this.#focusedRecord) return;
        }
        await this.#restoreFocus();
      } finally {
        if (token === this.#reconcile) {
          this.#reconciling = 0;
          this.#moved = null;
          // A page change decides once its pipeline has run (parkFocus).
          if (!this.#parked && this.#lost()) this.#ownsFocus = false;
        }
      }
    })();
  }

  /**
   * Focus on what moved with the focused record (a detail panel's input),
   * else the edited record's editor, else the active cell, else the body.
   */
  async #restoreFocus(): Promise<void> {
    const moved = this.#moved ?? this.#silentlyMoved();
    this.#moved = null;
    if (moved?.isConnected && moved instanceof HTMLElement) {
      const at = this.#locate(moved);
      if (at?.row && at.row.data === this.#focusedRecord) {
        moved.focus({ preventScroll: true });
        return;
      }
    }
    const edit = this.editing?.activeCell;
    const row = edit && this.#renderedRows().find((each) => each.data === edit.data);
    const cell = row?.cells.find((each) => each.column.key === edit?.columnKey);
    if (cell) {
      await cell.updateComplete;
      const editor = cell.shadowRoot?.querySelector<HTMLElement>('input, [data-apex-editor]');
      if (this.#lost()) (editor ?? cell).focus({ preventScroll: true });
      return;
    }
    const active = this._active;
    if (active !== SENTINEL_NODE && (active.band || this.virtualizer.isRendered(active.row))) {
      await this.#focusActive();
      return;
    }
    this.#focusBody();
  }

  /**
   * The focused element when it moved into another row without a `focusout`
   * (Firefox, WebKit), which {@link focusLeft} records as {@link #moved} in
   * Chromium: focus went nowhere and the element is back in the document in
   * another row.
   */
  #silentlyMoved(): Element | null {
    const target = this.#focusTarget;
    if (!target?.el.isConnected || !this.#lost()) return null;
    const to = this.#locate(target.el)?.row;
    return to && to !== target.row ? target.el : null;
  }

  /**
   * Row recycling: a page change re-binds every row to the new page's
   * records, so a focused cell would stay focused on another record. Holds
   * focus in the body across the change: the body does not forward focus to
   * the active cell, and the post-render reconcile waits. Returns what to
   * call once the change has run its pipeline: focus then moves to the body
   * unless it rests on an editor or on a cell still showing the record it
   * showed before. Returns `null`, holding nothing, without row recycling or
   * while the body does not own focus.
   */
  public parkFocus(): (() => Promise<void>) | null {
    this.#settleLoss();
    if (!this.host.rowRecycling || !this.#ownsFocus) return null;
    const at = this.#locate(deepActiveElement());
    const park = { record: at?.row?.data ?? null };
    this.#parked = park;
    return async () => {
      await this.virtualizer.rendered();
      if (this.#parked !== park) return;
      this.#parked = null;
      if (!this.#ownsFocus || !this.host.isConnected) return;
      const focused = deepActiveElement();
      if (focused && focused !== document.body) {
        const now = this.#locate(focused);
        if (!now?.row) return;
        if (now.cell && (now.cell as HTMLElement & { editing?: boolean }).editing) return;
        if (now.row.data === park.record) return;
      }
      this.#focusBody();
    };
  }

  /** Focuses the body itself, without its forward to the active cell. */
  #focusBody(): void {
    this.#focusingBody = true;
    try {
      (this.virtualizer as HTMLElement).focus({ preventScroll: true });
    } finally {
      this.#focusingBody = false;
    }
  }

  /** Whether focus has gone nowhere. */
  #lost(): boolean {
    const focused = deepActiveElement();
    return !focused || focused === document.body;
  }

  #renderedRows(): ApexGridRow<T>[] {
    return Array.from(
      this.virtualizer.querySelectorAll(GRID_ROW_TAG)
    ) as unknown as ApexGridRow<T>[];
  }

  /**
   * Where `el` stands in this grid's body or one of its pinned bands: the row
   * and cell holding it, or neither for the body itself. `null` when it is
   * not in them, which includes a grid nested in one of its rows (its own
   * body or band comes first on the way up).
   */
  #locate(
    el: EventTarget | null
  ): { row?: ApexGridRow<T>; cell?: ApexGridRow<T>['cells'][number] } | null {
    const body = this.virtualizer as Element | null;
    if (!body) return null;
    const root = (this.host as unknown as HTMLElement).shadowRoot;
    let row: ApexGridRow<T> | undefined;
    let cell: ApexGridRow<T>['cells'][number] | undefined;
    let node = el instanceof Node ? el : null;
    while (node) {
      if (node === body) return { row, cell };
      if (node instanceof Element) {
        const name = node.localName;
        if (name === GRID_BODY) return null;
        if (isBandContainer(node)) return node.getRootNode() === root ? { row, cell } : null;
        if (!cell && name === GRID_CELL_TAG) cell = node as unknown as typeof cell;
        if (!row && name === GRID_ROW_TAG) row = node as unknown as ApexGridRow<T>;
      }
      node = node instanceof ShadowRoot ? node.host : node.parentNode;
    }
    return null;
  }

  /**
   * Keeps the active cell pointing at something that exists. Runs before
   * every grid render, so after a data swap, sort, filter, page change or a
   * column hide or reorder the active node is clamped to the last row and the
   * nearest visible column, or cleared when there is nothing left to point
   * at (no rows, no visible columns). Without it a stale node names a cell
   * that is never rendered, which leaves the body with no tab stop.
   */
  public hostUpdate() {
    const node = this._active;
    if (node === SENTINEL_NODE) return;
    if (!this.rowCount || !this.visibleColumns.length) {
      this._active = SENTINEL_NODE as ActiveNode<T>;
      this.#activeRecord = null;
      return;
    }
    let next = this.#followPin(node) ?? this.#followEdit(node) ?? this.#clampRow(node);
    const column = this.#nearestVisibleColumn(next.column);
    // A detail panel that closed (or a row that no longer has one) leaves the
    // cursor on the row's cell in the remembered column.
    const detail = Boolean(next.detail) && this.hasDetail(next);
    if (column !== next.column || detail !== Boolean(next.detail)) {
      next = activeNodeAt(column, next.row, next.band, detail);
    }
    if (!sameNode(next, node)) {
      // Moved under focus in a band or off a panel: the focused element may
      // leave with the render (an unpinned row's band row, a closed panel, a
      // hidden column's cell) or keep showing the old position. The body's
      // own moves are the reconcile's (see reconcileFocus).
      const banded = Boolean(node.band || next.band || node.detail);
      if (banded && this.#focusedOn(node)) this.#followFocus(next);
      this._active = next;
    }
    this.#activeRecord = this.recordAt(this._active) ?? null;
  }

  /**
   * Whether real focus is on the element standing for `node` in this grid:
   * the cell itself, a panel or a full-width row's focus target, not an
   * editor or a control inside one.
   */
  #focusedOn(node: ActiveNode<T>): boolean {
    if (!this.#ownsFocus) return false;
    const focused = deepActiveElement();
    return Boolean(focused) && focused === this.findCell(node);
  }

  /**
   * After {@link hostUpdate} moved the active cell out from under focus, puts
   * focus on the cell it moved to once the render has committed. A pinned
   * band's rows are never recycled, so the body's reconcile
   * ({@link reconcileFocus}) does not cover a move into, out of or within a
   * band, and it runs only under `rowRecycling`; this covers those moves and
   * a panel closing under focus, under either setting. A body row the cursor
   * followed its record into is scrolled into view first. Yields when the
   * cursor moved again, or focus went somewhere outside this grid in the
   * meantime.
   */
  #followFocus(node: ActiveNode<T>): void {
    void (async () => {
      await this.host.updateComplete;
      // A body row: the body renders its rows after the host, and until then
      // a row element can still carry the index for its previous record.
      if (!node.band) await this.virtualizer.rendered();
      if (this._active !== node) return;
      const focused = deepActiveElement();
      const lost = !focused || focused === document.body;
      if (!lost && (!focused || !this.#locate(focused))) return;
      if (focused === this.findCell(node)) return;
      const reveal = !node.band && !this.virtualizer.isRendered(node.row);
      if (reveal) this.scrollToRow(node.row);
      await this.#focusActive(reveal);
    })();
  }

  /**
   * The active record was pinned, unpinned or moved to the other band since
   * the last render: the cursor goes with it, so the keyboard carries on from
   * the row the user acted on. A body cursor follows only its own record
   * into a band; otherwise the body keeps its positional cursor (a sort
   * leaves it on the same view index). `null` when there is nothing to
   * follow.
   */
  #followPin(node: ActiveNode<T>): ActiveNode<T> | null {
    const record = this.#activeRecord;
    if (!record || this.recordAt(node) === record) return null;
    const band = this.state.rowPin.pinnedPosition(record) ?? undefined;
    if (band) {
      const row = this.bands[band].indexOf(record);
      return row < 0 ? null : activeNodeAt(node.column, row, band, node.detail);
    }
    if (!node.band) return null;
    const row = this.host.pageItems.indexOf(record);
    return row < 0 ? null : activeNodeAt(node.column, row, undefined, node.detail);
  }

  /**
   * An open edit follows its record when a sort, filter or data change moves
   * it (the editing controller updates its index after this render). The
   * active cell on it goes along when the record stays in the rendered rows,
   * so the keyboard carries on from the edited cell once the edit closes. A
   * record moved out of view leaves the active cell in place, where the user
   * is looking. Body rows only: a pinned row keeps its place in its band.
   */
  #followEdit(node: ActiveNode<T>): ActiveNode<T> | null {
    const edit = this.editing?.activeCell;
    if (node.band || node.detail || !edit) return null;
    if (node.row !== edit.rowIndex || node.column !== edit.columnKey) return null;
    const index = this.host.pageItems.indexOf(edit.data);
    if (index >= 0 && index !== edit.rowIndex && this.virtualizer.isRendered(index)) {
      return activeNodeAt(node.column, index);
    }
    return null;
  }

  /**
   * Keeps `node` on a row that exists: the last row of its band or of the
   * body, or, when that part is now empty, the nearest row in keyboard order
   * (the first row after an emptied top band, the last one before an emptied
   * bottom band or body).
   */
  #clampRow(node: ActiveNode<T>): ActiveNode<T> {
    const rows = node.band ? this.bands[node.band].length : this.host.pageItems.length;
    if (node.row < rows) return node;
    if (rows > 0) return activeNodeAt(node.column, rows - 1, node.band, node.detail);
    if (node.band === 'top') return this.nodeAt(0, node.column);
    if (node.band === 'bottom') return this.nodeAt(this.rowCount - 1, node.column);
    // An empty body: the last top-pinned row, else the first bottom-pinned one.
    const top = this.bands.top.length;
    return this.nodeAt(top > 0 ? top - 1 : 0, node.column);
  }

  /** `key` when it is visible, else the closest visible column in display order. */
  #nearestVisibleColumn(key: Keys<T>): Keys<T> {
    const columns = this.columns;
    const index = columns.findIndex((column) => column.key === key);
    if (index < 0) return this.firstColumn;
    for (let distance = 0; distance < columns.length; distance++) {
      for (const at of [index + distance, index - distance]) {
        const column = columns[at];
        if (column && !column.hidden) return column.key;
      }
    }
    return this.firstColumn;
  }

  /** The row at `node` is one a feature module renders full width (no cells). */
  protected isPresentedRow(node: ActiveNode<T>): boolean {
    const data = this.recordAt(node);
    if (!data) return false;
    return this.state.presentRow(data, { columns: this.host.columns, rowIndex: node.row }) !== null;
  }

  /**
   * Home moves to the first cell in the row (ARIA grid pattern). On a detail
   * panel, which spans the row, Home, End and the inline arrows do nothing.
   */
  protected home() {
    if (this._active.detail) return;
    this.active = Object.assign(this.nextNode, { column: this.firstColumn });
    this.scrollToCell(this.active);
  }

  /** End moves to the last cell in the row (ARIA grid pattern). */
  protected end() {
    if (this._active.detail) return;
    const last = this.visibleColumns.at(-1)?.key ?? this.firstColumn;
    this.active = Object.assign(this.nextNode, { column: last });
    this.scrollToCell(this.active);
  }

  /**
   * Ctrl/Cmd+Home moves to the first cell of the grid: the first top-pinned
   * row when there is one, else the first body row.
   */
  protected ctrlHome() {
    this.active = this.nodeAt(0, this.firstColumn);
    this.scrollToNode(this.active);
  }

  /**
   * Ctrl/Cmd+End moves to the last cell of the grid: the last bottom-pinned
   * row when there is one, else the last body row.
   */
  protected ctrlEnd() {
    const last = this.visibleColumns.at(-1)?.key ?? this.firstColumn;
    this.active = this.nodeAt(this.rowCount - 1, last);
    this.scrollToNode(this.active);
  }

  /**
   * Rows per Page Up/Down step: the rows that fit in the part of the
   * scrollport the sticky chrome leaves visible, minus one so the row the
   * user was on stays in view. Falls back to 10 when nothing is measurable.
   */
  protected pageStep(): number {
    const host = this.host as unknown as HTMLElement;
    let rowHeight = 0;
    for (const row of this.virtualizer.querySelectorAll(GRID_ROW_TAG)) {
      const height = (row as HTMLElement).offsetHeight;
      // The shortest rendered row: an expanded detail panel is not a row height.
      if (height > 0 && (!rowHeight || height < rowHeight)) rowHeight = height;
    }
    const { top, bottom } = this.scrollInsets();
    const viewport = host.clientHeight - top - bottom;
    if (!rowHeight || viewport <= 0) return 10;
    return Math.max(1, Math.floor(viewport / rowHeight) - 1);
  }

  /**
   * Page Up / Page Down move by {@link pageStep} rows in keyboard order (the
   * top band, the body, the bottom band), stopping at the first or last row.
   */
  #pageBy(step: number) {
    const node = this.nextNode;
    const from = this.orderOf(node);
    const to = Math.min(this.rowCount - 1, Math.max(0, from + step));
    this.active = to === from ? node : this.nodeAt(to, node.column);
    this.scrollToNode(this.active, node);
  }

  protected pageUp() {
    this.#pageBy(-this.pageStep());
  }

  protected pageDown() {
    this.#pageBy(this.pageStep());
  }

  /**
   * ArrowDown moves to the row below in keyboard order: from the last
   * top-pinned row into the body, from the last body row into the bottom
   * band. An expanded row's detail panel is a stop of its own between the
   * row and the next one.
   */
  protected arrowDown() {
    const node = this.nextNode;
    let next = node;
    if (!node.detail && this.hasDetail(node)) {
      next = activeNodeAt(node.column, node.row, node.band, true);
    } else {
      const order = this.orderOf(node);
      if (order < this.rowCount - 1) next = this.nodeAt(order + 1, node.column);
    }
    this.active = next;
    this.scrollToNode(next, node);
  }

  /**
   * ArrowUp moves to the row above in keyboard order, the mirror of
   * {@link arrowDown}: from a detail panel to its row, and from a row to the
   * detail panel of the row above when that one is expanded.
   */
  protected arrowUp() {
    const node = this.nextNode;
    let next = node;
    if (node.detail) {
      next = activeNodeAt(node.column, node.row, node.band);
    } else {
      const order = this.orderOf(node);
      if (order > 0) {
        const above = this.nodeAt(order - 1, node.column);
        next = this.hasDetail(above)
          ? activeNodeAt(above.column, above.row, above.band, true)
          : above;
      }
    }
    this.active = next;
    this.scrollToNode(next, node);
  }

  protected arrowLeft() {
    if (!this._active.detail) this.#moveInline('ArrowLeft');
  }

  protected arrowRight() {
    if (!this._active.detail) this.#moveInline('ArrowRight');
  }

  /**
   * Moves the active cell one column in a *physical* direction.
   *
   * ArrowLeft and ArrowRight name screen directions, not column order, so under
   * `dir="rtl"` the column to the left is the *next* one and the mapping onto
   * previous/next inverts ({@link towardsInlineEnd}). Everything else about
   * navigation is order-based and needs no direction awareness.
   */
  #moveInline(key: 'ArrowLeft' | 'ArrowRight') {
    const next = this.nextNode;
    const column = this.towardsInlineEnd(key)
      ? this.getNextColumn(next.column)
      : this.getPreviousColumn(next.column);
    this.active = Object.assign(next, { column });
    this.scrollToCell(this.active);
  }

  /**
   * Expand and collapse keys, so a row's chevron needs no tab stop of its
   * own. Alt+ArrowDown expands the active row and Alt+ArrowUp collapses it,
   * on every row that can expand: a detail row (from its panel too), a tree
   * parent, a group row; on any other row they do nothing. The plain arrows
   * keep moving between cells, which a treegrid's ArrowRight / ArrowLeft
   * expand keys would take away. A row a feature module renders full width
   * (a group header) has no cells to move between, so it also takes the
   * treegrid keys: Enter and Space toggle it, ArrowRight expands it when
   * collapsed and ArrowLeft collapses it when expanded (mirrored in a
   * right-to-left grid); otherwise the arrows move as usual. Returns `true`
   * when the event was consumed.
   */
  protected handleExpandKey(event: KeyboardEvent): boolean {
    const node = this._active;
    if (node === SENTINEL_NODE || event.ctrlKey || event.metaKey || event.shiftKey) return false;
    const { key } = event;
    if (event.altKey) {
      if (key !== 'ArrowDown' && key !== 'ArrowUp') return false;
      this.#setExpanded(node, key === 'ArrowDown');
    } else {
      const data = node.detail ? undefined : this.recordAt(node);
      const presented = data ? this.state.presentRow(data, this.#rowContext(node)) : null;
      if (typeof presented?.expanded !== 'boolean' || !presented.setExpanded) return false;
      let expand: boolean;
      if (key === 'Enter' || key === ' ') {
        expand = !presented.expanded;
      } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
        expand = this.towardsInlineEnd(key);
        if (expand === presented.expanded) return false;
      } else {
        return false;
      }
      presented.setExpanded(expand);
    }
    event.preventDefault();
    this.#refocusAfterToggle();
    return true;
  }

  /** What a feature module is told about the row at `node`. */
  #rowContext(node: ActiveNode<T>) {
    return { columns: this.host.columns, rowIndex: node.row };
  }

  /**
   * Expands or collapses the row at `node` by whatever makes it expandable,
   * in the order the row takes its `aria-expanded` from: a module's
   * full-width row, a tree parent, a module's row semantics, the detail
   * panel. A detail panel collapses its own row. A row already in that
   * state, or one that cannot expand, is left alone.
   */
  #setExpanded(node: ActiveNode<T>, expand: boolean): void {
    const data = this.recordAt(node);
    if (!data) return;
    const { expansion, tree } = this.state;
    if (node.detail) {
      if (!expand) void expansion.collapseRow(data);
      return;
    }
    const ctx = this.#rowContext(node);
    const presented = this.state.presentRow(data, ctx);
    if (presented) {
      setModuleExpanded(presented, expand);
      return;
    }
    if (tree.enabled && tree.hasChildren(data)) {
      void (expand ? tree.expandRow(data) : tree.collapseRow(data));
      return;
    }
    const described = this.state.describeRow(data, ctx);
    if (typeof described?.expanded === 'boolean') {
      setModuleExpanded(described, expand);
      return;
    }
    void (expand ? expansion.expandRow(data) : expansion.collapseRow(data));
  }

  protected toggleSelection() {
    // Space on the focused grid toggles selection of the active row.
    // No-op when selection is disabled, there's no active row, or the row is
    // module-rendered (a group header or total row is not a data row). A
    // pinned row toggles its own record.
    const data = this.recordAt(this._active);
    if (!data || this.isPresentedRow(this._active)) return;
    void this.host.toggleRowSelection(data);
  }

  public hostConnected() {
    const detached = this.#detached;
    this.#detached = null;
    if (detached) this.#refocusAfterMove(detached.node);
  }

  public hostDisconnected() {
    // A grid moved while its body held focus: under row recycling the master
    // row showing this grid's record changes on a master sort, and the
    // detail node follows its record into another row. The browser dropped
    // focus just before (`#blurred`, or silently in Firefox and WebKit, which
    // fire no `focusout` for it); a re-attach within this task restores the
    // active cell and focus. Anything later is a removal, as before.
    const dropped = this.#blurred !== null || (this.#ownsFocus && this.#lost());
    const moved = dropped && this.host.rowRecycling;
    const detached = moved ? { node: this._active } : null;
    this.active = SENTINEL_NODE as ActiveNode<T>;
    this.#detached = detached;
    // A grid out of the document holds no focus: a re-attach later (a kept
    // alive tab or route) must not take focus on its next sort or scroll.
    if (!detached) this.#ownsFocus = false;
    if (detached) {
      setTimeout(() => {
        if (this.#detached !== detached) return;
        this.#detached = null;
        this.#ownsFocus = false;
      });
    }
  }

  /**
   * Restores the active cell a moved grid had and focuses it (the body when
   * no cell was active, or its row is not rendered), unless something else
   * took focus in the meantime.
   */
  #refocusAfterMove(node: ActiveNode<T>): void {
    if (node !== SENTINEL_NODE) this.active = node;
    void (async () => {
      await this.host.updateComplete;
      if (!this.#lost() || this._active !== node || !this.host.isConnected) return;
      const cell = node === SENTINEL_NODE ? undefined : this.findCell(node);
      // The body forwards to the active cell once the rows have rendered.
      (cell ?? (this.virtualizer as HTMLElement)).focus({ preventScroll: true });
    })();
  }

  protected get editing() {
    // @ts-expect-error - protected member access
    return this.host.stateController.editing as
      | {
          activeCell: { data: T; columnKey: Keys<T>; rowIndex: number } | null;
          enabled: boolean;
          isEditable(column: ColumnConfiguration<T>): boolean;
          editCell(rowIndex: number, columnKey: Keys<T>): Promise<boolean>;
          editRecord(data: T, columnKey: Keys<T>): Promise<boolean>;
        }
      | undefined;
  }

  /**
   * Enter / F2 on the active cell opens its editor (the keyboard path into
   * edit mode). On a detail panel they move focus to the first control in it
   * (Tab reaches the same control, and Shift+Tab from it comes back to the
   * panel). Returns `true` when the event was consumed.
   */
  protected handleEditKey(event: KeyboardEvent): boolean {
    if (event.key !== 'Enter' && event.key !== 'F2') return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const node = this._active;
    if (node === SENTINEL_NODE) return false;
    if (node.detail) return this.#enterDetail(event, node);
    if (this.isPresentedRow(node)) return false;
    const editing = this.editing;
    if (!editing?.enabled) return false;
    const column = this.host.getColumn(node.column);
    if (!column || !editing.isEditable(column)) return false;
    event.preventDefault();
    if (node.band) {
      // By record: a pinned row's band-local index names no body row.
      const data = this.recordAt(node);
      if (data) void editing.editRecord(data, node.column);
    } else {
      void editing.editCell(node.row, node.column);
    }
    return true;
  }

  /**
   * Focuses the first control inside the detail panel at `node`, if it has
   * one: the element Tab would reach first, found through open shadow roots
   * (a nested grid, a control inside a web component).
   */
  #enterDetail(event: KeyboardEvent, node: ActiveNode<T>): boolean {
    const panel = this.findCell(node);
    const target = panel ? firstTabbable(panel) : null;
    if (!target) return false;
    event.preventDefault();
    target.focus();
    return true;
  }

  protected get rowReorder() {
    // @ts-expect-error - protected member access
    return this.host.stateController.rowReorder as
      | {
          enabled: boolean;
          isGrabbing: boolean;
          grabbed: T | null;
          grab(rowIndex: number): boolean;
          moveGrabbed(direction: -1 | 1): number;
          drop(): void;
          cancelGrab(): void;
        }
      | undefined;
  }

  /**
   * Keyboard row reorder: Space grabs the active row, arrows move it, Space /
   * Enter drops, Escape cancels. Returns `true` when the event was consumed.
   * Only active when `rowReordering.enabled` (so it never shadows Space-to-select
   * on grids without reordering).
   */
  protected handleReorderKey(event: KeyboardEvent): boolean {
    const reorder = this.rowReorder;
    if (!reorder?.enabled) return false;

    if (reorder.isGrabbing) {
      switch (event.key) {
        case 'ArrowUp':
        case 'ArrowDown': {
          event.preventDefault();
          const row = reorder.grabbed;
          const next = reorder.moveGrabbed(event.key === 'ArrowDown' ? 1 : -1);
          if (next >= 0 && row) {
            this.active = Object.assign(this.nextNode, { row: next });
            this.scrollToRow(next);
            this.#followRecord(row);
          }
          return true;
        }
        case ' ':
        case 'Enter':
          event.preventDefault();
          reorder.drop();
          return true;
        case 'Escape': {
          event.preventDefault();
          const row = reorder.grabbed;
          reorder.cancelGrab();
          if (row) this.#followRecord(row);
          return true;
        }
        default:
          return false;
      }
    }

    // Pinned rows are not reorder sources (their grip is hidden too), and a
    // detail panel is not a row to grab: Space falls through to selection.
    const node = this._active;
    if (
      event.key === ' ' &&
      node.row >= 0 &&
      !node.band &&
      !node.detail &&
      !this.isPresentedRow(node)
    ) {
      event.preventDefault();
      return reorder.grab(node.row);
    }
    return false;
  }

  /**
   * After a keyboard grab moves `record` (or Escape puts it back), puts the
   * active row on the record's view index and real focus on its cell, once
   * the re-run pipeline has rendered. The move re-renders the rows, which
   * can drop focus or leave it on an element now showing another record.
   * Yields when the active cell changed in the meantime (a newer key).
   */
  #followRecord(record: T): void {
    const node = this._active;
    // @ts-expect-error - protected member access
    void (this.host.pipelineSettled() as Promise<void>).then(() => {
      if (this._active !== node || node === SENTINEL_NODE) return;
      const row = this.host.pageItems.indexOf(record);
      if (row < 0) return;
      if (row !== node.row) {
        this.active = { ...node, row };
        this.scrollToRow(row);
      }
      this.focusActiveCell();
    });
  }

  /**
   * Acts on a key pressed on the grid body or a cell. The active-cell moves
   * it makes are reported as `'keyboard'` (see {@link onActiveChange}).
   */
  public navigate(event: KeyboardEvent) {
    this.#writeAs('keyboard', () => this.#navigate(event));
  }

  #navigate(event: KeyboardEvent) {
    if (this.handleReorderKey(event)) return;
    if (this.handleExpandKey(event)) return;
    // Undo / redo: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+Y. Only fires when the
    // grid body (not an open editor) has focus, so a text editor's native undo
    // is never hijacked.
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        this.host.undo();
        return;
      }
      if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        this.host.redo();
        return;
      }
      // Ctrl/Cmd+Home / Ctrl/Cmd+End jump to the grid corners (ARIA grid pattern).
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        if (!this.navigable) return;
        if (event.key === 'Home') {
          this.ctrlHome();
        } else {
          this.ctrlEnd();
        }
        // The target row is often outside the rendered window, so the cell is
        // revealed (horizontally too) once the virtualizer has rendered it.
        this.focusActiveCell(true);
        return;
      }
    }
    if (this.handleEditKey(event)) return;
    if (RELATIVE_KEYS.has(event.key)) {
      event.preventDefault();
      if (!this.navigable) return;
      // Entering the body with the keyboard (Tab lands on the scroll
      // container, no cell active yet): an arrow, Home or Page Up activates
      // the first cell (of the first top-pinned row when there is one)
      // instead of moving past it. End and Page Down still move, starting
      // from that first cell.
      if (this._active === SENTINEL_NODE) {
        // Through the setter: the render it requests moves the tab stop
        // from the body to the cell.
        this.active = this.nodeAt(0, this.firstColumn);
        if (event.key !== 'End' && event.key !== 'PageDown') {
          this.scrollToNode(this.active);
          this.focusActiveCell(true);
          return;
        }
      }
    }
    if (this.handlers.has(event.key)) {
      event.preventDefault();
      this.handlers.get(event.key)!.call(this);
      // Real focus follows the active cell so AT tracks the movement.
      this.focusActiveCell();
    }
  }
}
