import type {
  ApexDetailContext,
  ApexGrid,
  ColumnConfiguration,
  GridExpansionConfiguration,
} from 'apex-grid';
import { readRowId } from 'apex-grid/internal';
import { html, type ReactiveController, type TemplateResult } from 'lit';

/**
 * Per-master-row context handed to the detail callbacks.
 *
 * @remarks
 * `configureDetail` gets one context per detail grid, and the grid keeps it
 * current: `data` follows the row the detail shows under, so with the
 * master's `rowId` a refresh that hands back a copy of an open row moves the
 * context to the copy along with its detail grid, and `rowIndex` is updated
 * each time the detail renders. A callback that keeps the context (to write
 * a detail total back to its master row, for example) reaches the row on
 * screen.
 */
export interface MasterDetailContext<T extends object> {
  /** The master row's data: the row the detail grid shows under. */
  readonly data: T;
  /** The view-relative index of the master row as of the detail's last render. */
  readonly rowIndex: number;
}

/**
 * Declarative master/detail configuration. Each expanded master row renders a
 * nested grid of related rows — the manager creates, caches, and (optionally
 * async-) populates that child grid for you, instead of hand-writing a
 * `detailTemplate`.
 */
export interface MasterDetailConfig<T extends object, C extends object = Record<string, unknown>> {
  /** Child-grid columns — static, or derived per master row. */
  columns: ColumnConfiguration<C>[] | ((row: T) => ColumnConfiguration<C>[]);
  /** Resolve the detail rows for a master row (sync array or a Promise). */
  getDetailData: (row: T) => C[] | Promise<C[]>;
  /**
   * Which element the detail grid uses. `'apex-grid'` (community, default) keeps
   * detail grids light + watermark-free; `'apex-grid-enterprise'` gives the
   * detail its own enterprise features.
   */
  detailTag?: 'apex-grid' | 'apex-grid-enterprise';
  /** Detail-grid block size (number = px). Defaults to `220`. */
  detailHeight?: number | string;
  /** Gate which master rows can expand. Expandable by default. */
  isExpandable?: (row: T) => boolean;
  /**
   * Hook to set extra properties on the freshly-created detail grid. The
   * grid already has the master's `rowRecycling` here, so the hook can
   * override it. The context stays current for the grid's lifetime (see
   * {@link MasterDetailContext}).
   */
  configureDetail?: (grid: HTMLElement, context: MasterDetailContext<T>) => void;
}

/** A cached detail grid and the context its `configureDetail` call got. */
interface Detail<T extends object> {
  grid: HTMLElement;
  context: { data: T; rowIndex: number };
}

function toCss(height: number | string): string {
  return typeof height === 'number' ? `${height}px` : height;
}

/**
 * Builds and caches the per-row detail grids for a {@link MasterDetailConfig},
 * and exposes a `detailTemplate` ready to drop into the grid's expansion config.
 *
 * The child grid is created once per master row (keyed by row identity) and
 * reused across re-renders, so its own state (its sort, for example) stays
 * with its record across a collapse/expand and a master sort. With the
 * master's `rowId`, a refresh that hands back copies of the master rows also
 * keeps each open detail grid: the expansion carries onto the copy with the
 * row's id, and the grid moves with it, neither rebuilt nor fetched again,
 * even while it is scrolled out of view. A row that is collapsed at the
 * refresh, or that leaves the data and comes back, gets a fresh grid and a
 * new `getDetailData` call. Its scroll position does not stay: the node is
 * detached and re-attached in both cases, and a re-attached grid starts
 * scrolled to the top. Async `getDetailData` resolves into the cached grid
 * and requests a host update; a throw or rejection leaves the detail empty
 * and is retried the next time that detail is shown, or when a refresh moves
 * it to the copy of its row.
 */
