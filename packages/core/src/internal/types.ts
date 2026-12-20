import type { ReactiveControllerHost, TemplateResult } from 'lit';
import type ApexGridCell from '../components/cell.js';
import type { ApexGrid } from '../components/grid.js';
import type ApexGridHeader from '../components/header.js';
import type ApexGridRow from '../components/row.js';
import type { GridLocaleKey } from '../i18n/en.js';
import type { LocaleParams } from '../i18n/localize.js';
import type { SortComparer } from '../operations/sort/types.js';

export type GridHost<T extends object> = ReactiveControllerHost & ApexGrid<T>;

/**
 * A custom action button contributed to the toolbar's trailing actions area.
 *
 * @remarks
 * The seam derived grids use to add toolbar buttons, mirroring the export-format
 * seam: the community grid contributes none (its {@link ApexGrid.toolbarActions}
 * returns `[]`), and the toolbar renders one button per entry, invoking
 * {@link ToolbarAction.run} on click.
 */
export interface ToolbarAction {
  /** Stable identifier, e.g. `'create-chart'`. */
  id: string;
  /** Button label. */
  label: string;
  /** Invoked when the button is clicked. */
  run(): void;
}

/**
 * Helper type for resolving keys of type T.
 */
export type Keys<T> = keyof T;

/**
 * Helper type for resolving types of type T.
 */
export type BasePropertyType<T, K extends Keys<T> = Keys<T>> = T[K];

/**
 * Helper type for resolving types of type T.
 */
export type PropertyType<T, K extends Keys<T> = Keys<T>> =
  K extends Keys<T> ? BasePropertyType<T, K> : never;

/**
 * The data type — or, for the declarative built-ins (`'select'`, `'rating'`,
 * `'date'`, `'image'`), the presentation type — for the current column.
 *
 * @remarks
 * - `'string'` / `'number'` are the primitive data types. They drive the
 *   default filter operands, the default editor, and the default sort
 *   comparison.
 * - `'boolean'` stores `true` / `false`. In display mode the grid renders
 *   a check-mark icon for `true` and a dimmed mark for `false`. In edit
 *   mode the default editor is a native checkbox.
 * - `'select'` is a presentation type for columns that store one of a fixed
 *   set of values. Supply the available options via
 *   {@link BaseColumnConfiguration.options}. The cell renders the matching
 *   option's label in display mode and a native `<select>` in edit mode.
 *   For sorting / filtering, select columns behave as their underlying
 *   value type (typically string).
 * - `'rating'` renders a numeric value (0..`max`) as filled stars in display
 *   mode and as an interactive star picker in edit mode. Configure the star
 *   count via {@link BaseColumnConfiguration.max} (defaults to `5`).
 *   For sorting / filtering, rating columns behave as numbers.
 * - `'date'` renders values as locale-aware formatted dates in display mode
 *   and a native `<input type="date">` in edit mode. Accepts `Date`
 *   instances, ISO strings, or millisecond timestamps as input and commits
 *   back in the same shape. Configure the display format via
 *   {@link BaseColumnConfiguration.format} (`'short' | 'medium' | 'long' |
 *   'full'`, default `'medium'`).
 * - `'image'` renders the value as an `<img>` source. Use
 *   {@link BaseColumnConfiguration.shape} to pick between `'square'`
 *   (default) and `'circle'`. The cell's default text editor is used for
 *   editing the URL string when `editable: true` is set.
 *
 * The remaining types are premium presentation renderers over primitive
 * values; for sorting / filtering they behave as their underlying value type:
 * - `'currency'` formats a number via `Intl.NumberFormat` (tabular, right
 *   aligned). Configure with {@link BaseColumnConfiguration.currency} /
 *   {@link BaseColumnConfiguration.locale}. Editable via a number input.
 * - `'avatar'` renders the value's first letter in a tinted circle (hue is
 *   derived from the value, stable per row).
 * - `'badge'` renders the value as a colored pill. Pick the look with
 *   {@link BaseColumnConfiguration.badgeVariant}.
 * - `'progress'` renders a number (0..`max`, default `max` 100) as a health
 *   bar; the fill color tiers at ≥80 / ≥65 / below. Set the label and the
 *   tiers with {@link BaseColumnConfiguration.progress}.
 * - `'sparkline'` renders a `number[]` as an inline trend chart with an
 *   optional delta label ({@link BaseColumnConfiguration.showDelta}) and an
 *   accessible name ({@link BaseColumnConfiguration.sparkline}).
 * - `'chart'` renders a `number[]`, or an array of `{ data }` series, as an
 *   ApexCharts chart in the cell, configured with
 *   {@link BaseColumnConfiguration.chart}. Needs ApexCharts 8.4.1 or later,
 *   given with `setApexCharts()` or loaded as a global.
 * - `'status'` renders a pill with a leading dot. The state is taken from
 *   {@link BaseColumnConfiguration.statusVariant} or inferred from the value.
 */
export type DataType =
  | 'number'
  | 'string'
  | 'boolean'
  | 'select'
  | 'rating'
  | 'date'
  | 'image'
  | 'currency'
  | 'avatar'
  | 'badge'
  | 'progress'
  | 'sparkline'
  | 'chart'
  | 'status';

