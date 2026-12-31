import type { ReactiveController } from 'lit';
import { carriedSet, type HeldRecords, sameRows } from '../internal/held-records.js';
import type { GridHost } from '../internal/types.js';

/**
 * The default expansion configuration used when the grid has none set.
 *
 * @remarks
 * `detailTemplate` defaults to `null` here; the controller will refuse to
 * toggle rows when the configuration is missing or no template is provided.
 */
export const DEFAULT_EXPANSION_CONFIG = Object.freeze({
  enabled: false,
  showToggleColumn: true,
});

/**
 * Returns `rows` without the entries that are no longer in `data`, for an
 * expansion set that follows a data refresh. The survivors are counted first,
 * so the usual refresh (nothing left) allocates nothing and returns `rows`
 * itself. A row listed twice in `data` counts twice, which can keep one stale
 * entry until a later refresh.
 */
export function retainPresent<T>(rows: Set<T>, data: ReadonlyArray<T>): Set<T> {
  if (rows.size === 0) return rows;
  let present = 0;
  for (const row of data) if (rows.has(row)) present++;
  if (present === rows.size) return rows;
  const next = new Set<T>();
  for (const row of data) if (rows.has(row)) next.add(row);
  return next;
}

/**
 * Reactive controller backing row expansion (master-detail).
 *
 * @remarks
 * Expansion state is reference-based: the controller holds a `Set` of row
 * data references so the expansion set survives sort / filter / pagination as
 * long as those operations preserve row identity (the default in-place
 * pipeline does). Replacing {@link ApexGrid.data} carries the expanded rows
 * onto the new records (the rows still present, and with `rowId` the new
 * record with the id of a row that left) and drops the rest, without
 * events. With `rowId`, every mutation takes a copy kept from an earlier
 * fetch as the row it stands for (see {@link HeldRecords.resolve}).
 *
 * Mutations go through the cancellable `rowExpanding` event and emit a
 * follow-up `rowExpanded` event, mirroring the pattern used by selection
 * and editing.
 */
export class ExpansionController<T extends object> implements ReactiveController {
  /** Set of currently expanded row data references. */
  public expanded: Set<T> = new Set();

  /** The data array the expansion set was last carried onto. */
  #carried: unknown;

