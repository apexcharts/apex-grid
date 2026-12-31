import type { ReactiveController, TemplateResult } from 'lit';
// Type-only import — erased at runtime, so this does not create a runtime
// import cycle with `controllers/state.ts` (which imports the guards below).
import type { StateController } from '../controllers/state.js';
import type { ColumnConfiguration, GridHost } from './types.js';

/**
 * Extension point for layering optional features onto the grid without baking
 * them into the community build.
 *
 * A feature module contributes a {@link ReactiveController} that is constructed
 * alongside the grid's built-in controllers (see {@link StateController}). It is
 * the seam used by the first-party `apex-grid-enterprise` package; it is
 * intentionally minimal and additive so the community `<apex-grid>` element is
 * unaffected (it registers zero modules).
 *
 * @remarks This API lives under the unstable `apex-grid/internal` entry point.
 */
export interface GridFeatureModule<T extends object = any> {
  /**
   * Stable identifier, e.g. `'grouping'`. Used to de-duplicate modules and to
   * look the controller up later via {@link StateController.module}.
   */
  readonly id: string;

  /**
   * Construct the feature's controller. The controller is expected to register
   * itself with the host (typically `host.addController(this)` in its
   * constructor), exactly like the built-in controllers.
   *
   * @param host  The grid host the controller drives.
   * @param state The owning {@link StateController}, passed so a module can
   *   coordinate with cross-cutting grid state (e.g. request a cell-decoration
   *   refresh via {@link StateController.bumpDecoration} or look up a peer
   *   module). Modules that don't need it may ignore the argument.
   */
  create(host: GridHost<T>, state: StateController<T>): ReactiveController;
}

/**
 * Optional capability a feature module's controller may implement to transform
 * the row set *after* the built-in pipeline (filter → sort → tree) and *before*
 * pagination is sliced at render time. Lets a module inject or reorder rows —
 * e.g. synthesized group-header rows — in the rendered `dataView`.
 *
 * Controllers that don't implement this are skipped, so the community grid
 * (which registers no modules) is unaffected.
 *
 * Transforms run in a fixed order set by {@link transformOrder}, not in the
 * order modules were registered, because they do not commute (a grand-total
 * row appended before grouping would itself be grouped).
 *
 * @remarks Unstable; part of `apex-grid/internal`.
 */
export interface RowTransformer<T extends object = any> {
  /** Return the transformed rows. Must not mutate the input array in place. */
  processRows(rows: ReadonlyArray<T>): T[];

  /**
   * Position of this transform in the module chain: lower runs first, ties keep
   * registration order, unset means `0`. First-party values: grouping `100`,
   * pivot `200`, grand-total row `1000`. Transforms that restructure the view
   * come first; rows that summarise the finished view come last. Leaving it
   * unset (`0`) runs the transform before grouping.
   */
  readonly transformOrder?: number;

  /**
   * Whether `row` is one this transform synthesized (a group header, a total
   * row) rather than a data record. Synthesized rows are kept out of row
   * selection and export (see {@link StateController.isDataRow}). Leave it
   * unset when the transform's output rows are the view's records (pivot).
   */
  isSyntheticRow?(row: T): boolean;

  /**
   * The data records a synthesized `row` stands for that the view does not
   * also hold, in view order: a collapsed group header's leaves. Return an
   * empty array when they are in the view too (an expanded group) or the row
   * stands for none (a total row). Lets Select all and a `'view'` export
   * cover collapsed groups (see {@link StateController.viewRecords}).
   */
  hiddenRecords?(row: T): ReadonlyArray<T>;
}

/** Runtime type-guard for {@link RowTransformer}. */
export function isRowTransformer<T extends object>(
  controller: unknown
): controller is RowTransformer<T> {
  return (
    typeof controller === 'object' &&
    controller !== null &&
    typeof (controller as RowTransformer<T>).processRows === 'function'
  );
}