/**
 * ApexCharts options for a `type: 'chart'` column: an `ApexOptions` object.
 * Typed as any object so this package does not depend on the apexcharts
 * types, and so a value typed `ApexOptions` is accepted as it is.
 */
export type ChartColumnOptions = object;

/**
 * Configures a `type: 'chart'` column. Every field is optional.
 */
export interface ColumnChartConfiguration<T extends object, K extends Keys<T> = Keys<T>> {
  /**
   * The ApexCharts chart type. Defaults to `'line'`.
   *
   * @remarks
   * An axis chart (`line`, `area`, `bar`, and the rest) takes a `number[]` or
   * an array of `{ data }` series, in the grid's brand colour. A `pie`,
   * `donut`, `radialBar` or `polarArea` chart takes a `number[]`, one value per
   * slice or ring, in the ApexCharts palette. A `chart.type` in `options`,
   * including one an options function returns for a row, takes precedence.
   */
  type?: 'line' | 'area' | 'bar' | (string & {});
  /**
   * Chart height in pixels. Defaults to `28`.
   */
  height?: number;
  /**
   * Chart width: pixels or a CSS length. Defaults to `'100%'` of the cell.
   */
  width?: number | string;
  /**
   * ApexCharts options merged over the column's defaults (sparkline mode,
   * no animation, no tooltip, no toolbar, the grid's brand colour). Objects
   * merge; arrays replace.
   *
   * @remarks
   * A function gets the cell's value and record, for options that differ per
   * row, such as a colour chosen by value. Each re-bind to another record then
   * runs a full `updateOptions` instead of the cheaper `updateSeries`. It
   * builds a new chart instead, which costs more again, when the record's
   * options leave out a key the previous record's set (a target line on some
   * rows only), set `yaxis`, or change `chart.type`, so no row keeps another
   * row's settings. Prefer a plain object when the options are the same for
   * every row; when they differ, return the same keys for every row and keep
   * `yaxis` and `chart.type` out of the function.
   */
  options?: ChartColumnOptions | ((value: BasePropertyType<T, K>, data: T) => ChartColumnOptions);
  /**
   * The accessible name of each cell's chart. Defaults to the `cell.chart`
   * locale string, `'{count} values, {first} to {last}'` in English
   * (`'cell.chartOne'` for one value), with the
   * numbers formatted for the column's {@link BaseColumnConfiguration.locale}.
   * Several series are each named and joined with `'; '`
   * (`'cell.chartSeries'`); points with no single number, such as range data,
   * read `'{count} values'` (`'cell.chartPoints'`). An empty string falls back
   * to the default.
   */
  label?: (value: BasePropertyType<T, K>, data: T) => string;
}

/**
 * Configures `type: 'sparkline'` columns. Every field is optional.
 */
export interface ColumnSparklineConfiguration<T extends object, K extends Keys<T> = Keys<T>> {
  /**
   * The accessible name of each cell's sparkline: a string for every row, or
   * a function of the cell's value and record. Defaults to the
   * `cell.sparkline` locale string,
   * `'{count} values, {first} to {last}, {trend}'` in English, where the trend
   * is `'up {percent}%'`, `'down {percent}%'` or `'unchanged'`
   * (`'cell.sparklineUp'`, `'cell.sparklineDown'`, `'cell.sparklineFlat'`)
   * and the percent is the delta label's. A rise or fall from zero has no
   * percent change and reads `'cell.chart'` instead. Numbers are formatted for
   * the column's {@link BaseColumnConfiguration.locale}. A `localeText`
   * override of `'cell.sparkline'` or `'cell.chart'` can also use `{min}` and
   * `{max}`, the smallest and largest value. An empty string falls back to
   * the default.
   *
   * @remarks
   * The graphic is `role="img"` with this name. The name carries the change,
   * so the visible delta label is hidden from assistive technology rather
   * than read twice. Fewer than two numbers draw nothing and have no name,
   * the same as an empty cell.
   */
  label?: string | ((value: BasePropertyType<T, K>, data: T) => string);
}

/**
 * The colour band of a `type: 'progress'` bar: `'good'`, `'watch'` or
 * `'risk'`, painted with `--ag-progress-good`, `--ag-progress-watch` and
 * `--ag-progress-risk`.
 */
export type ProgressTier = 'good' | 'watch' | 'risk';

/**
 * Configures `type: 'progress'` columns. Every field is optional; without it
 * a progress column renders as it always has.
 *
 * @remarks
 * The `percent` each function gets is the value as a share of the column's
 * {@link BaseColumnConfiguration.max}, from 0 to 100: clamped, not rounded.
 * The `value` is the field's raw value, not the number the bar was drawn
 * from: a numeric string stays a string. A `null` or `''` value still draws
 * an empty bar, as it always has.
 */
