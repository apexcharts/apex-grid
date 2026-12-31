import type { ReactiveController } from 'lit';
import {
  carriedSet,
  type HeldRecords,
  sameRows,
  unheld,
  withoutPending,
} from '../internal/held-records.js';
import type { GridHost, SelectionMode } from '../internal/types.js';
import type { StateController } from './state.js';

/**
 * The default selection configuration used when the grid has none set.
 */
export const DEFAULT_SELECTION_CONFIG = Object.freeze({
  enabled: false,
  mode: 'multiple' as SelectionMode,
  showCheckboxColumn: false,
});

/**
 * Reactive controller backing row selection.
 *
 * @remarks
 * Selection state is reference-based — the controller holds a `Set` of row
 * data references so the selection survives sort / filter / pagination as
 * long as those operations preserve identities (the default in-place
 * pipeline does). Replacing {@link ApexGrid.data} carries the selection onto
 * the new records (see {@link resetForDataChange}): the rows still present
 * stay, with `rowId` a row that left moves to the new record with its id,
 * and the rest leave the selection. With `rowId`, every mutation takes a
 * copy kept from an earlier fetch as the row it stands for (see
 * {@link HeldRecords.resolve}).
 *
 * Only selectable data records are selected (see {@link isSelectable}): rows
 * a feature module synthesizes into the view (group headers, a grand-total
 * row; see {@link StateController.isDataRow}) and rows the
 * `selection.isRowSelectable` predicate rejects are skipped by every
 * mutation and ignored by {@link allSelected}.
 *
 * Mutations go through the cancellable `rowSelecting` event and emit a
 * follow-up `rowSelected` event, mirroring the pattern used by editing.
 */
export class SelectionController<T extends object> implements ReactiveController {
  /** Set of currently selected row data references. */
  public selected: Set<T> = new Set();

  /**
   * Anchor row for Shift+click range selection. Set whenever a single row
   * is toggled / picked so a follow-up Shift+click knows where to start.
   */
  public anchor: T | null = null;

  /** The selection config and data the selection was last checked against. */
  #seen: [unknown, unknown] = [undefined, undefined];

  /** Rows a data replace took out of the selection, not yet reported. */
  #dropped: T[] = [];

  /** The data array {@link #dropped} was carried onto. */
  #droppedFrom: unknown;

  /** Whether the grid held any record when the selection was last carried. */
  #hadData = false;

  /** The data array the selection was last carried onto. */
  #carried: unknown;

