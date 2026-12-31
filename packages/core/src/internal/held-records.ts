/** A grid's `rowId` resolver: `null` or `undefined` for a row with no id. */
type RowId<T> = (row: T) => string | number | null | undefined;

/**
 * The id `rowId` gives `row`, or `undefined` when there is no `rowId`, it
 * returns `null` or `undefined` (an unsaved draft), or it throws (a
 * placeholder or a group row that lacks the field it reads). A row without
 * an id matches by identity only, so two such rows never stand for each
 * other and a throwing `rowId` never aborts a data update.
 */
export function readRowId<T>(rowId: RowId<T> | undefined, row: T): string | number | undefined {
  if (!rowId) return undefined;
  try {
    return rowId(row) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether `a` and `b` list the same rows in the same order, by identity.
 * Reads no id, so a controlled value compared with the copy kept from its
 * last assignment costs one identity check per row.
 */
export function sameRows<T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The set `current` becomes once {@link HeldRecords.matchSet} matched its
 * `rows` to `matched`, in the same order, or `null` when every row matched
 * itself. When no row moved to another record, the set is copied and the
 * rows that left deleted from the copy, which costs far less than building
 * a set of the rows that stay.
 */
export function carriedSet<T>(
  current: ReadonlySet<T>,
  rows: ReadonlyArray<T>,
  matched: ReadonlyArray<T | undefined>
): Set<T> | null {
  let left = false;
  for (let i = 0; i < rows.length; i++) {
    const row = matched[i];
    if (row === undefined) {
      left = true;
    } else if (row !== rows[i]) {
      const next = new Set<T>();
      for (const each of matched) if (each !== undefined) next.add(each);
      return next;
    }
  }
  if (!left) return null;
  const next = new Set(current);
  for (let i = 0; i < rows.length; i++) if (matched[i] === undefined) next.delete(rows[i]);
  return next;
}

/**
 * `rows` without the rows of `pending`, the rows a data replace dropped from
 * a controller's set that it has not reported yet, and with `rowId` without
 * any other row with one of their ids that is neither in `current` nor a
 * record the grid holds: an older copy of a dropped row, which a controlled
 * value can still hold after a carry onto copies reported nothing, but not
 * a held record that shares an id with a dropped one. `match` (see
 * {@link HeldRecords.match}) tells the held ones, asked once for all such
 * rows. `rows` itself when none is left out. Call it on resolved rows, so a
 * copy that stands for a row of `current` or a held record is already that
 * row.
 */
export function withoutPending<T>(
  rows: ReadonlyArray<T>,
  pending: ReadonlyArray<T>,
  rowId?: RowId<T>,
  current?: ReadonlySet<T>,
  match?: (rows: ReadonlyArray<T>) => ReadonlyArray<T | undefined>
): ReadonlyArray<T> {
  if (pending.length === 0) return rows;
  const out = new Set(pending);
  const ids = new Set<string | number>();
  for (const row of pending) {
    const id = readRowId(rowId, row);
    if (id !== undefined) ids.add(id);
  }
  if (ids.size > 0) {
    const shared = rows.filter((row) => {
      if (out.has(row) || current?.has(row)) return false;
      const id = readRowId(rowId, row);
      return id !== undefined && ids.has(id);
    });
    const held = shared.length > 0 && match ? match(shared) : [];
    for (let i = 0; i < shared.length; i++) if (held[i] !== shared[i]) out.add(shared[i]);
  }
  return rows.some((row) => out.has(row)) ? rows.filter((row) => !out.has(row)) : rows;
}

/**
 * The rows of `pending`, rows a data replace onto `from` dropped and not yet
 * reported, that the grid does not hold now: all of them while `data` is
 * still `from`, else the ones the records of the `data` assigned since do
 * not bring back by identity or, with `rowId`, by id (see
 * {@link HeldRecords.match}). The old rows put back take theirs back; a
 * loading state's new empty array brings back none.
 */
export function unheld<T extends object>(
  pending: ReadonlyArray<T>,
  from: unknown,
  data: ReadonlyArray<T>,
  held: HeldRecords<T> | undefined
): ReadonlyArray<T> {
  if (pending.length === 0 || data === from) return pending;
  const back = held?.match(pending) ?? [];
  return pending.filter((_, i) => back[i] === undefined);
}

/**
 * How many rows {@link HeldRecords.matchSet} and {@link HeldRecords.resolve}
 * look up one by one in the data, rather than in one pass over the records
 * (for `resolve`, a merge with the records first, see `#metInOrder`).
 */
const FEW = 32;

/**
 * How many records outside a set the pass of {@link HeldRecords.matchSet}
 * keeps, so a row that left reads only their ids (a large selection with
 * one row edited) rather than every record's.
 */
const OTHERS = 1024;

/** The held records by id, built from one data array under one `rowId`. */
interface IdIndex<T> {
  rowId: RowId<T>;
  /** The first held record per id. */
  first: Map<string | number, T>;
  /** Later held records that share an id with an earlier one. */
  more: Map<string | number, T[]>;
  /** Held records without an id: they match by identity only. */
  idless: Set<T>;
}

/**
 * The records a grid holds (its data, plus any a row model keeps cached)
 * matched against the row references it keeps: the selection, the expanded
 * rows, the pins and the manual order.
 *
 * @remarks
 * A reference matches by identity first, so a row still held stays itself
 * even when another row shares its id or it has none. Only a row the grid
 * no longer holds is matched by `rowId`, to a held record with its id that
 * no other reference in the same call took. The id index is built on first
 * need and kept while the data array and `rowId` are unchanged, so repeated
 * lookups cost one map hit per row; carrying the selection or the expanded
 * rows onto new data reads only the ids of the rows that left and their
 * candidates (see {@link matchSet}), none when nothing left. {@link dedupe}
 * reads the index only when two rows in a set share an id. What is cached
 * for a data array is keyed weakly by it, so replacing the data lets the
 * old array go.
 */
export class HeldRecords<T extends object> {
  /** The id index, by the data array it was built from. */
  #index = new WeakMap<ReadonlyArray<T>, IdIndex<T>>();
  /** The rows {@link #inData} found, by data array. */
  #found = new WeakMap<ReadonlyArray<T>, Set<T>>();
  /** Each set {@link matchSet} last found held, and a copy of the data it checked. */
  #allHeld = new WeakMap<ReadonlySet<T>, ReadonlyArray<T>>();
  /** Each array whose last {@link resolve} found every row held (see {@link provenHeld}). */
  #proven = new WeakSet<ReadonlyArray<T>>();

  /**
   * @param records - the records the grid holds, read on demand.
   * @param data - the data array, the index's cache key.
   * @param rowId - the grid's current `rowId`.
   * @param alsoHeld - rows the grid presents outside its records that a
   * reference may still name (a tree's synthesized parents).
   * @param holds - whether the grid holds any record yet (see
   * {@link holdsAny}); by default, whether the data has a row.
   */
  constructor(
    private readonly records: () => Iterable<T>,
    private readonly data: () => ReadonlyArray<T>,
    private readonly rowId: () => RowId<T> | undefined,
    private readonly alsoHeld: (row: T) => boolean = () => false,
    private readonly holds: () => boolean = () => data().length > 0
  ) {}

  /**
   * Whether the grid holds any record a reference could be matched to (no
   * data yet, or only a row model's loading placeholders, is none). A data
   * change from holding none to holding none takes no row out.
   */
  public holdsAny(): boolean {
    return this.holds();
  }

  /**
   * `rows` matched onto the held records, aligned with `rows`: a row still
   * held is itself, and with `rowId` a row that left is the held record
   * with its id that no other row took; `undefined` where neither applies.
   */
  public match(rows: ReadonlyArray<T>): Array<T | undefined> {
    const rowId = this.rowId();
    const cached = rowId && this.#cached(rowId);
    if (rowId && cached) return this.#matchIndexed(rows, rowId, cached);
    // No index for this data yet: one pass finds the rows still held, and
    // the index is built only when some row left and may match by id.
    const found = this.#scan(rows);
    const out = rows.map((row) => (found.has(row) || this.alsoHeld(row) ? row : undefined));
    if (!rowId || !out.includes(undefined)) return out;
    return this.#matchById(rows, out, rowId, this.#indexFor(rowId));
  }

  /** The rows of `rows` that {@link match} carries, in order. */
  public carry(rows: ReadonlyArray<T>): T[] {
    return this.match(rows).filter((row): row is T => row !== undefined);
  }

  /**
   * A set a controller keeps (the selection, the expanded rows) matched onto
   * the held records after a data change, as {@link match} matches an
   * array: `null` when every row of the set is still held by identity (the
   * usual data change, which keeps every selected or expanded object),
   * else the set's rows in order and, aligned with them, what each matched.
   *
   * @remarks
   * One pass over the records tests each against `rows` itself, without
   * copying the set or reading an id, and stops once all are found (a few
   * rows are instead looked up in the data one by one, when the data is all
   * the grid holds). When some row left, the rows that pass found tell
   * which, so the records are not walked again, and with `rowId` only the
   * rows that left and the records outside the set (the only ones a row can
   * move to) read their id, in a walk that stops once each row that left
   * has its record. A set found held before is still held against a data
   * array with the same records in the same order as a copy taken when it
   * was found held (a framework that renders a copy of the array), which
   * comparing the two arrays settles without a pass. The copy is the
   * grid's own, so an app that changes its array in place and assigns a
   * copy of it still gets the pass. That relies on the controllers
   * replacing their set on every change rather than changing it in place,
   * and holds only while the data is all the grid holds: with records a row
   * model keeps outside the data, every change gets the pass. A record
   * listed twice in the data counts twice, so in
   * that one case a row that left can be missed until a later change, as
   * the pass before `rowId` carried rows accepted; the grid's
   * `historyRecords` yields each record once.
   */
  public matchSet(rows: ReadonlySet<T>): { rows: T[]; matched: Array<T | undefined> } | null {
    const rowId = this.rowId();
    const pass = this.#heldOf(rows, rowId !== undefined);
    if (pass === null) return null;
    const list = Array.from(rows);
    const matched = this.#align(list, pass.hits);
    let left = false;
    for (let i = 0; i < list.length; i++) {
      if (matched[i] !== undefined) continue;
      if (this.alsoHeld(list[i])) matched[i] = list[i];
      else left = true;
    }
    if (rowId && left) this.#matchLeft(list, matched, rowId, rows, pass.others);
    return { rows: list, matched };
  }

  /**
   * `rows` with each row the grid no longer holds swapped for the record it
   * stands for, so a copy kept from an earlier fetch names the record on
   * screen. A row of `current` (the selection or the expanded rows) stays
   * itself, and so does a held row. A copy takes the row of `current` with
   * its id when there is one (the record it was carried onto, or a row the
   * next carry will report), else the first held record with its id that no
   * other row took. Rows with no such record stay as given. `rows` itself
   * without `rowId` or when every row is in `current` or held.
   */
  public resolve(rows: ReadonlyArray<T>, current: ReadonlySet<T> = new Set()): ReadonlyArray<T> {
    this.#proven.delete(rows);
    const rowId = this.rowId();
    if (!rowId || rows.length === 0) return rows;
    // A controlled binding assigns the selection or the expanded rows back on
    // every render: rows all in `current` stay themselves and add none, so a
    // commit checks them for no copy and needs no proof.
    if (rows.length <= current.size && rows.every((row) => current.has(row))) return rows;
    // Many rows are most often listed in record order (the data itself, a
    // copy, a slice or a filter of it, a selection made over it): one merge
    // with the records proves those held, reading no id and building
    // nothing. The rows it met are held records, also those of `current`.
    const met = rows.length > FEW ? this.#metInOrder(rows) : 0;
    if (met === rows.length) {
      this.#proven.add(rows);
      return rows;
    }
    // Most calls name rows on screen (a click, a row read from the grid).
    // Without an index for this data yet, an identity search that reads no
    // id settles that, and the index is built only for a copy.
    if (!this.#cached(rowId)) {
      const held = this.#heldByIdentity(rows, current, met);
      if (held === 'proven') this.#proven.add(rows);
      if (held) return rows;
    }
    const index = this.#indexFor(rowId);
    let viaCurrent = false;
    const out = rows.map((row, i) => {
      if (i < met) return row;
      if (!current.has(row))
        return this.#holds(index, row, readRowId(rowId, row)) ? row : undefined;
      viaCurrent = true;
      return row;
    });
    if (!out.includes(undefined)) {
      if (!viaCurrent) this.#proven.add(rows);
      return rows;
    }
    const used = new Set<T>();
    for (const row of out) if (row !== undefined) used.add(row);
    // `current` by id, read only when some row is a copy.
    let currentById: Map<string | number, T[]> | null = null;
    const fromCurrent = (id: string | number): T | undefined => {
      if (!currentById) {
        currentById = new Map();
        for (const row of current) {
          const key = readRowId(rowId, row);
          if (key === undefined) continue;
          const group = currentById.get(key);
          if (group) group.push(row);
          else currentById.set(key, [row]);
        }
      }
      return currentById.get(id)?.find((row) => !used.has(row));
    };
    return rows.map((row, i) => {
      if (out[i] !== undefined) return row;
      const id = readRowId(rowId, row);
      if (id === undefined) return row;
      const first = index.first.get(id);
      const record =
        fromCurrent(id) ??
        (first !== undefined && !used.has(first)
          ? first
          : index.more.get(id)?.find((twin) => !used.has(twin)));
      if (record === undefined) return row;
      used.add(record);
      return record;
    });
  }

  /**
   * Whether the last {@link resolve} of `rows` found every row a held
   * record (or a row the grid presents outside its records), none of them
   * let through only for being in its `current`: then no row of `rows` is
   * a copy, so {@link dedupe} of those rows, or of any of them, can drop
   * none. Ask right after that call, before anything changes the data or
   * the array.
   */
  public provenHeld(rows: ReadonlyArray<T>): boolean {
    return this.#proven.has(rows);
  }

  /**
   * `rows` resolved as in {@link resolve}, for an entry point of a controller
   * that keeps `current` (the selection, the expanded rows) carried onto the
   * data. When `data` was assigned since that controller last carried
   * `current` (`stale`), the rows of `current` that left first move to the
   * records with their ids, ahead of the update that carries them: a
   * framework assigns `data` and a stale controlled value in one commit, and
   * against the old records a refresh would read as a change. A row with no
   * record stays until that carry drops it, so a stale value that still
   * names it is no change either. `adopt` gets the moved set, and each row
   * that moved with its record, before `rows` resolve against it. For a grid
   * with `rowId`: without one nothing moves, and the caller skips the call.
   */
  public resolveFor(
    rows: ReadonlyArray<T>,
    current: ReadonlySet<T>,
    stale: boolean,
    adopt: (next: Set<T>, moved: Map<T, T>) => void
  ): ReadonlyArray<T> {
    let against = current;
    const carried = stale ? this.matchSet(current) : null;
    if (carried) {
      const { rows: before, matched } = carried;
      const moved = new Map<T, T>();
      before.forEach((row, i) => {
        const record = matched[i];
        if (record !== undefined && record !== row) moved.set(row, record);
      });
      if (moved.size > 0) {
        const next = new Set(before.map((row) => moved.get(row) ?? row));
        adopt(next, moved);
        against = next;
      }
    }
    return this.resolve(rows, against);
  }

  /**
   * `rows` without each row the grid no longer holds whose id a held row in
   * `rows` shares: a copy from an earlier fetch next to the record it
   * copies. Held rows are all kept, even two that share an id, and so are
   * rows without an id. Reads each row's id once and the held records only
   * when two rows share an id. `rows` itself when nothing is dropped.
   */
  public dedupe(rows: Set<T>): Set<T> {
    const rowId = this.rowId();
    if (!rowId || rows.size < 2) return rows;
    const first = new Map<string | number, T>();
    let shared: Map<string | number, T[]> | null = null;
    for (const row of rows) {
      const id = readRowId(rowId, row);
      if (id === undefined) continue;
      const seen = first.get(id);
      if (seen === undefined) {
        first.set(id, row);
        continue;
      }
      shared ??= new Map();
      const group = shared.get(id);
      if (group) group.push(row);
      else shared.set(id, [seen, row]);
    }
    if (!shared) return rows;
    const index = this.#indexFor(rowId);
    let out: Set<T> | null = null;
    for (const [id, group] of shared) {
      const stale = group.filter((row) => !this.#holds(index, row, id));
      if (stale.length === 0 || stale.length === group.length) continue;
      out ??= new Set(rows);
      for (const row of stale) out.delete(row);
    }
    return out ?? rows;
  }

  /** The index for the current data under `rowId`, when one was built. */
  #cached(rowId: RowId<T>): IdIndex<T> | null {
    const index = this.#index.get(this.data());
    return index && index.rowId === rowId ? index : null;
  }

  /** The index for the current data under `rowId`, built when missing. */
  #indexFor(rowId: RowId<T>): IdIndex<T> {
    const cached = this.#cached(rowId);
    if (cached) return cached;
    const data = this.data();
    const first = new Map<string | number, T>();
    const more = new Map<string | number, T[]>();
    const idless = new Set<T>();
    for (const record of this.records()) {
      const id = readRowId(rowId, record);
      if (id === undefined) idless.add(record);
      else if (!first.has(id)) first.set(id, record);
      else if (first.get(id) !== record) {
        const twins = more.get(id);
        if (!twins) more.set(id, [record]);
        else if (!twins.includes(record)) twins.push(record);
      }
    }
    const index: IdIndex<T> = { rowId, first, more, idless };
    this.#index.set(data, index);
    return index;
  }

  /**
   * Whether `row` is in the data array, by identity: one native search of
   * the array that reads no id and builds nothing, and a row found is
   * remembered for that array, so asking again (a second click on it, the
   * anchor of a Shift range) costs one set hit. A row held only outside the
   * data (a record a row model keeps cached) reads as not found, and the id
   * index settles it.
   */
  #inData(row: T): boolean {
    const data = this.data();
    let found = this.#found.get(data);
    if (found?.has(row)) return true;
    if (data.indexOf(row) === -1) return false;
    if (!found) {
      found = new Set();
      this.#found.set(data, found);
    }
    found.add(row);
    return true;
  }

  /**
   * How many of `rows`, counted from the first, one merge with the records
   * meets in order: each of those is a held record. Reads no id and builds
   * nothing, one identity check per record, and stops once every row is
   * met. A row listed out of record order (or not held) stops the count
   * there, as the merge never steps back.
   */
  #metInOrder(rows: ReadonlyArray<T>): number {
    let next = 0;
    for (const record of this.records()) {
      if (record === rows[next] && ++next === rows.length) break;
    }
    return next;
  }

  /**
   * Whether every row of `rows` from `from` on (the rows before it are held
   * records, see {@link #metInOrder}) is in `current` or held, by identity,
   * read without an id (see {@link #allFound}). A row of `current` stays
   * itself, so for a few rows (a click on a selected row) it is not searched
   * for; among rows that make up a sizeable share of the data, it is
   * searched for as well, since finding it held is what lets {@link dedupe}
   * be skipped. `'proven'` when no row was let
   * through for being in `current` alone (see {@link provenHeld}), `'held'`
   * when some was, `false` when some row is neither.
   */
  #heldByIdentity(
    rows: ReadonlyArray<T>,
    current: ReadonlySet<T>,
    from: number
  ): 'proven' | 'held' | false {
    let loose: ReadonlyArray<T>;
    const kept: T[] = [];
    if (current.size === 0) {
      loose = from === 0 ? rows : rows.slice(from);
    } else {
      const outside: T[] = [];
      for (let i = from; i < rows.length; i++) {
        const row = rows[i];
        if (current.has(row)) kept.push(row);
        else outside.push(row);
      }
      loose = outside;
    }
    if (!this.#allFound(loose)) return false;
    if (kept.length === 0) return 'proven';
    // The walk that finds the rows of `current` held saves the commit's copy
    // check one id read per row, so it is worth it only for a sizeable share
    // of the data, not for a few rows listed with the selection.
    return rows.length > FEW && rows.length * 4 >= this.data().length && this.#allFound(kept)
      ? 'proven'
      : 'held';
  }

  /**
   * Whether every row of `rows` is a held record or a row the grid presents
   * outside its records, by identity: up to {@link FEW} rows (a click, the
   * anchor of a Shift range) are each searched for in the data, and more in
   * one pass over the records that crosses each off as it meets it and
   * stops once none is left, so many rows cost one walk rather than a
   * search per row. Only the rows the walk did not meet are asked whether
   * the grid presents them outside its records.
   */
  #allFound(rows: ReadonlyArray<T>): boolean {
    if (rows.length <= FEW) return rows.every((row) => this.alsoHeld(row) || this.#inData(row));
    // Built by the constructor, which fills a set faster than adding to it
    // row by row.
    const loose = new Set(rows);
    for (const record of this.records()) {
      if (loose.delete(record) && loose.size === 0) return true;
    }
    for (const row of loose) if (!this.alsoHeld(row)) return false;
    return true;
  }

  /**
   * The pass behind {@link matchSet}: `null` when every row of `rows` is a
   * held record, else the held records among `rows` (in record order, or in
   * the set's order when looked up one by one) and, when `keepOthers` and
   * the pass met at most {@link OTHERS} of them, the records outside `rows`:
   * the only records a row that left can move to.
   */
  #heldOf(rows: ReadonlySet<T>, keepOthers = false): { hits: T[]; others: T[] | null } | null {
    if (rows.size === 0) return null;
    const data = this.data();
    const records = this.records();
    // Only while the data is all the grid holds: rows a row model keeps
    // outside it can go (the model stopped) while the data looks the same.
    const plain = records === data;
    const before = plain ? this.#allHeld.get(rows) : undefined;
    if (before && sameRows(before, data)) return null;
    const hits: T[] = [];
    let others: T[] | null = null;
    if (plain && rows.size <= FEW) {
      // A few rows, and the data is all the grid holds: a native search of
      // the array per row beats testing every record against the set. The
      // hits come in the set's order, which is the order to align with.
      for (const row of rows) if (data.indexOf(row) !== -1) hits.push(row);
    } else {
      others = keepOthers ? [] : null;
      for (const record of records) {
        if (rows.has(record)) {
          if (hits.push(record) === rows.size) break;
        } else if (others && others.push(record) > OTHERS) {
          others = null;
        }
      }
    }
    if (hits.length < rows.size) return { hits, others };
    // A copy, not the data array itself: the app may still change its own
    // array in place and then assign a copy of it.
    if (plain) this.#allHeld.set(rows, data.slice());
    return null;
  }

  /**
   * `matched` with each row it leaves unmatched given, by `rowId`, the first
   * held record with the row's id that is outside `named` (a held row of the
   * set matches itself, so it is never free) and that no other row took, as
   * {@link #matchById} gives it. Reads the ids of the unmatched rows and of
   * the candidate records only: `others` when the pass kept them, else the
   * records outside `named`, in a walk that stops once every row has its
   * record. An index already built for this data answers without either.
   */
  #matchLeft(
    list: ReadonlyArray<T>,
    matched: Array<T | undefined>,
    rowId: RowId<T>,
    named: ReadonlySet<T>,
    others: ReadonlyArray<T> | null
  ): void {
    const cached = this.#cached(rowId);
    if (cached) {
      this.#matchById(list, matched, rowId, cached, named);
      return;
    }
    // The unmatched rows by id, in order: a record goes to the first row
    // with its id still waiting.
    const waiting = new Map<string | number, { rows: number[]; next: number; took?: Set<T> }>();
    let pending = 0;
    for (let i = 0; i < list.length; i++) {
      if (matched[i] !== undefined) continue;
      const id = readRowId(rowId, list[i]);
      if (id === undefined) continue;
      const entry = waiting.get(id);
      if (entry) entry.rows.push(i);
      else waiting.set(id, { rows: [i], next: 0 });
      pending++;
    }
    if (pending === 0) return;
    for (const record of others ?? this.records()) {
      if (named.has(record)) continue;
      const id = readRowId(rowId, record);
      const entry = id === undefined ? undefined : waiting.get(id);
      if (!entry || entry.next === entry.rows.length) continue;
      // A record listed twice goes to one row only.
      if (entry.rows.length > 1) {
        entry.took ??= new Set();
        if (entry.took.has(record)) continue;
        entry.took.add(record);
      }
      matched[entry.rows[entry.next++]] = record;
      if (--pending === 0) return;
    }
  }

  /**
   * `list` (the rows of a set) aligned with whether each is among `hits`
   * (the set's held records, in record order): the row, else `undefined`.
   * A set that lists its rows in record order (a selection made over
   * unsorted data) is settled by one merge of the two lists, with no
   * lookup; any other order by a set of the hits.
   */
  #align(list: ReadonlyArray<T>, hits: ReadonlyArray<T>): Array<T | undefined> {
    const out = new Array<T | undefined>(list.length);
    let next = 0;
    for (let i = 0; i < list.length; i++) {
      const row = list[i];
      if (next < hits.length && row === hits[next]) {
        out[i] = row;
        next++;
      } else {
        out[i] = undefined;
      }
    }
    // Every hit met in order: the hits are the rows marked, each once.
    if (next === hits.length) return out;
    const held = new Set(hits);
    return list.map((row) => (held.has(row) ? row : undefined));
  }

  /** The rows of `rows` among the held records, in one pass that stops once all are found. */
  #scan(rows: ReadonlyArray<T>): Set<T> {
    const found = new Set<T>();
    if (rows.length === 0) return found;
    const wanted = new Set(rows);
    for (const record of this.records()) {
      if (!wanted.has(record) || found.has(record)) continue;
      found.add(record);
      if (found.size === wanted.size) break;
    }
    return found;
  }

  /** Whether `row`, whose id is `id`, is held. */
  #holds(index: IdIndex<T>, row: T, id: string | number | undefined): boolean {
    if (id === undefined) return index.idless.has(row) || this.alsoHeld(row);
    return (
      index.first.get(id) === row ||
      (index.more.get(id)?.includes(row) ?? false) ||
      this.alsoHeld(row)
    );
  }

  #matchIndexed(rows: ReadonlyArray<T>, rowId: RowId<T>, index: IdIndex<T>): Array<T | undefined> {
    const out = rows.map((row) =>
      this.#holds(index, row, readRowId(rowId, row)) ? row : undefined
    );
    return out.includes(undefined) ? this.#matchById(rows, out, rowId, index) : out;
  }

  /**
   * `out` with each row it leaves unmatched given the first held record with
   * the row's id that no row matched yet, so two copies never collapse onto
   * one record and a copy never takes a record that is itself named. With
   * `named`, the set `rows` lists, a held record of it is the one matched to
   * itself, so the matched rows need no set of their own.
   */
  #matchById(
    rows: ReadonlyArray<T>,
    out: Array<T | undefined>,
    rowId: RowId<T>,
    index: IdIndex<T>,
    named?: ReadonlySet<T>
  ): Array<T | undefined> {
    const used = new Set<T>();
    if (!named) for (const row of out) if (row !== undefined) used.add(row);
    const taken = (record: T) => used.has(record) || (named?.has(record) ?? false);
    rows.forEach((row, i) => {
      if (out[i] !== undefined) return;
      const id = readRowId(rowId, row);
      if (id === undefined) return;
      const first = index.first.get(id);
      const record =
        first !== undefined && !taken(first)
          ? first
          : index.more.get(id)?.find((twin) => !taken(twin));
      if (record === undefined) return;
      out[i] = record;
      used.add(record);
    });
    return out;
  }
}