export interface ColumnProgressConfiguration<T extends object, K extends Keys<T> = Keys<T>> {
  /**
   * The text beside each cell's bar, a function of the cell's value, record
   * and percent. Defaults to the percent rounded to a whole number (`'72'`).
   * An empty string falls back to the default.
   *
   * @remarks
   * The bar itself is not announced, so this text is what assistive
   * technology reads for the cell. It is not called for a `null` or `''`
   * value, which keeps its empty bar and the default `'0'`, so a formatter
   * never receives a missing value (`undefined` draws no bar at all).
   *
   * @example
   * ```ts
   * { key: 'visits', type: 'progress', max: 12_200_000,
   *   progress: { label: (value) => `${(value / 1e6).toFixed(1)}m`, tiers: false } }
   * ```
   */
  label?: (value: BasePropertyType<T, K>, data: T, percent: number) => string;
  /**
   * How each bar picks its fill. Defaults to `true`.
   *
   * @remarks
   * - `true`: the built-in tiers, `'good'` from 80 percent, `'watch'` from 65,
   *   `'risk'` below.
   * - `{ good, watch }`: the same tiers from your own lower bounds, in
   *   percent; a bound left out keeps its default (`{ good: 90, watch: 50 }`).
   * - A function of the value, record and percent that returns a
   *   {@link ProgressTier}, or `null` for the untiered fill. Use it for a
   *   scale where less is better, or to colour by another field.
   * - `false`: every bar takes the untiered fill, `--ag-progress-fill`,
   *   which defaults to the grid's brand colour.
   */
  tiers?:
    | boolean
    | { good?: number; watch?: number }
    | ((value: BasePropertyType<T, K>, data: T, percent: number) => ProgressTier | null);
}

/** Visual variant for a `type: 'badge'` pill. */
export type BadgeVariant = 'gold' | 'brand' | 'neutral' | 'muted';

/** State for a `type: 'status'` badge. */
export type StatusVariant = 'active' | 'trial' | 'churn';

/**
 * Display format presets for `'date'` columns. Map to
 * `Intl.DateTimeFormatOptions.dateStyle`.
 */
export type ColumnDateFormat = 'short' | 'medium' | 'long' | 'full';

/**
 * An entry in a `'select'` column's `options` list. Bare values use
 * `String(value)` as their display label; the explicit form lets you give
 * a value a separate display label.
 */
export type ColumnSelectOption<V = unknown> = V | { value: V; label?: string };

/**
 * Configures the sort behavior for the grid.
 */
export interface GridSortConfiguration {
  /**
   * Whether multiple sorting is enabled.
   */
  multiple: boolean;
  /**
   * Whether tri-state sorting is enabled.
   */
  triState: boolean;
}

/**
 * Extended sort configuration for a column.
 */
export interface BaseColumnSortConfiguration<T, K extends Keys<T> = Keys<T>> {
  /**
   * Whether the sort operations will be case sensitive.
   */
  caseSensitive?: boolean;
  /**
   * Custom comparer function for sort operations for this column.
   */
  comparer?: SortComparer<T, K>;
}

/**
 * See {@link BaseColumnSortConfiguration} for the full documentation.
 */
export type ColumnSortConfiguration<T, K extends Keys<T> = Keys<T>> =
  K extends Keys<T> ? BaseColumnSortConfiguration<T, K> : never;

/**
 * Extended filter configuration for a column.
 */
export interface ColumnFilterConfiguration {
  /**
   * Whether the filter operations will be case sensitive.
   */
  caseSensitive?: boolean;
}

/**
 * Pin position for a column.
 *
 * @remarks
 * `'start'` pins the column to the leading edge of the grid (inline-start);
 * `'end'` pins it to the trailing edge. `null` or `undefined` means the column
 * is part of the scrollable region.
 */
export type PinPosition = 'start' | 'end' | null;