/** Per-row context handed to a {@link RowPresenter}. */
export interface RowPresenterContext<T extends object = any> {
  /** The grid's visible columns (post-reorder/visibility). */
  readonly columns: ReadonlyArray<ColumnConfiguration<T>>;
  /** Index of the row within the current page/view. */
  readonly rowIndex: number;
}

/**
 * A module-rendered, full-width row. Rendered inside a container that spans all
 * columns (`grid-column: 1 / -1`), mirroring the master-detail panel pattern.
 */
export interface PresentedRow {
  /** Template rendered inside the full-width container. */
  readonly content: TemplateResult;
  /** Optional 1-based `aria-level` applied to the row element. */
  readonly level?: number;
  /** Optional `aria-expanded` for the row element; omit for non-expandable rows. */
  readonly expanded?: boolean;
  /**
   * Expands (`true`) or collapses (`false`) the row, for the keyboard. With
   * {@link expanded} set, Enter and Space toggle the row, ArrowRight expands
   * it and ArrowLeft collapses it (mirrored in a right-to-left grid), and
   * Alt+ArrowDown / Alt+ArrowUp expand / collapse it. Without it the row has
   * no expand key, so a chevron in {@link content} should then keep its own
   * tab stop.
   */
  readonly setExpanded?: (expanded: boolean) => void;
  /** Shadow part for the container element; defaults to `group-row`. */
  readonly part?: string;
  /**
   * Parts used inside {@link content} that the row should re-export, so
   * `apex-grid::part(name)` can style them. The container {@link part} is
   * exported without being listed here.
   */
  readonly exportParts?: ReadonlyArray<string>;
}

/**
 * Optional capability a feature module's controller may implement to render
 * specific rows as full-width custom content (e.g. group headers) instead of
 * the normal cell grid. Returns `null` for rows the module does not own.
 *
 * @remarks Unstable; part of `apex-grid/internal`.
 */
export interface RowPresenter<T extends object = any> {
  presentRow(row: T, ctx: RowPresenterContext<T>): PresentedRow | null;
  /**
   * True while the rows this module presents carry `aria-level` or
   * `aria-expanded`, so the grid takes the `treegrid` role that supports them.
   */
  readonly hierarchical?: boolean;
}

/** Runtime type-guard for {@link RowPresenter}. */
export function isRowPresenter<T extends object>(
  controller: unknown
): controller is RowPresenter<T> {
  return (
    typeof controller === 'object' &&
    controller !== null &&
    typeof (controller as RowPresenter<T>).presentRow === 'function'
  );
}

/** ARIA tree/expansion semantics a module can attach to a normal (cell-rendered) row. */
export interface RowAria {
  /** 1-based `aria-level` for the row element. */
  readonly level?: number;
  /** `aria-expanded` for the row element; omit for non-expandable rows. */
  readonly expanded?: boolean;
  /**
   * Expands (`true`) or collapses (`false`) the row, for the keyboard: with
   * {@link expanded} set, Alt+ArrowDown and Alt+ArrowUp call it (the plain
   * arrows keep moving between the row's cells).
   */
  readonly setExpanded?: (expanded: boolean) => void;
}

/**
 * Optional capability a module's controller may implement to attach ARIA
 * tree/expansion semantics (`aria-level` / `aria-expanded`) to rows that still
 * render as a normal cell grid — unlike {@link RowPresenter}, which replaces the
 * cells with full-width content. Used by pivoting's expandable row groups, whose
 * parent rows must keep showing per-column aggregate values. Returns `null` for
 * rows the module does not own.
 *
 * @remarks Unstable; part of `apex-grid/internal`.
 */
export interface RowAriaProvider<T extends object = any> {
  describeRow(row: T, ctx: RowPresenterContext<T>): RowAria | null;
  /** As {@link RowPresenter.hierarchical}: true while {@link describeRow} gives rows tree ARIA. */
  readonly hierarchical?: boolean;
}