export class MasterDetailManager<T extends object> {
  /** Each master row's detail, by row identity. */
  #cache = new WeakMap<object, Detail<T>>();
  /** Detail grids whose last `getDetailData` threw or rejected. */
  #failed = new WeakSet<HTMLElement>();
  /**
   * Failed detail grids a refresh moved to the copy of their row: retried at
   * their next render even while they stay connected (see {@link #ensureDetail}).
   */
  #retry = new WeakSet<HTMLElement>();
  /**
   * The details shown open, by their row, as of the master's last update.
   * Held strongly so that a detail scrolled out of view still moves to the
   * copy of its row a refresh brings (see {@link #masterUpdated}); a row
   * leaves once it is collapsed or the data drops it.
   */
  #open = new Map<T, Detail<T>>();
  /** The master the details render under, once one has rendered. */
  #master: ApexGrid<T> | null = null;
  /** The master's data as of its last update. */
  #data: unknown;
  /** The template {@link buildExpansion} handed out, to tell when the master stops using it. */
  #template: GridExpansionConfiguration<T>['detailTemplate'];
  /** Watches the master's updates for data changes. */
  #controller: ReactiveController = { hostUpdate: () => this.#masterUpdated() };

  constructor(
    private config: MasterDetailConfig<T>,
    private requestUpdate: () => void
  ) {}

  /** The expansion configuration to assign to the grid. */
  public buildExpansion(): GridExpansionConfiguration<T> {
    const detailTemplate = (context: ApexDetailContext<T>) =>
      this.#renderDetail(context.data, context.rowIndex, context.parent);
    this.#template = detailTemplate;
    return {
      enabled: true,
      isExpandable: this.config.isExpandable,
      detailTemplate,
      exportParts: ['master-detail', 'detail-grid'],
    };
  }