/** Configuration object for grid columns. */
export interface BaseColumnConfiguration<T extends object, K extends Keys<T> = Keys<T>> {
  /**
   * The field for from the data the this column will reference.
   */
  key: K;
  /**
   * The type of data this column will reference.
   *
   * Affects the default filter operands if the column is with filtering enabled.
   *
   * @remarks
   * If not passed, `string` is assumed to be the default type.
   *
   */
  type?: DataType;
  /**
   * Optional text to display in the column header. By default, the column key is used
   * to render the header text.
   */
  headerText?: string;
  /**
   * Width for the current column.
   *
   * Accepts most CSS units for controlling width.
   *
   * @remarks
   * If not passed, the column will try to size itself based on the number of other
   * columns and the total width of the grid.
   *
   */
  width?: string;
  /**
   * Whether the column is hidden or not.
   */
  hidden?: boolean;
  /**
   * Whether this column is included when exporting via
   * {@link ApexGrid.exportToCSV} (or the enterprise grid's XLSX export).
   *
   * @remarks
   * Defaults to `true`. Set to `false` to omit a column from generated files
   * (useful for action columns, derived UI, or sensitive fields). The
   * grid-rendered selection checkbox column is never exported regardless of
   * this flag.
   */
  exportable?: boolean;
  /**
   * Pin the column to a side of the grid.
   *
   * @remarks
   * Pinned columns stay fixed during horizontal scroll. Use `'start'` (left in LTR,
   * right in RTL) for the leading edge or `'end'` for the trailing edge. The grid
   * renders columns in the order: `'start'`-pinned, unpinned, `'end'`-pinned, while
   * preserving the original array order inside each group. The `columns` array
   * itself is not mutated.
   */
  pinned?: PinPosition;
  /**
   * Whether this column can be reordered via drag-and-drop or the
   * {@link ApexGrid.moveColumn} API.
   *
   * @remarks
   * Has no effect unless the grid's `columnReordering` flag is `true`. When
   * unset, columns inherit the grid-wide flag. Reordering is constrained to the
   * column's own pinning group — start-pinned columns can only swap with other
   * start-pinned columns, and likewise for end-pinned and unpinned.
   */
  reorderable?: boolean;
  /**
   * Whether the the column can be resized or not.
   */
  resizable?: boolean;
  /**
   * Whether the column can be sorted or not.
   */
  sort?: ColumnSortConfiguration<T, K> | boolean;
  /**
   * Whether filter operation can be applied on the column or not.
   */
  filter?: ColumnFilterConfiguration | boolean;
  /**
   * Header template callback.
   */
  headerTemplate?: (params: ApexHeaderContext<T>) => TemplateResult | unknown;
  /**
   * The id of the {@link ColumnGroupConfiguration} this column belongs to.
   *
   * @remarks
   * Columns sharing a `group` id render under a single spanning header cell in
   * the group header row. Members must be **contiguous within one pin region**
   * (the grid warns and skips the spanning cell otherwise). Has no effect unless
   * {@link ApexGrid.columnGroups} defines a matching group.
   */
  group?: string;
  /**
   * Cell template callback.
   */
  cellTemplate?: (params: ApexCellContext<T, K>) => TemplateResult | unknown;
  /**
   * Whether values in this column can be edited inline.
   *
   * @remarks
   * Has no effect unless the grid's `editing.enabled` is `true`. The default
   * editor is chosen from the column's `type` (`'string'` → text input,
   * `'number'` → number input, `'boolean'` → checkbox). Supply
   * {@link BaseColumnConfiguration.editorTemplate} for full control.
   */
  editable?: boolean;
  /**
   * Custom editor template invoked while this column's cell is in edit mode.
   *
   * @remarks
   * The callback receives an {@link ApexEditorContext} that includes the cell
   * value plus `commit` / `cancel` helpers. Returning a focusable element is
   * recommended so keyboard handoff works.
   */
  editorTemplate?: (params: ApexEditorContext<T, K>) => TemplateResult | unknown;
  /**
   * Allows cells in this column to hold spreadsheet-style formulas.
   *
   * @remarks
   * An enterprise feature: the free core only carries this flag. With the
   * enterprise formula module active and the column also
   * {@link BaseColumnConfiguration.editable}, a cell whose edited text starts
   * with `=` is parsed, stored as a formula, and its computed result becomes the
   * cell value (so sorting, filtering, and aggregation keep working on the
   * value). Has no effect without that module. Default `false`.
   */
  allowFormula?: boolean;
  /**
   * Declarative validators run before a candidate value is written to this
   * column's cells.
   *
   * @remarks
   * Each validator receives the candidate value and a {@link ValidatorContext}
   * and returns an error message string (the cell is rejected) or `null` (it
   * passes). All validators run and every message is collected, so a single
   * failed commit can surface multiple errors. A failing commit keeps the
   * inline editor open, marks the cell `aria-invalid`, and emits
   * `cellValidationFailed`. Validation also covers bulk edits (paste / fill).
   * Use the built-in factories ({@link required}, {@link min}, {@link max},
   * {@link pattern}, {@link custom}) or supply your own function.
   */
  validators?: Validator<T, K>[];
  /**
   * Option list for columns with `type: 'select'`.
   *
   * @remarks
   * Each entry is either a bare value or an explicit `{ value, label }` pair.
   * The cell renders the matching option's `label` in display mode and a
   * native `<select>` of all options in edit mode. Has no effect on columns
   * with another `type`.
   */
  options?: ColumnSelectOption<BasePropertyType<T, K>>[];
  /**
   * Upper bound for `type: 'rating'` and `type: 'progress'`.
   *
   * @remarks
   * For `'rating'` this is the star count (default `5`); the displayed value is
   * clamped to `[0, max]`. For `'progress'` this is the value that fills the bar
   * to 100% (default `100`). Has no effect on columns with another `type`.
   */
  max?: number;
  /**
   * Display format for columns with `type: 'date'`.
   *
   * @remarks
   * Selects an `Intl.DateTimeFormatOptions.dateStyle` preset. Defaults to
   * `'medium'`. Has no effect on columns with another `type`.
   */
  format?: ColumnDateFormat;
  /**
   * Cropping shape for columns with `type: 'image'`.
   *
   * @remarks
   * `'square'` (default) renders the image at its native aspect. `'circle'`
   * crops to a circle (useful for avatars). Has no effect on columns with
   * another `type`.
   */
  shape?: 'square' | 'circle';
  /**
   * Alt text for `<img>` elements rendered by `type: 'image'` columns.
   *
   * @remarks
   * Defaults to the column key. Has no effect on columns with another
   * `type`.
   */
  alt?: string;
  /**
   * ISO 4217 currency code for `type: 'currency'` columns (e.g. `'USD'`,
   * `'EUR'`). Defaults to `'USD'`. Its symbol is also accepted around a
   * number typed into the filter or pasted into the column. Has no effect on
   * the display of columns with another `type`.
   */
  currency?: string;
  /**
   * BCP 47 locale for `type: 'currency'` number formatting, and for the
   * numbers in a `type: 'chart'` cell's default accessible name. Defaults to
   * the runtime locale.
   *
   * @remarks
   * On any numeric column (`number`, `currency`, `rating`, `progress`) it also
   * names the grouping and decimal separators a typed or pasted number is
   * read with, so `1.234,5` filters as 1234.5 under `'de-DE'`. Full-width
   * digits and a `¥`, `$` or `€` mark are read in every locale. A plain
   * decimal keeps its plain reading where typed (`1.000` filters as 1 under
   * `'de-DE'`), while enterprise paste reads the column's grouping first
   * (`1.000` pasted is 1000).
   */
  locale?: string;
  /**
   * Visual variant for `type: 'badge'` columns. A literal applies to every
   * cell; a callback picks per value. Defaults to `'neutral'`. Has no effect
   * on columns with another `type`.
   */
  badgeVariant?: BadgeVariant | ((value: BasePropertyType<T, K>) => BadgeVariant);
  /**
   * State for `type: 'status'` columns. A literal applies to every cell; a
   * callback maps a value to a state. When omitted the state is inferred from
   * the value text. Has no effect on columns with another `type`.
   */
  statusVariant?: StatusVariant | ((value: BasePropertyType<T, K>) => StatusVariant);
  /**
   * Configures `type: 'progress'` columns: the label beside the bar and how
   * the bar picks its fill. Has no effect on columns with another `type`.
   */
  progress?: ColumnProgressConfiguration<T, K>;
  /**
   * Whether `type: 'sparkline'` columns render a trailing delta-% label.
   * Defaults to `true`. Has no effect on columns with another `type`.
   */
  showDelta?: boolean;
  /**
   * Configures `type: 'sparkline'` columns: the accessible name. Has no
   * effect on columns with another `type`.
   */
  sparkline?: ColumnSparklineConfiguration<T, K>;
  /**
   * Configures `type: 'chart'` columns: chart type, size, ApexCharts options
   * and the accessible name. Has no effect on columns with another `type`.
   */
  chart?: ColumnChartConfiguration<T, K>;
}

