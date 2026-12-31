import type { ApexGrid } from '../components/grid.js';
import type { StateController } from '../controllers/state.js';
import { dateFormatter, parseDate } from './column-types.js';
import type { ColumnConfiguration, Keys } from './types.js';
import { getDisplayColumns, isNumericColumn } from './utils.js';

/**
 * Primitive cell values supported by the export pipeline.
 *
 * @remarks
 * Returned by the default formatter and accepted from user-supplied formatters.
 * `Date` is preserved (not stringified) so that XLSX export can write it as a
 * native date cell instead of inline text.
 */
export type ExportCellValue = string | number | boolean | Date | null | undefined;

/**
 * Which row set should drive the export.
 *
 * - `'view'` (default): post-filter, post-sort rows across all pages.
 * - `'all'`: the raw `data` array as supplied by the consumer.
 * - `'page'`: only the rows in the current page slice.
 * - `'selected'`: the selected rows, in view order. Selected rows the
 *   current view hides (filtered out or under a collapsed parent) follow,
 *   in the order they were selected.
 */
export type ExportSource = 'view' | 'all' | 'page' | 'selected';

/**
 * Options shared by all export targets.
 */
export interface ExportOptions<T extends object> {
  /** Output filename, without extension. Defaults to `'data'`. */
  filename?: string;
  /** Row set to export. Defaults to `'view'`. */
  source?: ExportSource;
  /**
   * Narrows the export to these column keys. The list filters the visible
   * columns with `exportable !== false`, so a hidden or non-exportable key is
   * skipped, and the output keeps display order rather than the list's order.
   * When omitted, every visible exportable column is exported.
   */
  columns?: ReadonlyArray<Keys<T>>;
  /** Whether to emit a header row. Defaults to `true`. */
  includeHeader?: boolean;
  /**
   * Whether a column in one of the grid's {@link ApexGrid.columnGroups} is
   * headed by its group's text and then its own (`Engineering · Salary`), so
   * columns that repeat a label under different groups (a pivot's measures,
   * say) stay apart in the file. Pass `false` for the column labels alone.
   * A grid without column groups writes the column labels either way.
   * Defaults to `true`.
   */
  includeGroupHeaders?: boolean;
  /**
   * Per-cell value formatter. Receives the column configuration, the raw value
   * from the record, and the record itself. Return one of {@link ExportCellValue}
   * (return a `Date` to keep date typing in XLSX).
   */
  formatter?: (column: ColumnConfiguration<T>, value: unknown, row: T) => ExportCellValue;
}

/**
 * Options for {@link ApexGrid.exportToCSV}.
 */
export interface CSVExportOptions<T extends object> extends ExportOptions<T> {
  /** Field delimiter. Defaults to `','`. */
  delimiter?: string;
  /**
   * Prepend a UTF-8 byte-order mark so Excel auto-detects the encoding when
   * opening the file. Defaults to `true`.
   */
  bom?: boolean;
  /** Line separator. Defaults to `'\r\n'` (RFC 4180). */
  newline?: string;
  /**
   * Prefix an apostrophe to a text cell or header that starts with `=`, `+`,
   * `-`, `@`, a tab or a carriage return, so a spreadsheet opening the file
   * shows it as text instead of evaluating it as a formula. Numbers and text
   * that is a plain signed decimal (`-5`, `+1.5`) are written as they are.
   * Pass `false` to write such text unchanged. Defaults to `true`.
   */
  escapeFormulas?: boolean;
}

/**
 * Describes an export format offered by the grid's toolbar menu.
 *
 * @remarks
 * The toolbar renders one menu item per entry returned by
 * {@link ApexGrid.exportFormats} and dispatches the chosen `id` to
 * {@link ApexGrid.exportAs}. The community grid offers `'csv'`; derived grids
 * (e.g. `apex-grid-enterprise`) extend the list (e.g. with `'xlsx'`).
 */
export interface ExportFormat {
  /** Stable format identifier, e.g. `'csv'`. */
  id: string;
  /** Menu item label, e.g. `'Export CSV'`. */
  label: string;
}

/**
 * Resolves the columns that should appear in the export, in display order.
 */
