import type { ReactiveController } from 'lit';
import { PIPELINE } from '../internal/constants.js';
import { type KeyedFlipEntry, playKeyedFlip, settleRowsForFlip } from '../internal/flip.js';
import { isTouchPointer, TouchHold, TouchPanBlocker } from '../internal/touch-hold.js';
import type { GridHost } from '../internal/types.js';
import type { SortExpression } from '../operations/sort/types.js';
import SortDataOperation from '../operations/sort.js';

/** Where a moved row lands relative to its target. */
export type RowDropPosition = 'before' | 'after';

/** Pixels the pointer must travel before a row drag engages. */
const DRAG_THRESHOLD_PX = 4;

/** A single cell snapshot used to paint the floating row ghost. */
export interface RowGhostCell {
  /** The cell's rendered text at grab time. */
  text: string;
  /** The cell's rendered width (px), so the ghost matches the column layout. */
  width: number;
  /** The cell's computed `text-align`, so numbers stay right-aligned in the ghost. */
  align: string;
}

/** Everything the row hands the controller to seed the floating ghost. */
export interface RowGhostInit {
  /** The source row's bounding rect at grab time. */
  rect: DOMRect;
  /** Pointer position at grab time (to keep the grab point under the cursor). */
  clientX: number;
  clientY: number;
  /** Per-cell snapshot of the row's visible content. */
  cells: RowGhostCell[];
}

/**
 * Snapshots a row element for the floating ghost: its bounding rect and each
 * cell's rendered text, width and alignment. A cell renders into its own
 * shadow root, so the text is read from there.
 */
export function captureRowGhost(
  row: Element,
  cells: ReadonlyArray<Element>,
  clientX: number,
  clientY: number
): RowGhostInit {
  const rect = row.getBoundingClientRect();
  const snapshot = cells.map((cell) => ({
    text: ((cell.shadowRoot ?? cell).textContent ?? '').replace(/\s+/g, ' ').trim(),
    width: cell.getBoundingClientRect().width,
    align: getComputedStyle(cell).textAlign,
  }));
  return { rect, clientX, clientY, cells: snapshot };
}

/**
 * Live state for the floating "ghost" row that trails the cursor during a
 * pointer drag. Mirrors {@link ReorderController}'s column ghost: the source
 * row stays in the grid (and live-swaps), the ghost is a purely visual proxy.
 */
export interface RowGhostState {
  /** Ghost position (viewport-relative top-left, in CSS pixels). */
  x: number;
  y: number;
  /** Ghost size, fixed at the source row's initial bounding rect. */
  width: number;
  height: number;
  /** Cursor offset within the ghost so the grab point stays under the cursor. */
  pointerOffsetX: number;
  pointerOffsetY: number;
  /** Snapshot of the row's visible cells. */
  cells: ReadonlyArray<RowGhostCell>;
}

/** A pressed row, armed for a pointer drag that has not necessarily engaged. */
interface PendingRowDrag<T> {
  data: T;
  getGhost: () => RowGhostInit | null;
  startX: number;
  startY: number;
  pointerId: number;
  /** A touch press in whole-row mode, waiting for its long press. */
  hold: TouchHold | null;
}

/**
 * Reactive controller backing row drag-reorder and a manual row order.
 *
 * @remarks
 * Row order is normally derived (filter → sort). This controller adds a
 * **manual order**: an explicit sequence of row references applied as a
 * pipeline step after sort. A manual order and a sort are mutually exclusive:
 * applying a sort clears the manual order, and a move clears the sort. The
 * order spans every row, hidden by a filter or not, so a move made under a
 * filter leaves the hidden rows in place. State is reference-based, so it
 * survives the in-place pipeline, and it is carried onto a new `data` array
 * (by `rowId` when set, else by identity).
 *
 * Reordering happens through {@link moveRow} (pointer live-swap during a drag,
 * the keyboard grab/move flow, or the public API). Each move goes through the
 * cancellable `rowMoving` event and emits a follow-up `rowMoved`, then animates
 * with a Y-axis FLIP. Pinned rows (F4) are never the drag source and reorder
 * only within the unpinned body set.
 *
 * Persistence: by default the order lives in this controller and the app
 * persists via `rowMoved`. With `rowReordering.applyToData` the move also
 * splices {@link ApexGrid.data} in place (and clears the manual order, since the
 * data array then carries the order).
 */