/**
 * See {@link BaseColumnConfiguration} for the full documentation.
 */
export type ColumnConfiguration<T extends object, K extends Keys<T> = Keys<T>> =
  K extends Keys<T> ? BaseColumnConfiguration<T, K> : never;

/**
 * Context passed to a {@link ColumnGroupConfiguration.headerTemplate}.
 */
export interface ApexColumnGroupContext {
  /** The group configuration being rendered. */
  group: ColumnGroupConfiguration;
  /** Number of (visible) member columns the group spans. */
  span: number;
}

/**
 * Configuration for a spanning group header over a contiguous run of columns
 * (see {@link BaseColumnConfiguration.group}).
 */
export interface ColumnGroupConfiguration {
  /** Unique group id, referenced by a column's {@link BaseColumnConfiguration.group}. */
  id: string;
  /** Text rendered in the spanning group header cell. */
  headerText: string;
  /**
   * Reserved for a future collapse affordance. Inert in v1 (static spanning
   * headers only).
   */
  collapsible?: boolean;
  /** Custom template for the group header cell, overriding `headerText`. */
  headerTemplate?: (context: ApexColumnGroupContext) => TemplateResult | unknown;
}

/**
 * Context passed to a {@link Validator} alongside the candidate value.
 */
export interface ValidatorContext<T extends object, K extends Keys<T> = Keys<T>> {
  /** The column configuration the value is being validated against. */
  column: ColumnConfiguration<T, K>;
  /**
   * The full data record being edited (a live reference). In a row-mode
   * commit it is the staged row instead: a copy of the record (same
   * prototype) with the row's staged values applied, so cross-field rules
   * see the row being saved. A validator that throws on the copy (one that
   * reads private class fields, say) is run again with the live record.
   */
  data: T;
  /**
   * The view-relative row index of the edited cell (`-1` for a pinned row or
   * a record on another page).
   */
  rowIndex: number;
  /**
   * Resolves a locale key through the grid's {@link ApexGrid.localeText}, as
   * {@link ApexGrid.localize} does. The built-in validators read their default
   * messages (the `validation.*` keys) through it, and a custom validator can
   * too. Absent when a validator is called outside a grid, where the built-ins
   * use the English defaults.
   */
  localize?: (key: GridLocaleKey, params?: LocaleParams) => string;
}

/**
 * A single declarative validation rule for a column.
 *
 * @returns An error message string when the value is invalid, or `null` when
 * it passes.
 */
export type Validator<T extends object, K extends Keys<T> = Keys<T>> = (
  value: unknown,
  context: ValidatorContext<T, K>
) => string | null;

/**
 * Where the keyboard cursor is. `row` is a view index into
 * {@link ApexGrid.pageItems} for a body row. A row in a pinned band sets
 * `band`, and `row` is then its position within that band. `detail` is set
 * when the cursor is on the row's expanded detail panel rather than one of
 * its cells (`column` is kept, so moving off the panel lands back on it).
 */
export interface ActiveNode<T> {
  column: Keys<T>;
  row: number;
  band?: 'top' | 'bottom';
  detail?: boolean;
}

/**
 * Context object for the column header template callback.
 */
export interface ApexHeaderContext<T extends object> {
  /**
   * The header element parent of the template.
   */
  parent: ApexGridHeader<T>;
  /**
   * The current configuration for the column.
   */
  column: ColumnConfiguration<T>;
}

