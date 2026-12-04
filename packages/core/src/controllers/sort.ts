import type { ReactiveController } from 'lit';
import { PIPELINE } from '../internal/constants.js';
import { type KeyedFlipEntry, playKeyedFlip, settleRowsForFlip } from '../internal/flip.js';
import type {
  ColumnConfiguration,
  ColumnSortConfiguration,
  GridHost,
  Keys,
} from '../internal/types.js';
import { asArray } from '../internal/utils.js';
import type { SortExpression, SortingDirection, SortState } from '../operations/sort/types.js';

export class SortController<T extends object> implements ReactiveController {
  constructor(protected host: GridHost<T>) {
    this.host.addController(this);
  }

  public state: SortState<T> = new Map();

  get #isMultipleSort() {
    return this.host.sortConfiguration.multiple;
  }

  get #isTriStateSort() {
    return this.host.sortConfiguration.triState;
  }

  /**
   * Only the options the column config actually sets, so a header click keeps a
   * comparer or caseSensitive that came in through `grid.sort()` when the column
   * itself does not define one. The trade-off: a comparer later removed from
   * the column config stays on the stored expression until that column's sort
   * is cleared, because its origin is not tracked.
   */
  #resolveSortOptions(options?: boolean | ColumnSortConfiguration<T>) {
    const expr: Partial<SortExpression<T>> = {};
    if (options && typeof options === 'object') {
      if (options.caseSensitive !== undefined) expr.caseSensitive = options.caseSensitive;
      if (options.comparer !== undefined) expr.comparer = options.comparer as any;
    }
    return expr;
  }

  #createDefaultExpression(key: Keys<T>) {
    const options = this.host.getColumn(key)?.sort;

    return {
      key,
      direction: 'ascending',
      caseSensitive: false,
      comparer: undefined,
      ...this.#resolveSortOptions(options),
    } as SortExpression<T>;
  }

  #orderBy(dir?: SortingDirection): SortingDirection {
    return this.#isTriStateSort
      ? dir === 'ascending'
        ? 'descending'
        : dir === 'descending'
          ? 'none'
          : 'ascending'
      : dir === 'ascending'
        ? 'descending'
        : 'ascending';
  }

  #emitSortingEvent(detail: SortExpression<T>) {
    return this.host.emitEvent('sorting', { detail, cancelable: true });
  }

  #emitSortedEvent(detail: SortExpression<T>) {
    return this.host.emitEvent('sorted', { detail });
  }

  #setExpression(expression: SortExpression<T>) {
    expression.direction === 'none'
      ? this.reset(expression.key)
      : this.state.set(expression.key, { ...expression });
  }

  public sortFromHeaderClick(column: ColumnConfiguration<T>, additive = false) {
    return this.sortFromUI(column, { additive });
  }

  /**
   * The one path for a sort the user starts from the UI (header click, column
   * menu): fires the cancelable `sorting` event, replaces the sort unless the
   * gesture is additive in multi-sort mode, announces, then fires `sorted`.
   * Without a `direction` the column steps to its next direction.
   */
  public async sortFromUI(
    column: ColumnConfiguration<T>,
    { direction, additive = false }: { direction?: SortingDirection; additive?: boolean } = {}
  ) {
    const expression = this.prepareExpression(column, direction);

    if (!this.#emitSortingEvent(expression)) {
      return;
    }

    // A plain click sorts by this column alone, clearing any other sorted
    // columns. Only a Ctrl/Cmd+click while multi-sort is enabled keeps the
    // existing sort keys and appends this column as an additional, lower-
    // priority sort. Without this gate every plain click would accumulate a
    // key, so a second column added behind a unique primary column would not
    // change the visible order at all.
    if (!this.#isMultipleSort || !additive) {
      this.reset();
    }

    await this.#changeWithRowFlip(() => this._sort(expression));
    this.#announce(expression, column);
    this.#emitSortedEvent(expression);
  }

  /**
   * Runs `change`, a synchronous sort state change that requests the
   * pipeline, then animates the rendered rows from where they stood to their
   * new order. The one FLIP sequence for UI sorts and for the grid's
   * `sort()` and `clearSort()`. Resolves once the rows have settled and the
   * FLIP has started; motion is skipped under `prefers-reduced-motion` and
   * for rows that did not move (see `playKeyedFlip`).
   */
  async #changeWithRowFlip(change: () => void): Promise<void> {
    // Capture visible-row rects keyed by data identity BEFORE the pipeline
    // runs. After the new render the virtualizer will have repositioned
    // rows; we use those captured rects as the "First" of a FLIP and
    // animate each row from its old viewport position back to identity.
    const beforeRects = this.#captureRowRects();

    change();

    // The rows must show the sorted data before the "Last" rects are
    // measured, otherwise the captured-before and measured-after rects match
    // and the animation no-ops.
    await settleRowsForFlip(this.host);
    this.#playRowFlip(beforeRects);
  }

  /**
   * Whether the grid has rows on screen to animate from: connected and
   * showing a row. False before the first render (no row exists yet) and on
   * a disconnected grid (its rows keep their elements but are off screen), so
   * a sort there applies directly instead of capturing rects and waiting on a
   * render with nothing to animate from.
   */
  get #hasRenderedRows(): boolean {
    return this.host.isConnected && this.host.rows.length > 0;
  }

  /**
   * A programmatic sort change: applied synchronously, and with `animate` on
   * a rendered grid the rows glide to their new order as on a header click.
   * Unlike {@link sortFromUI} it fires no events and does not announce the
   * sort (clearing a manual row order is still announced, by `_sort`).
   */
  #changeProgrammatically(change: () => void, animate: boolean): void {
    if (animate && this.#hasRenderedRows) {
      void this.#changeWithRowFlip(change);
    } else {
      change();
    }
  }

  #announce(expression: SortExpression<T>, column: ColumnConfiguration<T>) {
    const label = column.headerText ?? String(column.key);
    const message =
      expression.direction === 'none'
        ? this.host.localize('announce.sortCleared', { label })
        : this.host.localize(
            expression.direction === 'ascending'
              ? 'announce.sortedAscending'
              : 'announce.sortedDescending',
            { label }
          );
    this.host.announce(message);
  }

  #captureRowRects(): KeyedFlipEntry<T>[] {
    const entries: KeyedFlipEntry<T>[] = [];
    for (const row of this.host.rows) {
      const el = row as unknown as HTMLElement;
      entries.push({ key: row.data, rect: el.getBoundingClientRect() });
    }
    return entries;
  }

  #playRowFlip(before: ReadonlyArray<KeyedFlipEntry<T>>) {
    // After sort, the same data may be rendered by a different `<apex-grid-row>`
    // DOM element (virtualizer recycles rows). Resolve by data identity.
    const rows = this.host.rows;
    const byData = new Map<T, HTMLElement>();
    for (const row of rows) {
      byData.set(row.data, row as unknown as HTMLElement);
    }
    playKeyedFlip(before, (data) => byData.get(data) ?? null, 'y');
  }

  /**
   * The expression a UI sort would apply. Always a fresh object: the stored
   * entry is only replaced once the `sorting` event is not cancelled.
   */
  public prepareExpression(
    { key, sort: options }: ColumnConfiguration<T>,
    direction?: SortingDirection
  ): SortExpression<T> {
    const expr = this.state.get(key);

    return {
      ...(expr ?? this.#createDefaultExpression(key)),
      direction: direction ?? this.#orderBy(expr?.direction),
      ...this.#resolveSortOptions(options),
    } as SortExpression<T>;
  }

  /**
   * Whether the UI offers sorting on `column`: it declares `sort` and no
   * manual row order is active (sorting and a manual order are mutually
   * exclusive). The one rule for every sort affordance, built in or a module's.
   */
  public isSortable(column: ColumnConfiguration<T>): boolean {
    return Boolean(column.sort) && !this.#rowReorder?.hasManualOrder;
  }

  public reset(key?: Keys<T>) {
    key ? this.state.delete(key) : this.state.clear();
  }

  get #rowReorder() {
    // @ts-expect-error - protected member access
    return this.host.stateController.rowReorder as
      | { hasManualOrder: boolean; clearManualOrder(announce?: boolean): void }
      | undefined;
  }

  protected _sort(expressions: SortExpression<T> | SortExpression<T>[]) {
    const exprs = asArray(expressions);
    // Applying a sort is mutually exclusive with a manual row order (F5):
    // a real sort (any non-`none` direction) clears it, with an announcement.
    const reorder = this.#rowReorder;
    if (reorder?.hasManualOrder && exprs.some((expr) => expr.direction !== 'none')) {
      reorder.clearManualOrder(true);
    }

    for (const expr of exprs) {
      this.#setExpression(expr);
    }

    this.host.requestUpdate(PIPELINE);
  }

  /**
   * Applies `expressions` on top of the current sort, synchronously, or with
   * `replace` in place of it. With `animate` (the grid's `sort()`), a rendered
   * grid's rows glide to their new order; without it (a restored or assigned
   * sort) they do not. A replacing sort clears and applies inside the one
   * change, so it captures the rows once and plays one FLIP. Fires no
   * `sorting` or `sorted` event either way.
   */
  public sort(
    expressions: SortExpression<T> | SortExpression<T>[],
    { animate = false, replace = false }: { animate?: boolean; replace?: boolean } = {}
  ) {
    // A replacing sort starts each column from its defaults, as after clear().
    const resolved = asArray(expressions).map(
      (expr) =>
        ({
          ...((replace ? undefined : this.state.get(expr.key)) ??
            this.#createDefaultExpression(expr.key)),
          ...expr,
        }) as SortExpression<T>
    );
    this.#changeProgrammatically(() => {
      if (replace) this.reset();
      this._sort(resolved);
    }, animate);
  }

  /**
   * Clears the sort of `key`, or the whole sort, and re-runs the pipeline.
   * With `animate` (the grid's `clearSort()`), a rendered grid's rows glide
   * back to their unsorted order, as on the header click that clears a sort.
   */
  public clear(key?: Keys<T>, { animate = false }: { animate?: boolean } = {}) {
    this.#changeProgrammatically(() => {
      this.reset(key);
      this.host.requestUpdate(PIPELINE);
    }, animate);
  }

  public hostConnected() {}
}