  /**
   * The last `expandedRows` assignment that took, and the data, config and
   * expansion set it took against (see {@link replaceExpansion}). `rows` is
   * a copy of the array as assigned.
   */
  #lastReplace: {
    rows: ReadonlyArray<T>;
    data: unknown;
    config: unknown;
    expanded: Set<T>;
  } | null = null;

  /** How many times the set was replaced, to tell a change made by a listener. */
  #changes = 0;

  constructor(protected host: GridHost<T>) {
    this.host.addController(this);
  }

  public hostConnected() {}

  /**
   * Forgets the last `expandedRows` assignment once the expansion config was
   * replaced: it can no longer match (see {@link replaceExpansion}), and the
   * old config's `detailTemplate` may hold what it rendered, such as the
   * detail grids of a replaced master-detail setup.
   */
  public hostUpdate() {
    if (this.#lastReplace && this.#lastReplace.config !== this.host.expansion) {
      this.#lastReplace = null;
    }
  }

  /**
   * Carries the expansion set onto a new `data` array through `carry` (see
   * {@link HeldRecords.carry}), so a refresh that hands back copies of the
   * records keeps their detail panels open when `rowId` is set. The set is
   * kept as is when every expanded row is still held, which one pass over
   * the records settles without copying the set or reading an id; when a
   * row left, the same pass tells which (see {@link HeldRecords.matchSet}).
   */
  public resetForDataChange(carry: (rows: T[]) => T[]): void {
    this.#carried = this.host.data;
    if (this.#lastReplace?.data !== this.host.data) this.#lastReplace = null;
    if (this.expanded.size === 0) return;
    const held = this.#held;
    let next: Set<T> | null;
    if (held) {
      const carried = held.matchSet(this.expanded);
      next = carried && carriedSet(this.expanded, carried.rows, carried.matched);
    } else {
      const rows = this.expandedRows();
      const kept = carry(rows);
      const same = kept.length === rows.length && kept.every((row, i) => row === rows[i]);
      next = same ? null : new Set(kept);
    }
    if (!next) return;
    this.expanded = next;
    this.#lastReplace = null;
    this.#changes++;
  }

  /** Whether expansion is enabled at the grid level. */
  public get enabled(): boolean {
    return Boolean(this.host.expansion?.enabled);
  }

  /** Whether the built-in chevron toggle column should be rendered. */
  public get showToggleColumn(): boolean {
    return (
      this.enabled &&
      (this.host.expansion?.showToggleColumn ?? DEFAULT_EXPANSION_CONFIG.showToggleColumn)
    );
  }

  /** Whether `row` is currently expanded. */
  public isExpanded(row: T): boolean {
    return this.expanded.has(row);
  }

  /**
   * Whether `row` is permitted to expand. Combines the grid-wide `enabled`
   * flag, the presence of a `detailTemplate`, and the optional per-row
   * `isExpandable` predicate.
   */
  public canExpand(row: T): boolean {
    if (!this.enabled) return false;
    if (typeof this.host.expansion?.detailTemplate !== 'function') return false;
    const predicate = this.host.expansion?.isExpandable;
    return predicate ? Boolean(predicate(row)) : true;
  }

  /** Snapshot of currently expanded rows in insertion order. */
  public expandedRows(): T[] {
    return Array.from(this.expanded);
  }

  /** Toggles the expansion of `row`. */
  public async toggleRow(target: T): Promise<boolean> {
    const row = this.#resolveRow(target);
    if (!this.canExpand(row) && !this.expanded.has(row)) return false;
    const next = new Set(this.expanded);
    if (next.has(row)) next.delete(row);
    else next.add(row);
    return this.#commit(next);
  }

  /** Expands `row`. No-op when the row is already expanded or not expandable. */
  public async expandRow(target: T): Promise<boolean> {
    const row = this.#resolveRow(target);
    if (this.expanded.has(row)) return true;
    if (!this.canExpand(row)) return false;
    const next = new Set(this.expanded);
    next.add(row);
    return this.#commit(next);
  }

  /** Collapses `row`. No-op when the row is not expanded. */
  public async collapseRow(target: T): Promise<boolean> {
    const row = this.#resolveRow(target);
    if (!this.expanded.has(row)) return true;
    const next = new Set(this.expanded);
    next.delete(row);
    return this.#commit(next);
  }

  /**
   * Expands every expandable row in {@link ApexGrid.dataView}. Skips rows
   * the optional `isExpandable` predicate rejects.
   */
  public async expandAll(): Promise<boolean> {
    if (!this.enabled || typeof this.host.expansion?.detailTemplate !== 'function') return false;
    const predicate = this.host.expansion?.isExpandable;
    const next = new Set(this.expanded);
    for (const row of this.host.dataView as ReadonlyArray<T>) {
      if (!predicate || predicate(row)) next.add(row);
    }
    return this.#commit(next);
  }

  /** Collapses every currently expanded row. */
  public async collapseAll(): Promise<boolean> {
    if (this.expanded.size === 0) return true;
    return this.#commit(new Set());
  }

  /**
   * Replaces the expansion set with `rows`. Used by the public
   * {@link ApexGrid.expandedRows} setter for programmatic control.
   *
   * @remarks
   * As for `selectedRows`, assigning the same rows again while the data,
   * the expansion config and the expansion set are unchanged since they
   * last took is no change and reads no id, and an array changed in place
   * and assigned again still applies (see
   * {@link SelectionController.replaceSelection}); with an `isExpandable`
   * predicate every assignment is checked.
   */
  public async replaceExpansion(given: ReadonlyArray<T>): Promise<boolean> {
    if (!this.enabled) return false;
    const config = this.host.expansion;
    const last = this.#lastReplace;
    if (
      last?.data === this.host.data &&
      last.config === config &&
      last.expanded === this.expanded &&
      sameRows(last.rows, given)
    ) {
      return true;
    }
    // Copied before the commit, as a listener may change the array in place.
    const copy = given.slice();
    const rows = this.#resolve(given);
    // Every row a held record by identity: none is a copy to drop.
    const held = rows === given && (this.#held?.provenHeld(given) ?? false);
    const predicate = config?.isExpandable;
    const next = new Set(predicate ? rows.filter((row) => predicate(row)) : rows);
    const changes = this.#changes;
    const took = this.#commit(next, held);
    // A listener that changed the expansion again from inside this call
    // leaves a set this array did not produce.
    this.#lastReplace =
      took && this.#changes - changes <= 1 && !predicate
        ? { rows: copy, data: this.host.data, config, expanded: this.expanded }
        : null;
    return took;
  }

  /** The records the grid holds; absent only while the grid is constructing. */
  get #held(): HeldRecords<T> | undefined {
    return (this.host as unknown as { heldRecords?: HeldRecords<T> }).heldRecords;
  }

  /**
   * `rows` with each copy kept from an earlier fetch swapped, with `rowId`,
   * for the row it stands for (see {@link HeldRecords.resolve}): an expanded
   * row with its id first, else the record the grid holds with it. So a
   * stale reference (a framework's controlled `expandedRows`) names the rows
   * on screen and expanding it again is no change. As in the selection, a
   * `data` array assigned since the last carry first moves the expansion
   * set onto the new records (see {@link HeldRecords.resolveFor}).
   */
  #resolve(rows: ReadonlyArray<T>): ReadonlyArray<T> {
    const held = this.#held;
    if (!held || !this.host.rowId) return rows;
    const stale = this.host.data !== this.#carried;
    if (stale) {
      this.#carried = this.host.data;
      this.#lastReplace = null;
    }
    return held.resolveFor(rows, this.expanded, stale, (next) => {
      this.expanded = next;
      this.#changes++;
    });
  }

  /** `row` resolved as in {@link #resolve}. */
  #resolveRow(row: T): T {
    return this.#resolve([row])[0];
  }

  #announce(added: number, removed: number, size: number) {
    if (added === 1 && removed === 0) {
      this.host.announce(this.host.localize('announce.rowExpanded'));
    } else if (added === 0 && removed === 1) {
      this.host.announce(this.host.localize('announce.rowCollapsed'));
    } else if (added > 0 && removed === 0) {
      // Only a pure expansion has a count to report; a swap that also
      // collapses rows would be misread as "N rows expanded".
      this.host.announce(this.host.localize('announce.rowsExpanded', { count: added }));
    } else if (removed > 0 && size === 0) {
      this.host.announce(this.host.localize('announce.allRowsCollapsed'));
    }
  }

  /**
   * Applies `candidate` through `rowExpanding` and `rowExpanded`, and returns
   * whether it took. Runs synchronously, so a caller can read the outcome.
   * A copy from an earlier fetch listed next to the record it copies gives
   * way to the record, as in the selection; that check needs a row being
   * added, and is skipped for `held`, rows {@link HeldRecords.provenHeld}
   * found held.
   */
  #commit(candidate: Set<T>, held = false): boolean {
    let next = candidate;
    if (!held) {
      for (const row of candidate) {
        if (this.expanded.has(row)) continue;
        next = this.#held?.dedupe(candidate) ?? candidate;
        break;
      }
    }
    const added: T[] = [];
    const removed: T[] = [];
    for (const row of next) {
      if (!this.expanded.has(row)) added.push(row);
    }
    for (const row of this.expanded) {
      if (!next.has(row)) removed.push(row);
    }
    if (added.length === 0 && removed.length === 0) return true;

    const proceed = this.host.emitEvent('rowExpanding', {
      detail: {
        added,
        removed,
        current: Array.from(this.expanded),
        next: Array.from(next),
      },
      cancelable: true,
    });
    if (!proceed) return false;

    this.expanded = next;
    this.#lastReplace = null;
    this.#changes++;
    this.host.requestUpdate();

    // A row expanded before the grid first renders is its starting state, not
    // a change anyone made, so it is not announced.
    if (this.host.hasUpdated) this.#announce(added.length, removed.length, next.size);

    this.host.emitEvent('rowExpanded', {
      detail: { added, removed, expanded: Array.from(this.expanded) },
    });
    return true;
  }
}