/**
 * Context object for the row cell template callback.
 */
export interface BaseApexCellContext<T extends object, K extends Keys<T> = Keys<T>> {
  /**
   * The cell element parent of the template.
   *
   * @remarks
   * A rendered element, not the record: the grid may later re-bind it to show
   * another record (a pinned band does when a row above it is unpinned). Read
   * {@link data} for the record, and do not hold this element across an
   * `await`.
   */
  parent: ApexGridCell<T>;
  /**
   * The row element containing the cell.
   *
   * @remarks
   * A rendered element that may later show another record, as for
   * {@link parent}. Read {@link data} for the record, and do not hold this
   * element across an `await`.
   */
  row: ApexGridRow<T>;
  /**
   * The record (row data object) this cell was rendered for. Stays the same
   * record for the life of this context object, even after the cell element
   * is re-bound to another record.
   */
  readonly data: T;
  /**
   * The current configuration for the column.
   */
  column: ColumnConfiguration<T, K>;
  /**
   * The value from the data source for this cell.
   */
  value: PropertyType<T, K>;
  /**
   * Commits a new value for this cell without entering edit mode. Available
   * when the column is editable. Used by interactive display widgets
   * (e.g. the built-in boolean checkbox) so they can toggle inline.
   *
   * Goes through the cancellable `cellValueChanging` event and follow-up
   * `cellValueChanged` event — same write path as an edit-mode commit.
   * Writes to {@link data}, the record the context was built for, so a commit
   * issued after an `await` still lands on that record.
   */
  commit?: (value: PropertyType<T, K>) => Promise<boolean>;
}

/**
 * See {@link BaseApexCellContext} for the full documentation.
 */
export type ApexCellContext<T extends object, K extends Keys<T> = Keys<T>> =
  K extends Keys<T> ? BaseApexCellContext<T, K> : never;

/**
 * Context object handed to a custom editor template.
 *
 * @remarks
 * Includes the cell's current `value` plus `commit` / `cancel` callbacks so
 * the editor can hand its result back to the grid. The custom editor is also
 * responsible for forwarding `Enter` / `Escape` to those callbacks.
 */
export interface BaseApexEditorContext<T extends object, K extends Keys<T> = Keys<T>>
  extends BaseApexCellContext<T, K> {
  /**
   * Commits `value` as the new cell value, going through the cancellable
   * `cellValueChanging` event and then `cellValueChanged`.
   *
   * @remarks
   * Unlike the display context's `commit`, this one is not bound to
   * {@link BaseApexCellContext.data}: it commits the cell that is in edit
   * when it is called. Do not call it after an `await` that can outlive the
   * edit, as another cell may be in edit by then.
   *
   * @returns `true` if the value was applied, `false` if cancelled.
   */
  commit: (value: PropertyType<T, K>) => Promise<boolean>;
  /**
   * Discards the in-progress edit and exits edit mode.
   */
  cancel: () => void;
}

/**
 * See {@link BaseApexEditorContext} for the full documentation.
 */
export type ApexEditorContext<T extends object, K extends Keys<T> = Keys<T>> =
  K extends Keys<T> ? BaseApexEditorContext<T, K> : never;

/**
 * The edit trigger used to enter cell edit mode.
 *
 * @remarks
 * `'click'` enters edit on a single click on the cell; `'doubleClick'`
 * requires a double click. Defaults to `'doubleClick'`.
 */
export type EditTrigger = 'click' | 'doubleClick';

/**
 * Edit mode for the grid.
 *
 * @remarks
 * `'cell'` — each cell is committed independently on blur or `Enter`.
 * `'row'` — all editable cells in the row enter edit mode together; changes
 *  are batched and applied via {@link ApexGrid.commitEdit} or rolled back via
 *  {@link ApexGrid.cancelEdit}.
 */
export type EditMode = 'cell' | 'row';

/**
 * Selection mode for the grid.
 *
 * @remarks
 * `'single'` — at most one row may be selected at any time. New clicks
 * replace the existing selection.
 * `'multiple'` — multiple rows can be selected. Plain clicks replace the
 * selection, Ctrl/Cmd+click toggles a row additively, and Shift+click
 * selects a range from the previous anchor.
 */
export type SelectionMode = 'single' | 'multiple';

/**
 * Grid-level row-selection configuration.
 */
export interface GridSelectionConfiguration<T extends object = any> {
  /**
   * Whether row selection is enabled. Disabled by default.
   */
  enabled?: boolean;
  /**
   * Single-row vs multi-row selection. Defaults to `'multiple'`.
   */
  mode?: SelectionMode;
  /**
   * Whether to render the built-in checkbox column at the start of every
   * row. When `false`, selection is still available via the public API
   * (`selectRow`, `selectedRows = ...`) and via Space on the active row.
   * Defaults to `false`.
   */
  showCheckboxColumn?: boolean;
  /**
   * Decides per row whether it can be selected. When unset every row is
   * selectable, pinned rows included.
   *
   * @remarks
   * A row this returns `false` for renders no checkbox (its cell stays, so
   * the columns line up), carries no `aria-selected`, and is skipped by
   * every selection path: checkbox and cell clicks, Shift and Ctrl/Cmd
   * clicks, Space, Select all, `selectRow`, `selectedRows = ...` and
   * `setState`. The header checkbox counts only selectable rows. When
   * `selection` or `data` is reassigned, selected rows the predicate now
   * rejects are dropped through the cancellable `rowSelecting` event. A
   * selected row it comes to reject otherwise (pinned or edited in place)
   * keeps its checkbox until it is deselected.
   *
   * @example
   * ```ts
   * // A pinned total row is a summary, not a record to pick.
   * grid.selection = {
   *   enabled: true,
   *   showCheckboxColumn: true,
   *   isRowSelectable: (row) => row !== totalRow,
   * };
   * ```
   */
  isRowSelectable?: (row: T) => boolean;
}