export function resolveExportColumns<T extends object>(
  grid: ApexGrid<T>,
  opts: ExportOptions<T>
): Array<ColumnConfiguration<T>> {
  const all = getDisplayColumns(grid.columns).filter(
    (column) => !column.hidden && column.exportable !== false
  );
  if (!opts.columns?.length) return all;
  const keys = new Set(opts.columns as Keys<T>[]);
  return all.filter((column) => keys.has(column.key));
}

/**
 * Resolves the rows that should appear in the export. The `view` and `page`
 * sources hold only data records: rows a feature module synthesized into the
 * view (group headers, a grand-total row) are dropped, see
 * {@link StateController.isDataRow}. `view` also writes the leaves of
 * collapsed groups ({@link StateController.viewRecords}); `page` writes what
 * the page shows.
 */
export function resolveExportRows<T extends object>(
  grid: ApexGrid<T>,
  source: ExportSource = 'view'
): ReadonlyArray<T> {
  switch (source) {
    case 'all':
      return grid.data;
    case 'page':
      return stateOf(grid)?.dataRows(grid.pageItems) ?? grid.pageItems;
    case 'selected': {
      // Selection is a Set in the order rows were picked; write the rows the
      // way the screen lists them, then any the view hides (filtered out or
      // under a collapsed parent).
      const selected = new Set(grid.selectedRows);
      const inView = viewRows(grid).filter((row) => selected.delete(row));
      return [...inView, ...selected];
    }
    default:
      return viewRows(grid);
  }
}

function viewRows<T extends object>(grid: ApexGrid<T>): ReadonlyArray<T> {
  return stateOf(grid)?.viewRecords(grid.dataView) ?? grid.dataView;
}

function stateOf<T extends object>(grid: ApexGrid<T>): StateController<T> | undefined {
  return (grid as unknown as { stateController?: StateController<T> }).stateController;
}

/**
 * Returns the column's display label, used as the header cell value.
 */
export function getColumnLabel<T extends object>(column: ColumnConfiguration<T>): string {
  return column.headerText ?? String(column.key);
}

/**
 * The header row of an export, one cell per column: the column's label, after
 * its column group's header text when the grid has column groups (see
 * {@link ExportOptions.includeGroupHeaders}). CSV and XLSX export share it.
 */
export function resolveExportHeaders<T extends object>(
  grid: ApexGrid<T>,
  columns: ReadonlyArray<ColumnConfiguration<T>>,
  opts: ExportOptions<T>
): string[] {
  const groups = opts.includeGroupHeaders === false ? [] : (grid.columnGroups ?? []);
  const groupText = new Map(groups.map((group) => [group.id, group.headerText]));
  return columns.map((column) => {
    const label = getColumnLabel(column);
    // The separator pivot leaf headers already use between their parts.
    const group = column.group && groupText.get(column.group);
    return group ? `${group} · ${label}` : label;
  });
}

/**
 * Default cell-value formatter. Mirrors the on-screen rendering for each
 * column type while keeping primitive types primitive (so number/boolean/date
 * survive into XLSX as native cells instead of strings).
 */
export function defaultExportFormat<T extends object>(
  column: ColumnConfiguration<T>,
  value: unknown
): ExportCellValue {
  if (value === null || value === undefined) return '';
  if (isNumericColumn(column)) {
    const n = Number(value);
    return Number.isFinite(n) ? n : '';
  }
  switch (column.type) {
    case 'select': {
      const found = column.options?.find((option) => {
        if (option && typeof option === 'object' && 'value' in option) {
          return (option as { value: unknown }).value === value;
        }
        return option === value;
      });
      if (found && typeof found === 'object' && 'label' in found) {
        const label = (found as { label?: unknown }).label;
        if (typeof label === 'string' && label.length > 0) return label;
      }
      return typeof value === 'number' || typeof value === 'boolean' ? value : String(value);
    }
    // The cell's own parse: a 'YYYY-MM-DD' string is the local date the cell
    // shows (not UTC midnight), and an invalid Date is empty, as on screen.
    // Text that is no date stays text.
    case 'date':
      return parseDate(value) ?? (typeof value === 'object' ? '' : String(value));
    // Checked only for `true`, like the cell's checkbox and the filter.
    case 'boolean':
      return value === true;
    default:
      return typeof value === 'number' || typeof value === 'boolean' ? value : String(value);
  }
}

/**
 * Resolves the export value for a single cell, applying the user-supplied
 * formatter when present and falling back to {@link defaultExportFormat}.
 */