export class RowReorderController<T extends object> implements ReactiveController {
  /** Manual order of row references, or `null` for the natural (sorted) order. */
  #order: T[] | null = null;

  /**
   * What a keyboard grab may change, captured when it starts, for
   * Escape-to-cancel: the manual order, the data order (with `applyToData`),
   * the sort and the grabbed row's view index.
   */
  #preGrab: {
    order: T[] | null;
    data: T[] | null;
    sort: SortExpression<T>[];
    index: number;
  } | null = null;

  /** The row currently being pointer-dragged, or `null`. */
  public dragging: T | null = null;

  /**
   * Live floating-ghost state during a pointer drag, or `null`. Surfaced to the
   * grid, which renders the ghost at the top of its shadow tree (outside the
   * virtualizer) so `position: fixed` tracks the viewport cleanly.
   */
  public ghost: RowGhostState | null = null;

  /** The row currently grabbed for keyboard reorder, or `null`. */
  public grabbed: T | null = null;

  /** Re-entrancy guard so a slow swap can't trigger a second mid-drag. */
  #swapping = false;

  /**
   * In-flight pointer-drag gesture. The move/up listeners live on the **grid
   * host** (a stable element), not the row, so a live-swap that recycles the
   * source row's DOM can't tear the drag down mid-gesture.
   */
  #pending: PendingRowDrag<T> | null = null;

  constructor(protected host: GridHost<T>) {
    this.#panBlocker = new TouchPanBlocker(this.#hostElement, () => this.#pending?.hold);
    this.host.addController(this);
  }

  /** The grid host as a DOM event target (it is always an `HTMLElement`). */
  get #hostElement(): HTMLElement {
    return this.host as unknown as HTMLElement;
  }

  public hostConnected() {
    this.#listenTouchPan();
  }

  /** Whole-row mode may be switched on or off by any update. */
  public hostUpdated() {
    this.#listenTouchPan();
  }

  /** A grid detached mid-drag ends the gesture, so no frozen ghost stays behind. */
  public hostDisconnected() {
    this.#endPointer();
  }

  /** Holds the touch moves of an armed whole-row press (see {@link #listenTouchPan}). */
  readonly #panBlocker: TouchPanBlocker;

  /**
   * In whole-row mode every row is a drag surface, and a finger swipe on it
   * must still scroll, so a touch drag starts after a long press and then
   * cancels the touch moves. Only a grid in whole-row mode carries the
   * blocker (the grip of handle mode claims its gestures with
   * `touch-action: none`).
   */
  #listenTouchPan() {
    this.#panBlocker.listen(this.enabled && !this.handleMode);
  }

  /** Whether row reordering is enabled at the grid level. */
  public get enabled(): boolean {
    return Boolean(this.host.rowReordering?.enabled);
  }

  /**
   * Whether a pointer drag must start from the dedicated grip handle (the
   * default), rather than from anywhere on the row. Driven by
   * `rowReordering.handle` (defaults to `true`).
   */
  public get handleMode(): boolean {
    return this.enabled && this.host.rowReordering?.handle !== false;
  }

  /**
   * Whether the leading grip-handle column is rendered. Only in handle mode, and
   * only while reordering is enabled.
   */
  public get showHandleColumn(): boolean {
    return this.handleMode;
  }

  /** Whether moves also splice {@link ApexGrid.data} in place. */
  public get applyToData(): boolean {
    return Boolean(this.host.rowReordering?.applyToData);
  }

  /** Whether a manual order is currently active. */
  public get hasManualOrder(): boolean {
    return this.#order !== null;
  }

  /** Whether a row is currently grabbed for keyboard reorder. */
  public get isGrabbing(): boolean {
    return this.grabbed !== null;
  }

  /**
   * Pipeline step: reorders the (post-filter, post-sort) rows by the manual
   * order. Rows absent from the manual order (e.g. newly added) keep their
   * incoming relative order at the end. Identity pass-through when inactive.
   */
  public apply(rows: T[]): T[] {
    if (!this.#order) return rows;
    const rank = new Map<T, number>();
    this.#order.forEach((row, i) => {
      rank.set(row, i);
    });
    return [...rows].sort((a, b) => {
      const ra = rank.has(a) ? (rank.get(a) as number) : Number.POSITIVE_INFINITY;
      const rb = rank.has(b) ? (rank.get(b) as number) : Number.POSITIVE_INFINITY;
      return ra - rb;
    });
  }

  /**
   * The current manual order as a copy of its row references, or `null` for the
   * derived order. Consumed by `ApexGrid.getState`.
   */
  public getManualOrder(): T[] | null {
    return this.#order ? [...this.#order] : null;
  }

  /**
   * Restores a manual order from a list of row references (state restore). Pass
   * `null` (or an empty list) to clear it. Silent: emits no `rowMoving` /
   * `rowMoved` and does not animate; re-runs the pipeline.
   */
  public restoreManualOrder(order: T[] | null): void {
    this.#order = order?.length ? [...order] : null;
    this.host.requestUpdate(PIPELINE);
  }

  /**
   * Clears the manual order (e.g. when a sort is applied). Re-runs the pipeline.
   */
  public clearManualOrder(announce = false): void {
    if (!this.#order) return;
    this.#order = null;
    this.host.requestUpdate(PIPELINE);
    if (announce) this.host.announce(this.host.localize('announce.manualOrderCleared'));
  }

  /**
   * Carries the manual order onto a new `data` array through `carry` (by
   * `rowId` when set, else the rows still present), clearing it when no row
   * survives. A grab or drag follows its row onto the new data, so an app
   * that re-sets `data` on `rowMoved` keeps the gesture; it ends only when
   * the row is gone.
   */
  public resetForDataChange(carry: (rows: T[]) => T[]): void {
    const pre = this.#preGrab;
    if (this.grabbed) {
      this.grabbed = carry([this.grabbed])[0] ?? null;
      if (!this.grabbed) this.#preGrab = null;
      else if (pre) {
        pre.order = pre.order && carry(pre.order);
        pre.data = pre.data && carry(pre.data);
      }
    }
    const pending = this.#pending;
    const held = pending?.data ?? this.dragging;
    if (held) {
      const row = carry([held])[0];
      if (!row) this.#endPointer();
      else {
        if (pending) pending.data = row;
        if (this.dragging) this.dragging = row;
      }
    }
    if (this.#order) this.restoreManualOrder(carry(this.#order));
  }

  /**
   * Moves the row at view index `from` relative to the row at view index `to`.
   * Indices are into {@link ApexGrid.pageItems}.
   *
   * @returns `true` when applied, `false` when disabled, out of range, a
   * no-op (the row would land where it is), or cancelled via `rowMoving`.
   */
  public moveRow(from: number, to: number, position: RowDropPosition = 'before'): boolean {
    const view = this.host.pageItems;
    const before = this.#captureRowRects();
    const ok = this.#commit(view[from] as T, view[to] as T, position);
    if (ok) void this.#flipAfterUpdate(before);
    return ok;
  }

  // --- pointer drag -------------------------------------------------------

  /**
   * Begins a pointer drag from `source`. When `ghost` is supplied (the pointer
   * path always does), seeds the floating ghost from the source row's rect and
   * the grab point so it stays anchored under the cursor.
   */
  public startDrag(source: T, ghost?: RowGhostInit): void {
    if (!this.enabled) return;
    this.dragging = source;
    this.ghost = ghost
      ? {
          x: ghost.rect.left,
          y: ghost.rect.top,
          width: ghost.rect.width,
          height: ghost.rect.height,
          pointerOffsetX: ghost.clientX - ghost.rect.left,
          pointerOffsetY: ghost.clientY - ghost.rect.top,
          cells: ghost.cells,
        }
      : null;
    this.host.requestUpdate();
  }

  /** Moves the floating ghost to track the cursor. No-op without an active ghost. */
  public moveGhost(clientX: number, clientY: number): void {
    if (!this.ghost) return;
    this.ghost = {
      ...this.ghost,
      x: clientX - this.ghost.pointerOffsetX,
      y: clientY - this.ghost.pointerOffsetY,
    };
    this.host.requestUpdate();
  }

  /**
   * Called on pointer-move during a drag: live-swaps the dragged row past the
   * body row currently under `clientY` once the cursor crosses its midpoint.
   */
  public dragOver(clientY: number): void {
    if (!this.dragging || this.#swapping) return;
    const target = this.#bodyRowAt(clientY);
    if (!target || target.data === this.dragging) return;

    const view = this.host.pageItems;
    const sourceIdx = view.indexOf(this.dragging);
    const targetIdx = view.indexOf(target.data);
    if (sourceIdx === -1 || targetIdx === -1) return;

    const rect = target.element.getBoundingClientRect();
    const midpoint = rect.top + rect.height / 2;
    let position: RowDropPosition;
    if (sourceIdx < targetIdx) {
      if (clientY < midpoint) return; // dragging down — wait for the midpoint
      position = 'after';
    } else {
      if (clientY > midpoint) return; // dragging up
      position = 'before';
    }
    void this.#dragSwap(target.data, position);
  }

  /** Ends the pointer drag. The order is already final (live-swapped). */
  public endDrag(): void {
    if (!this.dragging) return;
    this.dragging = null;
    this.ghost = null;
    this.host.requestUpdate();
  }

  /**
   * Arms a pointer drag from a row press. Called by the row on `pointerdown`
   * (from the grip in handle mode, or anywhere in whole-row mode). The move
   * listener is bound to the **grid host**, so the gesture is immune to the
   * source row's DOM being recycled by a live-swap; the up / cancel listeners
   * are bound to the document, so a release outside the grid ends it too, as
   * does a move with the primary button no longer held. The ghost is
   * snapshotted once, the instant the drag engages, from the row element that
   * renders `data` then; `getGhost` is the pressed row's own snapshot, used
   * when no rendered row shows `data`, and returns `null` once that row shows
   * another record.
   */
  public armPointerDrag(data: T, getGhost: () => RowGhostInit | null, event: PointerEvent): void {
    const pinned = this.host.pinnedRows;
    if (!this.enabled || pinned.top.includes(data) || pinned.bottom.includes(data)) return;
    // A second finger replaces the press, so the first one's hold must not arm.
    this.#pending?.hold?.cancel();
    const pending: PendingRowDrag<T> = {
      data,
      getGhost,
      startX: event.clientX,
      startY: event.clientY,
      pointerId: event.pointerId,
      hold: null,
    };
    // A finger on a whole row may be starting a scroll: it drags only after a
    // long press. The grip of handle mode drags at once, as with a mouse.
    if (!this.handleMode && isTouchPointer(event)) {
      pending.hold = new TouchHold(event, () => this.#engage(pending));
    }
    this.#pending = pending;
    const host = this.#hostElement;
    host.addEventListener('pointermove', this.#onHostPointerMove);
    host.ownerDocument.addEventListener('pointerup', this.#onPointerUp, true);
    host.ownerDocument.addEventListener('pointercancel', this.#onPointerUp, true);
  }

  #onHostPointerMove = (event: PointerEvent): void => {
    const pending = this.#pending;
    if (!pending || event.pointerId !== pending.pointerId) return;
    // The release was missed (e.g. outside the window): a hover is not a drag.
    if (!(event.buttons & 1)) {
      this.#endPointer();
      return;
    }
    const phase = pending.hold?.move(event);
    // A finger that moves before the long press arms is panning: the browser
    // scrolls the grid, and the press is no drag. Armed, the drag is engaged.
    if (phase === 'pan') this.#endPointer();
    if (phase === 'pan' || phase === 'wait') return;
    if (!this.dragging) {
      const dx = event.clientX - pending.startX;
      const dy = event.clientY - pending.startY;
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      this.#engage(pending);
    }
    this.moveGhost(event.clientX, event.clientY);
    this.dragOver(event.clientY);
  };

  /**
   * Engages the drag: past the mouse threshold, or when a touch long press
   * arms (the ghost then lifts under the resting finger).
   */
  #engage(pending: PendingRowDrag<T>): void {
    // Capture on the stable host so moves keep arriving even when the cursor
    // leaves the grid, and so the source row reflowing can't drop the pointer.
    try {
      this.#hostElement.setPointerCapture(pending.pointerId);
    } catch {
      /* a synthetic pointer id may not be capturable; hit-testing still works */
    }
    this.startDrag(pending.data, this.#ghostAtEngage(pending) ?? undefined);
  }

  /**
   * The ghost snapshot for an engaging drag, taken from the row element that
   * renders the pressed record now. A re-bind between the press and the
   * engage (a sort, a data change) can leave another record in the pressed
   * element, so the element is found by record, not kept from the press.
   */
  #ghostAtEngage(pending: {
    data: T;
    getGhost: () => RowGhostInit | null;
    startX: number;
    startY: number;
  }): RowGhostInit | null {
    const row = this.host.rows.find((candidate) => candidate.data === pending.data);
    if (!row) return pending.getGhost();
    const cells = row.cells as unknown as Element[];
    return captureRowGhost(row as unknown as Element, cells, pending.startX, pending.startY);
  }

  #onPointerUp = (event: PointerEvent): void => {
    const pending = this.#pending;
    if (event.pointerId !== pending?.pointerId) return;
    this.#endPointer();
    // A still long press is no drag: the context menu it held back opens now.
    if (event.type === 'pointerup') pending.hold?.release();
  };

  /** Tears down an armed or engaged pointer gesture. */
  #endPointer(): void {
    const pending = this.#pending;
    if (pending) {
      pending.hold?.cancel();
      const host = this.#hostElement;
      host.removeEventListener('pointermove', this.#onHostPointerMove);
      host.ownerDocument.removeEventListener('pointerup', this.#onPointerUp, true);
      host.ownerDocument.removeEventListener('pointercancel', this.#onPointerUp, true);
      try {
        if (host.hasPointerCapture(pending.pointerId)) {
          host.releasePointerCapture(pending.pointerId);
        }
      } catch {
        /* capture was never taken or already released */
      }
      this.#pending = null;
    }
    this.endDrag();
  }

  async #dragSwap(target: T, position: RowDropPosition): Promise<void> {
    if (this.#swapping) return;
    this.#swapping = true;
    try {
      const before = this.#captureRowRects();
      if (this.#commit(this.dragging as T, target, position)) {
        await settleRowsForFlip(this.host);
        this.#playRowFlip(before);
      }
    } finally {
      this.#swapping = false;
    }
  }

  // --- keyboard grab ------------------------------------------------------

  /** Grabs the row at view index `rowIndex` for keyboard reorder. */
  public grab(rowIndex: number): boolean {
    if (!this.enabled) return false;
    const row = this.host.pageItems[rowIndex] as T | undefined;
    if (!row) return false;
    this.grabbed = row;
    this.#preGrab = {
      order: this.#order,
      data: this.applyToData ? [...this.host.data] : null,
      sort: this.host.sortExpressions,
      index: rowIndex,
    };
    this.host.requestUpdate();
    this.host.announce(this.host.localize('announce.rowGrabbed'));
    return true;
  }

  /**
   * Moves the grabbed row one position in `direction`. Returns the grabbed
   * row's new view index, or `-1` when it can't move (no grab / at the edge).
   */
  public moveGrabbed(direction: -1 | 1): number {
    if (!this.grabbed) return -1;
    const view = this.host.pageItems;
    const current = view.indexOf(this.grabbed);
    const target = current + direction;
    if (current === -1 || target < 0 || target >= view.length) return -1;
    const before = this.#captureRowRects();
    const ok = this.#commit(this.grabbed, view[target] as T, direction > 0 ? 'after' : 'before', {
      silent: true,
    });
    if (!ok) return -1;
    void this.#flipAfterUpdate(before);
    this.host.announce(this.host.localize('announce.rowMovedTo', { position: target + 1 }));
    return target;
  }

  /** Drops the grabbed row, keeping its moves. */
  public drop(): void {
    if (!this.grabbed) return;
    this.grabbed = null;
    this.#preGrab = null;
    this.host.requestUpdate();
    this.host.announce(this.host.localize('announce.rowDropped'));
  }

  /**
   * Cancels the grab, reverting the order, the data order (with
   * `applyToData`) and the sort to what they were when the row was grabbed.
   * Emits `rowMoved` for the way back when the row had moved, so an app
   * persisting each step sees the revert too.
   */
  public cancelGrab(): void {
    const row = this.grabbed;
    const pre = this.#preGrab;
    if (!row || !pre) return;
    const from = this.host.pageItems.indexOf(row);
    this.grabbed = this.#preGrab = null;
    this.#order = pre.order;
    if (pre.data) this.#spliceData(pre.data);
    if (pre.sort.length) this.host.sortExpressions = pre.sort;
    this.host.requestUpdate(PIPELINE);
    this.host.announce(this.host.localize('announce.reorderCancelled'));
    const to = pre.index;
    if (from !== to) {
      const position: RowDropPosition = from > to ? 'before' : 'after';
      this.host.emitEvent('rowMoved', { detail: { from, to, position, toIndex: to, data: row } });
    }
  }

  // --- internals ----------------------------------------------------------

  /**
   * The order every row is in, hidden by a filter or not: the manual order,
   * else `data` under the active sort, with rows it lacks following in data
   * order. The rows the view shows are laid into their own slots in view order,
   * so the move applies to exactly what the user sees and hidden rows stay put.
   */
  #fullOrder(): T[] {
    const data = this.host.data;
    const sort = this.host.sortExpressions;
    let base: T[];
    if (this.#order) {
      const rest = new Set(data);
      base = this.#order.filter((row) => rest.delete(row));
      base.push(...rest);
    } else if (sort.length && !this.host.dataPipelineConfiguration?.sort) {
      const state = new Map(sort.map((expr) => [expr.key, expr] as const));
      base = new SortDataOperation<T>().apply([...data], state);
    } else {
      base = [...data];
    }
    const listed = new Set(base);
    const shown = this.host.dataView.filter((row) => listed.has(row));
    const inView = new Set(shown);
    let k = 0;
    return base.map((row) => (inView.has(row) ? shown[k++] : row));
  }

  /**
   * The core order mutation: validates, emits `rowMoving` (cancellable),
   * updates the manual order (or splices data when `applyToData`), clears any
   * sort (a move establishes a manual order, which a sort would undo), re-runs
   * the pipeline, and emits `rowMoved`. Does not animate.
   */
  #commit(
    source: T | undefined,
    target: T | undefined,
    position: RowDropPosition,
    options: { silent?: boolean } = {}
  ): boolean {
    if (!this.enabled || !source || !target || source === target) return false;
    const view = this.host.pageItems;
    const from = view.indexOf(source);
    const to = view.indexOf(target);
    // Where the row lands in the view; a move that leaves it in place is no move.
    const toIndex = position === 'after' ? (from < to ? to : to + 1) : from < to ? to - 1 : to;
    if (from === -1 || to === -1 || toIndex === from) return false;

    // A row outside the order (a tree child, a module's row) cannot move.
    const next = this.#fullOrder();
    const at = next.indexOf(source);
    if (at === -1 || !next.includes(target)) return false;
    next.splice(at, 1);
    next.splice(next.indexOf(target) + (position === 'after' ? 1 : 0), 0, source);
    // Rows outside the order (group rows) can make a view move a no-op too.
    if (next.indexOf(source) === at) return false;

    const detail = { from, to, position, toIndex, data: source };
    if (!this.host.emitEvent('rowMoving', { detail, cancelable: true })) return false;

    if (this.host.sortExpressions.length) this.host.sortExpressions = [];

    if (this.applyToData) {
      this.#spliceData(next);
      this.#order = null; // the data array now carries the order
    } else {
      this.#order = next;
    }

    this.host.requestUpdate(PIPELINE);
    if (!options.silent) this.host.announce(this.host.localize('announce.rowMoved'));
    this.host.emitEvent('rowMoved', { detail });
    return true;
  }

  /** Reorders {@link ApexGrid.data} in place to match `order`. */
  #spliceData(order: ReadonlyArray<T>): void {
    const rank = new Map<T, number>();
    order.forEach((row, i) => {
      rank.set(row, i);
    });
    (this.host.data as T[]).sort((a, b) => {
      const ra = rank.has(a) ? (rank.get(a) as number) : Number.POSITIVE_INFINITY;
      const rb = rank.has(b) ? (rank.get(b) as number) : Number.POSITIVE_INFINITY;
      return ra - rb;
    });
  }

  /** The rendered body row (non-pinned) whose box contains `clientY`. */
  #bodyRowAt(clientY: number): { data: T; element: HTMLElement } | null {
    const pinned = this.host.pinnedRows;
    for (const row of this.host.rows) {
      if (pinned.top.includes(row.data) || pinned.bottom.includes(row.data)) continue;
      const element = row as unknown as HTMLElement;
      const rect = element.getBoundingClientRect();
      if (clientY >= rect.top && clientY < rect.bottom) return { data: row.data, element };
    }
    return null;
  }

  #captureRowRects(): KeyedFlipEntry<T>[] {
    const entries: KeyedFlipEntry<T>[] = [];
    for (const row of this.host.rows) {
      const el = row as unknown as HTMLElement;
      entries.push({ key: row.data, rect: el.getBoundingClientRect() });
    }
    return entries;
  }

  async #flipAfterUpdate(before: ReadonlyArray<KeyedFlipEntry<T>>): Promise<void> {
    await settleRowsForFlip(this.host);
    this.#playRowFlip(before);
  }

  #playRowFlip(before: ReadonlyArray<KeyedFlipEntry<T>>): void {
    const byData = new Map<T, HTMLElement>();
    for (const row of this.host.rows) {
      byData.set(row.data, row as unknown as HTMLElement);
    }
    playKeyedFlip(before, (data) => byData.get(data) ?? null, 'y');
  }
}