/**
 * Context passed to {@link GridExpansionConfiguration.detailTemplate}.
 */
export interface ApexDetailContext<T extends object> {
  /** The row data for the expanded row. */
  data: T;
  /** The view-relative row index of the master row. */
  rowIndex: number;
  /** The grid element. Useful for emitting events back from the detail. */
  parent: ApexGrid<T>;
}

/**
 * Grid-level tree-data (nested rows) configuration.
 *
 * @remarks
 * Tree mode renders hierarchical data as nested rows that share the same
 * column layout — collapsible parents with indented children, the
 * flat-array "tree data" pattern. The data array stays flat; the grid derives the
 * hierarchy from {@link getDataPath} at runtime.
 *
 * This is distinct from {@link GridExpansionConfiguration} (master-detail),
 * which expands a row to show an arbitrary detail panel. Tree mode and
 * expansion mode can be enabled together, but the chevron column is
 * reserved by whichever is currently rendering the chevron — typically the
 * tree feature when both are enabled.
 *
 * @example
 * ```ts
 * grid.tree = {
 *   enabled: true,
 *   getDataPath: (row) => row.path,
 * };
 * ```
 */
export interface GridTreeConfiguration<T extends object> {
  /** Whether tree mode is enabled. Disabled by default. */
  enabled?: boolean;
  /**
   * Callback that returns the hierarchical path for a row. The path is a
   * sequence of segments from root to the row's own position — for example
   * `['Adrian']` for a CEO, `['Adrian', 'Bryan']` for a VP under Adrian,
   * and so on. Required when `enabled` is `true`.
   */
  getDataPath: (row: T) => readonly string[];
  /**
   * Which column displays the chevron + indentation. Defaults to the first
   * visible non-hidden data column.
   */
  groupColumnKey?: Keys<T>;
  /**
   * Initial expansion state:
   * - `false` (default): all rows collapsed.
   * - `true`: every row expanded.
   * - `number`: expand all rows up to and including the given depth (0 = roots only).
   */
  defaultExpanded?: boolean | number;
  /**
   * Pixels of indentation per depth level. Defaults to `20`.
   */
  childIndent?: number;
}

/**
 * Grid-level row-expansion (master-detail) configuration.
 */
export interface GridExpansionConfiguration<T extends object> {
  /**
   * Whether row expansion is enabled. Disabled by default.
   */
  enabled?: boolean;
  /**
   * Callback that produces the detail panel content for an expanded row.
   * Required when `enabled` is `true`.
   */
  detailTemplate?: (context: ApexDetailContext<T>) => TemplateResult | unknown;
  /**
   * Optional per-row predicate that gates which rows may be expanded. When
   * omitted, every row is expandable.
   */
  isExpandable?: (row: T) => boolean;
  /**
   * Whether to render the built-in chevron toggle column at the start of
   * every row (after the selection column, when present). Defaults to `true`.
   * Set to `false` to drive expansion entirely through the public API or a
   * custom cell template.
   */
  showToggleColumn?: boolean;
  /**
   * Parts used inside the `detailTemplate` content to re-export, so
   * `apex-grid::part(name)` can style them from outside the grid. The panel
   * itself is always reachable as `detail-panel`.
   */
  exportParts?: ReadonlyArray<string>;
}

/**
 * Undo / redo history configuration for cell-data edits.
 */
export interface EditingHistoryConfiguration {
  /**
   * Whether undo / redo tracking is enabled. When `true`, every committed cell
   * edit (single, row-mode, and bulk paste / fill) is recorded and can be
   * reversed via {@link ApexGrid.undo} / {@link ApexGrid.redo} or the keyboard
   * (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y).
   */
  enabled: boolean;
  /**
   * Maximum number of commands retained on the undo stack. Older commands are
   * evicted once the cap is exceeded. Defaults to `100`.
   */
  stackSize?: number;
}

/**
 * Grid-level row-pinning configuration.
 */
export interface GridRowPinningConfiguration {
  /**
   * Whether rows can be pinned to a sticky top / bottom band via
   * {@link ApexGrid.pinRow}. Disabled when omitted.
   */
  enabled: boolean;
}

/**
 * Grid-level row-reordering configuration.
 */
