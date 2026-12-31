import { readRowId } from 'apex-grid/internal';

/** A grid's `rowId` resolver: `null` or `undefined` for a row with no id. */
type RowId<T> = (row: T) => string | number | null | undefined;

/** The rows a server row model keeps, as the grid reads them. */
export interface KeptRecords<T> extends Iterable<T> {
  /** How many rows are kept. */
  readonly size: number;
}

/**
 * The rows a server row model keeps for the selection and the expanded rows
 * across a reset (a sort, a filter or a refresh), until a loaded block brings
 * each one back.
 *
 * @remarks
 * A reset empties the block cache, so for a moment the grid holds no loaded
 * record and the selection and the expansion would carry onto nothing. The
 * model yields these rows to the records the grid holds for those two alone
 * (see `selectionRecords`), so a reset by itself never drops a selected or
 * expanded row; undo, the pins and the manual order never see them. Each row
 * is released by the first loaded block that has it, as the same object or,
 * with `rowId`, as a row with its id: from then on the normal carry keeps the
 * object, or moves the selection and the expansion onto the reloaded copy. A
 * row the block cache holds is never kept, so the grid sees each record
 * once. Without `rowId` a copy cannot be matched, and its row stays kept
 * until the model stops.
 */
export class KeptRows<T extends object> implements KeptRecords<T> {
  #rows = new Set<T>();
  /** The kept rows by id under {@link #indexedFor}, built at the first block that needs it. */
  #byId: Map<string | number, T[]> | null = null;
  #indexedFor: RowId<T> | undefined;

  /** How many rows are kept. */
  public get size(): number {
    return this.#rows.size;
  }

  /** Keeps `rows` (the selected and expanded rows at a reset) in place of any kept before. */
  public keep(rows: Iterable<T>): void {
    this.#rows = new Set(rows);
    this.#byId = null;
  }

  /**
   * Releases each kept row that `rows`, a block just loaded, brings back: the
   * same object, or with `rowId` a row with its id, one kept row per loaded
   * row as the carry matches them. Costs nothing while no row is kept, and
   * reads the ids of the block's rows only.
   */
  public loaded(rows: ReadonlyArray<T>, rowId: RowId<T> | undefined): void {
    if (this.#rows.size === 0) return;
    const fresh: T[] = [];
    for (const row of rows) if (!this.#rows.delete(row)) fresh.push(row);
    if (!rowId || fresh.length === 0 || this.#rows.size === 0) return;
    const byId = this.#index(rowId);
    for (const row of fresh) {
      const id = readRowId(rowId, row);
      const group = id === undefined ? undefined : byId.get(id);
      if (!group) continue;
      // Rows released by identity since the index was built are gone already.
      let kept = group.shift();
      while (kept !== undefined && !this.#rows.has(kept)) kept = group.shift();
      if (kept === undefined) continue;
      this.#rows.delete(kept);
      if (this.#rows.size === 0) return;
    }
  }

  /** Lets every kept row go (the model stopped). */
  public clear(): void {
    this.keep([]);
  }

  public [Symbol.iterator](): Iterator<T> {
    return this.#rows.values();
  }

  /** The kept rows by id, built once per keep and `rowId`. */
  #index(rowId: RowId<T>): Map<string | number, T[]> {
    if (this.#byId && this.#indexedFor === rowId) return this.#byId;
    const byId = new Map<string | number, T[]>();
    for (const row of this.#rows) {
      const id = readRowId(rowId, row);
      if (id === undefined) continue;
      const group = byId.get(id);
      if (group) group.push(row);
      else byId.set(id, [row]);
    }
    this.#byId = byId;
    this.#indexedFor = rowId;
    return byId;
  }
}

/** The grid surface a server row model reads the rows to keep from. */
export interface KeptRowsHost<T extends object> {
  /** The grid's `rowId`, to release a kept row when a copy with its id loads. */
  readonly rowId?: RowId<T>;
  readonly selectedRows?: ReadonlyArray<T>;
  readonly expandedRows?: ReadonlyArray<T>;
}

/**
 * The rows `host` selects or expands that the model holds, each once: rows
 * `kept` still keeps from an earlier reset, and rows of `held` (the model's
 * loaded rows), read only while some named row is in neither and in one pass
 * that stops once every named row is found. A placeholder, or a row the app
 * named that never came from the model, is left out, so it leaves the
 * selection at the reset as at any other data change.
 */
export function namedRows<T extends object>(
  host: KeptRowsHost<T>,
  kept: Iterable<T>,
  held: () => Iterable<T>
): Set<T> {
  const named = new Set<T>();
  for (const list of [host.selectedRows, host.expandedRows]) {
    for (const row of list ?? []) named.add(row);
  }
  const rows = new Set<T>();
  if (named.size === 0) return rows;
  for (const row of kept) if (named.has(row)) rows.add(row);
  if (rows.size === named.size) return rows;
  for (const row of held()) {
    if (!named.has(row)) continue;
    rows.add(row);
    if (rows.size === named.size) break;
  }
  return rows;
}