/** Runtime type-guard for {@link RowAriaProvider}. */
export function isRowAriaProvider<T extends object>(
  controller: unknown
): controller is RowAriaProvider<T> {
  return (
    typeof controller === 'object' &&
    controller !== null &&
    typeof (controller as RowAriaProvider<T>).describeRow === 'function'
  );
}

/**
 * Optional capability a module's controller may implement to label the
 * spreadsheet coordinate hints (`coordinateHints`): the row-number gutter and
 * the column letters. A module whose references address the data rather than
 * the view (the enterprise formula engine) answers with the coordinates a
 * reference reads, so the hints stay true through sort, filter, paging, hidden
 * columns and column moves. Return `null` for no label, or `undefined` to leave
 * the default (view position) in place.
 *
 * @remarks Unstable; part of `apex-grid/internal`.
 */
export interface CoordinateLabeler<T extends object = any> {
  /** The gutter label for a row. */
  rowCoordinate(row: T): string | null | undefined;
  /** The letter label for a column key. */
  columnCoordinate(key: string): string | null | undefined;
}

/** Runtime type-guard for {@link CoordinateLabeler}. */
export function isCoordinateLabeler<T extends object>(
  controller: unknown
): controller is CoordinateLabeler<T> {
  return (
    typeof controller === 'object' &&
    controller !== null &&
    typeof (controller as CoordinateLabeler<T>).rowCoordinate === 'function' &&
    typeof (controller as CoordinateLabeler<T>).columnCoordinate === 'function'
  );
}

/** Per-cell context handed to a {@link CellDecorator}. */
export interface CellDecoratorContext<T extends object = any> {
  /** The row's backing data (or a synthesized row object). */
  readonly row: T;
  /**
   * Index of the row within the current page/view (matches `host.pageItems`),
   * or `-1` for a row rendered in a pinned band, which is outside that view.
   * Key pinned-row state by {@link row} instead.
   */
  readonly rowIndex: number;
  /** The cell's column configuration. */
  readonly column: ColumnConfiguration<T>;
  /** The cell's resolved value (`row[column.key]`). */
  readonly value: unknown;
}

/**
 * A set of host attributes a module asks the cell to reflect on itself. This is
 * the only thing a {@link CellDecorator} returns — styling is expressed by
 * keying CSS off these attributes (the cell ships an inert, variable-driven
 * `:host([data-range])` style; enterprise themes it via inheriting custom
 * properties).
 */
export interface CellDecoration {
  /**
   * Attributes to set on the decorated cell host. Use a `data-*` namespace
   * (e.g. `data-range`) so decoration never collides with the cell's built-in
   * reflected attributes (`active`, `editing`, `data-pinned`, …). A `null`/
   * `undefined` value removes the attribute. Attributes set on a previous
   * update that are absent here are removed automatically.
   */
  readonly attributes: Readonly<Record<string, string | null | undefined>>;
}

/**
 * Optional capability a feature module's controller may implement to decorate
 * individual cells with extra host attributes during the cell's own render
 * lifecycle — e.g. flagging the cells inside a selected range. Consulted per
 * cell via {@link StateController.decorateCell}; controllers that don't
 * implement it are skipped, so the community grid is unaffected.
 *
 * @remarks Unstable; part of `apex-grid/internal`.
 */
export interface CellDecorator<T extends object = any> {
  /** Return decoration for this cell, or `null` to leave it undecorated. */
  decorateCell(ctx: CellDecoratorContext<T>): CellDecoration | null;
}

/** Runtime type-guard for {@link CellDecorator}. */
export function isCellDecorator<T extends object>(
  controller: unknown
): controller is CellDecorator<T> {
  return (
    typeof controller === 'object' &&
    controller !== null &&
    typeof (controller as CellDecorator<T>).decorateCell === 'function'
  );
}