  /** Drop the cached detail grid for a row (e.g. to force a data refresh). */
  public invalidate(row: T): void {
    if (this.#drop(row)) return;
    // `row` may be a copy from before a refresh, whose detail moved to the
    // record with its id the master now shows.
    const master = this.#master;
    const id = readRowId(master?.rowId, row);
    if (!master || id === undefined) return;
    let dropped = false;
    for (const owner of [...this.#open.keys()]) {
      if (readRowId(master.rowId, owner) === id) dropped = this.#drop(owner) || dropped;
    }
    if (dropped) return;
    // A collapsed record keeps its detail too; finding it reads the data.
    for (const record of master.data) {
      if (readRowId(master.rowId, record) === id) this.#drop(record);
    }
  }

  /** Forget `row`'s detail; whether it had one. */
  #drop(row: T): boolean {
    this.#open.delete(row);
    return this.#cache.delete(row as object);
  }

  #renderDetail(row: T, rowIndex: number, master: ApexGrid<T>): TemplateResult {
    if (this.#master !== master) this.#watch(master);
    const detail = this.#ensureDetail(row, rowIndex, master);
    // Rendered, so the row is expanded.
    this.#open.set(row, detail);
    return html`<div part="master-detail" style="padding:8px;box-sizing:border-box">${detail.grid}</div>`;
  }

  /** Follow `master`'s updates, for the data changes {@link #masterUpdated} handles. */
  #watch(master: ApexGrid<T>): void {
    this.#master?.removeController(this.#controller);
    this.#open.clear();
    this.#master = master;
    this.#data = master.data;
    master.addController(this.#controller);
  }

  /**
   * Runs before each master render, after a data change carried the
   * expanded rows onto the new records. An open detail whose row is still
   * expanded stays. One whose row left the data while its expansion moved,
   * by `rowId`, to the record with its id moves with it: that record takes
   * over the grid and the context, so the detail keeps its rows, sort and
   * selection without a fetch, also when it is out of view and has nothing
   * to render; only a detail whose last load failed asks again, for the
   * record, the next time it renders. Any other row leaves the open
   * details: a collapsed row keeps its grid by identity only, so a copy of
   * it, or the same id coming back later, builds a fresh grid. Once
   * master-detail is switched off or replaced, the manager lets go of the
   * master.
   */
  #masterUpdated(): void {
    const master = this.#master!;
    if (master.expansion?.detailTemplate !== this.#template) {
      master.removeController(this.#controller);
      this.#master = null;
      this.#open.clear();
      return;
    }
    const dataChanged = master.data !== this.#data;
    this.#data = master.data;
    if (this.#open.size === 0) return;
    let expandedById: Map<string | number, T[]> | null = null;
    const moved = new Map<T, Detail<T>>();
    for (const [row, detail] of this.#open) {
      if (master.isRowExpanded(row)) continue;
      this.#open.delete(row);
      const id = dataChanged ? readRowId(master.rowId, row) : undefined;
      if (id === undefined) continue;
      expandedById ??= this.#expandedById(master);
      // A record that shows its own open detail, or took another row's in
      // this pass, is not free.
      const record = expandedById
        .get(id)
        ?.find((each) => !this.#open.has(each) && !moved.has(each));
      if (record === undefined) continue;
      this.#cache.delete(row as object);
      this.#cache.set(record as object, detail);
      detail.context.data = record;
      moved.set(record, detail);
      // A detail whose load failed asks again for the record it now shows,
      // once, at its next render, as one shown again after a collapse does:
      // on its own, #ensureDetail retries only a grid that was detached.
      if (this.#failed.has(detail.grid)) this.#retry.add(detail.grid);
    }
    for (const [record, detail] of moved) this.#open.set(record, detail);
  }

  /** The master's expanded rows by id. */
  #expandedById(master: ApexGrid<T>): Map<string | number, T[]> {
    const byId = new Map<string | number, T[]>();
    for (const row of master.expandedRows) {
      const id = readRowId(master.rowId, row);
      if (id === undefined) continue;
      const group = byId.get(id);
      if (group) group.push(row);
      else byId.set(id, [row]);
    }
    return byId;
  }

  #ensureDetail(row: T, rowIndex: number, master: ApexGrid<T>): Detail<T> {
    const cached = this.#cache.get(row as object);
    if (cached) {
      cached.context.data = row;
      cached.context.rowIndex = rowIndex;
      // A failed load is retried the next time the detail is shown (expand, or scrolled back in),
      // or after a refresh moved it to the copy of its row, not on every re-render of an open detail.
      if (
        this.#failed.has(cached.grid) &&
        (!cached.grid.isConnected || this.#retry.has(cached.grid))
      ) {
        this.#load(cached);
      }
      return cached;
    }

    const grid = document.createElement(this.config.detailTag ?? 'apex-grid') as HTMLElement & {
      columns?: unknown;
      rowRecycling?: boolean;
    };
    grid.setAttribute('part', 'detail-grid');
    // Only the size: the grid's own host style keeps `display: grid`.
    grid.style.blockSize = toCss(this.config.detailHeight ?? 220);

    const columns =
      typeof this.config.columns === 'function' ? this.config.columns(row) : this.config.columns;
    grid.columns = columns;
    // The master's choice covers its detail grids (and theirs, in turn), so a
    // master that opts out of row recycling opts out everywhere it renders.
    // `configureDetail` runs after, so it can still set its own.
    grid.rowRecycling = master.rowRecycling;
    // One context per grid, kept current, so a callback that holds it
    // reaches the row the detail shows under after a refresh moves it.
    const detail: Detail<T> = { grid, context: { data: row, rowIndex } };
    this.config.configureDetail?.(grid, detail.context);

    this.#cache.set(row as object, detail);
    this.#load(detail);
    return detail;
  }

  /**
   * Fill the detail's grid from `getDetailData` for the row it shows; a
   * throw or rejection leaves it empty and marked failed. A load that fails
   * after a refresh moved the detail to the copy of its row asks again,
   * once, for the copy.
   */
  #load(detail: Detail<T>): void {
    const row = detail.context.data;
    const grid = detail.grid as HTMLElement & { data?: unknown };
    this.#failed.delete(grid);
    this.#retry.delete(grid);
    const fail = () => {
      grid.data = [];
      this.#failed.add(grid);
      const now = detail.context.data;
      if (now !== row && this.#cache.get(now as object) === detail) this.#load(detail);
    };
    try {
      const result = this.config.getDetailData(row);
      if (typeof (result as PromiseLike<unknown> | null)?.then !== 'function') {
        grid.data = result;
        return;
      }
      grid.data = [];
      Promise.resolve(result).then((rows) => {
        grid.data = rows;
        this.requestUpdate();
      }, fail);
    } catch {
      fail();
    }
  }
}