export function resolveExportValue<T extends object>(
  column: ColumnConfiguration<T>,
  row: T,
  opts: ExportOptions<T>
): ExportCellValue {
  const raw = (row as Record<string, unknown>)[column.key as string];
  const value = opts.formatter
    ? opts.formatter(column, raw, row)
    : defaultExportFormat(column, raw);
  // An invalid Date from a user formatter has no text or serial to write.
  return value instanceof Date && Number.isNaN(value.getTime()) ? '' : value;
}

/** Formats a `Date` into the configured date style for CSV output. */
export function formatDateForCSV<T extends object>(
  column: ColumnConfiguration<T>,
  value: Date
): string {
  return Number.isNaN(value.getTime()) ? '' : dateFormatter(column.format).format(value);
}

/**
 * A cell value as CSV export writes it, before escaping: a date in the
 * column's date style, a select option's label, a number as a number, and
 * blank for no value. Chart category labels read the same text.
 */
export function formatDisplayText<T extends object>(
  column: ColumnConfiguration<T>,
  value: unknown
): string {
  const text = defaultExportFormat(column, value);
  return text instanceof Date ? formatDateForCSV(column, text) : String(text ?? '');
}

/** Text a spreadsheet would evaluate: a formula trigger first, not a signed decimal. */
const FORMULA_LEADING = /^(?![+-]\d*\.?\d+$)[=+\-@\t\r]/;

/**
 * Prefixes an apostrophe to text a spreadsheet would read as a formula (it
 * starts with `=`, `+`, `-`, `@`, a tab or a carriage return and is not a
 * plain signed decimal), the usual way to keep it text. Any other value is
 * returned as is, a boxed `String` included: an export formatter returns one
 * to mark text it means to keep raw, such as a formula source. CSV export
 * and clipboard copy share this rule.
 */
export function escapeFormula<V>(value: V): V | string {
  return typeof value === 'string' && FORMULA_LEADING.test(value) ? `'${value}` : value;
}

/**
 * Quotes one delimited-text field when it holds the delimiter, a double quote
 * or a line break (doubling inner quotes), the convention CSV files and
 * spreadsheet clipboards share. Blank values become an empty field.
 */
export function escapeCSVCell(value: ExportCellValue, delimiter: string): string {
  if (value === null || value === undefined || value === '') return '';
  const text = value instanceof Date ? value.toISOString() : String(value);
  const needsQuoting =
    text.includes(delimiter) || text.includes('"') || text.includes('\n') || text.includes('\r');
  return needsQuoting ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Builds the CSV string for the grid without triggering a download.
 *
 * @remarks
 * Useful when consumers want to ship the bytes through their own transport
 * (clipboard, HTTP upload). The {@link ApexGrid.exportToCSV} method calls
 * this and then triggers a browser download.
 */
export function buildCSV<T extends object>(
  grid: ApexGrid<T>,
  opts: CSVExportOptions<T> = {}
): string {
  const delimiter = opts.delimiter ?? ',';
  const newline = opts.newline ?? '\r\n';
  const includeHeader = opts.includeHeader ?? true;
  const cell = (value: ExportCellValue) =>
    escapeCSVCell(opts.escapeFormulas === false ? value : escapeFormula(value), delimiter);
  const columns = resolveExportColumns(grid, opts);
  const rows = resolveExportRows(grid, opts.source);

  const lines: string[] = [];
  if (includeHeader) {
    lines.push(resolveExportHeaders(grid, columns, opts).map(cell).join(delimiter));
  }
  for (const row of rows) {
    const cells = columns.map((column) => {
      let value = resolveExportValue(column, row, opts);
      if (value instanceof Date) {
        value = formatDateForCSV(column, value);
      }
      return cell(value);
    });
    lines.push(cells.join(delimiter));
  }

  const body = lines.join(newline);
  return opts.bom === false ? body : `\uFEFF${body}`;
}

/**
 * Triggers a browser download for the given payload.
 *
 * @remarks
 * Falls back to a no-op when called outside the browser (during SSR or unit
 * tests on JSDOM without a body), so consumers can still call the public
 * export API safely.
 */
export function downloadBlob(
  filename: string,
  content: string | Uint8Array,
  mimeType: string
): void {
  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') return;
  // BlobPart accepts both string and Uint8Array; the cast quiets TS' strict
  // overload resolution which prefers ArrayBufferView only.
  const blob = new Blob([content as BlobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
