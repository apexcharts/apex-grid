# apex-grid-enterprise

Commercial enterprise features, included in the Premium plan and above, for [`apex-grid`](https://www.npmjs.com/package/apex-grid).

`apex-grid-enterprise` extends the community grid and registers as
`<apex-grid-enterprise>`, layering enterprise-only features on top of everything
`apex-grid` already does. Use it as a drop-in replacement for `<apex-grid>`: the
configuration API, theming, and events are identical, plus the additions below.

> Requires a Premium (or higher) license key for production use. Without one,
> the grid keeps working but renders a trial watermark; a Pro or Community key
> does not remove it. Set a key with `ApexGridEnterprise.setLicense(...)`; see
> [Licensing](#licensing) below.

## Enterprise features

- **[Column aggregations](#column-aggregations)**: sum / avg / min / max / count per column.
- **[Row grouping](#row-grouping)**: collapsible groups, nested to any depth, with live per-group subtotals.
- **[Pivoting](#pivoting)**: reshape rows into a cross-tab with aggregated cells.
- **[Set filter](#set-filter)**: Excel-style column value checklist with search and select-all.
- **[Columns tool panel](#columns-tool-panel)**: drag-and-drop panel for visibility, ordering, grouping, and pivot.
- **[Cell range selection & status bar](#cell-range-selection--status-bar)**: Excel-style range select with live aggregates.
- **[Excel (XLSX) export](#excel-xlsx-export)**: native-typed `.xlsx` export plus a toolbar menu entry.
- **[Master / detail grids](#master--detail-grids)**: embed a child grid in each expandable row.
- **[Integrated charts](#integrated-charts)**: render the grid's data as an ApexCharts chart, live-bound to the view (redraws on sort / filter / edit), with a data-mapping definition, a format popover (colors, number format, axis titles, trend / reference lines & bands, forecasting), image export, save / restore, and optional chart-driven cross-filtering.
- **[Context menu](#context-menu)**: right-click or the header kebab button for sort / pin / hide / group / copy, a "Chart range" submenu, and custom items.
- **[Infinite (server-side) row model](#infinite-server-side-row-model)**: stream large remote datasets, block by block.
- **[AI Toolkit](#ai-toolkit)**: natural-language grid control and read-only Q&A on a built-in deterministic rule engine (offline, no key), with optional LLM escalation and a first-class Claude reasoner included.
- **[Formulas](#formulas)**: spreadsheet-style cell formulas with relative/absolute A1 references, drag-to-fill, editor autocomplete and click-to-insert, a broad built-in function set (plus custom functions), dependency-graph recalculation, a show-formulas view, and formula-aware export.

## Install

```bash
npm install apex-grid-enterprise apex-grid lit
```

`apex-grid` is a dependency (0.12 requires `apex-grid` 5.4.0 or later, `^5.4.0`)
and `lit` a peer dependency, both shared with the community package: install a
single copy of each. Upgrade `apex-grid` and `apex-grid-enterprise` together. An
older enterprise release accepts apex-grid 5.4.0 but reads a pinned row's
position as a body row's, so Shift+Arrow on a pinned cell would start a range on
body rows.

Without a bundler (script tags, an import map, or a CDN that serves each entry
point as its own file), load only the enterprise entry: `apex-grid-enterprise/define`
(or the enterprise bundle) also registers `<apex-grid>` and the elements the two
grids share. Loading `apex-grid` or `apex-grid/define` as well puts a second copy
of the core on the page. The grids still work, but the copy that loads first owns
the shared elements, so two copies of different versions can render rows that
lack the newer copy's features.

[`apexcharts`](https://www.npmjs.com/package/apexcharts) is an **optional** peer
dependency, used only by the integrated charts (`renderChart()`). It is loaded
through a dynamic `import()`, so a grid that never charts neither bundles nor
downloads it. Install it only when you chart:

```bash
npm install apexcharts
```

ApexCharts **5.x, 6.x, 7.x and 8.x** are supported (peer range
`^5.15.0 || ^6.0.0 || ^7.0.0 || ^8.0.0`); a single copy serves the grid's integrated
charts and any charts you draw yourself with `apexcharts` /
`react-apexcharts`.

## Usage

```ts
import 'apex-grid-enterprise/define'; // registers the enterprise element set
```

`/define` is the batteries-included entry: it opts the grid into **every**
built-in feature module and registers the grid plus its companion elements
(`<apex-grid-enterprise>`, `<apex-grid-tool-panel>`, `<apex-grid-status-bar>`,
`<apex-grid-set-filter>`, `<apex-grid-filter-builder>`, `<apex-grid-chart>`,
`<apex-grid-ai>`). The configuration API is identical to `apex-grid`;
see the [`apex-grid` README](https://www.npmjs.com/package/apex-grid) for column
configuration, theming, and events.

The companion popups (tool panel, status bar, set filter, filter builder, AI panel)
take their colours from the grid they are bound to: `--ag-overlay` and
`--ag-overlay-text` (`--ag-dark-overlay`, `--ag-dark-overlay-text` on a dark grid)
set on the grid or an ancestor, and, with the grid's `apex-grid/ignite-ui` add-on, the
Ignite UI theme. Unset, each keeps its built-in colours. They follow a theme change live,
as the grid does.

Body rows are recycled by default, as in `apex-grid` (`rowRecycling`, see Row
recycling in the `apex-grid` README for the template rules). Set
`row-recycling="false"` on `<apex-grid-enterprise>` to keep record-keyed rows.

Size the grid as for `apex-grid` (see Size the host in its README). For very large
data, such as an infinite or server-side row model with a large `rowCount`, give the
grid a bounded height: it then scrolls its own rows and reaches every one of them. A
grid sized to its rows (`height: auto`, scrolled by the page or by a container around
it) grows with its rows only up to 8,200,000px, the most every browser lays out, so
past about 227,000 rows at the default 36px row height the rows below that height
are never shown.

### Composing only the features you use

Importing from the package root wires in **no** feature modules by default, so
each one is tree-shaken unless you opt into it via `ApexGridEnterprise.use()`.
Call it once at startup, before registering the element:

```ts
import { ApexGridEnterprise, pivotModule, rangeSelectionModule } from 'apex-grid-enterprise';

ApexGridEnterprise.use(pivotModule, rangeSelectionModule); // only these are bundled + wired
ApexGridEnterprise.register();
```

Available modules, and what each one enables:

| Module | Enables |
| --- | --- |
| `aggregationModule` | `aggregations` and `getAggregations()` |
| `groupingModule` | `groupBy` row grouping with group subtotals |
| `pivotModule` | pivoting through `pivotRows`, `pivotOn` and `pivotValues` |
| `rangeSelectionModule` | cell range selection, the fill handle, and range copy and paste |
| `contextMenuModule` | the right-click context menu |
| `formulaModule` | `allowFormula` columns, the formula cell editor and recalculation |
| `serverSideRowModelModule` | group-row ARIA for `serverSideRowModel`, and unloaded rows of the server-side and infinite row models treated as not yet records (skipped by selection, export, fill and editing) |
| `totalRowModule` | `totalRow` and `getTotals()` |

Without its module, the matching property is ignored silently: `totalRow`
renders no row and `getTotals()` returns `{}`, and `serverSideRowModel`
still loads and groups rows but its group rows lack `aria-level` and
`aria-expanded`. Without `serverSideRowModelModule`, `infiniteRowModel` (and
`serverSideRowModel`) also count a row that has not loaded yet as a record,
so selection, export, fill and editing act on it. The `enterpriseModules` array is the full set (it is what
`/define` passes to `use()`). Modules a grid is not opted into add nothing to
your bundle.

---

## Column aggregations

Request sum / avg / min / max / count per column via the `aggregations` property,
then read the computed values with `getAggregations()`:

```ts
grid.aggregations = { price: ['sum', 'avg'], sold: ['sum', 'max'] };

const totals = grid.getAggregations();
// → { price: { sum: 657.92, avg: 109.65 }, sold: { sum: 347, max: 91 } }
```

`AggregationConfig` is `Record<string, AggregationFn[]>`, where `AggregationFn` is
`'sum' | 'avg' | 'min' | 'max' | 'count'`. Non-numeric values are ignored. The
same engine powers group subtotals and pivot cells, so numbers are computed
consistently everywhere.

### Grand-total row

`totalRow` adds one synthesized row showing aggregations across the whole view:

```ts
grid.totalRow = { aggregations: { price: ['sum'], sold: ['sum'] } };
grid.getTotals(); // → { price: { sum: 657.92 }, sold: { sum: 347 } }
```

This is not the same thing as the per-group aggregates `groupBy` renders, which
total a group's own leaves. The total row totals the *view*, so it answers "what
is the sum of this column" without grouping anything, and it follows filtering:
a filtered grid totals what it shows. Rows on other pages and inside collapsed
groups count too. In a grouped view the group-header rows are excluded, so their
aggregates are not counted twice.

`position: 'top'` moves it above the rows, `label` overrides the leading text
(default: the localized "Grand Total"), and `null` removes it. Style it through
the `total-row`, `total-row-content`, `total-row-label`, `total-row-values`, and
`total-row-value` parts. Pivot brings its own grand total, so this covers the
flat and grouped views; the row is not added while a pivot, the server-side row
model or the infinite row model is active, and `getTotals()` is then empty.

## Row grouping

Group rows by one or more columns. Group headers render full-width with a chevron
toggle, a leaf count, and inline subtotals. Aggregates are computed over the
**filtered** leaves, so they track what is on screen.

```ts
grid.groupBy = ['region', 'department'];          // ordered; [] = no grouping
grid.aggregations = { salary: ['sum', 'avg'] };   // shown on each group header
grid.groupingOptions = { defaultExpanded: true }; // true | false | depth number

grid.expandAllGroups();
grid.collapseAllGroups();
grid.expandGroup('/EMEA/Engineering');            // stable path key
grid.getGroups();                                 // GroupRowMeta<T>[]
```

Cancellable `groupExpanding` and follow-up `groupExpanded` events fire on toggle.

The group chevrons are not tab stops, so Tab leaves the grid in one step. On a
focused group header, Enter and Space toggle the group, ArrowRight expands a
collapsed group and ArrowLeft collapses an expanded one (mirrored in a
right-to-left grid), and Alt+ArrowDown / Alt+ArrowUp expand / collapse it. A
click on a chevron leaves focus on its header, so the arrows carry on from there.

## Pivoting

Reshape data into a cross-tab: pick the row dimension(s), the column(s) to pivot
on, and the measures aggregated into each cell. Pivot columns are generated from
the data and recompute on filter. Pivoting and `groupBy` are mutually exclusive
(pivot wins).

```ts
grid.pivotRows = ['region'];            // down the left
grid.pivotOn = 'department';            // its distinct values become columns
grid.pivotValues = { salary: ['sum'] }; // measure(s) per cell (AggregationConfig)

grid.pivotOn = '';                      // disable, restoring the original columns
```

`grid.isPivoting` reflects whether a pivot view is currently active.

Value columns are generated only for the column-dimension values (or, with
several `pivotOn` fields, the combinations of values) that occur in the data.
Headers take the source column's `headerText` and the localized function name
(`Amount (Sum)`), and a measure from a `type: 'currency'` column keeps its
currency format (a count is always a plain number). Where no row matches an
intersection, `avg`, `min` and `max` are blank while `count` and `sum` show 0,
so totals still add up across the row. A pivot chart plots a blank cell as 0.

Value columns are ordered by value: numbers and dates in order, text with
numeric collation (`item2` before `item10`), blanks last.

Columns are not virtualized, so `pivotOptions.maxValueColumns` (default `200`)
caps the generated value columns. Whole combinations are kept in sorted order;
when some are left out the grid announces it and logs one console warning.
Pass `Infinity` to turn the cap off.

```ts
grid.pivotOptions = { maxValueColumns: 500 };
```

### Spanning headers, totals, and multi-field column dimensions

With more than one measure, or more than one column-dimension field, the value
columns group under **spanning headers**. `pivotOn` accepts an ordered list; the
first field heads the spanning group (core column groups are one level deep, so
inner fields fold into the leaf header). `getPivotColumnGroups()` returns the
generated groups. CSV and XLSX exports put the spanning value in front of each
leaf header (`Engineering · Salary (Sum)`, `AMER · Junior`), so every exported
column names its pivot value; pass `includeGroupHeaders: false` to leave it out.

`pivotOptions` adds **subtotals** (a row after each first-dimension value; needs
a multi-field row dimension) and a **grand total**:

```ts
grid.pivotRows = ['region', 'department'];
grid.pivotOn = ['level', 'quarter'];      // multi-field column dimension
grid.pivotValues = { salary: ['sum', 'avg'] };
grid.pivotOptions = { subtotals: true, grandTotal: 'bottom' };
```

Total rows are ordinary rows carrying the aggregate; `getPivotMeta(row)` returns
`{ kind: 'subtotal' | 'grandTotal' }` for them (and `'data'` otherwise), so you
can style or skip them. Both totals are off unless requested.

### Expandable row groups

`pivotOptions.expandable` renders the row dimension as a nested, collapsible tree:
the per-field leading columns collapse into one auto group column with indentation
and chevrons, and each parent row carries the aggregate over its subtree.

```ts
grid.pivotRows = ['region', 'department'];
grid.pivotOn = 'level';
grid.pivotValues = { salary: ['sum'] };
grid.pivotOptions = { expandable: true, defaultExpanded: true, grandTotal: 'bottom' };
```

`defaultExpanded` accepts `true` / `false` / a depth threshold. Clicking a chevron
toggles a node, and so do Alt+ArrowDown / Alt+ArrowUp (expand / collapse) on the
active row; total rows still compose. In expandable mode the `subtotals` option
is ignored (parent rows already are the subtotals). `getState()` / `setState()` save
and restore `pivotOptions` and the nodes the user expanded or collapsed.

## Set filter

An Excel-style value checklist for a column. A standalone companion element wired
to the grid; every toggle applies immediately and composes with the grid's other
filters.

```html
<apex-grid-set-filter id="filter" column="department"></apex-grid-set-filter>
```

```ts
filter.grid = grid;                 // required
await filter.updateComplete;
filter.setSelectedTokens(['Engineering', 'Marketing']);

filter.selectAll();                 // select all values (removes the set filter's own condition)
filter.clearAll();                  // deselect all (hides every row)
filter.refresh();                   // re-read distinct values after data changes
filter.distinctValues;              // ReadonlyArray<{ token, value, label }>
filter.selectedTokens;              // string[]
```

The panel includes a search box, a `(Select all)` row, and folds empty values
(`null` / `undefined` / `''`) into a single entry. CSS parts are exposed for
styling.

Toggling, `selectAll()` and `clearAll()` change only the set filter's own
condition, so other `and` conditions on the column stay applied. The selection is
saved by `grid.getState()` (operand `'set'`, the selected tokens as `searchTerm`)
and restored by `setState()` once the set filter module is imported. The panel
reads the applied filter when it mounts and on `refresh()`, so call `refresh()`
after a `setState()` or a programmatic filter change on a mounted panel. A column
with very many distinct values lists the first 1000 matches and asks to search
for the rest; the filter itself still covers every value.

## Advanced filter builder

A nested **AND / OR** visual query builder — beyond the per-column header filters.
Compose conditions and sub-groups like `(region = EMEA OR region = AMER) AND salary > 80000`.

```html
<apex-grid-filter-builder id="builder"></apex-grid-filter-builder>
```

```ts
builder.grid = grid;                // required
// Add conditions / groups in the UI, then Apply. Or drive it headlessly:
grid.applyAdvancedFilter({
  kind: 'group',
  join: 'and',
  children: [
    {
      kind: 'group',
      join: 'or',
      children: [
        { kind: 'condition', column: 'region', operator: 'equals', value: 'EMEA' },
        { kind: 'condition', column: 'region', operator: 'equals', value: 'AMER' },
      ],
    },
    { kind: 'condition', column: 'salary', operator: 'greaterThan', value: 80000 },
  ],
});
grid.clearAdvancedFilter();         // remove it
grid.advancedFilterModel;           // the active model, or null
```

Operators come from the same operand tables as the header filters
(`operatorsForType(type)`), so semantics match. On local data, evaluation is
client-side via the `dataPipelineConfiguration.filter` hook and composes with sort /
pagination / grouping / pivoting; while active it **owns** column filtering (it
replaces the built-in filter). Under `infiniteRowModel` or `serverSideRowModel` the
grid does not filter: it sends the model to your datasource as `advancedFilterModel`
on the `getRows` params (`null` when none) and reloads from the first block, so apply
it on the server (`filterRows` does it for in-memory data). The model is plain JSON,
so it round-trips through storage, and `getState()` / `setState()` save and restore
it (changing it fires `stateChanged`).
The pure evaluator (`filterRows`, `isEmptyModel`) is exported for headless use.

The operator lists use the `filter.operator.*` locale keys the header filter
panel uses, and the true / false value list uses `filterBuilder.true` /
`filterBuilder.false`, so one `localeText` translates both. The value field is
a text input for every column type, so a number value is read as typed rather
than by the browser (full-width digits, grouping in the column's `locale`, a
currency mark; see "Typed numbers" in the `apex-grid` README).

## Columns tool panel

A drag-and-drop side panel that turns the advanced features into a no-code
surface: toggle column visibility, pin, reorder, and search; drag fields into
**Row Groups** / **Values** to group and aggregate; flip **Pivot mode** to drive
pivot rows, values, and column labels. Wire it to a grid and it drives the grid's
public properties directly.

```html
<apex-grid-tool-panel id="panel"></apex-grid-tool-panel>
```

```ts
document.getElementById('panel').grid = grid; // the only wiring needed
```

## Cell range selection & status bar

Excel-style cell range selection is on by default; pair it with the status bar
companion element to show live aggregates (count / sum / avg / min / max) over
the current selection. Holding a drag at the top or bottom edge of the grid
body auto-scrolls and keeps extending the selection past the visible rows.

```html
<apex-grid-status-bar id="status"></apex-grid-status-bar>
```

```ts
status.grid = grid;

grid.rangeSelection = true;         // default; HTML attribute: range-selection
grid.selectRange(/* start, end */); // programmatic selection
// the grid emits 'apex-range-changed' with the current selection stats
```

The range follows the keyboard: arrows, Home/End, Page Up/Down,
Ctrl/Cmd+Home/End and Tab out of an editor move it onto the new active cell,
while Shift+Arrow, Shift+Home/End and Ctrl/Cmd+Shift+Home/End extend it. A
click on a row's checkbox, expansion chevron or group toggle moves the active
cell to that row but leaves the range where it was; the next arrow key
collapses it onto the active cell, and when the active cell is outside the
range, Shift+Arrow starts a new range from it. With
nothing selected, copy, paste, `pasteText` and `fillTo` start from the active
cell. On a touch screen a tap selects a cell, and a pan that starts on a cell
leaves the selection and the active cell as they were. Press and hold a cell for
about a third of a second to anchor a range there, then drag to extend it (the
grid scrolls at its edges), and the pressed cell takes focus, so a hardware
keyboard's arrows and Ctrl/Cmd+C act on the range right away; a hold that lifts
without moving opens the context menu where the platform fires a long-press one
(Android, not iOS). A press on a link, a control, editable content or an open
editor in a cell only taps and never starts a range. Its long press keeps the
browser's own menu in a text field, editable content or an open text editor;
on a link or another control, Android opens the grid's context menu instead
(the browser's own menu when the context menu is off). A second finger leaves
the gesture to the browser (a pinch zooms). A pen selects like a mouse unless the device has a
touch screen.

Ctrl/Cmd+C copies the selection as tab-separated text (cells holding a tab, a
line break or a quote are quoted, as spreadsheets do). Ctrl/Cmd+V, `pasteText`,
the fill handle and `fillTo` write only into cells the user could edit by hand,
so they need `editing.enabled` and `editable: true` on the target columns.
Pasted text is converted to the column type the way the cell editor commits it,
with numbers read as a person writes them (full-width digits, grouping in the
column's `locale`, a currency mark), so a pasted `¥1,200` or `１，２００` stores
1200 rather than text. A column that names its `locale` reads its own grouping
first, so `1.000` pasted into a `de-DE` column is 1000. A percent is read only
in a `progress` column, against its `max` (`50%` is 0.5 with `max: 1`); in other
numeric columns `12.5%` stays text. Fill extends a numeric series in numeric columns (and in untyped or `string`
columns whose values are numbers), tiling everything else.

```ts
grid.editing = { enabled: true };
grid.columns = [{ key: 'qty', type: 'number', editable: true } /* ... */];
grid.selectRange({ row: 0, column: 'qty' }, { row: 1, column: 'qty' });
grid.fillTo({ row: 5, column: 'qty' }); // qty 1, 2 continues as 3, 4, 5, 6
grid.pasteText('10\n20');               // paste at the active cell
```

## Excel (XLSX) export

Export to a real `.xlsx` file where numbers, booleans, and `Date` values keep
their native Excel cell types. Adds an "Export XLSX" entry to the toolbar's
export menu, alongside the community grid's CSV (CSV export stays free).

```ts
const bytes = grid.exportToXLSX({ filename: 'users', sheetName: 'Users' });
// options: { filename?, sheetName?, source?, columns?, includeGroupHeaders? }, returns Uint8Array
```

As in CSV export, a column under a column group (a pivot's spanning header
included) is headed by its group and then its own label (`Engineering · Salary
(Sum)`); `includeGroupHeaders: false` writes the column labels alone.

## Master / detail grids

Give each expandable row its own embedded child grid. Provide the child columns
and a (sync or async) data getter; detail grids are cached per row. With the
grid's `rowId` set, a refresh that hands back copies of the rows keeps each
open detail grid (also one scrolled out of view), with its rows, selection and
sort, instead of building and fetching it again; `refreshDetail(row)` still
drops it. A row that was collapsed at the refresh, or that left the data and
came back, gets a fresh detail grid and a new `getDetailData` call.

```ts
grid.masterDetail = {
  columns: [{ key: 'sku' }, { key: 'qty' }],       // or a (row) => columns fn
  getDetailData: (row) => fetchOrderLines(row.id),  // T[] | Promise<T[]>
  detailHeight: 240,                                // optional
};

grid.refreshDetail(row); // drop a row's cached detail grid to force a reload
```

Set `masterDetail` back to `null` to turn it off; the grid restores the
`expansion` config it had before. From the keyboard, Alt+ArrowDown opens the
active row's detail and Alt+ArrowUp closes it (also with the open panel
focused); the expansion chevrons are not tab stops. When `getDetailData` rejects
or throws, the detail shows empty and the data is requested again the next time
that detail is shown, or, with `rowId`, when a refresh moves the open detail to
the reloaded copy of its row. Style the panel with `apex-grid-enterprise::part(master-detail)` and
the nested grid with `::part(detail-grid)`.

A detail grid takes the master's `rowRecycling` setting when it is created, so
a master with `rowRecycling = false` gets record-keyed detail grids too. A
`masterDetail.configureDetail(grid, context)` hook runs after that and can
still set its own. It receives one context per detail grid, and the grid keeps
it current: `context.data` is the row the detail shows under (after a `rowId`
refresh too), so a value written from the detail back to its master row lands
on the current record, and `context.rowIndex` is updated on each render.

## Integrated charts

Render the grid's current data as an ApexCharts chart. ApexCharts is dynamically
imported, so it only loads when a chart is actually drawn.

The chart model is derived by intent: a selected **cell range** wins, otherwise the
current **view** (the flat grid, or a grouping/pivot aggregate). Friendly chart types
(`column`, `bar`, `line`, `area`, `pie`, `donut`, `scatter`, `radar`, `combo`, or
`'auto'`) map to the right ApexCharts shape.

```ts
const model = grid.getRangeChartModel();     // from the active cell selection
// or grid.getViewChartModel()               // from the current view (flat, or grouping/pivot)
// or grid.getChartModel()                   // selection if present, else view

const chart = grid.createRangeChart(container, {
  type: 'column',
  apexOptions: { /* deep-merged escape hatch */ },
});
```

Each getter takes an optional [`ChartDefinition`](#data-mapping) to control which
column is the category, which are the measures, and how rows are aggregated per
category.

### `<apex-grid-chart>` panel

A built-in chart panel with a type gallery that **live-redraws** as the selection or
view changes. Set its `grid` property; choose `mode="inline"` (embedded) or
`mode="dialog"` (a floating, draggable panel, the default). It renders in light DOM
(ApexCharts cannot render inside a shadow root).

```html
<apex-grid-chart mode="inline"></apex-grid-chart>
```

```ts
chart.grid = grid;
chart.source = 'selection'; // 'auto' (default) | 'selection' | 'view'
chart.type = 'column';      // gallery-switchable; 'auto' uses the recommended type
chart.theme = 'grid';       // 'grid' (sync palette to grid theme) | 'light' | 'dark'
```

With `theme = 'grid'` the chart takes the grid's colours and mode, and follows a live
theme change. To have the chart read an Ignite UI theme itself, as a chart beside the
grid does (the theme's series palette, tooltips and menus), load both add-ons:

```ts
import 'apex-grid/ignite-ui';
import 'apexcharts/features/ignite-ui'; // ApexCharts releases that ship it
```

The panel then passes on only what you set on the grid: the mode its `theme` attribute
names, `--ag-text-body` and `--ag-brand`. The grid never loads the ApexCharts add-on
itself: it themes every chart on the page, so that is the page's choice. With only the
grid's add-on, the chart takes the grid's colours, which follow the theme.

With `source="view"` the panel becomes a **live companion**: it charts the whole
current view and redraws automatically as you sort, filter, or edit the grid, with no
cell selection required.

The enterprise grid also adds a **"Create chart"** toolbar button that opens the
panel in a dialog. Each click mints an **independent** chart panel, so several charts
(each a frozen snapshot of the data at creation) can sit side by side without
disturbing one another. The panel and toolbar button require `<apex-grid-chart>` to be
registered (the `/define` entry does this for you).

Ways to start a chart, and a few panel niceties:

- **On a selection** of more than one cell, or of a single number, a floating **Create
  chart** button appears in the lower-right corner of the visible part of the grid body
  (never over the paginator), and **Alt+F1** charts the current cell range from the
  keyboard. The button hides while the grid is scrolled out of view, hidden (a tab with
  `display: none`) or under a fixed bar of the page.
- **On a grouped / pivoted view** the right-click menu offers **"Chart this view"**
  (it charts the group/pivot model); with a plain selection it offers **"Chart range"**.
- The type gallery is grouped (cartesian / circular / statistical) with an icon per
  type; **Auto** is a "Suggested" badge. A dialog chart's heading **auto-titles** from
  the mapping ("Revenue by Region") and is **double-click-to-rename**.

**Large ranges and views.** A chart draws at most its first 500 categories, so a chart
of a large range or view opens at once instead of stalling the page, and the panel then
says so ("Showing the first 500 of 15,000 categories", the `chart.truncated` locale key).
A live `source="view"` panel applies the same budget on every redraw. Set `maxCategories`
(or the `max-categories` attribute) on a panel to change it, or
`ApexGridChart.defaultMaxCategories` for every panel that sets none, the ones the grid
opens included; `Infinity` draws every category. Past 100 categories the category axis
labels an evenly spaced sample and data labels are off, as a label per point no longer
fits. `renderChart()` and `createRangeChart()` take the same `maxCategories` option.

```ts
import { ApexGridChart } from 'apex-grid-enterprise';

ApexGridChart.defaultMaxCategories = 1000; // every chart panel from now on
chart.maxCategories = Infinity;            // this panel: draw every category
```

### Floating panels and the keyboard

A dialog chart panel and the Ask AI dialog float beside the live grid, so they are
non-modal: you can keep working in the grid, or in another panel, while one is open.

A grid inside a modal `<dialog>` (opened with `showModal()`) or an open popover keeps
these panels, the context menu and the Create chart button usable: they open inside that
dialog or popover, above it, instead of on the page behind it. Escape in a panel or menu
closes only that panel or menu, and closing the dialog closes them.

Where the browser supports the Popover API, the context menu, a chart's Format, Data and
Export popovers, and the chart and Ask AI panels of a grid inside a dialog or popover join
the top layer, each held in an empty `[data-apex-overlay]` element. The Format, Data and
Export popovers sit inside such an element within the panel in every browser, so a child
combinator stops reaching them even where the Popover API is missing. The overlay itself is
not a popover, so page rules for `[popover]` or `:popover-open` neither move nor restyle
it, and a `[popover]::backdrop` rule does not dim the page behind it. The theme tokens
reach them as on any element. Use a descendant selector to reach them
(`body .apex-grid-context-menu`, not `body > .apex-grid-context-menu`), and to change a
property the grid sets on them (padding, border, background, font) use a selector more
specific than the grid's own, for example `body .apex-grid-context-menu` or
`html apex-grid-chart [part="format-menu"]`. The menu's height is left to you:
`.apex-grid-context-menu { max-height: 240px; overflow: auto; }` caps and scrolls a long menu.

| Key | In a floating panel | In the grid |
| --- | --- | --- |
| **F6** | Moves focus to the next older open panel, and from the oldest back to the grid's active cell | Moves focus to the most recently opened panel |
| **Shift+F6** | Moves the other way | Moves focus to the oldest open panel |
| **Escape** | Closes the panel (or its open popover first) and returns focus to where it came from | |
| **Tab** | Moves on in page order; it does not wrap inside the panel | |
| **Arrow keys** | On **Move panel**: moves the panel 10px. On **Resize panel**: changes its width or height by 10px | |
| **Shift+Arrow** | The same in 50px steps | |

Each panel's header also has a **Back to grid** button that returns focus to the
grid's active cell, for browsers that keep F6 for their own address bar. Screen
readers announce the panel as a dialog with its F6 hint. A panel you mount
yourself in `mode="dialog"` returns to its bound grid on F6, but only panels the
grid opened (the toolbar buttons, Alt+F1, the context menu) take part in F6 from
the grid. The two strings are the `panel.backToGrid` and `panel.shortcutHint`
locale keys.

To move or resize a panel without a pointer, Tab to the **Move panel** button at
the start of its header or the **Resize panel** grip in its bottom corner and use
the arrow keys. Left and Right follow the screen, also in a right-to-left page,
where the grip sits in the bottom-left corner and grows the panel leftward. The
panel stays inside the viewport and never shrinks below 240 by 120px. Once the
keys stop, the new position or size is announced through the grid. A pointer
drag on the header still moves the panel, and dragging the grip resizes it (the
grip replaces the chart panel's native resize corner). The controls are the
`move-handle` and `resize-handle` parts, and their strings are the `panel.move`,
`panel.moveHint`, `panel.moved`, `panel.resize`, `panel.resizeHint` and
`panel.resized` locale keys. Inline panels have neither control.

### Data mapping

`ChartDefinition` (the panel's `definition` property, or an argument to the model
getters) controls how the grid maps to the chart. Every field is optional: the empty
default keeps the automatic mapping (first non-numeric column is the category, every
numeric column a series, summed per category), so a mapping UI can seed itself from the
default and override only what changes.

```ts
chart.definition = {
  category: 'region',            // column key for the X axis
  measures: ['revenue', 'deals'],// column keys plotted as series
  aggregation: 'sum',            // 'sum' | 'avg' | 'count' | 'min' | 'max' | 'median'
                                 // (or a per-measure map { revenue: 'sum', deals: 'avg' })
  secondaryMeasures: ['deals'],  // draw these on a secondary (opposite) value axis
};
```

The panel surfaces all of this in a **Data** popover in the toolbar: a category
picker, a checkbox per numeric column (with a per-series **2nd axis** toggle for
measures on a different scale, e.g. revenue vs. headcount), and the aggregation. The
columns it offers come from `grid.getChartFields(source, definition)` (`{ key, label,
numeric }[]`), so a custom mapping UI can read the same list. Both arguments are
optional: `source` (`'view'` by default, or `'selection'` / `'auto'`) picks the columns
the chart of that source reads, and `definition` decides for `'auto'` whether the range
or the view wins, as `getChartModel` does. The popover is hidden for snapshot charts
(`staticModel`) and while grouping/pivot is active (those views carry their own
aggregation).

### Calculated fields

A **calculated field** plots a series from a formula over the other columns, with no
extra grid column. The formula uses the enterprise formula engine with **A1**
references, where the letters map to the numeric columns in display order (`A1` = first
numeric column, `B1` = second, …; row is always `1` — one aggregated value per column
per category):

```ts
chart.definition = {
  category: 'department',
  measures: ['salary'],
  calculatedFields: [{ name: 'Bonus %', formula: 'B1 / A1 * 100' }], // bonus / salary * 100
  secondaryMeasures: ['Bonus %'], // a calc field can sit on the secondary axis (by its name)
};
```

Each field is evaluated **per category over the aggregated values** (aggregate-then-
evaluate, i.e. the ratio of totals — the convention in Excel PivotTable calculated
fields, Power BI measures, and Tableau). The Data popover has an editor (name + a
live-validated formula input with an `A1 = column` legend); calc fields ride through
`toJSON` / `restore` in the definition. `isValidChartFormula(formula)` and
`computeCalculatedSeries(...)` are exported for building your own UI.

### Format popover

The toolbar's **Format** popover surfaces the handful of options users change most
often, layered over `apexOptions` so it only touches the keys you set. Like the
Data and Export popovers, it closes with Escape, with its toggle, with a click, tap
or right-click outside it, or when focus moves into another floating panel (a chart
opened with Alt+F1, the Ask AI panel, or F6 to one); dragging or resizing the chart dialog, or panning the
page with a finger, leaves it open. All are available programmatically via the
`format` property (`ChartFormat`):

```ts
chart.format = {
  colors: ['#2563eb', '#16a34a'], // per-series, in series order; unset series use the palette
  legend: true,
  dataLabels: false,
  gridlines: true,
  numberFormat: 'currency',       // 'none' | 'currency' | 'percent' | 'thousands'
  axisTitles: { x: 'Department', y: 'Salary (USD)' },
  referenceLine: 100_000,         // dashed target/threshold on the value axis
  referenceBand: { from: 80_000, to: 100_000 }, // shaded target range
  trendline: true,                // least-squares trend overlay on the first series
  forecast: 3,                    // project N future periods as a continuation line
  forecastBand: true,             // add a ~95% prediction band around the forecast
};
```

Series without a color in `colors` take `apexOptions.colors`, then the theme
palette, so picking one color in the Format popover leaves the others as drawn.
`trendline`, `forecast` (whole periods, 0 to 1000) and `forecastBand` apply to
column, line and area charts; other types, horizontal bars included, ignore them
and the popover hides those controls.

`trendline`, `forecast`, and `forecastBand` are also exposed as the pure functions
`linearTrend()`, `linearForecast()`, and `linearForecastBand()`, and `ChartFormat` ↔
ApexCharts translation as `formatToApexOptions()`, so you can drive them without the
panel.

### Export

The toolbar's **Export** menu (and the matching methods) save the chart as a raster
**PNG**, a scalable **SVG**, or copy it to the clipboard as an image:

```ts
await chart.exportImage('png'); // or 'svg'
await chart.copyImage();        // PNG to the clipboard
```

### Save & restore

`toJSON()` returns a plain-JSON `ChartConfig` (type, source, mapping, format, heading,
cross-filter, and any frozen snapshot) that an app can persist anywhere and reapply
with `restore()`. `apexOptions` is excluded (it is author code and may hold functions),
so bind it and `grid` separately.

```ts
const config = chart.toJSON();            // JSON-safe; JSON.stringify(chart) works too
localStorage.setItem('myChart', JSON.stringify(config));

// later
chart.grid = grid;
chart.restore(JSON.parse(localStorage.getItem('myChart')!));
```

### Cross-filtering

Set `cross-filter` (the attribute or the `crossFilter` property) to turn the panel
into a filter surface: clicking a chart segment filters the underlying grid rows to
that category, and clicking it again toggles the filter off. The chart reads the
grid's **full, unfiltered** data, so every category stays on the chart instead of
collapsing to the filtered subset.

```html
<apex-grid-chart cross-filter></apex-grid-chart>
```

```ts
chart.crossFilter = true;
chart.selectCategory(0); // programmatic form of clicking the first segment
```

The filter is applied with a self-contained, **type-independent** equality operation
(a `logic` predicate rather than a named operand), so it matches regardless of the
category column's declared type. Turning `crossFilter` off (or disconnecting the
panel) drops any filter it applied.

## Context menu

A right-click **context menu** on cells and column headers, also opened from each
column header's kebab (three-dot) button so the actions are discoverable without a
right-click. The kebab and the right-click menu show the same items. Enabled by
default; set `context-menu="false"` (the attribute) to turn it off, or assign a
`ContextMenuConfig` (via the `contextMenu` property) to replace the items.

```ts
grid.contextMenu = false; // disable

grid.contextMenu = {      // or replace the items
  items: (target) => [
    // grid.sort() adds to the current sort; { replace: true } sorts by this column only
    // (apex-grid 5.3.0 and later; before it, call grid.clearSort() first).
    { id: 'sort-asc', label: 'Sort ascending', run: () => grid.sort({ key: target.column.key, direction: 'ascending' }, { replace: true }) },
    { id: 'copy', label: 'Copy', separatorBefore: true, run: (t) => copyCell(t) },
  ],
};
```

`ContextMenuConfig<T>` is `{ items?: ContextMenuItem<T>[] | ((target: ContextMenuTarget<T>) => ContextMenuItem<T>[]) }`,
where a `ContextMenuItem<T>` is `{ id, label, run?, disabled?, submenu?, separatorBefore? }`
(provide a `submenu` for a nested menu, or a `run` callback for a leaf). The `target`
is `{ kind: 'cell' | 'header', column, row?, rowIndex? }`.

The built-in default items are **sort ascending / descending / clear sort** (only on
sortable columns, and not while a manual row order is active), **pin to start / pin to
end / unpin**, **hide column**, and (on cell targets) **copy**. Menu sorts replace the
current sort like a header click and fire the cancellable `sorting` and the `sorted`
events; menu pins go through `pinColumn`, so `columnPinning` and `columnPinned` fire.
A right-click inside a master-detail child grid opens that grid's own menu, and one
inside a text field of a cell editor keeps the browser's menu. On header
targets, when the grouping module is present, the menu also offers **group by this
column**, **un-group all**, and **expand / collapse all groups** (the
`contextMenu.groupBy`, `contextMenu.ungroupAll`, `contextMenu.expandGroups` and
`contextMenu.collapseGroups` locale keys). When you leave
`contextMenu` at its default (rather than supplying your own `items`), the menu also
appends a **"Chart range"** submenu whose entries (Column, Bar, Line, Area, Pie, Donut,
Combo, Auto) chart the current cell-range selection in the chart dialog.

To tweak the items per target without replacing the whole set, listen for the
cancellable `apex-context-menu-opening` event: its `detail.items` array is prefilled
with the resolved items (the defaults, unless you supplied your own) and is mutable, so
you can push, splice, or `preventDefault()` before the menu opens.

```ts
grid.addEventListener('apex-context-menu-opening', (event) => {
  event.detail.items.push({ id: 'custom', label: 'My action', separatorBefore: true, run: () => {} });
});
```

The feature is the `contextMenuModule` (id `context-menu`); the `/define` entry
includes it.

## Infinite (server-side) row model

Stream large remote datasets without loading every row into memory. The grid
fetches fixed-size blocks on scroll and delegates sort, filter, and quick-search
to your backend.

```ts
grid.infiniteRowModel = {
  datasource: {
    async getRows({ startRow, endRow, sortModel, filterModel, quickFilter, advancedFilterModel }) {
      const { rows, total } = await fetchPage(startRow, endRow, {
        sortModel, filterModel, quickFilter, advancedFilterModel,
      });
      return { rows, rowCount: total }; // omit rowCount for "infinite" mode
    },
  },
  blockSize: 100, // default 100
};

grid.isRowLoading(row); // true for not-yet-loaded placeholder rows (render skeletons)
grid.refreshRows();     // refetch after a server-side mutation
```

The grid emits `apex-rows-loaded` (`detail: { rowCount, exact, loadedBlocks,
blockSize }`) so you can show live load status.

**Selection across a reload.** A sort, a filter, a quick filter or
`refreshRows()` reloads the rows from the first block. Selected and expanded
rows stay selected and expanded meanwhile, and each one is matched again when a
loaded block brings it back: the same object keeps its checkbox and its open
detail panel. When `getRows` returns new objects on every fetch (JSON from a
server, say), set `rowId` so the selection and the open details move onto the
reloaded copies; without it a reloaded row is a different row, and the old
object stays in `selectedRows` with nothing ticked on screen. Row pins, the
manual row order and undo history do not carry over a reload.

A saved `selectedRows` or `expandedRows` value assigned before the model's
first block loads (rows restored from storage at startup, with `rowId` set)
waits the same way: each row stays selected or expanded until the block that
has its id loads, however far down it is. A row whose id never comes back stays
until the model is replaced, or, once the model is switched off, until the next
`data` replace. While the grid shows no row (the server answered with none),
the header checkbox stays clear and Select all does nothing. Over a grid that
shows rows, a value assigned with the switch to the model leaves with those
rows instead, so empty the grid first: set `data` to `[]`, await
`grid.updateComplete`, then assign the saved value and the row model together.

Only that first load waits. A value assigned later (a saved view applied after
startup, say) is matched against the loaded rows when it is assigned and again
at the next block load or reload: a row they do not have then leaves and is
reported by `rowSelected` or `rowExpanded`. Assign it once the reload has
loaded rows, since while a reload is still loading a row can leave before the
reload brings it back. `apex-rows-loaded` also fires when the reload starts, so
check the data in the listener:

```ts
grid.addEventListener('apex-rows-loaded', function apply() {
  if (!grid.data.some((row) => !grid.isRowLoading(row))) return; // still loading
  grid.removeEventListener('apex-rows-loaded', apply);
  grid.selectedRows = saved.selectedRows;
});
grid.sortExpressions = saved.sort;
```

**Failed requests.** When `getRows` rejects, the grid fires
`apex-rows-load-failed` (`detail: { startRow, endRow, error, retrying }`) and
retries the block: by default up to 2 more times, after 1000 ms and then
2000 ms. Set `maxRetries` (0 turns retrying off, at most 10) and `retryDelay`
(the first wait in milliseconds, doubled each time) on the config. After the
last attempt the rows stay placeholders until `refreshRows()` or a sort or
filter change. The same options and an `apex-server-rows-load-failed` event
(`detail: { groupKeys, startRow, endRow, error, retrying }`) apply to
`serverSideRowModel`.

```ts
grid.infiniteRowModel = { datasource, maxRetries: 0 }; // report failures, never retry
grid.addEventListener('apex-rows-load-failed', (e) => showError(e.detail.error));
```

### Server-side grouping + aggregation

For the analytics case, `serverSideRowModel` groups and aggregates **on the
server**: the grid asks for one group level at a time and lazily fetches a
group's children when it is expanded. Group rows show server-computed aggregates
under an auto group column.

```ts
grid.serverSideRowModel = {
  datasource: {
    async getRows({ groupKeys, rowGroupCols, valueCols, sortModel, filterModel, quickFilter, advancedFilterModel }) {
      // groupKeys is the value path of the parent being expanded ([] = top level).
      // Return group rows (with the grouped value + aggregates) when
      // groupKeys.length < rowGroupCols.length, else the leaf rows.
      return {
        rows: await fetchLevel(groupKeys, rowGroupCols, valueCols, {
          sortModel, filterModel, quickFilter, advancedFilterModel,
        }),
      };
    },
  },
  rowGroupCols: ['region', 'department'],
  valueCols: { salary: ['sum'] },
};

grid.expandServerGroup(['EMEA']);          // programmatic expand/collapse
grid.collapseServerGroup(['EMEA']);
grid.refreshServerSide();                  // reload after a server-side mutation
grid.isServerSideRowModel;                 // boolean
```

Group rows carry `aria-level` / `aria-expanded` for screen readers, and
Alt+ArrowDown / Alt+ArrowUp expand / collapse the active group row from the
keyboard (with `serverSideRowModelModule`, which `/define` includes). The grid
emits `apex-server-rows-loaded`. Mutually exclusive with `infiniteRowModel` and
client `groupBy` / `pivotOn` (the server owns shaping).

`refreshServerSide()`, a sort and a filter reload the top level and collapse
every group, and keep the selected and expanded rows as the infinite row model
does: a leaf stays selected until its group is expanded again and its block
loads, and with `rowId` set the selection moves onto the reloaded copy. A saved
value assigned before the model's first block loads waits the same way, and one
assigned later follows the same rules (with the same check on
`apex-server-rows-loaded`).

**Server-side pivot.** Add `pivotCols` to pivot on the server: the grid passes
`pivotCols` + `pivotMode` to `getRows`, and the server returns the generated
value columns in `pivotResultFields` (plus optional `pivotResultGroups` for
spanning headers), which the grid installs.

```ts
grid.serverSideRowModel = {
  datasource,
  rowGroupCols: ['region'],
  pivotCols: ['department'],       // ⇒ pivotMode; server returns pivotResultFields
};
```

**Intra-group pagination.** By default a group's children load in one request.
Set `blockSize` to load them a window at a time: the grid passes `startRow` /
`endRow` to `getRows`, sizes the group from the returned `rowCount`, renders
not-yet-loaded rows as placeholders, and fetches the next block as you scroll
into it. Use `grid.isRowLoading(row)` to detect a placeholder (e.g. for a
skeleton).

```ts
grid.serverSideRowModel = {
  datasource,                      // getRows now receives { startRow, endRow, ... }
  rowGroupCols: ['region', 'department'],
  valueCols: { salary: ['sum'] },
  blockSize: 100,                  // children fetched 100 at a time; return `rowCount`
};
```

## AI Toolkit

Drive the grid in natural language. A prompt becomes a schema-validated state
change applied through `setState()` with a one-click undo, plus a read-only Q&A
mode. By default it runs on a **built-in deterministic rule engine**: offline, no
key, no network. You can add an optional LLM (a first-class Anthropic/Claude
reasoner is included) that the grid escalates to only when the rule engine is not
confident. The whole toolkit is an enterprise feature; it builds on the community
grid's `getSchema()` / `setState()` foundation.

### What it understands

The rule engine covers a documented set of commands and questions. Use these and
they work instantly and offline; anything outside the set escalates to your LLM
reasoner (if you configured one) or is reported honestly (see below). It never
guesses silently. The rule engine reads English prompts and answers in English
whatever `localeText` says (the panel itself follows `localeText`), and a custom
or LLM reasoner gets the grid's `localeText` as `ctx.locale` to answer in the
grid's language.

- **Sort:** "sort by revenue, highest first", "sort by price high to low", "order by name",
  "reverse the sort".
- **Group / ungroup:** "group by region", "ungroup".
- **Filter:** "filter status = open", "only show EMEA", "remove rows where salary
  is under 70000", "keep only rows with amount over 100". Removal keeps the
  complement (it inverts the operand, or reports that it cannot). A filter adds
  to the active filters and replaces only one on the same column.
- **Columns:** "hide the notes column", "show salary", "pin name to the left".
- **Search:** "search Acme".
- **Pivot / aggregate:** "pivot on region", "sum of revenue".
- **Pagination / export:** "page 2", "page size 50", "export as csv".
- **Reset / undo:** "reset", "undo", "clear all filters" (column filters and the
  quick filter only), "reset sort".
- **Read-only questions:** "how many rows", "highest / lowest / average salary",
  "min, max and median of bonus", "average salary by department", "who has the
  highest salary", "top 5 by revenue", "which region has the highest total sales".

Compound requests are supported in one sentence: "group by department, then sort
by salary and remove all rows under 70000" applies three steps atomically with a
single undo.

### Running a prompt

```ts
const result = await grid.runPrompt('group by region, then sort by revenue, highest first');
if (result.mode === 'control') {
  console.log(result.applied);  // e.g. ['group', 'sort']
  console.log(result.warnings); // anything dropped or unmapped, each with a reason
  result.undo();                // one-click revert
}

// Read-only question; the grid is not changed.
const answer = await grid.runPrompt('which region has the highest average revenue?', { mode: 'ask' });
// answer.mode === 'ask'; answer.answer is the text reply
```

`runPrompt` validates every planned change against the schema (dropping anything
out of vocabulary, with a reported reason), applies it via the defensive
`setState()`, and returns an idempotent `undo()` that restores the prior
snapshot. Ask mode never mutates the grid.

### Honest fallback (no silent no-ops)

When a prompt cannot be mapped to a grid action and no LLM reasoner is
configured, `runPrompt` **abstains** rather than silently doing nothing or
guessing:

```ts
const result = await grid.runPrompt('teleport the widget sideways');
// result.mode === 'ask', result.abstained === true
// result.answer is a short "I could not turn that into a grid action" note
```

The panel renders this as a distinct message (with a hint) instead of an empty
result. Confidence is calibrated on how much the prompt actually grounds against
your schema, so a near-miss command scores low and either escalates to your LLM
reasoner or abstains, instead of returning a confident wrong answer.

### Optional LLM escalation

Leave `runPrompt` as is for the offline rule engine. To also handle prompts the
rules cannot map, assign a `Reasoner`. The grid tries the rule engine first and
escalates only when it is unsure, so simple requests stay instant and offline.

```ts
import { createClaudeReasoner, createLLMReasoner } from 'apex-grid-enterprise';

// Production: your backend holds the key and calls Anthropic; the browser never sees it.
grid.aiReasoner = createClaudeReasoner({ endpoint: '/api/grid-ai' });

// Development only: call Anthropic from the browser. This exposes the key to the page.
grid.aiReasoner = createClaudeReasoner({ apiKey: '...', dangerouslyAllowBrowser: true });

// Or bring any provider by implementing a single completion function.
grid.aiReasoner = createLLMReasoner({ complete: async (req) => ({ patch: /* ... */ }) });
```

The Claude direct transport dynamically imports `@anthropic-ai/sdk` (an optional
peer dependency), defaults to `claude-opus-4-8` (configurable), and uses tool use
so the model returns a state patch shaped by the grid's schema (`toJSONSchema`).
The proxy transport POSTs `{ prompt, mode, schema, data, rowCount }` to your
endpoint, where `data` holds only the visible columns' values for a bounded row
sample and `rowCount` is the number of rows loaded in the grid. It returns
`{ patch?, answer? }` (`answer` a string, `patch` an object; any other shape
rejects). Every provider receives the same projected rows, and the request's
`signal` aborts when the user cancels. Prefer the proxy for production. Install the
SDK only when you use the direct transport:

```bash
npm install @anthropic-ai/sdk
```

The package's type declarations never reference the SDK, so a TypeScript app
type-checks without it installed. The `client` option takes the client of any
SDK version the package supports (`new Anthropic()`), or any object with a
`messages.create(body, options)` method. `buildControlRequest` /
`buildAskRequest` return a `ClaudeRequest`, which SDK 0.73.0 and later also
accept as a `messages.create` body type; older SDK types have no adaptive
thinking, so passing it to their `messages.create` yourself is a type error.

The AI runtime is loaded on demand, on the first `runPrompt` / `previewPrompt`, so
a grid that never runs a prompt bundles none of it.

### Prompt panel

`<apex-grid-ai>` is a ready-made prompt UI. Bind it to a grid and it drives
`runPrompt` for you, showing what changed (with an Undo button), the answer in
ask mode, or the honest fallback when a prompt could not be mapped.

```html
<apex-grid-ai mode="inline"></apex-grid-ai>
```

```ts
document.querySelector('apex-grid-ai').grid = grid;
```

`mode="inline"` renders in place; `mode="dialog"` (the default) is a floating,
draggable panel. The enterprise grid also adds an **"Ask AI"** toolbar button
that opens the panel in a dialog (the `/define` entry registers the element).
The dialog is non-modal: see [Floating panels and the keyboard](#floating-panels-and-the-keyboard)
for F6, Escape and the Back to grid button.

### How it stays safe

The control path is guarded in layers: an LLM is constrained by the grid's schema
(`toJSONSchema`), anything out of vocabulary is stripped before it is applied
(each drop reported), the defensive `setState()` drops and reports the rest, and
every change is one click undoable. Ask mode is read-only, and an unmappable
prompt abstains instead of acting.

---

## Formulas

Spreadsheet-style formulas in a cell. Mark a column `allowFormula` (and
`editable`); a cell whose edited text starts with `=` is parsed, stored, and its
computed result becomes the cell value. Because the value stays canonical in
`row[key]`, sorting, filtering, aggregation, export, and charts all keep working
on the result.

```ts
grid.columns = [
  { key: 'qty', headerText: 'Qty', type: 'number', editable: true },
  { key: 'price', headerText: 'Price', type: 'currency', editable: true },
  { key: 'total', headerText: 'Total', type: 'currency', editable: true, allowFormula: true },
];

// Type "=B1*C1" into a Total cell, or set it programmatically:
grid.setFormula(grid.data[0], 'total', '=B1*C1');
grid.getFormula(grid.data[0], 'total'); // '=B1*C1'
grid.clearFormula(grid.data[0], 'total');
grid.recalculateFormulas();
```

A formula typed with an input method in full-width mode works too: a leading
`＝` counts as `=`, and full-width letters, digits and operators (`（）：，＋－＊／`)
read as their ASCII forms outside string literals, so `＝ＳＵＭ（Ａ１：Ａ３）＊２` is
stored as `=SUM(A1:A3)*2`. Text inside `"..."` and plain values are kept as
typed. Enter and Escape that confirm or cancel a conversion do not commit or
leave the edit.

### References (A1 over the data)

Columns map to letters by configuration order (`A` is the first column,
including hidden ones); rows are 1-based over the source `data`. So `B2` is the
second data row, second column. References bind to the data, not the rendered
view, so a formula keeps its meaning across sort, filter, column reorder, and
paging. Ranges (`A1:B3`) expand to value lists for functions.

References are **relative** by default; a `$` fixes an axis (`$A$1` fixes both,
`$A1` the column only, `A$1` the row only). Relative references shift when a
formula is filled or pasted to another cell; absolute axes stay put. A reference
always resolves to a concrete cell, so recalculation itself is unaffected by
relative-ness.

Identity: formulas belong to rows. When rows are reordered, removed or replaced,
each formula moves with its row (matched by the grid `rowId` when set, else by
object identity) and its relative references shift by the move, as a fill would.
References to other rows shift with the formula; they do not follow the row they
pointed at. A new row object at a formula's old position (an immutable copy, a
reload without `rowId`) keeps the formula only while it still holds the value the
formula computed there, so a reload never writes a result over a literal that
differs from it. A literal that happens to equal that result takes the formula.
Set a `rowId` to keep formulas through any reload. A formula on a row `rowId`
gives no id for (an unsaved draft) stays with that row as it would without
`rowId`, and is saved in state by data index.

`getState` saves the formulas of `allowFormula` columns (by `rowId` when one is
in effect, with the data index it was saved at as `origin`). `setState` skips an
entry whose row does not resolve, whose source does not parse, or whose column
lacks `allowFormula`, and reports each in `SetStateResult.warnings` (with
`strict`, the first one throws before any formula changes). Fill and paste write
formulas only into editable `allowFormula` columns (with `editing.enabled`);
`setFormula` from app code may target any column, but such formulas are not
saved, and `setState` (and so an AI undo) replaces only the formulas of
`allowFormula` columns, leaving them in place.

### Authoring

While editing a formula (after typing `=`):

- **Autocomplete**: typing a function name shows a suggestion list (built-ins +
  your custom functions). Up/Down to move, Enter/Tab or click to accept (inserts
  `NAME()` with the caret between the parentheses), Escape to dismiss.
- **Click-to-insert**: click any grid cell to insert its reference at the caret;
  Shift-click inserts an absolute `$A$1`.
- **Drag-to-insert a range**: press on a cell and drag across the grid to insert
  a live `A1:C3` range reference; a dashed marquee tracks the cells as you drag.
  Clicking again re-picks the reference (replaces it); type an operator to add a
  second one. Escape backs out of a just-picked reference without leaving the edit.
- **F4 absolute/relative**: with the caret on a reference, press F4 to cycle its
  `$` markers: `A1 -> $A$1 -> A$1 -> $A1 -> A1`.

Point-and-click reference entry is **mouse-driven**: while editing, the arrow keys
always move the text caret and never start referencing cells.

**Drag-to-fill and paste** rewrite a formula's relative references by the
row/column delta to the new cell (absolute `$` axes are preserved):

```ts
// Drag the fill handle, or do it in code: copy total[0]'s formula down.
// Needs editing.enabled and an editable allowFormula column.
grid.selectRange({ row: 0, column: 'total' });
grid.fillTo({ row: 4, column: 'total' }); // =B1*C1 becomes =B2*C2, =B3*C3, ...
```

Copying a range and pasting it back inside the same grid re-offsets the source
formulas (a plain-text clipboard cannot carry formulas, so cross-app paste stays
literal).

### Reference highlighting

While a formula cell is being edited, every cell the formula references lights up in
the grid, and each distinct reference gets its own color (a small palette cycles), so
`=B2*C2` highlights B2 and C2 differently, spreadsheet-style. The highlight tracks the
text as you type (invalid mid-edit input keeps the last good highlight) and clears when
the editor closes. It is applied as a `data-formula-ref` cell decoration, so you can
theme the colors with CSS.

To make those references easy to read, spreadsheet coordinates (a row-number gutter
plus `A` / `B` / `C` column letters) are shown by **default** for any grid that has
`allowFormula` columns. Reserving the gutter up front means entering a formula never
shifts the layout: the gutter would otherwise pop in on the first edit and nudge every
column. An explicit `coordinateHints` you set afterwards is left untouched.

### Functions

Built in:

- Math: `SUM`, `AVERAGE` (alias `AVG`), `MIN`, `MAX`, `COUNT`, `COUNTA`, `ROUND`,
  `ROUNDUP`, `ROUNDDOWN`, `ABS`, `MOD`, `POWER`, `SQRT`, `INT`, `SIGN`.
- Logical: `IF`, `AND`, `OR`, `NOT`.
- Text: `CONCAT` (alias `CONCATENATE`), `LEN`, `LEFT`, `RIGHT`, `MID`, `TRIM`,
  `UPPER`, `LOWER`.

Operators: `+ - * / ^ %`, comparisons `= <> < > <= >=`, and text concatenation
with `&`. `IF` short-circuits, so `IF(B1=0, 0, A1/B1)` is safe. Register your own:

```ts
grid.registerFormulaFunction('TAX', (args) =>
  typeof args[0] === 'number' ? args[0] * 0.2 : 0
);
// =TAX(B1)
```

### Error values

Errors are first-class cell values that render as their code and are excluded
from numeric aggregates: `#REF!` (bad reference), `#NAME?` (unknown function),
`#DIV/0!`, `#VALUE!` (type error), and `#CYCLE!` (circular reference). An error
operand propagates.

### Recalculation and persistence

Editing any referenced cell recomputes its dependents in dependency order (a
real dependency graph with cycle detection, not a full sweep); undo or redo of a
value edit recomputes too. Formulas serialize under `modules.enterprise.formulas`
in `getState()` and restore (and recompute) on `setState()`.

### Show formulas

Set `showFormulas` (the `show-formulas` attribute or the property) to display
each `allowFormula` cell's source instead of its computed value, the spreadsheet
"show formulas" view. The computed values are untouched, so turning it off
restores the normal display; a user-provided `cellTemplate` is never overridden.

```ts
grid.showFormulas = true; // reveal sources; set back to false to restore
```

### Export formulas

`exportToCSV` and `exportToXLSX` accept a `formulas` option: when set, cells that
hold a formula export the formula rather than the computed value; other cells
export normally. `exportToXLSX` writes real formula cells that keep the computed
value, so the workbook shows it before it recalculates.

Each reference is moved to where its cell sits in the file: below the header
row and in the exported row and column order, so `=A1*B1` on the first data row
is written `=A2*B2`. The formula is written as a spreadsheet reads it, with the
same result: `%` becomes `MOD`, `AVG` becomes `AVERAGE`, `CONCATENATE` over a
range becomes `CONCAT`, and a sign over a power or a power exponent keeps its
parentheses (`=-(A2^2)`). A formula exports its
computed value instead when it reads a cell the export leaves out (a hidden
column, a filtered row, a `columns` subset), reads a range the export reorders
(a sort), or calls a function registered with `registerFormulaFunction`.

```ts
grid.exportToCSV({ filename: 'budget', formulas: true });
grid.exportToXLSX({ filename: 'budget', formulas: true });
```

### Deferred

Range+criteria functions (`SUMIF` / `COUNTIF` / `AVERAGEIF`) need a different
argument-grouping convention and are deferred to a later tier, along with array
formulas and cross-sheet references.

---

## Licensing

Licensing is offline and non-hostile: without a Premium (or higher) key the grid
keeps working but renders a trial watermark, with no network calls and no hard
blocking. Premium, Embedded and OEM keys remove it. A valid Pro key or a free
Community key does not, because the enterprise grid is sold from Premium up;
such a key logs one console warning per page saying its plan does not include
the enterprise grid.
Set the key once (globally) before or after the grid renders:

```ts
import { ApexGridEnterprise } from 'apex-grid-enterprise';

ApexGridEnterprise.setLicense('APEX-…'); // removes the watermark on all instances
```

`ApexGridEnterprise.setLicense` and `ApexGrid.setLicense` set the same page-wide
ApexCharts key, the one every Apex product reads, so one call covers the
community and enterprise grids. An enterprise grid never logs the community
grid's keyless console notice (its watermark already says it needs a Premium
key), and neither does a community grid nested in one of its detail panels.

`LicenseManager` (re-exported from `apex-commons`) is also available for advanced
use, but `setLicense` is the supported entry point.

Keys are ECDSA-signed. Verification is asynchronous (WebCrypto has no synchronous
API) while the watermark decision is synchronous, so a structurally valid key is
accepted provisionally and the grid re-checks when the signature verdict settles:
a tampered key lifts the watermark for a microtask and then gets it back. The
overlay itself is `apex-commons`' shared `Watermark`, the same one the other Apex
products paint, and it keeps the `license-watermark` part for styling.

## See also

- [`apex-grid`](https://www.npmjs.com/package/apex-grid): the community grid with
  column configuration, virtualization, sorting, filtering, pagination, pinning,
  reordering, resizing, inline editing, selection, tree data, CSV export, theming,
  and accessibility.