export interface GridRowReorderingConfiguration {
  /**
   * Whether rows can be reordered by drag, keyboard, or {@link ApexGrid.moveRow}.
   * A manual order, once set, is mutually exclusive with column sorting
   * (applying a sort clears it). Disabled when omitted.
   */
  enabled: boolean;
  /**
   * When `true`, a reorder also splices {@link ApexGrid.data} in place so the
   * source array reflects the new order. Defaults to `false`: the order lives in
   * the grid and the app persists it via the `rowMoved` event.
   */
  applyToData?: boolean;
  /**
   * Controls how a pointer drag is initiated.
   *
   * - `true` (default): a dedicated drag-handle (grip) cell is rendered at the
   *   start of every reorderable row, and a drag only begins from that handle.
   *   The rest of the row stays free for selection / editing.
   * - `false`: no handle is rendered and a drag begins by pressing anywhere on
   *   the row (excluding interactive sub-parts like inputs and buttons).
   *
   * Either way the dragged row is shown as a floating ghost that follows the
   * cursor, and the keyboard reorder flow (grab with Space, move with arrows) is
   * unchanged.
   */
  handle?: boolean;
}

/**
 * Grid-level editing configuration.
 */
export interface GridEditingConfiguration {
  /**
   * Whether editing is enabled. Per-column opt-in still applies via
   * {@link BaseColumnConfiguration.editable}.
   */
  enabled?: boolean;
  /**
   * Whether each cell commits independently or whether the whole row is edited
   * as a batch. Defaults to `'cell'`.
   */
  mode?: EditMode;
  /**
   * The interaction that opens an editor. Defaults to `'doubleClick'`.
   */
  trigger?: EditTrigger;
  /**
   * Undo / redo history for cell-data edits. Disabled when omitted.
   */
  history?: EditingHistoryConfiguration;
}

/**
 * The parameters passed to a {@link DataPipelineHook} callback.
 */
export type DataPipelineParams<T extends object> = {
  /**
   * The current data state of the grid.
   */
  data: T[];
  /**
   * The grid component itself.
   */
  grid: ApexGrid<T>;
  /**
   * The type of data operation being performed.
   */
  type: 'sort' | 'filter' | 'quickFilter';
};

/**
 * Callback function for customizing data operations in the grid.
 */
export type DataPipelineHook<T extends object> = (
  state: DataPipelineParams<T>
) => T[] | Promise<T[]>;

/**
 * Configuration for customizing the various data operations of the grid.
 */
export interface DataPipelineConfiguration<T extends object> {
  /**
   * Hook for customizing sort operations.
   */
  sort?: DataPipelineHook<T>;
  /**
   * Hook for customizing filter operations.
   */
  filter?: DataPipelineHook<T>;
  /**
   * Hook for customizing quick (global) filter operations.
   *
   * @remarks
   * Called before column filtering. Return the records that match the {@link ApexGrid.quickFilter}
   * value. If omitted, the default substring matcher is used.
   */
  quickFilter?: DataPipelineHook<T>;
}

/**
 * The pagination mode for the grid.
 *
 * @remarks
 * `'local'`: the grid slices the in-memory {@link ApexGrid.dataView} by `page` and `pageSize`.
 * `'remote'`: the consumer drives data fetching. The grid does not slice `data`; it renders
 *  whatever `data` holds as the current page. Listen for `pageChanged`, fetch that page and
 *  assign it to `data`, and keep {@link PaginationConfiguration.totalItems} at the number of
 *  rows the server holds for the current filter so the paginator can count the pages.
 */
export type PaginationMode = 'local' | 'remote';

/**
 * Pagination configuration for the grid.
 */
export interface PaginationConfiguration {
  /**
   * Whether pagination is enabled.
   *
   * @remarks
   * When `false`, the grid renders no paginator and applies no slicing — the full
   * {@link ApexGrid.dataView} is virtualized as usual.
   */
  enabled?: boolean;
  /**
   * The pagination mode. Defaults to `'local'`.
   */
  mode?: PaginationMode;
  /**
   * The current page (zero-based). Defaults to `0`.
   */
  page?: number;
  /**
   * The number of records per page. Defaults to `25`.
   */
  pageSize?: number;
  /**
   * The list of page sizes offered in the paginator's page-size dropdown.
   * Defaults to `[10, 25, 50, 100]`.
   */
  pageSizeOptions?: number[];
  /**
   * In `'remote'` mode, the number of rows the server holds for the current filter, so the
   * paginator can compute the page count. Update it when a server side filter changes that
   * number. Ignored in `'local'` mode, where the grid counts the rows itself.
   */
  totalItems?: number;
  /**
   * The paginator layout. Defaults to `'full'`.
   *
   * @remarks
   * `'full'` shows the page size select, the "start-end of total" summary, first, previous,
   * "page / count", next and last. When the grid is too narrow for all of them it drops the
   * page size select first, then first and last, so previous and next always stay reachable.
   *
   * `'compact'` always uses the narrow layout: the summary, previous, "page / count" and next.
   */
  paginator?: 'compact' | 'full';
}

/**
 * Resolved pagination state passed to controllers and event payloads.
 */
export interface PaginationState {
  /**
   * The current page (zero-based).
   */
  page: number;
  /**
   * The number of records per page.
   */
  pageSize: number;
  /**
   * The total number of pages.
   */
  pageCount: number;
  /**
   * The post-filter, post-sort row count. With pagination enabled, the rows paged
   * through: rows pinned to the top or bottom (they show on every page) are left out.
   * In `'remote'` mode, the {@link PaginationConfiguration.totalItems} you supplied.
   */
  totalItems: number;
}