/**
 * Optional capability a feature module's controller may implement to signal that
 * it provides a **column header menu** (opened from the header's kebab button).
 * The core header shows the kebab whenever a column is sortable or resizable, or
 * when a module reports `true` here, so a feature (e.g. the enterprise context
 * menu) can surface pin / hide / group / chart actions on any column. The module
 * owns the menu content itself (it opens on the `apex-grid-column-menu` event the
 * header dispatches). Inert for the community grid, which registers no modules.
 *
 * @remarks Unstable; part of `apex-grid/internal`.
 */
export interface ColumnMenuProvider {
  /** Whether the column-menu (kebab) button should be offered for columns. */
  providesColumnMenu(): boolean;
}

/** Runtime type-guard for {@link ColumnMenuProvider}. */
export function isColumnMenuProvider(controller: unknown): controller is ColumnMenuProvider {
  return (
    typeof controller === 'object' &&
    controller !== null &&
    typeof (controller as ColumnMenuProvider).providesColumnMenu === 'function'
  );
}

/** The kind of pointer interaction forwarded from a body cell. */
export type CellInteractionKind = 'down' | 'over' | 'up';

/** A pointer interaction on a body cell, forwarded to feature modules. */
export interface CellInteraction<T extends object = any> {
  /** `down` on press, `over` while the pointer moves across cells, `up` on release. */
  readonly kind: CellInteractionKind;
  /** The cell's row data. */
  readonly row: T;
  /** Index of the row within the current page/view (matches `host.pageItems`). */
  readonly rowIndex: number;
  /** The cell's column configuration. */
  readonly column: ColumnConfiguration<T>;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  /** The originating pointer event (e.g. to call `preventDefault`). */
  readonly originalEvent: PointerEvent;
}

/**
 * Optional capability a feature module's controller may implement to receive
 * pointer interactions on body cells (press / drag-over / release) — the seam a
 * range-selection feature uses to track a drag. The grid forwards interactions
 * only when at least one feature module is registered, so the community grid
 * pays nothing.
 *
 * @remarks Unstable; part of `apex-grid/internal`.
 */
export interface CellInteractionHandler<T extends object = any> {
  handleCellInteraction(interaction: CellInteraction<T>): void;
}

/** Runtime type-guard for {@link CellInteractionHandler}. */
export function isCellInteractionHandler<T extends object>(
  controller: unknown
): controller is CellInteractionHandler<T> {
  return (
    typeof controller === 'object' &&
    controller !== null &&
    typeof (controller as CellInteractionHandler<T>).handleCellInteraction === 'function'
  );
}

/**
 * Optional capability a feature module's controller may implement so its state
 * participates in grid-state snapshots ({@link StateController.serializeModuleState}
 * / {@link StateController.restoreModuleState}, driven by `ApexGrid.getState` /
 * `ApexGrid.setState`). The grid collects each implementer's
 * {@link serializeState} output under the module's id and dispatches the
 * matching value back via {@link restoreState} on restore. Ids with no
 * implementer are reported back by {@link StateController.restoreModuleState}.
 *
 * Controllers that don't implement this are skipped, so the community grid
 * (which registers no modules) contributes nothing to a snapshot.
 *
 * @remarks Unstable; part of `apex-grid/internal`.
 */
export interface SerializableModule {
  /**
   * Return a JSON-serializable snapshot of this module's restorable state
   * (e.g. the options the feature was configured with). Exclude transient/derived
   * state and anything not JSON-safe (functions, DOM nodes).
   */
  serializeState(): unknown;
  /**
   * Restore module state from a value previously produced by
   * {@link serializeState}. Implementations should tolerate partial or
   * unexpected shapes (validate before applying) since the blob is opaque.
   */
  restoreState(data: unknown): void;
}

/** Runtime type-guard for {@link SerializableModule}. */
export function isSerializableModule(controller: unknown): controller is SerializableModule {
  return (
    typeof controller === 'object' &&
    controller !== null &&
    typeof (controller as SerializableModule).serializeState === 'function' &&
    typeof (controller as SerializableModule).restoreState === 'function'
  );
}
