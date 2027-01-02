# Apex Grid

[![Node.js CI](https://github.com/apexcharts/apex-grid/actions/workflows/node.js.yml/badge.svg?branch=main)](https://github.com/apexcharts/apex-grid/actions/workflows/node.js.yml)
[![Coverage Status](https://coveralls.io/repos/github/apexcharts/apex-grid/badge.svg?branch=main)](https://coveralls.io/github/apexcharts/apex-grid?branch=main)
[![npm](https://img.shields.io/npm/v/apex-grid.svg)](https://www.npmjs.com/package/apex-grid)

A Lit-based, framework-agnostic web component data grid. Ships as a single custom element `<apex-grid>` with a rich, opt-in feature set and full TypeScript types.

## Features

- **Row virtualization** via `@lit-labs/virtualizer`: only ~20 rows in the DOM at any time, regardless of dataset size.
- **Sorting**: single or multi-column, tri-state (asc / desc / none), per-column comparers.
- **Filtering**: per-column filter chips with string / number / boolean / date operands, plus a quick-filter (global search) input.
- **Pagination**: local slicing or remote mode with a `pageChanging` / `pageChanged` event pair; built-in `<apex-grid-paginator>`.
- **Column pinning**: pin to start or end; visual reordering only, source `columns` array is preserved.
- **Column reordering**: drag-and-drop with per-column opt-out, constrained to the column's pinning group.
- **Column resizing**: pointer-driven, with a min-width safeguard.
- **Column groups**: spanning multi-level headers over a flat `columns` array, respecting pin regions.
- **Inline editing**: cell or row mode, click or double-click trigger, per-column opt-in.
- **Cell validation**: declarative per-column `validators` (built-ins plus custom), surfaced with `aria-invalid` and an event.
- **Undo / redo**: opt-in history for cell edits, with keyboard shortcuts (Ctrl/Cmd+Z, etc.).
- **Row selection**: single or multiple, optional checkbox column, full programmatic API.
- **Row pinning**: sticky top / bottom bands rendered outside the virtualizer.
- **Row drag-reorder**: pointer and keyboard reordering with a manual order, mutually exclusive with sorting.
- **Row expansion (master-detail)**: opt-in chevron column with a `detailTemplate`.
- **Tree data (nested rows)**: `getDataPath` pattern over a flat array.
- **State & persistence**: `getState()` / `setState()` snapshot round-trip, a `stateChanged` event, and a `getSchema()` capability descriptor.
- **Localization (i18n)**: override any built-in string via `localeText`; bundled dictionaries (e.g. `esLocale`).
- **CSV export**: programmatic method plus an optional toolbar dropdown. (Excel/XLSX export is in `apex-grid-enterprise`.)
- **Toolbar**: opt-in `<apex-grid-toolbar>` with debounced quick filter and export menu.
- **Templating**: slot-based templates for cells, headers, editors, and detail panels.
- **Theming**: styled out-of-the-box; fully customizable through `--ag-*` CSS custom properties (no theme import or build step), and follows the `--apx-*` tokens shared by every Apex product. One import (`apex-grid/ignite-ui`) makes it follow an Ignite UI theme, light or dark.
- **Accessibility**: WCAG 2.2 AA semantics (`role="grid"` / `role="treegrid"`, `aria-rowcount`, `aria-colcount`, focus + keyboard navigation).
- **Provenance-signed npm releases** with OIDC trusted publishing.

---

## Quick Start

### One-call setup

```ts
import { setup } from 'apex-grid';

setup();
```

That single call registers `<apex-grid>` and adopts a default host stylesheet (`height: 100%; min-height: 240px`), also inside any shadow root a grid connects in. The grid is styled out-of-the-box; no theme CSS import is required.

### Render the grid

```ts
import { html, render } from 'lit';
import 'apex-grid/define';
import type { ColumnConfiguration } from 'apex-grid';

type User = { id: number; name: string; age: number; subscribed: boolean };

const data: User[] = [
  { id: 1, name: 'Ada Lovelace', age: 36, subscribed: true },
  { id: 2, name: 'Carl Sagan',   age: 62, subscribed: false },
  { id: 3, name: 'Grace Hopper', age: 85, subscribed: true },
];

const columns: ColumnConfiguration<User>[] = [
  { key: 'id',         type: 'number',  headerText: 'ID',         width: '80px',  sort: true, filter: true },
  { key: 'name',       type: 'string',  headerText: 'Name',       width: '240px', sort: true, filter: true },
  { key: 'age',        type: 'number',  headerText: 'Age',        width: '100px', sort: true, filter: true },
  { key: 'subscribed', type: 'boolean', headerText: 'Subscribed', width: '140px', sort: true, filter: true },
];

render(
  html`<apex-grid .data=${data} .columns=${columns}></apex-grid>`,
  document.getElementById('app')!,
);
```

```html
<style>
  apex-grid { height: 480px; }
</style>
<div id="app"></div>
```

---

## Manual setup (four steps)

If you'd rather not use `setup()`, this is what it does under the hood. Skipping any step produces a grid that "runs" but renders broken (no borders, no filter UI, or only a few collapsed rows).

### 1. Install

```bash
npm install apex-grid lit
```

### 2. Register the custom element

```ts
import 'apex-grid/define';
```

Equivalent long form:

```ts
import { ApexGrid } from 'apex-grid';
ApexGrid.register();
```

Without this, `<apex-grid>` is an inert unknown element.

### 3. (Optional) Customize the look

The grid is styled out-of-the-box; there is no theme to import. Customize it by overriding the `--ag-*` CSS custom properties on `apex-grid` or on any ancestor: `:root`, a dashboard panel, or the shadow host of a web component the grid renders in (custom properties inherit through shadow boundaries, however deep). A one-line brand override cascades to every tint:

```css
apex-grid {
  --ag-brand: #7c3aed;        /* selection, focus, accents */
  --ag-brand-strong: #6d28d9; /* hover / pressed */
  --ag-radius: 12px;          /* outer card radius */
  --ag-row-h: 40px;           /* row height */
}
```

See [`src/styles/_token-values.scss`](src/styles/_token-values.scss) for the full token list and defaults (surfaces, text, semantic state colors, typography, spacing, motion).

**Where the defaults live.** The first grid to connect adopts the token defaults into its document, on `:where(:root)`, through `adoptedStyleSheets` (no `<style>` element, so no CSP nonce). Zero specificity means any value you set wins, and `var(--ag-*)` reads in your own CSS resolve to the defaults. If you manage your own CSS, opt out with `setup({ tokenStyles: false })` and import the same defaults as a file (also the way to get them into server-rendered HTML):

```ts
import 'apex-grid/tokens.css';
```

The grid renders the same without the sheet; it carries the defaults as fallbacks. These tokens have no root default, so page CSS reading them needs its own fallback:

- `--ag-brand` and `--ag-brand-strong`, so a family `--apx-accent` (or, with the Ignite UI add-on, an Ignite UI palette) set on any ancestor still reaches the grid (see below).
- `--ag-font`, for the same reason (`--apx-font-family`, an Ignite UI font).
- `--ag-overlay` and `--ag-overlay-text` (and `--ag-dark-overlay`, `--ag-dark-overlay-text`): unset, the enterprise popups keep their own colours (see below).
- The derived washes `--ag-brand-soft`, `--ag-brand-softer`, `--ag-brand-line`, `--ag-row-hover` and `--ag-surface-alt`. The grid mixes them from the brand and surface in effect, so they follow a brand set on an ancestor. Set them only to override the mix.
- The header text tokens and the untiered progress fill (both below), which default to other tokens on the grid itself: `--ag-header-text`, `--ag-header-text-muted`, `--ag-header-text-active` (and their `--ag-dark-*` twins) and `--ag-progress-fill`.

The root defaults of the text, line and surface tokens are written as their family chain (`--ag-text: var(--apx-fore, #111827)`), so they follow a family token set on `:root` (see below).

**Dark mode.** `theme="dark"` reads its own colour inputs, `--ag-dark-*` (`--ag-dark-surface`, `--ag-dark-text`, `--ag-dark-hairline`, `--ag-dark-shadow-card`, and so on), so a light palette set on a shared ancestor never puts a white surface under the dark theme's light text. Sizing, typography, motion, the brand and the base state colours are shared by both modes. To theme both from one place, set both palettes:

```css
.dashboard {
  --ag-brand: #7c3aed;
  --ag-surface: #fdfcff;
  --ag-dark-surface: #140f24;
}
```

`theme="tinted"` mixes a little brand into the surface, gridline and muted-text values in effect, including any you set. Its row separators are the brand alone, so a tinted grid ignores `--ag-border` and `--ag-dark-border`.

**Header text.** The header rows paint `--ag-surface-elevated`, and their text has its own tokens, so a dark header band can sit on a light body:

```css
apex-grid {
  --ag-surface-elevated: #1f3d2b;        /* header background */
  --ag-header-text: #f4f1e8;             /* column labels, sort / filter / menu icons */
  --ag-header-text-muted: #c9d3c4;       /* column group labels, expand-all toggle */
  --ag-header-text-active: #f2c46d;      /* sorted label and arrow, active filter icon, focus rings */
}
```

| Token | Default | Paints |
|---|---|---|
| `--ag-header-text` | `--ag-text-body` | Column header labels and their sort, filter and menu icons, the column menu and the column filter panel |
| `--ag-header-text-muted` | `--ag-text-muted` | Column group labels, the expand-all toggle and the row-number corner (`#`, which keeps `--ag-text-subtle` until you set this) |
| `--ag-header-text-active` | unset: `--ag-brand-strong` for the label, `--ag-brand` for the icons and rings | The sorted column's label, sort arrow and multi-sort index, an active filter icon, the header's keyboard focus rings, and the filter panel's selected condition and expression chips |

Each defaults to the token it replaces, so nothing changes until you set one, and a body text colour set on an ancestor still reaches the header. Dark grids read `--ag-dark-header-text`, `--ag-dark-header-text-muted` and `--ag-dark-header-text-active`. The toolbar and paginator share the header background but keep their own text colours, and so do the enterprise chart panel's chips and hover rows that borrow it. On a dark band, set `--ag-header-text-active` to a light colour too: it also paints the header's focus rings, which otherwise stay on the brand and lose their contrast against the band. The older `--header-text-color` hook still works and wins over the tokens.

**Progress bars.** A `type: 'progress'` bar takes its fill from `--ag-progress-good`, `--ag-progress-watch` or `--ag-progress-risk` by tier, and `--ag-progress-fill` (default: the brand) when its tiers are off. Each holds a whole background, a colour or a gradient; the tier defaults are the green, amber and red gradients the bars have always had. The label beside the bar takes `--ag-progress-label-fs` and `--ag-progress-label-min-w`. See [Progress columns](#progress-columns).

**Grid edge / shadow.** By default the grid shows a flat 1px hairline edge (no drop shadow). Control it with the `--ag-grid-shadow` hook, an opt-in override that is not one of the `_tokens.scss` defaults:

```css
apex-grid { --ag-grid-shadow: var(--ag-shadow-card); }                     /* elevated floating-card look */
apex-grid[theme~='dark'] { --ag-grid-shadow: var(--ag-dark-shadow-card); } /* the same, for dark grids */
apex-grid { --ag-grid-shadow: none; }                                      /* remove the edge entirely */
```

**Enterprise popups.** `--ag-overlay` and `--ag-overlay-text` colour the popups of `apex-grid-enterprise` (filter builder, set filter, AI panel, tool panel, status bar); dark grids read `--ag-dark-overlay` and `--ag-dark-overlay-text`. Set both: the popup lines, muted text and hover wash are mixed from the two. Unset, each popup keeps its built-in colours.

**Family tokens (`--apx-*`).** The grid also reads the tokens every Apex product shares, ranked below its own: `--apx-accent` (brand), `--apx-fore` (text), `--apx-grid` (gridlines, row borders, header separator), `--apx-surface` (card and row background), `--apx-font-family` and `--apx-radius-factor`. An `--ag-*` or `--ag-dark-*` token you set wins over them, and they apply to light and dark grids alike. The brand, font and radius factor reach the grid from any ancestor. Text, lines and surface have root defaults, which resolve on `:root`: they follow a family token set on `:root` (or, with the Ignite UI add-on, which lifts those defaults, on any ancestor). `--apx-radius-factor` scales `--ag-radius`, `--ag-radius-sm` and `--ag-radius-xs` while it is set; at 1 nothing changes, the pill shape stays round, and a multi-value radius (`--ag-radius: 12px 12px 0 0`) works only without a factor.

`tokens="off"` on a grid (or `grid.tokens = false`) keeps it off the family tokens and the content it renders too. One limit without the Ignite UI add-on: an `--apx-fore`, `--apx-grid` or `--apx-surface` set on `:root` has already resolved into the text, line and surface root defaults there, which every grid reads, so that grid still shows it; set the matching `--ag-*` tokens on it, or set the family tokens on the elements they are meant for.

```css
:root {
  --apx-accent: #7c3aed;
  --apx-font-family: 'Source Sans 3', sans-serif;
  --apx-radius-factor: 0.5;
}
```

**Ignite UI.** To follow an Ignite UI theme, import the add-on once:

```ts
import 'apex-grid/ignite-ui';
```

Every grid on the page, in the document or in any shadow root, then follows the Ignite UI theme the page loads, including grids that connected before the import: the brand (`--ig-primary-*`), text and muted text, gridlines and the pinned-column edge (the gray ramp), the header, toolbar and paginator (`--ig-surface-raised`, Ignite UI 7.5 and later; on an earlier theme, which has no raised surface, the theme's surface moved slightly toward its text, so the header still stands apart from the card), the state colours, the font, and the enterprise popups (`--ig-surface-overlay` on 7.5 and later; on an earlier dark theme the grid's header colour, so they match it; else the grid's own popup colours). The card and row surfaces take the theme's surface (`--ig-surface-base` on 7.5 and later, else `--ig-surface-500`), so a dark theme's grid sits on the same neutral as the page around it. Without the add-on the grid reads no `--ig-*` token, and an Ignite UI stylesheet changes nothing.

- **Ranking:** an `--ag-*` token you set, then the family `--apx-*` tokens, then Ignite UI, then the built-in values.
- **Mode:** a grid without `theme="dark"` or `theme="light"` follows the Ignite UI variant (`--ig-theme-variant`) declared on `:root` or any ancestor (as Ignite UI themes do), and a theme swap live. `theme="light"` keeps a grid light (text, lines and the card then keep the built-in values, since a dark theme's grays are light and its surface dark) and `theme="dark"` keeps it dark. Where the browser has no container style queries, grids follow the document's variant.
- **Per grid:** `design-system="off"` (the `designSystem` property set to `false`) turns the Ignite UI colours and font off (the variant still picks the mode); `tokens="off"` (`tokens = false`) turns off the family tokens and Ignite UI, the variant included, for the grid and the content it renders.
- **Root defaults:** while the add-on is loaded, the tokens that follow Ignite UI (text, lines, surfaces, header, state colours, pinned edge) leave the root defaults, as `--ag-brand` and `--ag-font` always have, so page CSS that reads one gives its own fallback: `var(--ag-text, #111827)`.
- **Other products:** each takes its own add-on. For the `apex-grid-enterprise` chart panel to read the theme itself, also import `apexcharts/features/ignite-ui` (ApexCharts releases that ship it); the grid never loads it, since it themes every chart on the page. Without it the panel chart takes the grid's colours, which follow the theme.
- **Bundles:** the add-on registers on a shared `globalThis` slot, so it reaches every grid even when the grid and the add-on come from separately built bundles.

### 4. Size the host

`@lit-labs/virtualizer` requires a **bounded height**. Without one, the virtualizer collapses to its natural content height (~150px) and only a few rows ever render.

```css
apex-grid {
  height: 480px;   /* any explicit pixel height; % works if the parent has a height */
}
```

> [!TIP]
> `import 'apex-grid/styles.css'` ships a default rule that sets `height: 100%` with a `min-height: 240px` fallback.

> [!NOTE]
> **Very large data needs a bounded height.** A grid with a bounded height scrolls its own rows, and reaches every one of them however many there are. A grid sized to its rows instead (`height: auto`, scrolled by the page or by a container around it) grows with its rows only up to 8,200,000px, the most every browser lays out: past about 227,000 rows at the default 36px row height (`--ag-row-h`), the rows below that height are never shown. Give a grid that may hold more rows than that a bounded height.

> [!IMPORTANT]
> **Do not set `display` on `<apex-grid>`.** The component declares `:host { display: grid }` internally for its track layout (header / filter / body). Any consumer rule that sets `display` (including `block`, `flex`, `inline-block`) collapses the grid. If you accidentally do this, the grid emits a one-shot `console.warn` at startup pointing here.

### What success looks like

With the element registered and the host sized, you should see:

- **Visible borders** between rows and columns.
- **Sort arrows** (↕) next to each header when `sort: true`.
- A **filter row** below the headers with a "Filter" chip per column when `filter: true`.
- **Hover state** on rows.
- **Smooth scrolling**: DevTools shows only ~20 `<apex-grid-row>` elements at any time.

### Troubleshooting

| What you see | Likely cause |
|---|---|
| Want a different look / brand color | Step 3: override the `--ag-*` CSS variables |
| Only ~3 rows visible regardless of data size | Step 4: no bounded height, **or** consumer CSS sets `display` on `<apex-grid>` (check console for the warning) |
| Scrolling to the end stops short of the last rows (above about 227,000 rows) | Step 4: the grid is sized to its rows (`height: auto`) and scrolled by the page; give it a bounded height |
| `<apex-grid>` blank tag in DOM | Step 2: element not registered |
| A console warning on a production site that the grid has no license key | No key set: call `ApexGrid.setLicense(key)` once at app start (see [License](#license)). The grid works the same either way |
| Columns shown as literal `[object Object]` | `columns=` used as an attribute; must be a **property** (`.columns=${...}` in Lit, `[columns]=` in Angular, `:columns.prop=` in Vue, `el.columns = ...` in vanilla JS) |

> [!NOTE]
> Rows whose text wraps change height while the grid resizes or scrolls, and the browser can defer the resulting row layout by one frame. It reports each deferral as a window `error` event with the message "ResizeObserver loop completed with undelivered notifications" (older browsers say "ResizeObserver loop limit exceeded"). The event is benign, so the first grid to connect adds one window `error` listener that cancels any message containing "ResizeObserver loop" (Safari then stops logging it) and stops the listeners added after it from seeing it. Every other error passes through untouched. Listeners added before the first grid connects, such as error monitoring set up at page start, still receive it, and the same message raised by your own code is quieted as well, since the browser does not say which observer raised it.

---

## Features in depth

Each feature below is fully opt-in: you only pay for what you turn on. Snippets assume `const grid = document.querySelector('apex-grid')!`.

### Sorting

```ts
const columns = [
  { key: 'name', sort: { caseSensitive: true } },         // UI sort, case-sensitive
  { key: 'age',  sort: true },                            // UI sort
];

grid.sortConfiguration = { multiple: true, triState: true };
grid.sortExpressions = [{ key: 'age', direction: 'descending' }]; // initial state
grid.sort({ key: 'age', direction: 'ascending' });         // adds to the current sort
grid.sort({ key: 'name', direction: 'descending' }, { replace: true }); // sorts by name alone
grid.clearSort();                                          // or grid.clearSort('age')
```

When `multiple` is enabled, a plain header click sorts by that column alone; hold Ctrl/Cmd and click to append additional columns as lower-priority sort keys. Events: `sorting` (cancellable), `sorted`.

`grid.sort()` adds to the current sort: a column already sorted keeps its place in the order, and the new one sorts only within its ties. Pass `{ replace: true }` to sort by the given expressions alone, which is what a "sort by" control usually wants. It is one change and one row animation, where `clearSort()` followed by `sort()` is two. A replacing sort takes each column's `caseSensitive` and `comparer` from the expression or the column's `sort` configuration, not from an earlier sort of that column, and `grid.sort([], { replace: true })` clears the sort. Like an assigned sort it drops (with a console warning) an expression naming an unknown column or carrying an unknown direction, and when every expression is dropped the current sort stays as it was.

Rows glide to their new order on a header click and on `grid.sort()` and `grid.clearSort()`; `grid.sortExpressions` reflects the new sort as soon as the call returns, and the programmatic calls fire no events. A sort assigned through `sortExpressions` or restored with `setState()` applies without the animation, and none plays under `prefers-reduced-motion`.

Columns show a column menu (the three-dot / kebab button) in the header. Out of the box it offers **Sort Ascending**, **Sort Descending**, and **Autosize Column** (on sortable or resizable columns). A feature module can supply the menu instead through the `ColumnMenuProvider` seam: `apex-grid-enterprise` fills it with pin, hide, group, and chart actions on every column, shared with the right-click context menu. The button is always visible; set `columnMenu` to `false` to hide it entirely (a module's menu stays reachable by right-click).

### Filtering

```ts
const columns = [
  { key: 'name', filter: true },                          // UI filter chip
  { key: 'age',  filter: true, type: 'number' },          // operands by type
];

import { StringOperands } from 'apex-grid';
grid.filter({ key: 'name', condition: StringOperands.contains, searchTerm: 'Ada' });
grid.clearFilter();
```

Operand classes: `StringOperands`, `NumberOperands`, `BooleanOperands`. Events: `filtering` (cancellable), `filtered`.

Filterable columns show a per-column filter button in the header that opens the filter panel; an active filter is highlighted (with a count badge when more than one condition is set).

### Quick filter (global search)

```ts
grid.showQuickFilter = true;       // renders the toolbar input
grid.quickFilter = 'ada';          // or: await grid.setQuickFilter('ada')
```

Custom matcher via `dataPipelineConfiguration.quickFilter`. Events: `quickFilterChanging` (cancellable), `quickFilterChanged`. Attribute: `show-quick-filter`, `quick-filter`.

### Pagination

```ts
grid.pagination = {
  enabled: true,
  pageSize: 25,
  pageSizeOptions: [10, 25, 50, 100],
};

await grid.gotoPage(2);
await grid.setPageSize(50);
grid.nextPage(); grid.previousPage(); grid.firstPage(); grid.lastPage();
```

The paginator never clips its controls: on a narrow grid it drops the page size select first, then the first and last buttons, so previous and next stay reachable. `paginator: 'compact'` always uses that narrow layout ("start-end of total", previous, "page / count", next), for example in a small dashboard tile:

```ts
grid.pagination = { enabled: true, pageSize: 5, paginator: 'compact' };
```

Style it through the grid with `apex-grid::part(...)`: `paginator-host` (the element), `paginator`, `paginator-size`, `paginator-info`, `paginator-controls`, `paginator-page`, and `paginator-button` on each button, which also carries `paginator-first`, `paginator-prev`, `paginator-next` or `paginator-last`:

```css
apex-grid::part(paginator-first),
apex-grid::part(paginator-last) { display: none; }
```

Remote mode: the grid does not slice `data`, it renders whatever `data` holds as the current page. Fetch the page on `pageChanged`, and keep `pagination.totalItems` at the number of rows the server holds for the current filter (update it when a server side filter changes that number), so the paginator can count the pages:

```ts
grid.pagination = { enabled: true, mode: 'remote', pageSize: 25, totalItems: 1280 };
grid.addEventListener('pageChanged', async (e) => {
  grid.data = await fetchPage(e.detail.page, e.detail.pageSize);
});
```

Properties: `page`, `pageSize`, `pageCount`, `totalItems`, `pageItems`. `totalItems` is the post-filter, post-sort row count; with pagination enabled it counts the rows paged through, without pinned rows, which show on every page (in remote mode, the `pagination.totalItems` you supplied), and `pageChanged` carries the same number in `detail.totalItems`. Events: `pageChanging` (cancellable), `pageChanged`.

### Column pinning

```ts
const columns = [
  { key: 'id',   pinned: 'start' },
  { key: 'name' },
  { key: 'actions', pinned: 'end' },
];

await grid.pinColumn('name', 'start');
await grid.unpinColumn('name');                 // or pinColumn('name', null)
```

The source `columns` array is **not** reordered; only the visual render order changes. Read `grid.displayColumns` for the render order. Events: `columnPinning` (cancellable), `columnPinned`.

### Column reordering

```html
<apex-grid column-reordering></apex-grid>
```

Or programmatic:

```ts
await grid.moveColumn('email', 'name', 'after');
```

Per-column opt-out: `{ key: 'id', reorderable: false }`. Reordering is constrained to the column's own pinning group (start / unpinned / end). Events: `columnMoving` (cancellable), `columnMoved`. Attribute: `column-reordering`.

On a touch screen a swipe that starts on a header still scrolls the grid. To drag a column, press and hold its header for about a third of a second until it lifts, then move. A hold that lifts without moving drags nothing; with a context menu module (such as the enterprise grid's), its menu opens as the finger lifts where the platform fires a long-press menu (Android, not iOS). A pen drags at once, as a mouse does, unless the device has a touch screen. The resize handle drags straight away, and on a coarse pointer it has a wider touch target, its bar stays visible, and the header's buttons move inward to stay clear of it.

### Column separators

A persistent vertical divider on each column header's trailing edge, on by default. On columns that opt into resizing (`{ key, resizable: true }`) the divider doubles as the resize handle: it takes the `col-resize` cursor and can be dragged.

```ts
grid.columnSeparator = false;                     // hide the dividers
```

Theme the line with `--ag-header-separator` (or the `--header-separator-color` override hook) and set its vertical inset with `--apex-header-separator-inset`. Because the default is `true`, disable it through the property rather than markup (a default-on boolean attribute cannot be turned off by attribute alone). Attribute: `column-separator`.

### Hiding the header

For a compact table, such as a short dashboard tile, leave out the header rows and give their room to the data rows:

```ts
grid.showHeader = false;                          // or <apex-grid show-header="false">
```

The column header row, the column group row and the filter panel take no space, paint nothing and take no pointer, and the built-in header controls leave the tab order, so resizing, the column menu and drag reorder are unavailable while the header is hidden (an open column menu closes). A focusable control you render in a `headerTemplate` stays in the tab order: give it `tabindex="-1"` while the header is hidden. The column header row stays in the accessibility tree, so screen readers still announce the column names, and `aria-rowcount` and `aria-rowindex` do not change. Sort, filter, column widths and the current page are kept and come back unchanged with `grid.showHeader = true`. Attribute: `show-header`.

### Column groups (spanning headers)

```ts
const columns = [
  { key: 'first', group: 'name' },
  { key: 'last',  group: 'name' },
  { key: 'city',  group: 'address' },
  { key: 'zip',   group: 'address' },
];
grid.columnGroups = [
  { id: 'name',    headerText: 'Name' },
  { id: 'address', headerText: 'Address' },
];
```

A spanning header row renders above the column headers. `columns` stays flat, so width / pinning / resize / reorder are unaffected; membership is by reference (`column.group` points at a `columnGroups` entry). A group's members must be contiguous within one pin region (non-contiguous groups warn and skip the spanning cell); ungrouped columns get a blank spacer. Member reordering is confined to its group.

### Progress columns

A `type: 'progress'` column draws each number as a bar filled to its share of `max` (default 100), with the rounded percent beside it, and colours the bar by tier: good from 80 percent, watch from 65, risk below. The `progress` option changes the label and the tiers:

```ts
const columns = [
  { key: 'health', type: 'progress' },                                  // 0 to 100, tiered
  { key: 'score',  type: 'progress', progress: { tiers: { good: 90, watch: 50 } } },
  {
    key: 'visits',
    type: 'progress',
    max: 12_200_000,                                                    // the busiest row fills the bar
    progress: {
      label: (value) => `${(value / 1e6).toFixed(1)}m`,                 // "12.2m", not "100"
      tiers: false,                                                     // one fill, --ag-progress-fill
    },
  },
  {
    key: 'errorRate',
    type: 'progress',
    progress: { tiers: (value, row, percent) => (percent <= 5 ? 'good' : percent <= 20 ? 'watch' : 'risk') },
  },
];
```

- `label(value, row, percent)` returns the text beside the bar. `percent` is the value's share of `max`, from 0 to 100, clamped and not rounded. An empty string falls back to the percent. `value` is the field's raw value (a numeric string stays a string), and the formatter is not called for a `null` or `''` value, which draws an empty bar labelled `0` as before (`undefined` draws no bar). The bar itself is not announced, so the label is what a screen reader reads for the cell.
- `tiers` is `true` (the default tiers), `{ good, watch }` (your own lower bounds in percent; one left out keeps its default), a function of the value, row and percent that returns `'good'`, `'watch'`, `'risk'` or `null`, or `false`. A bar with no tier (`false`, or `null` from the function) takes `--ag-progress-fill`, the brand colour unless set.
- The fills are tokens: `--ag-progress-good`, `--ag-progress-watch`, `--ag-progress-risk` and `--ag-progress-fill`, each a colour or a gradient (see [Customize the look](#3-optional-customize-the-look)).
- The label's size is `--ag-progress-label-fs` (default `11px`) and its least width `--ag-progress-label-min-w` (default `18px`). The track takes the rest of the cell, so a label wider than the least width shortens its bar, and in a column too narrow for both the bar shrinks away before the label leaves the cell. When bars in a column are compared, set the least width to the widest label (for example `5ch`, with tabular figures) so every track is the same length.

### Inline editing

```ts
const columns = [
  { key: 'name', editable: true },
  { key: 'age',  editable: true, type: 'number' },
];

grid.editing = { enabled: true, mode: 'cell', trigger: 'doubleClick' };

await grid.editCell(0, 'name');
await grid.commitEdit();
grid.cancelEdit();
```

`mode: 'row'` puts all editable cells in the row into edit together. Properties: `editingCell`, `editingRow`. Events: `cellValueChanging` (cancellable), `cellValueChanged`, plus `rowEditStarted` / `rowEditEnded` in row mode.

For programmatic writes, `applyEdits()` takes many cells at once:

```ts
const { applied, invalid, skipped } = grid.applyEdits([
  { rowIndex: 0, column: 'name', value: 'Ada' },
  { rowIndex: 1, column: 'age', value: 36 },
]);
```

Each write goes through the same choke point interactive editing uses, so it
emits `cellValueChanging` / `cellValueChanged` and runs the column's validators.
What differs from looping over `editCell` + `commitEdit` is that the whole batch
lands as **one** undo step and triggers **one** pipeline run — a thousand
round-trips would otherwise mean a thousand undo entries and a thousand
re-renders. The returned tally splits `applied` from `unchanged`, `invalid`,
`cancelled`, and `skipped`, so a rejected batch is distinguishable from a no-op
one. Edits naming a row out of range or a column the user could not edit either
are skipped rather than throwing.

`rowIndex` is view-relative, so it reaches the current page only. To edit rows
anywhere (other pages, pinned rows, rows under a collapsed tree parent), name
the record itself with `row`:

```ts
grid.applyEdits(grid.selectedRows.map((row) => ({ row, column: 'discount', value: 0 })));
```

### Keyboard navigation and accessibility

The grid body is a single tab stop: Tab enters the grid, and the active cell
holds real focus (a roving tabindex), so screen readers follow the cursor as
it moves. Keys, with editing enabled where relevant:

| Keys | Action |
|---|---|
| Arrow keys | Move the active cell |
| Home / End | First / last cell **in the row** |
| Ctrl/Cmd+Home / Ctrl/Cmd+End | First / last cell of the grid (a pinned row when there is one) |
| PageUp / PageDown | Move up / down by a viewport page |
| Enter or F2 | Open the active cell's editor |
| Enter or F2 (on a detail panel) | Move to the first control in the panel |
| Enter / Tab (while editing) | Commit (Tab commits and moves) |
| Escape (while editing) | Cancel the edit |
| Space | Toggle row selection (selection column) |
| Alt+ArrowDown / Alt+ArrowUp | Expand / collapse the active row: a detail row (also with its open panel focused) or a tree parent |
| Ctrl/Cmd+Z / Ctrl/Cmd+Y | Undo / redo (with history enabled) |

The selection checkbox and the expansion and tree chevrons are not tab stops
of their own, so one Tab from the active cell leaves the grid and Shift+Tab
comes back to it, unless an expanded row's detail panel holds a control: Tab
reaches that control first, as described below. Space and Alt+ArrowDown / Alt+ArrowUp reach the same
actions from the keyboard, and a click on a checkbox or chevron makes its
row active and keeps focus on the row, so the arrows carry on from there.

Rows run in the order they are shown, which is also their `aria-rowindex`
order: the rows pinned to the top, the body, then the rows pinned to the
bottom. ArrowUp from the first body row moves into the top band and ArrowDown
from the last body row into the bottom band, on every page. An expanded row's
detail panel is a stop of its own: ArrowDown from the row lands on the panel,
the next ArrowDown on the row below, and Left, Right, Home and End do nothing
there. Tab (or Enter) moves into a control in the panel, and Shift+Tab comes
back to it. Tab from an editor in a pinned row commits and stays on that cell.

A keyboard-driven commit or cancel returns focus to the cell, so navigation
continues from where you were. Sorting, filtering, selection, paging, row
pinning, reorder, expansion, and undo / redo are announced through a polite
live region, and every announcement and control label is localizable (the
`announce.*` and `header.*` locale keys).

The `grid` role (`treegrid` for tree data, master-detail and other expandable
rows), `aria-rowcount`, `aria-colcount` and `aria-multiselectable` sit on the
element exposed as `part="table"` inside the shadow root, not on the
`<apex-grid>` host. It holds only the header rows and the body, so the toolbar,
paginator and live region around it are not read as table content. It gets a
localized `aria-label` ("Data grid") unless you put `aria-label` or
`aria-labelledby` on the host, which then names it. An `aria-describedby` on
the host becomes its description. The references are resolved when the grid
renders, so if you add the referenced element later (a heading shown
conditionally), set the attribute again afterwards to pick it up.

A `type: 'sparkline'` or `type: 'chart'` cell is an image named from its
data: "5 values, 12 to 23, up 92%" for a sparkline (the visible delta is
part of that name, so it is hidden rather than read twice), "5 values, 12 to
23" for a chart. Replace the name per column with `sparkline.label` (a string,
or a function of the value and record) or `chart.label` (a function):

```ts
{ key: 'trend', type: 'sparkline', sparkline: { label: (value, row) => `${row.account} weekly revenue` } }
```

> Changed in 4.0.0: the role and the row and column counts used to be on the
> host. Query `grid.shadowRoot.querySelector('[part~="table"]')` instead.

> Changed in 3.4.0: Home / End used to jump to the first / last row; they now
> stay within the row. Use Ctrl/Cmd+Home / Ctrl/Cmd+End for the grid corners.

### Cell validation

```ts
import { required, min, max, pattern, custom } from 'apex-grid';

const columns = [
  { key: 'name',  editable: true, validators: [required('Name is required')] },
  { key: 'age',   editable: true, type: 'number', validators: [min(18), max(99)] },
  { key: 'email', editable: true, validators: [pattern(/^[^@\s]+@[^@\s]+$/, 'Invalid email')] },
];
```

Validators run inside the commit path, before the cancellable `cellValueChanging` gate. A failure keeps the editor open, marks the cell (`aria-invalid` + an error message node), and fires `cellValidationFailed { key, rowIndex, data, value, errors }`. Built-ins: `required`, `min`, `max`, `pattern`, `custom`, or any `(value, ctx) => string | null`. In row mode all pending cells are validated atomically (no partial write); enterprise paste / fill validate per cell.

A built-in called without a message reports a `validation.*` locale key, so `localeText` translates it: `validation.required` ("This field is required"), `validation.min` ("Must be at least {limit}"), `validation.max` ("Must be at most {limit}") and `validation.pattern` ("Invalid format"). A message you pass wins. Inside the grid the validator context carries `ctx.localize(key, params?)`, so a custom validator can use the grid's locale too.

`min` and `max` read text the way the grid reads a typed number (see [Typed numbers](#typed-numbers)), so `'１２３'` and `'¥1,200'` are checked as 123 and 1200. A value that is not a number at all fails both.

> Changed in 4.0.0: `min` and `max` used to let a value that is not a number (`'abc'`) pass.

### Undo / redo

```ts
grid.editing = { enabled: true, mode: 'cell', history: { enabled: true } };

grid.undo();          // or Ctrl/Cmd+Z
grid.redo();          // or Ctrl/Cmd+Shift+Z / Ctrl+Y
grid.clearHistory();
grid.canUndo; grid.canRedo;
```

Opt in via `editing.history`. Every committed cell edit is recorded (single, row-mode, and enterprise paste / fill collapse to one step). Keyboard shortcuts work while the grid body has focus, so an open editor's native undo is untouched. The stack holds 100 commands by default (`history: { enabled: true, stackSize: 200 }`). Event: `historyChanged { canUndo, canRedo }`.

### Row selection

```ts
grid.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };

await grid.selectRow(data[0]);
await grid.toggleRowSelection(data[1]);
await grid.selectAllRows();
await grid.clearSelection();
grid.selectedRows;                  // snapshot
grid.selectedRows = [data[2]];      // replace selection (goes through `rowSelecting`)
```

Every row is selectable by default, pinned rows included. `selection.isRowSelectable: (row) => boolean` keeps rows out of the selection (a pinned total row, for example): such a row renders no checkbox and no `aria-selected`, every selection path skips it (clicks, Space, Select all, `selectRow`, `selectedRows = ...`, `setState`), and the header checkbox counts only selectable rows. Reassigning `selection` or `data` drops selected rows the predicate now rejects; a selected row it comes to reject otherwise (pinned or edited in place) keeps its checkbox until deselected.

Replacing `grid.data` carries the selection onto the new rows, so the checkboxes, `selectedRows`, `getState()` and a `source: 'selected'` export name the records the grid shows, never objects it replaced. A selected row that is still in the new data stays selected (so do rows a row model keeps cached, such as those under a collapsed server-side group). One that left is deselected, unless `rowId` is set and the new data has a record with its id: the selection then moves to that record. So with `rowId`, a refresh that hands back copies of the selected records keeps them selected and fires nothing; without it, copies are new rows, and the selected rows they replace leave the selection. Rows that leave this way are reported by `rowSelected` alone (there is no `rowSelecting` to cancel), and the live region announces the new count, or that the selection was cleared. Rows selected while the grid holds no record yet (a saved `selectedRows` value assigned before the first fetch, as row objects or, with `rowId`, copies with their ids) wait: they stay in `selectedRows`, `getState()` and a `'selected'` export until the first records arrive, which carry them or drop and report them like any other data replace. Meanwhile, as whenever the view shows no record (a filter that hides every row, say), the header checkbox stays clear and Select all does nothing. A value assigned in the same update as a `data` replace that empties a grid holding rows (switching datasets through a loading state) leaves with those rows, so assign it once that update has rendered. `setState()` resolves its rows against the data, so call it once the data is there. An empty `data` in between, such as a loading state during a refetch, is a data replace like any other: the selected rows leave and are reported, so to keep them across a refetch, keep showing the old rows until the new ones arrive. A row `rowId` gives no id for (it returns `null` or `undefined`, or throws) is matched only as the same object, so two such rows, unsaved drafts for example, never stand for each other.

With `rowId`, `selectedRows = ...`, `selectRow`, `deselectRow` and `toggleRowSelection` take a row object kept from before a refresh as the row it stands for: the selected row with its id, else the record now in the data with its id. A controlled `selectedRows`, such as the React wrapper's prop fed back from `rowSelected`, still holds the old objects after a silent carry, and assigning them again is no change: no `rowSelecting` or `rowSelected` fires and the selection stays on the current records, also when the new data and the old value are assigned together in one render. A selected row the refresh removed is reported once, by `rowSelected` with the row in `removed`, also when the old value is assigned in the same render, and that event updates a controlled value. Without `rowId`, the carry deselects the replaced rows and reports them the same way, once.

Events: `rowSelecting` (cancellable), `rowSelected`.

### Row pinning (top / bottom)

```ts
grid.rowPinning = { enabled: true };

grid.pinRow(data[0], 'top');
grid.pinRow(data[5], 'bottom');
grid.unpinRow(data[0]);
grid.pinnedRows;                    // { top: T[], bottom: T[] }
```

Pinned rows render in sticky top / bottom bands outside the virtualizer and are lifted out of the scrollable set (no duplication). Selection and styling work by row reference. The keyboard reaches them like body rows (see [Keyboard navigation and accessibility](#keyboard-navigation-and-accessibility)): the active cell follows its row when it is pinned or unpinned. Pinned rows are not reorder sources. Replacing `grid.data` carries the pins onto the new rows (by `rowId` when set, else a pin whose row left the data is dropped). While `rowPinning.enabled` is false the pinned rows return to the body and `pinnedRows` reports none, but the pins are kept (`getState` still saves them) and re-enabling brings them back. Events: `rowPinning` (cancellable), `rowPinned`.

### Row drag-reorder

```ts
grid.rowReordering = { enabled: true };   // add applyToData: true to splice grid.data in place

grid.moveRow(0, 4, 'after');
```

By default (`rowReordering.handle`, boolean, default `true`) a six-dot grip handle shows at the start of every reorderable row, and dragging lifts a full-row floating ghost that follows the cursor. Both interaction modes are supported: **handle mode** (only the grip starts a drag, so the rest of the row stays free for selection and editing) and **whole-row mode** (set `handle: false` to drag from anywhere on the row, excluding what keeps its own press: inputs, buttons, links, editable content and an open cell editor). Or use the keyboard: focus a row, **Space** to grab, **Arrow** keys to move, **Space / Enter** to drop, **Esc** to cancel. On a touch screen the grip drags at once; in whole-row mode a swipe still scrolls the grid, and a row drags after a press and hold of about a third of a second (a hold that lifts without moving drags nothing; with a context menu module, such as the enterprise grid's, its menu opens instead where the platform fires a long-press menu, Android but not iOS). The grid holds a manual order that is mutually exclusive with sorting (applying a sort clears it, and a move clears the sort). Rows hidden by a filter keep their place when a visible row moves, and the order follows `grid.data` when it is replaced (by `rowId` when set). By default the app persists the order via the `rowMoved` event; set `applyToData: true` to splice `grid.data` directly. Events: `rowMoving` (cancellable), `rowMoved { from, to, position, toIndex, data }`, where `toIndex` is the view index the row lands at.

### Row expansion (master-detail)

```ts
grid.expansion = {
  enabled: true,
  detailTemplate: ({ data }) => html`<order-summary .order=${data}></order-summary>`,
  isExpandable: (row) => row.hasDetails,
};

await grid.expandRow(data[0]);
await grid.toggleRowExpansion(data[0]);
await grid.expandAllRows();
await grid.collapseAllRows();
grid.expandedRows;                  // snapshot
```

Replacing `grid.data` keeps expanded rows open the same way selection carries (a row still in the data stays open, and with `rowId` a row that left moves to the new record with its id) and closes the rest. Rows that close because they left the data are reported once by `rowExpanded`, in `removed`, with no `rowExpanding` before it (there is nothing to cancel), so a controlled `expandedRows` kept in step with the event's `expanded` drops them too and assigning it again cannot put them back. As for the selection, rows expanded while the grid holds no record yet (a saved `expandedRows` value assigned before the first fetch) wait until the first records arrive, which carry them or close and report them, while an empty `data` in between (a loading state) closes the expanded rows and reports them. Events from a grid inside a detail panel bubble to the master grid, where `event.target` is the master: a listener that keeps a controlled value for the master should skip events whose `event.composedPath()[0]` is not the master. With `rowId`, `expandedRows = ...`, `expandRow`, `collapseRow` and `toggleRowExpansion` also take a row object kept from before a refresh as the row it stands for, so a controlled `expandedRows` holding old objects whose records are still in the data is no change, also when the new data and the old value are assigned together in one render.

Events: `rowExpanding` (cancellable), `rowExpanded`. From the keyboard,
Alt+ArrowDown expands the active row and Alt+ArrowUp collapses it (also with
its open panel focused); the chevron is not a tab stop.

### Tree data (nested rows)

The data array stays **flat**. The grid derives the hierarchy from a `getDataPath(row)` callback that returns the path from root to that row, the flat-array "tree data" pattern.

```ts
type Person = { id: number; name: string; title: string; path: string[] };

const data: Person[] = [
  { id: 1, name: 'Adrian',  title: 'CEO',     path: ['Adrian'] },
  { id: 2, name: 'Bryan',   title: 'VP Eng',  path: ['Adrian', 'Bryan'] },
  { id: 3, name: 'Cara',    title: 'Manager', path: ['Adrian', 'Bryan', 'Cara'] },
];

grid.tree = {
  enabled: true,
  getDataPath: (row) => row.path,
  defaultExpanded: 1,              // boolean | number, depth to expand
  groupColumnKey: 'name',          // which column shows the chevron + indent
  childIndent: 20,                 // px per depth level
};

await grid.toggleTreeRow(data[0]);
await grid.expandAllTreeRows();
```

Replacing `grid.data` keeps expanded parents open the way master-detail rows stay open: a parent still in the data stays open, and with `rowId` a parent that left moves to the new record with its id. A synthesized parent (a path level with no row of its own) keeps its expansion, and its selection, while some row still has its path. `defaultExpanded` applies to each parent object the grid has not shown before, so with it set, a copy from a refresh opens to that depth even where the user had collapsed the parent.

Methods: `toggleTreeRow`, `expandTreeRow`, `collapseTreeRow`, `expandAllTreeRows`, `collapseAllTreeRows`, `isTreeRowExpanded`. Events: `treeRowExpanding` (cancellable), `treeRowExpanded`. When tree mode is active, the grid's `part="table"` element advertises `role="treegrid"`. Alt+ArrowDown / Alt+ArrowUp expand / collapse the active parent row from the keyboard, while the plain arrows keep moving between cells.

### CSV export

Programmatic:

```ts
grid.exportToCSV();                                            // downloads data.csv
grid.exportToCSV({ filename: 'users', source: 'selected' });
const text = grid.exportToCSV({ filename: '' });               // no download, returns the string
```

`source` can be `'view'` (default, post-filter/post-sort), `'page'`, `'selected'`, or `'all'`. Per-column opt-out: `{ key: 'secret', exportable: false }`.

With [column groups](#column-groups-spanning-headers), the header of a grouped column names its group first (`Address · City`), so columns that share a label under different groups stay apart in the file. Pass `includeGroupHeaders: false` for the column labels alone. A grid without column groups exports its column labels either way.

> **XLSX (Excel) export** moved to [`apex-grid-enterprise`](https://www.npmjs.com/package/apex-grid-enterprise) in v3. `<apex-grid-enterprise>` adds `grid.exportToXLSX(...)` and an "Export XLSX" entry to this same toolbar menu. CSV stays free.

Toolbar dropdown:

```html
<apex-grid show-export></apex-grid>
```

Renders a download icon in the toolbar's trailing actions area; the menu has an "Export CSV" entry (the `toolbar.exportCsv` locale key; the enterprise grid adds "Export XLSX"). The grid's `exportFilename` property (attribute `export-filename`, default `data`) names the file every menu entry downloads. It applies to the menu only: `exportToCSV()` or `exportToXLSX()` called without a `filename` still downloads `data.*`, and a `filename` you pass to `exportToCSV` or `exportAs` names that call's file. Attributes: `show-export`, `export-filename`.

### Toolbar

Rendered automatically above the header row when at least one of `show-quick-filter` or `show-export` is on. The grid re-exports its CSS parts, so `apex-grid::part(name)` reaches them:

| Part | What |
|---|---|
| `toolbar-host` | The `<apex-grid-toolbar>` element |
| `toolbar` | Root container |
| `toolbar-search` | Quick-filter input wrapper |
| `search-field` | The bordered input field |
| `search-icon`, `search-input` | Leading icon, input element |
| `toolbar-actions` | Trailing actions area |
| `toolbar-action` | A host-contributed action button |
| `export` | Export menu wrapper |
| `export-trigger`, `export-icon`, `export-caret` | Export menu button and its icons |
| `export-menu` | Dropdown panel |
| `export-menu-item` | Menu item |

The search input applies a value 200 ms after the last keystroke; call `setQuickFilter()` from your own input for different timing.

On a grid too narrow for the search and the actions side by side, the actions move to a second row below the search (and wrap among themselves if they still do not fit), so every control stays inside the grid.

### Theming

The grid styles itself through `--ag-*` CSS custom properties; override them on `apex-grid` or any ancestor (shadow hosts included) to rebrand, and use `--ag-dark-*` for dark grids. See [Customize the look](#3-optional-customize-the-look) and [`src/styles/_token-values.scss`](src/styles/_token-values.scss) for the full list. The grid also follows the family `--apx-*` tokens, and an Ignite UI theme with the opt-in `apex-grid/ignite-ui` add-on (both under Customize the look).

Style with CSS parts on the grid, paginator, and toolbar:

```css
apex-grid::part(paginator) { background: var(--surface-2); }
apex-grid::part(search-input) { font-family: var(--font-mono); }
```

Body rows re-export these parts, so `apex-grid::part(name)` reaches them:

| Part | What |
|---|---|
| `cell` | A data cell |
| `selection-cell`, `selection-checkbox` | Selection column cell and its checkbox |
| `expansion-cell`, `expansion-toggle`, `expansion-chevron` | Expansion column cell, its button and the chevron icon |
| `detail-panel` | Expanded detail panel container |
| `row-number-cell`, `row-number` | Row-number gutter cell and its label (`coordinateHints`) |
| `reorder-handle-cell`, `reorder-handle`, `reorder-grip` | Row-reorder grip cell, handle and icon (handle mode) |
| `group-row` | Default container of a row a feature module renders full width |

Parts used inside your own `detailTemplate` content are re-exported when you list them in `expansion.exportParts`:

```js
grid.expansion = {
  enabled: true,
  exportParts: ['order-summary'],
  detailTemplate: ({ data }) => html`<div part="order-summary">${data.total}</div>`,
};
```

### Right-to-left

Set `dir="rtl"` on the grid or any ancestor and the whole grid mirrors — no
separate stylesheet, build flag, or option:

```html
<html dir="rtl">
  <apex-grid id="grid"></apex-grid>
</html>
```

The stylesheets are written entirely in logical properties (`inline-size`,
`inset-inline-start`, `border-inline-end`, …), so layout, pinning, and the fill
handle follow the text direction on their own. The direction is read from the
*computed* style, so inheriting it from `<html>` or a wrapper works as well as
setting it on the grid.

Behaviour that reasons in physical directions mirrors too: ArrowLeft moves to the
next column rather than the previous one, column resize grows the column as the
pointer moves toward the (now left-hand) inline-end edge, and a column drag drops
on the side the cursor actually crossed.

### Localization

Every built-in string resolves through `localeText`, a partial map of locale
keys to text. Keys you leave out fall back to English. `EN_LOCALE` lists every
key with its English default, `GridLocaleKey` types them, and `esLocale` is a
complete Spanish translation. `{name}` tokens are filled in at render time, so
a translation can reorder them.

```ts
import { esLocale } from 'apex-grid';

grid.localeText = esLocale;
grid.localeText = { 'pagination.summary': '{total}件中 {start}～{end}件' };
```

Besides the labels you see, the keys cover screen-reader text (`announce.*`,
`header.*`, `cell.rating` "{value} of {max}", `cell.true` / `cell.false` for a
boolean cell, and the chart and sparkline names below), the filter panel's
chips (`filter.and` / `filter.or`, and the `filter.operator.*` labels on a chip
with no value), the CSV export menu item (`toolbar.exportCsv`), and the default
validator messages (`validation.*`).

A chart cell reads `cell.chart` "{count} values, {first} to {last}",
`cell.chartOne`, `cell.chartPoints`, `cell.chartPointsOne`, `cell.chartSeries`
and `cell.chartSeriesUnnamed`. A sparkline cell reads `cell.sparkline`
"{count} values, {first} to {last}, {trend}", the trend being
`cell.sparklineUp` "up {percent}%", `cell.sparklineDown` or
`cell.sparklineFlat`. An override of `cell.chart` or `cell.sparkline` can also
use `{min}` and `{max}`, the smallest and largest value.

#### Input methods (IME)

While an input method (Japanese, Chinese, Korean) is converting text, the keys
that confirm or cancel the conversion belong to it. Enter, Escape and Tab
pressed during a composition do not commit or cancel a cell edit, close the
filter panel or clear the quick filter, and the enterprise text fields (the
formula editor, the set filter and tool panel search, the chart title, the AI
prompt) behave the same way. The filter panel and the quick filter wait for the
conversion to end before they filter, so rows do not flicker through the
unconverted kana; typing without an IME filters as before.

#### Typed numbers

A number typed or pasted into a numeric column (`number`, `currency`,
`rating`, `progress`) is read as a person writes it, in the filter panel, in
enterprise paste and the advanced filter, and by `min` / `max`:

- full-width digits and signs from an IME in full-width mode (`１２３`, `－５`,
  `１，２００．５`);
- grouping and the decimal separator of the column's `locale`, or of the
  runtime locale without one (`1,200`; `1.234,5` under `de-DE`);
- a leading or trailing `¥`, `$`, `€`, `円`, or the symbol of the column's
  `currency`.

Only the full-width forms an IME types are folded: `10²` and `①` are not
numbers. A `%` is not read here (`12.5%` stays text, as before), because its
meaning depends on the column's scale; enterprise paste reads it in a
`progress` column only, against that column's `max`.

A plain ASCII decimal (`-5`, `.5`, `1e3`) reads exactly as before in every
locale, so `1.500` is still 1.5 under `de-DE` when typed in the filter panel.
Enterprise paste is the exception where the column names its `locale`: there
the column's own grouping wins, so `1.000` pasted into a `de-DE` column is
1000, like `1.000.000` and `1.000 €` beside it. The cell editor of a number
column is a native number input, and the browser folds full-width digits there
itself. Text that input cannot read as a number (Firefox accepts any character
there, so `1,200` or `$5` can reach it) is never taken as a clear: the editor
stays open with an "Enter a valid number" error (locale key
`editor.invalidNumber`), marked `aria-invalid`, and Enter, Tab, focus loss and
`commitEdit()` are refused until the text reads as a number. Escape cancels,
and an empty field still commits `null`.

### Spreadsheet coordinates

```ts
grid.coordinateHints = true;
```

```html
<apex-grid coordinate-hints></apex-grid>
```

When `coordinateHints` is on, the grid shows a leading row-number gutter (1, 2, 3, and so on) and A / B / C column-letter chips in the headers, so cell references are discoverable (a spreadsheet-style look). Set it directly for a persistent spreadsheet look. `apex-grid-enterprise` turns it on by default for any grid that has an `allowFormula` column, so the gutter is reserved up front and entering a formula never shifts the layout. Reflected to the `coordinate-hints` attribute (default `false`).

### Row recycling

```ts
grid.rowRecycling = false; // opt out
```

```html
<apex-grid row-recycling="false"></apex-grid>
```

On by default. A scroll, sort or filter re-binds the rendered body rows to the records now in view instead of building new rows, which makes long jumps and sorts cheaper on large grids. A row element, and its cells, then shows another record later, so cell and editor templates follow these rules:

- Derive everything a template renders from its context on each render, and keep no state in the elements it creates.
- Read `ctx.data` for the record, also after an `await`. `ctx.row` and `ctx.parent` are row and cell elements that may show another record by then, so do not hold them across an `await`.
- Wrap a template that has to keep element state in `keyed(ctx.data, ...)` from `lit/directives/keyed.js`. The state then never shows on the wrong record, but it is rebuilt every time the row shows another record, including after a sort or `moveRow`.
- Code that holds `grid.rows` elements across a scroll or a sort should read each element's `data` again rather than assume it still shows the same record.

A scroll step moves the rows that left the view to its other end, and moving a row disconnects and reconnects every custom element in it. A moved row already shows its new record when it reconnects, so `connectedCallback` reads the right data. Two more rules keep a custom element in a cell template (a chart, a map, any widget built on connect) correct and cheap:

- Defer tear-down: in `disconnectedCallback`, check `isConnected` a microtask later and tear down only if the element is still off the page. A move reconnects it within the same task.
- React to the data property (a setter, or a Lit reactive property) rather than reading it once on connect. A sort, a filter that keeps the rendered range, and a long jump (a scrollbar drag, setting `scrollTop`, a page change) re-bind rows where they stand, without disconnecting them, so connect never runs for the new record.

```ts
// `Widget` and `createWidget` stand for whatever the cell draws with.
class SparkCell extends HTMLElement {
  #record?: Row;
  #widget?: Widget;
  set record(record: Row) {
    this.#record = record;
    this.#widget?.update(record); // a re-bind, in place or ahead of a move
  }
  connectedCallback() {
    // A move reconnects an element that already has its widget.
    this.#widget ??= createWidget(this, this.#record);
  }
  disconnectedCallback() {
    queueMicrotask(() => {
      if (this.isConnected) return; // moved, not removed
      this.#widget?.destroy();
      this.#widget = undefined;
    });
  }
}
```

Built-in `type: 'chart'` cells already work this way.

Set `rowRecycling` to `false` (or the `row-recycling="false"` attribute) to restore record-keyed rows, where each row element stays with its record. Do that for templates that must keep element state across a sort or a move, such as some third-party widgets.

Detail templates are different: their content follows its record into whichever row shows it, and keeps its DOM state (typed text, a nested grid's sort) across a scroll within the rendered rows, a sort or a `moveRow`, so it needs neither `keyed()` nor the opt-out. It is rebuilt when the record leaves the rendered rows or is collapsed, as before. `ctx.parent` in a detail context is the grid itself. A grid created inside a `detailTemplate` has its own `rowRecycling` setting, so set it there too when you opt out.

### Wide grids (many columns)

Rows are virtualized and recycled: only the rows near the viewport are in the DOM. Columns are not: every rendered row renders all of its columns that are not hidden, including the ones scrolled out of view horizontally. DOM size and scroll time therefore grow with the column count. Measured on a desktop Mac with 1,000 rows:

| Visible columns | DOM nodes | Scroll jump |
|---|---|---|
| 100 | about 10,500 | about 39 ms |
| 500 | about 52,000 | about 184 ms |

For grids with hundreds of columns, hide the columns the user does not need (`hidden: true` on the column) and combine related fields into one column with a `cellTemplate`.

### State & persistence

`getState()` returns a JSON-safe snapshot of the grid's restorable view and `setState()` applies one back. The snapshot covers column layout (order, width, pinning, visibility), sort, filter, quick filter, pagination, selection, expansion, tree expansion, pinned rows, the manual drag-reorder order, and any feature-module state (enterprise grouping / pivot / aggregation / ranges). Functions and templates are never serialized: sort comparers, filter condition functions, and cell/header/editor templates re-bind from the live `columns` config on restore (filter conditions are captured by operand name).

```js
// Save and restore a view.
localStorage.setItem('view', JSON.stringify(grid.getState()));
grid.setState(JSON.parse(localStorage.getItem('view')));

// Persist automatically: stateChanged fires (debounced) after every settled
// change, and only while something is listening.
grid.addEventListener('stateChanged', (e) =>
  localStorage.setItem('view', JSON.stringify(e.detail.state))
);
```

**Row identity.** Selection, expansion, pinned rows, and the manual order are captured as row references. Set `grid.rowId = (row) => row.id` for durable references that survive a data reload; without it, rows are referenced by position (index), which round-trips within a session but not across a reload.

**`setState` is defensive.** It is meant to accept persisted-and-possibly-stale blobs and AI output, so it never throws on bad input (unless you pass `{ strict: true }`): unknown columns / operands are dropped, out-of-range pages clamped, unresolvable rows skipped, and a wrong snapshot `version` applied best-effort. It returns a `SetStateResult` (`{ applied, skipped, warnings }`) so you can see exactly what happened. `setState` is partial: pass only the slices you want to change.

**`getSchema()`** returns a machine-readable description of the grid (columns + data types, available sort directions and filter operands per column, grid-level capabilities) with the current state embedded. It is the contract an AI layer feeds an LLM and validates a patch against, but it equally drives a view-editor UI or documentation.

See [`demo/state-persistence.html`](../../demo/state-persistence.html) for a save / restore / live-snapshot example.

---

## API Reference

### Properties

| Property | Type | Default | Notes |
|---|---|---|---|
| `data` | `T[]` | `[]` | Source records (property only) |
| `columns` | `ColumnConfiguration<T>[]` | `[]` | Column configuration (property only) |
| `autoGenerate` | `boolean` | `false` | Infer columns from `data[0]` keys. Attr `auto-generate` |
| `sortConfiguration` | `GridSortConfiguration` | `{ multiple, triState }` | |
| `dataPipelineConfiguration` | `DataPipelineConfiguration<T>` |  | Custom sort, filter and quick filter hooks. `undefined` until assigned: assign a whole object |
| `pagination` | `PaginationConfiguration` |  | |
| `quickFilter` | `string` | `''` | Attr `quick-filter` |
| `showQuickFilter` | `boolean` | `false` | Attr `show-quick-filter` |
| `showExport` | `boolean` | `false` | Attr `show-export` |
| `exportFilename` | `string` | `'data'` | File name (no extension) the toolbar export menu downloads to. Attr `export-filename` |
| `columnReordering` | `boolean` | `false` | Attr `column-reordering` |
| `columnGroups` | `ColumnGroupConfiguration[]` |  | Spanning header groups (`column.group` references an `id`) |
| `editing` | `GridEditingConfiguration` |  | Includes `history` for undo/redo; per-column `validators` |
| `selection` | `GridSelectionConfiguration` |  | |
| `expansion` | `GridExpansionConfiguration<T>` |  | |
| `tree` | `GridTreeConfiguration<T>` |  | |
| `rowPinning` | `GridRowPinningConfiguration` |  | `{ enabled }` |
| `rowReordering` | `GridRowReorderingConfiguration` |  | `{ enabled, applyToData?, handle? }` (`handle` default `true`: grip-only drag) |
| `coordinateHints` | `boolean` | `false` | Show a row-number gutter + A / B / C header chips (spreadsheet look). Attr `coordinate-hints` |
| `columnMenu` | `boolean` | `true` | Show the always-visible column-menu (kebab) button on headers; `false` hides it |
| `showHeader` | `boolean` | `true` | `false` hides the header rows (kept for screen readers). Attr `show-header="false"` |
| `designSystem` | `boolean` | `true` | With the `apex-grid/ignite-ui` add-on, `false` turns the Ignite UI colours and font off for this grid (the variant still picks the mode). Reflected as `design-system="off"` |
| `tokens` | `boolean` | `true` | `false` turns the family `--apx-*` tokens (and, with the add-on, Ignite UI) off for this grid and its content. Reflected as `tokens="off"` |
| `rowRecycling` | `boolean` | `true` | Re-binds body row elements across records on scroll, sort and filter; `false` restores record-keyed rows. See [Row recycling](#row-recycling). Attr `row-recycling="false"` |
| `rowId` | `(row: T) => string \| number \| null \| undefined` |  | Stable row identity. A `data` replace that hands back copies carries the selection, expanded rows, expanded tree parents, row pins and manual row order onto the records with the same ids, and a stale copy passed to the selection and expansion APIs is taken as the record with its id. `getState` / `setState` capture rows by it. A row it gives no id for (`null`, `undefined`, or it throws) matches only as the same object; rows may share an id |
| `localeText` | `GridLocaleText` |  | Override map for built-in strings (e.g. `esLocale`) |
| `canUndo`, `canRedo` | `boolean` |  | Get (history) |
| `sortExpressions` | `SortExpression<T>[]` |  | Get/set |
| `filterExpressions` | `FilterExpression<T>[]` |  | Get/set |
| `selectedRows` | `T[]` |  | Get/set |
| `expandedRows` | `T[]` |  | Get/set |
| `page`, `pageSize`, `pageCount`, `totalItems` | `number` |  | |
| `pageItems` | `readonly T[]` |  | Currently rendered slice |
| `dataView` | `readonly T[]` |  | Post-filter, post-sort |
| `displayColumns` | `readonly ColumnConfiguration<T>[]` |  | Render order (pinned start → unpinned → pinned end) |
| `editingCell` | `{ rowIndex, columnKey } \| null` |  | |
| `editingRow` | `number \| null` |  | Row-mode only |

### Methods

```ts
sort(expr, { replace? }?): void              // adds to the sort; replace: true replaces it
filter(expr): void
clearSort(key?): void
clearFilter(key?): void
setQuickFilter(value): Promise<boolean>

getColumn(keyOrIndex): ColumnConfiguration<T> | undefined
updateColumns(columns): void
pinColumn(key, 'start' | 'end' | null): Promise<boolean>
unpinColumn(key): Promise<boolean>
moveColumn(fromKey, toKey, 'before' | 'after'): Promise<boolean>

gotoPage(page): Promise<boolean>
setPageSize(size): Promise<boolean>
nextPage(); previousPage(); firstPage(); lastPage()

editCell(rowIndex, columnKey): Promise<boolean>
editRow(rowIndex): Promise<boolean>
commitEdit(): Promise<boolean>
cancelEdit(): void

selectRow(row); deselectRow(row); toggleRowSelection(row)
selectAllRows(); clearSelection(); isRowSelected(row)

expandRow(row); collapseRow(row); toggleRowExpansion(row)
expandAllRows(); collapseAllRows(); isRowExpanded(row)

toggleTreeRow(row); expandTreeRow(row); collapseTreeRow(row)
expandAllTreeRows(); collapseAllTreeRows(); isTreeRowExpanded(row)

pinRow(row, 'top' | 'bottom'); unpinRow(row)   // pinnedRows getter
moveRow(from, to, 'before' | 'after')

undo(); redo(); clearHistory()                 // canUndo / canRedo getters

localize(key, params?, fallback?): string      // resolve a locale string

exportToCSV(options?): string
exportAs(formatId, options?): void   // toolbar dispatch; 'csv' (community), 'xlsx' (enterprise)

getState(options?): GridState
setState(state, options?): SetStateResult   // partial + defensive; never throws unless { strict: true }
getSchema(): GridSchema                      // machine-readable capability descriptor

ApexGrid.setLicense(key): void               // static (5.4): the page-wide ApexCharts license key
```

### Events

All events bubble and are composed across shadow boundaries. Names ending in `-ing` are cancellable.

| Event | Cancellable | Detail |
|---|---|---|
| `sorting` / `sorted` | yes / no | `SortExpression<T>[]` |
| `filtering` / `filtered` | yes / no | `FilterExpression<T>[]` |
| `quickFilterChanging` / `quickFilterChanged` | yes / no | `{ value, nextValue? }` |
| `pageChanging` / `pageChanged` | yes / no | `{ page, pageSize, pageCount, totalItems }` |
| `columnPinning` / `columnPinned` | yes / no | `{ key, previous, next }` / `{ key, pinned }` |
| `columnMoving` / `columnMoved` | yes / no | `{ key, fromIndex, toKey, position }` / `{ key, fromIndex, toIndex }` |
| `cellValueChanging` / `cellValueChanged` | yes / no | `{ row, column, value, newValue }` |
| `cellValidationFailed` | no | `{ key, rowIndex, data, value, errors }` |
| `rowEditStarted` / `rowEditEnded` | no / no | row context |
| `historyChanged` | no | `{ canUndo, canRedo }` |
| `rowSelecting` / `rowSelected` | yes / no | `{ added, removed }` / `{ added, removed, selected }` |
| `rowPinning` / `rowPinned` | yes / no | `{ row, position }` |
| `rowMoving` / `rowMoved` | yes / no | `{ from, to, position, toIndex, data }` |
| `rowExpanding` / `rowExpanded` | yes / no | `{ added, removed }` / `{ added, removed, expanded }` |
| `treeRowExpanding` / `treeRowExpanded` | yes / no | `{ added, removed }` / `{ added, removed, expanded }` |
| `stateChanged` | no | `{ state }` (debounced; only while listened) |

Programmatic `sort()` / `filter()` calls are silent; only UI-initiated changes emit `sorting` / `filtering`. Selection and expansion calls (`selectRow()`, `selectedRows = ...`, `expandRow()`, `expandedRows = ...` and the rest) go through their cancellable `-ing` event like a click. Replacing `data` reports the selected and expanded rows that left through `rowSelected` / `rowExpanded` alone, with no `-ing` event first (see [Row selection](#row-selection) and [Row expansion](#row-expansion-master-detail)).

### Attributes

`auto-generate`, `quick-filter`, `show-quick-filter`, `show-export`, `export-filename`, `column-reordering`, `coordinate-hints`, `show-header`, `row-recycling`. Theming: `theme` (`dark`, `light`, `tinted`), `tokens="off"` and, with the `apex-grid/ignite-ui` add-on, `design-system="off"` (see [Customize the look](#3-optional-customize-the-look)).

### CSS parts

| Component | Parts |
|---|---|
| `<apex-grid-toolbar>` | `toolbar`, `toolbar-search`, `search-field`, `search-icon`, `search-input`, `toolbar-actions`, `toolbar-action`, `export`, `export-trigger`, `export-icon`, `export-caret`, `export-menu`, `export-menu-item` (re-exported by the grid, which names the element `toolbar-host`) |
| `<apex-grid-paginator>` | `paginator`, `paginator-size`, `paginator-info`, `paginator-controls`, `paginator-page`, `paginator-button`, `paginator-first`, `paginator-prev`, `paginator-next`, `paginator-last` (re-exported by the grid, which names the element `paginator-host`) |
| `<apex-grid-cell>` | `cell`, `editor` |

---

## Framework integration

`<apex-grid>` is a standard custom element. Bind properties (not attributes) for `data` / `columns`:

| Framework | Syntax |
|---|---|
| Lit | `<apex-grid .data=${data} .columns=${columns}>` |
| Angular | `<apex-grid [data]="data" [columns]="columns">` (use `CUSTOM_ELEMENTS_SCHEMA`) |
| Vue | `<apex-grid :data.prop="data" :columns.prop="columns">` |
| React (19+) | `<apex-grid data={data} columns={columns}>` |
| Vanilla | `el.data = data; el.columns = columns;` |

---

## Local development

```bash
git clone https://github.com/apexcharts/apex-grid.git
cd apex-grid
npm install
npm start             # demo at http://localhost:5173
npm test              # web-test-runner
npm run lint
npm run build         # builds dist/ + custom-elements.json + typedoc
```

## Releasing

Releases are automated by [.github/workflows/publish.yml](.github/workflows/publish.yml):

1. Bump the version from the repo root with `npm version <x.y.z> -w packages/core --no-git-tag-version`. [package.json](package.json) is the single source of truth; the build injects it into `dist/package.json`. The bump's `version` hook runs `npm run release:write`, which dates the release (`releaseDate`, UTC) and rewrites `src/internal/release.generated.ts`; commit both. After a hand edit of `"version"`, run `npm run release:write -w packages/core` yourself: CI and the publish workflow run `release:check` and fail on a stale file.
2. Commit with a message starting with `release:` and the same version, e.g. `release: 2.0.0` or `release: 2.0.0-rc.1`.
3. Push to `main`.

The workflow then verifies the version triple-match, runs lint + tests + build, publishes `dist/` to npm with `--provenance` (OIDC trusted publishing, no token in secrets), and creates a `vX.Y.Z` git tag and GitHub Release with auto-generated notes. Pre-release versions (containing `-`) publish under the `next` dist-tag; stable versions under `latest`.

Any push whose head commit does not start with `release:` is a no-op for the workflow.

## License

See [LICENSE](LICENSE).

The grid needs no license key: it works the same with or without one. To set one (the same ApexCharts key every Apex product on the page reads, `ApexGridEnterprise.setLicense` included), call `ApexGrid.setLicense(key)` once, before the first grid renders.

Without a key, a grid on a production host logs one console line pointing at the Community key, free for individuals and small organizations: https://apexcharts.com/community-key/. It logs about 2 seconds after the first grid connects, so a key set within that time, or `window.Apex.license`, keeps it quiet, and it never logs on localhost or other development hosts. From the next major version, keyless production pages show a small ApexCharts badge, which a Community key removes.