  /**
   * The last `selectedRows` assignment that took, and the data, config and
   * selection it took against (see {@link replaceSelection}). `rows` is a
   * copy of the array as assigned, so a change made to it in place since is
   * seen.
   */
  #lastReplace: {
    rows: ReadonlyArray<T>;
    data: unknown;
    config: unknown;
    selected: Set<T>;
  } | null = null;

  /** How many times the set was replaced, to tell a change made by a listener. */
  #changes = 0;

  constructor(protected host: GridHost<T>) {
    this.host.addController(this);
  }

  public hostConnected() {}

  /**
   * Carries the selection and its anchor onto a new `data` array (see
   * {@link HeldRecords.matchSet}, and `match`, {@link HeldRecords.match},
   * for the anchor: a row still held stays, and with `rowId` a row that
   * left moves to the record with its id), so the
   * selection never holds a record the grid no longer shows. Runs before the
   * render, so the new rows paint with their ticks; the rows that did not
   * carry are reported by {@link hostUpdated}, each once. A selection that
   * only moved onto fresh copies of its records is no change and stays
   * silent. An empty
   * selection reads no record: a Shift anchor left from it is matched when a
   * range starts from it (see {@link rangeToggle}).
   *
   * A row can only leave records that held it: while the grid holds no
   * record, before this change and after it ({@link HeldRecords.holdsAny}:
   * no data yet, or only a row model's loading placeholders), the selection
   * and its anchor stay as they are, so rows named in advance (a saved value
   * assigned before the first fetch, even before the grid's first update)
   * wait for the records and are matched against them like any other.
   */
  public resetForDataChange(match: (rows: T[]) => Array<T | undefined>): void {
    this.#carried = this.host.data;
    if (this.#lastReplace?.data !== this.host.data) this.#lastReplace = null;
    const hadData = this.#hadData;
    this.#hadData = this.#held?.holdsAny() ?? this.host.data.length > 0;
    if (this.selected.size === 0 || (!hadData && !this.#hadData)) return;
    const anchor = this.anchor;
    // The usual data change keeps every selected object: one pass over the
    // records, tested against the selection itself, settles it without
    // copying the selection or reading an id, and when a row left the same
    // pass tells which (see HeldRecords.matchSet).
    const held = this.#held;
    let carried: { rows: T[]; matched: Array<T | undefined> } | null;
    if (held) {
      carried = held.matchSet(this.selected);
    } else {
      const rows = this.selectedRows();
      carried = { rows, matched: match(rows) };
    }
    if (!carried) {
      if (anchor && !this.selected.has(anchor)) this.anchor = match([anchor])[0] ?? null;
      return;
    }
    const { rows, matched } = carried;
    if (anchor) {
      const at = this.selected.has(anchor) ? rows.indexOf(anchor) : -1;
      this.anchor = (at === -1 ? match([anchor])[0] : matched[at]) ?? null;
    }
    const next = carriedSet(this.selected, rows, matched);
    if (!next) return;
    const pending = this.#dropped.length ? new Set(this.#dropped) : null;
    for (let i = 0; i < rows.length; i++) {
      if (matched[i] === undefined && !pending?.has(rows[i])) this.#dropped.push(rows[i]);
    }
    this.#droppedFrom = this.host.data;
    this.selected = next;
    this.#lastReplace = null;
    this.#changes++;
  }

  /**
   * Reports the rows a data replace dropped (see {@link resetForDataChange})
   * through `rowSelected` alone: they already left with their records, so
   * there is nothing for a `rowSelecting` listener to cancel. The live
   * region says how many rows stay selected, as for any other change. Then
   * drops selected rows the `isRowSelectable` predicate rejects once
   * `selection` or `data` is reassigned. Runs after the render, so the
   * `rowSelecting`/`rowSelected` listeners (and any grid property they
   * write) start a normal update. Without a predicate nothing is checked,
   * and a mode switch never trims the selection here.
   */
  public hostUpdated() {
    if (this.#dropped.length) {
      const removed = this.#dropped;
      this.#dropped = [];
      this.#announce(0, removed.length);
      this.host.emitEvent('rowSelected', {
        detail: { added: [], removed, selected: this.selectedRows() },
      });
    }
    const { selection, data } = this.host;
    if (selection === this.#seen[0] && data === this.#seen[1]) return;
    this.#seen = [selection, data];
    if (!this.enabled || !selection?.isRowSelectable) return;
    const keep = this.selectable(this.selectedRows());
    if (keep.length < this.selected.size) this.#commit(new Set(keep));
  }

  /**
   * Whether selection is enabled at the grid level.
   */
  public get enabled(): boolean {
    return Boolean(this.host.selection?.enabled);
  }

  /**
   * The resolved selection mode (`'multiple'` if unset).
   */
  public get mode(): SelectionMode {
    return this.host.selection?.mode ?? DEFAULT_SELECTION_CONFIG.mode;
  }

  /**
   * Whether to render the built-in checkbox column.
   */
  public get showCheckboxColumn(): boolean {
    return (
      this.enabled &&
      (this.host.selection?.showCheckboxColumn ?? DEFAULT_SELECTION_CONFIG.showCheckboxColumn)
    );
  }

  /**
   * Whether the given row is currently selected.
   */
  public isSelected(row: T): boolean {
    return this.selected.has(row);
  }

  /**
   * Whether `row` can be selected: a data record (see
   * {@link StateController.isDataRow}) that `selection.isRowSelectable`, when
   * set, accepts.
   */
  public isSelectable(row: T): boolean {
    return (
      (this.#state?.isDataRow(row) ?? true) && (this.host.selection?.isRowSelectable?.(row) ?? true)
    );
  }

  /**
   * The selectable rows of `rows` (see {@link isSelectable}), in order.
   * Returns `rows` itself when nothing filters them (the community grid
   * without a predicate).
   */
  public selectable(rows: ReadonlyArray<T>): ReadonlyArray<T> {
    return this.#accepted(this.#state?.dataRows(rows) ?? rows);
  }

  /** The rows `selection.isRowSelectable` accepts; `rows` itself when unset. */
  #accepted(rows: ReadonlyArray<T>): ReadonlyArray<T> {
    const accept = this.host.selection?.isRowSelectable;
    return accept ? rows.filter((row) => accept(row)) : rows;
  }

  /**
   * Returns the currently selected rows in insertion order.
   */
  public selectedRows(): T[] {
    return Array.from(this.selected);
  }

  /**
   * Whether every selectable record the current view covers is selected,
   * including the leaves of collapsed groups (see
   * {@link StateController.viewRecords}). `false` when the view covers none.
   * Used by the header checkbox to render its "all" state.
   */
  public allSelected(): boolean {
    const records = this.#records();
    if (records.length === 0) return false;
    for (const row of records) {
      if (!this.selected.has(row)) return false;
    }
    return true;
  }

  /**
   * Whether some — but not all — rows in the current view are selected.
   * Used to render the header checkbox in its indeterminate state. `false`
   * while the view covers no record (no data yet, an empty answer, or a
   * filter that hides every row) or the grid holds none yet, as rows named
   * in advance wait for the records rather than stand for rows on screen.
   */
  public someSelected(): boolean {
    if (this.selected.size === 0 || !this.#holdsRecords()) return false;
    const records = this.#records();
    for (const row of records) if (!this.selected.has(row)) return true;
    return false;
  }

  /**
   * Toggles selection of `row`. In `'single'` mode this either selects the
   * row (replacing any previous selection) or deselects it if it was the
   * only selected row.
   */
  public async toggleRow(target: T): Promise<boolean> {
    const row = this.#resolveRow(target);
    if (!this.#togglable(row)) return false;
    const next = new Set(this.selected);
    if (next.has(row)) {
      next.delete(row);
    } else {
      if (this.mode === 'single') next.clear();
      next.add(row);
    }
    this.anchor = next.has(row) ? row : null;
    return this.#commit(next);
  }

  /**
   * Adds `row` to the selection. In `'single'` mode the existing selection
   * is cleared first.
   */
  public async selectRow(target: T): Promise<boolean> {
    if (!this.enabled) return false;
    const row = this.#resolveRow(target);
    if (!this.isSelectable(row)) return false;
    const next = new Set(this.mode === 'single' ? [] : this.selected);
    next.add(row);
    this.anchor = row;
    return this.#commit(next);
  }

  /**
   * Removes `row` from the selection.
   */
  public async deselectRow(target: T): Promise<boolean> {
    if (!this.enabled) return false;
    const row = this.#resolveRow(target);
    if (!this.selected.has(row)) return true;
    const next = new Set(this.selected);
    next.delete(row);
    return this.#commit(next);
  }

  /**
   * Adds `row` to the selection without affecting other selected rows
   * (`'multiple'` mode only). In `'single'` mode this behaves like
   * {@link selectRow}.
   */
  public async additiveToggle(target: T): Promise<boolean> {
    const row = this.#resolveRow(target);
    if (!this.#togglable(row)) return false;
    if (this.mode === 'single') return this.toggleRow(row);
    const next = new Set(this.selected);
    if (next.has(row)) {
      next.delete(row);
    } else {
      next.add(row);
    }
    this.anchor = next.has(row) ? row : this.anchor;
    return this.#commit(next);
  }

  /**
   * Selects every row between {@link anchor} and `row` (inclusive) in the
   * current page view. No-op in `'single'` mode or when no anchor is set —
   * in those cases the call falls back to a plain {@link selectRow}.
   */
  public async rangeToggle(target: T): Promise<boolean> {
    if (!this.enabled) return false;
    const row = this.#resolveRow(target);
    if (!this.isSelectable(row)) return false;
    if (this.mode === 'single' || !this.anchor) {
      return this.selectRow(row);
    }
    // An anchor kept across a data change while nothing was selected may
    // name a record that was since replaced by a copy.
    this.anchor = this.#resolveRow(this.anchor);
    const pageItems = this.host.pageItems as ReadonlyArray<T>;
    const startIdx = pageItems.indexOf(this.anchor);
    const endIdx = pageItems.indexOf(row);
    if (startIdx === -1 || endIdx === -1) {
      return this.selectRow(row);
    }
    const [lo, hi] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
    const next = new Set(this.selected);
    for (let i = lo; i <= hi; i++) {
      if (this.isSelectable(pageItems[i])) next.add(pageItems[i]);
    }
    return this.#commit(next);
  }

  /**
   * Selects every selectable record the current view
   * ({@link ApexGrid.dataView}) covers, including the leaves of collapsed
   * groups. No-op in `'single'` mode, and while the view covers no record
   * or the grid holds none yet, so it cannot clear rows named in advance
   * that wait for the records, or rows a filter hides.
   */
  public async selectAll(): Promise<boolean> {
    if (!this.enabled || this.mode === 'single' || !this.#holdsRecords()) return false;
    const records = this.#records();
    if (records.length === 0) return false;
    // Every row here is a record the view shows, so none is a stale copy.
    return this.#commit(new Set(records), true);
  }

  /**
   * Clears the selection.
   */
  public async clear(): Promise<boolean> {
    if (this.selected.size === 0) return true;
    return this.#commit(new Set());
  }

  /**
   * Replaces the current selection with `rows`. Used by the public
   * {@link ApexGrid.selectedRows} setter so callers can drive selection
   * programmatically. Single-mode keeps at most one row.
   *
   * @remarks
   * A framework that controls `selectedRows` assigns the same array on every
   * render. When nothing changed since the same rows last took (the data,
   * the selection config and the selection itself), the assignment is no
   * change and reads no id. The rows are compared with a copy kept from
   * that assignment, one identity check per row, so an array changed in
   * place (a push, a splice, emptied) and assigned again still applies.
   * `rowId` is left out of that check: a framework passes a new function on
   * every render, and with the selection already on the records it names, a
   * new resolver could only name them again. With an `isRowSelectable`
   * predicate every assignment is checked, since the predicate may have come
   * to answer differently. A row a data replace dropped (or, with `rowId`,
   * an older copy with its id) assigned again before {@link hostUpdated}
   * reports it stays out unless a `data` array assigned since holds it, as
   * in {@link ExpansionController.replaceExpansion}.
   */
  public async replaceSelection(assigned: ReadonlyArray<T>): Promise<boolean> {
    if (!this.enabled) return false;
    const config = this.host.selection;
    const last = this.#lastReplace;
    if (
      last?.data === this.host.data &&
      last.config === config &&
      last.selected === this.selected &&
      sameRows(last.rows, assigned)
    ) {
      return true;
    }
    // Copied before the commit, as a listener may change the array in place.
    const given = assigned.slice();
    const resolved = this.#resolve(assigned);
    // Every row a held record by identity: none is a copy to drop.
    const held = resolved === assigned && (this.#held?.provenHeld(assigned) ?? false);
    const records = this.selectable(this.#unreported(resolved));
    const next = new Set(this.mode === 'single' ? records.slice(0, 1) : records);
    const changes = this.#changes;
    const took = this.#commit(next, held);
    // A listener that changed the selection again from inside this call
    // leaves a selection this array did not produce.
    this.#lastReplace =
      took && this.#changes - changes <= 1 && !config?.isRowSelectable
        ? { rows: given, data: this.host.data, config, selected: this.selected }
        : null;
    return took;
  }

  /** The owning state controller; absent only while the grid is constructing. */
  get #state(): StateController<T> | undefined {
    return (this.host as unknown as { stateController?: StateController<T> }).stateController;
  }

  /** The records the grid holds; absent only while the grid is constructing. */
  get #held(): HeldRecords<T> | undefined {
    return (this.host as unknown as { heldRecords?: HeldRecords<T> }).heldRecords;
  }

  /** Whether the grid holds any record yet (see {@link HeldRecords.holdsAny}). */
  #holdsRecords(): boolean {
    return this.#held?.holdsAny() ?? this.host.data.length > 0;
  }

  /**
   * Resolved `rows` without the rows a data replace dropped that are not
   * reported yet (see {@link withoutPending}). Once `data` was replaced
   * again, only the ones it does not hold stay out (see {@link unheld}).
   */
  #unreported(rows: ReadonlyArray<T>): ReadonlyArray<T> {
    const held = this.#held;
    const pending = unheld(this.#dropped, this.#droppedFrom, this.host.data, held);
    return withoutPending(rows, pending, this.host.rowId, this.selected, (list) =>
      held ? held.match(list) : []
    );
  }

  /**
   * `rows` with each copy kept from an earlier fetch swapped, with `rowId`,
   * for the row it stands for (see {@link HeldRecords.resolve}): a selected
   * row with its id first, else the record the grid holds with it. So a
   * stale reference (a saved array, a framework's controlled `selectedRows`)
   * names the rows on screen and selecting it again is no change. A `data`
   * array assigned since the last carry first moves the selection, and the
   * anchor with it, onto the new records (see {@link HeldRecords.resolveFor});
   * a selected row with no record stays until that carry drops it and
   * {@link hostUpdated} reports it once.
   */
  #resolve(rows: ReadonlyArray<T>): ReadonlyArray<T> {
    const held = this.#held;
    if (!held || !this.host.rowId) return rows;
    const stale = this.host.data !== this.#carried;
    if (stale) {
      this.#carried = this.host.data;
      this.#lastReplace = null;
    }
    return held.resolveFor(rows, this.selected, stale, (next, moved) => {
      this.selected = next;
      this.#changes++;
      const anchor = this.anchor && moved.get(this.anchor);
      if (anchor) this.anchor = anchor;
    });
  }

  /** `row` resolved as in {@link #resolve}. */
  #resolveRow(row: T): T {
    return this.#resolve([row])[0];
  }

  /**
   * Whether a toggle may act on `row`: a selected row can always be
   * deselected, even one the predicate has since come to reject (a row
   * pinned or edited in place), so it never gets stuck selected.
   */
  #togglable(row: T): boolean {
    return this.enabled && (this.selected.has(row) || this.isSelectable(row));
  }

  /** The selectable records the current view covers, collapsed group leaves included. */
  #records(): ReadonlyArray<T> {
    const view = this.host.dataView as ReadonlyArray<T>;
    return this.#accepted(this.#state?.viewRecords(view) ?? view);
  }

  /**
   * Announces the selection after a change of `added` and `removed` rows:
   * the one row just selected, how many rows stay selected, or that none do.
   */
  #announce(added: number, removed: number): void {
    const total = this.selected.size;
    if (total === 0) {
      this.host.announce(this.host.localize('announce.selectionCleared'));
    } else if (added === 1 && removed === 0 && total === 1) {
      this.host.announce(this.host.localize('announce.rowSelected'));
    } else {
      this.host.announce(this.host.localize('announce.rowsSelected', { count: total }));
    }
  }

  /**
   * Applies `candidate` through `rowSelecting` and `rowSelected`, and returns
   * whether it took. Runs synchronously, so a caller can read the outcome.
   * A copy from an earlier fetch listed next to the record it copies (one
   * selected while the record was not held) gives way to the record; that
   * check needs a row being added, and is skipped for `shown`, a set of
   * records the grid holds (the records the view shows, or rows
   * {@link HeldRecords.provenHeld} found held).
   */
  #commit(candidate: Set<T>, shown = false): boolean {
    let next = candidate;
    if (!shown) {
      for (const row of candidate) {
        if (this.selected.has(row)) continue;
        next = this.#held?.dedupe(candidate) ?? candidate;
        break;
      }
    }
    const added: T[] = [];
    const removed: T[] = [];
    for (const row of next) {
      if (!this.selected.has(row)) added.push(row);
    }
    for (const row of this.selected) {
      if (!next.has(row)) removed.push(row);
    }
    if (added.length === 0 && removed.length === 0) return true;

    const proceed = this.host.emitEvent('rowSelecting', {
      detail: {
        added,
        removed,
        current: Array.from(this.selected),
        next: Array.from(next),
      },
      cancelable: true,
    });
    if (!proceed) return false;

    this.selected = next;
    this.#lastReplace = null;
    this.#changes++;
    this.host.requestUpdate();
    this.#announce(added.length, removed.length);

    this.host.emitEvent('rowSelected', {
      detail: { added, removed, selected: Array.from(this.selected) },
    });
    return true;
  }
}
