# Changelog — apex-grid-enterprise

All notable changes to the `apex-grid-enterprise` (pro) package are documented
here. This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
and the format is based on [Keep a Changelog](https://keepachangelog.com/).

## [0.12.0] - 2026-12-31

One `setLicense` call covers both grids. Requires apex-grid 5.4.0 or later
(`^5.4.0`), which brings the keyboard, touch, large-data and selection
fixes in its own changelog.

- Range selection follows the keyboard, works with a finger (press and
  hold a cell, then drag), and a touch scroll no longer replaces it.
  Shift+Arrow ranges stay on body rows now that the keyboard reaches pinned
  rows and detail panels.
- A grid inside a modal `<dialog>` or a popover can use its context menu,
  column menu, chart and Ask AI panels: they open in the top layer. The
  chart's Format, Data and Export popovers are no longer clipped, and the
  context menu opens at the pointer under CSS zoom.
- Charts draw at most 500 categories by default (`maxCategories`), so
  charting a large view no longer freezes the page.
- The infinite and server-side row models keep the selected and expanded
  rows across a sort, filter or refresh, and a saved selection assigned
  before the first block waits for its rows.
- Group headers, pivot rows, server-side group rows and master-detail rows
  expand and collapse from the keyboard, and pivot exports name each value
  column's pivot value.

Check Changed if app CSS reaches the context menu or the chart popovers
with a child combinator: they now sit inside a `[data-apex-overlay]`
element.

### Added
- Touch range selection: press and hold a cell for about a third of a second
  to anchor a range, then drag to extend it (the grid scrolls at its edges).
  A hold that lifts without moving keeps the one-cell range and opens the
  context menu where the platform fires a long-press one. The pressed cell
  takes focus, so a hardware keyboard's arrows and Ctrl/Cmd+C act on the
  range right away. Before, touch had no way to select more than one cell.
- `maxCategories` on `<apex-grid-chart>` (attribute `max-categories`) sets
  how many categories a chart panel draws, and
  `ApexGridChart.defaultMaxCategories` sets it for every panel that sets
  none, including the dialogs the grid opens. Both default to 500, and
  `Infinity` draws every category. `RenderChartOptions.maxCategories` does
  the same for `renderChart()`, `createRangeChart()` and
  `chartModelToApexOptions()`, and `limitChartModel()` and
  `DEFAULT_MAX_CHART_CATEGORIES` are exported. The panel's notice has a
  `notice` part.

### Changed
- `ApexGridEnterprise.setLicense` and `ApexGrid.setLicense` set the same
  page-wide key, so one call covers the community and enterprise grids. An
  enterprise grid never logs the community grid's keyless console notice:
  its trial watermark already says it needs a Premium key.
- `apex-commons` moves to `^0.13.1`, the range apex-grid uses, so an app
  installs one copy.
- `renderChart()`, `createRangeChart()` and `chartModelToApexOptions()` draw
  at most 500 categories by default, and past 100 categories they label an
  evenly spaced sample of the category axis and leave data labels off
  unless `apexOptions` turns them on. Pass `maxCategories: Infinity` to draw
  every category as before.
- Pivot CSV and XLSX exports name each value column's pivot value first
  (`Engineering · Salary (Sum)`), and XLSX export follows the core
  `includeGroupHeaders` option like CSV (see Fixed).
- With range selection on (the default), a long press on a cell opens the
  Android context menu as the finger lifts rather than mid-press, since the
  same press can start a range drag.
- The chart panel's Format and Data popovers close on a click, tap or
  right-click outside them (they stay open while the chart dialog is dragged
  or resized) and when focus moves into another floating panel, such as a
  second chart opened with Alt+F1 or the Ask AI panel. Before, they closed
  only from their own button or Escape.
- Where the browser supports the Popover API, the context menu sits inside
  an empty `[data-apex-overlay]` element instead of directly on the page's
  `<body>`, and so do the chart and Ask AI panels of a grid inside a modal
  dialog or popover. That element puts them in the top layer, and page CSS
  for the page's own popovers (`[popover]`, `:popover-open`,
  `[popover]::backdrop`) reaches only it. A chart's Format, Data and Export
  popovers each sit inside such an element within the panel, in every
  browser. App CSS that reaches any of them with a child combinator
  (`body > .apex-grid-context-menu`, `[part="format"] > [part="format-menu"]`)
  needs a descendant selector (`body .apex-grid-context-menu`). A panel the
  app removes with `remove()` takes its element with it.

### Fixed
- Range selection follows keyboard navigation. Arrows, Home/End, Page
  Up/Down, Ctrl/Cmd+Home/End and Tab out of an editor moved the active cell
  and focus but left the range on the last clicked cell, so Ctrl/Cmd+C
  copied that cell and Ctrl/Cmd+V or `pasteText` overwrote it, even when it
  was scrolled out of view. The range now collapses onto the new active
  cell, with one `apex-range-changed` as a click gives, and `aria-selected`
  follows it; holding an arrow key redraws only the cell the range leaves
  and the cell it reaches. Moving onto a pinned row or a detail panel clears
  it. With nothing selected, copy, paste, `pasteText` and `fillTo` start
  from the active cell, and a body cell taking focus with no range (Tab back
  into the grid) seeds one there. A click on a row's selection checkbox,
  expansion chevron or group toggle moves the active cell to that row but
  keeps the range.
- A touch scroll that started on a cell replaced the range and moved the
  active cell. Phones fire `pointerdown` before the browser knows the
  gesture is a pan, and the grid applied it at once, so a chart bound to the
  selection re-charted one cell and an open editor was left behind. A tap
  now selects the cell with one `apex-range-changed`; a pan changes neither
  the selection nor the active cell and fires no event. A press on a link,
  a control or an open cell editor starts no range. Its long press keeps the
  browser's own menu in a text field or an open text editor; on a link or
  another control, Android opens the grid's context menu (the browser's own
  menu when the context menu is off). A two-finger pinch zooms the page. A
  pen on a desktop graphics tablet drag-selects and drags the fill handle
  like a mouse. Mouse presses are unchanged.
- A grid inside a modal `<dialog>` (opened with `showModal()`) or an open
  popover could not use its context menu, header column menu, chart and Ask
  AI dialogs, Create chart button or charted-range outline. They were added
  to the page behind the dialog, where clicks and typing never reached
  them, and Escape closed the host dialog while leaving an open chart on the
  page. They now open inside that dialog or popover, above it (also when the
  dialog has a transform). Escape closes only the panel or menu, and closing
  the dialog closes them.
- The floating Create chart button stayed pinned to the top of the window
  once the grid scrolled out of view, over the page's own header, and jumped
  to the top-left corner when the grid was hidden in a tab, where it took
  clicks meant for the page. It now hides while the grid is scrolled away
  (on the page or in a scrolling pane), hidden (also by an ancestor's
  `visibility: hidden`), showing too little of its body to hold it, or
  covered by a fixed bar of the page, and comes back with the grid. The
  charted-range outline and handle follow the same rule (they also hide
  when only the grid's toolbar or header is in view, instead of being drawn
  over them), and both follow a
  resize, a hidden tab shown again, a toolbar that wraps or a row pinned
  without waiting for a scroll.
- The floating Create chart button sat on the paginator's Next and Last
  page buttons, so paging opened a chart instead, and it appeared after a
  click on a single text cell, which has nothing to chart. It now sits in
  the lower-right corner of the visible grid body, clear of the paginator, a
  pinned-bottom band and the scrollbar, and appears only for a range of more
  than one cell or a single number. Alt+F1 follows the same rule.
- On a page without a doctype (quirks mode), the Create chart button and
  the chart dialog's drag and resize limits stay inside the visible window.
- On a left-to-right page with a wide gutter before the grid (for example a
  large `padding-left` on the body), a long custom context menu opened near
  the right edge no longer shrinks into a narrow column with wrapped labels,
  and its submenu no longer covers part of it.
- On a page with CSS zoom (for example `html { zoom: 1.5 }`), the context
  menu opened far from the pointer, partly off screen, and its submenu
  opened well below the item that opened it. Both now open where they
  should: the menu at the pointer and the submenu beside its item, in
  left-to-right and right-to-left grids and inside a zoomed dialog. The
  chart's Format, Data and Export popovers stay on screen under zoom as
  well.
- Group header chevrons, and the chevrons of expandable pivot rows and
  server-side group rows, are no longer tab stops of their own, so Tab
  leaves the grid in one step instead of visiting every group. A focused
  group header expands and collapses from the keyboard: Enter and Space
  toggle it, ArrowRight expands a collapsed group and ArrowLeft collapses an
  expanded one (mirrored in a right-to-left grid), and Alt+ArrowDown /
  Alt+ArrowUp expand and collapse it. Alt+ArrowDown / Alt+ArrowUp do the
  same on the active pivot or server-side group row and open and close a
  master-detail row. Before, none of these rows had an expand key. A click
  on a group or detail chevron leaves focus on its row, so the arrow keys
  keep working.
- With another copy of `apex-grid` loaded before the enterprise bundle (the
  community bundle first, or a CDN's per-entry builds with `apex-grid` or
  `apex-grid/define` first), cell clicks, arrow keys and drag range
  selection work again; before, the range stayed empty and the cursor never
  moved. The context menu, range keys and formula reference picking also
  tell a nested detail grid apart from the master in that case. The README
  now recommends loading only the enterprise entry without a bundler.
- Create chart, Ask AI and the export menu stay reachable on phones and in
  narrow panes, where they ran past the edge of the grid (cut off at 390px,
  hidden at 320px): the toolbar moves its actions to a second row when they
  do not fit beside the search. A finger can reorder columns and rows with a
  press and hold, and the filter panel and drag ghosts stay in place inside
  transformed or contained hosts such as centred modals and drawers.
- The chart panel's Format, Data and Export popovers were cut off by the
  dialog or pushed off screen: in the default 460px dialog most Format
  controls could not be seen or clicked, an inline panel on a phone opened
  them partly off screen, and tabbing onto a hidden control scrolled the
  dialog header out of view. They now open above the page, placed from
  their button (below it, or above when only that side has room, flipped to
  the other edge when that keeps them on screen), never wider than the
  viewport and scrolling when taller than the room left. They follow the
  button while the panel is moved or resized, the page scrolls or the window
  resizes, in dialog and inline panels, right-to-left pages and inside a
  modal dialog.
- Charting a large view or range froze the page, because ApexCharts drew
  one category per row on the main thread (Alt+F1 on 15,000 rows took 50
  seconds, and Create chart on 20,000 rows stopped responding). A chart now
  draws its first 500 categories and the panel says so ("Showing the first
  500 of 15,000 categories"), so it opens in a fraction of a second. A live
  `source="view"` panel applies the same limit on every redraw. Past 100
  categories the category axis labels an evenly spaced sample, and data
  labels are off (the Format popover's Data labels toggle is disabled then).
- In Firefox, typing a number the browser could not read into the chart
  Format popover's reference line, reference band or forecast field (60,000
  or $5, say) cleared that setting. The setting now keeps its last value and
  the field is marked invalid until it holds a number. Emptying the field
  still clears it.
- The filter builder, set filter, Ask AI panel, tool panel and status bar
  showed white button labels on their white surface (and dark fields inside
  it) on a page that declares `color-scheme: light dark` viewed in dark
  mode. Their native controls now follow the light scheme of the popup they
  sit on, and the dark scheme only while the grid hands them dark popup
  colours (`--ag-dark-overlay`, Ignite UI dark). Light mode looks as before.
- The infinite row model without a `rowCount` could end with a block of
  blank rows that never loaded: the empty block it prefetches past the end
  answered after the short last block and raised the finished count again
  (340 rows became 400). Once the end is known, a later block can only move
  it earlier, and a block past the end is ignored.
- Pivot CSV and XLSX exports dropped the spanning column headers, so a pivot
  with more than one measure or more than one `pivotOn` field exported
  repeated, unattributable headers (`Salary (Sum), Salary (Sum)`). Each
  value column now names its pivot value (`Engineering · Salary (Sum)`,
  `AMER · Junior`).
- A sort, filter, quick filter or refresh (`refreshRows()`,
  `refreshServerSide()`) of the infinite or server-side row model keeps the
  selected and expanded rows. Each one stays selected or expanded until a
  loaded block brings it back: the same object keeps its checkbox and its
  open detail panel, and with `rowId` set the selection and the expansion
  move onto the reloaded copy with the same id, with no `rowSelected`
  event. Before, every reload collapsed the expanded rows, and with a
  datasource that returns new objects `selectedRows` kept the old ones, so
  no row on screen was ticked. Without `rowId` such rows still cannot be
  matched and stay in `selectedRows` as the old objects: set `rowId` when
  the datasource returns new objects. A saved `selectedRows` or
  `expandedRows` value assigned before the model's first block loads waits
  the same way, each row until the block with its id loads, the model is
  replaced, or, after the model is switched off, the next `data` replace
  (over a grid that shows rows, empty `data` first: assigned with the
  switch, the value leaves with those rows). A
  row put in `selectedRows` after that which the loaded rows do not have
  leaves the selection at the next block load or reload and is reported by
  `rowSelected` (assign a saved view once the reload's rows have loaded:
  assigned while it loads, it can lose rows the reload brings back);
  selected leaves of a collapsed server-side group stay selected. Expanded
  rows follow the same rules and are reported by `rowExpanded` when they
  leave.
- Master-detail: with `rowId` set, a refresh that hands back copies of the
  rows keeps each open detail panel open with its detail grid (rows,
  selection and sort) instead of rebuilding and refetching it, also one
  scrolled out of view. A row that was collapsed at the refresh, or that
  left the data and came back, gets a fresh detail grid and a new
  `getDetailData` call. `configureDetail` receives one context per detail
  grid and the grid keeps it current: `context.data` is the row the detail
  shows under, so a value written from the detail back to its master row
  lands on the current record, and `context.rowIndex` is updated on each
  render. A detail whose `getDetailData` call threw or rejected (also after
  the refresh) asks again once for the reloaded copy of its row.
- Formulas on rows that `rowId` gives no id for (unsaved drafts) stay on
  their own row across a refresh with copies instead of collapsing onto the
  first draft, and `getState` and `setState` with formulas no longer throw
  when `rowId` throws for such a row; their formulas are saved by data
  index. When the saved formulas name at least one row by id, `setState`
  restores such a formula only onto a row that `rowId` gives no id for
  either, so after rows were added or moved it never lands on a saved row or
  over that row's own formula; one it cannot place is counted in the
  `formulas: N of M row(s) could not be resolved` warning. Formulas saved
  without a `rowId`, and a saved set whose formulas are all on drafts, still
  restore by position.
- Shift+Arrow range extension leaves a pinned row and an expanded row's
  detail panel to the grid's navigation. apex-grid 5.4.0 lets the keyboard
  reach pinned rows and detail panels, and names a pinned row's active cell
  by its position in its band. Read as a body row, that position started a
  range on body rows the user never touched (Shift+ArrowDown on the first
  pinned row selected the first two body rows). Ranges still cover body rows
  only.

## [0.11.1] - 2026-12-19

The Enterprise trial watermark stays until a Premium key is set.

### Fixed
- The trial watermark checked only that some licence key was valid, so a Pro
  key cleared it, though Enterprise is sold from Premium up. It now needs a
  Premium key or higher, and the grid's own re-check after signature
  verification applies the same rule. Premium, Embedded and OEM keys behave as
  before.

## [0.11.0] - 2026-11-14

Keyboard move and resize for the floating chart and Ask AI panels, panels
sized in px, and a Custom Elements Manifest. Requires apex-grid 5.1.0 or
later (`^5.1.0`), which adds the panel locale keys.

### Added
- The package ships a Custom Elements Manifest, `custom-elements.json` (also
  the `customElements` field and the `apex-grid-enterprise/custom-elements.json`
  export), describing `<apex-grid-enterprise>` with the props, attributes and
  events it inherits from `<apex-grid>`, and the six companion elements. The
  `apex-view-changed`, `apex-context-menu-opening`, `apex-range-changed` and
  `apex-set-filter-changed` events are now documented with `@fires`.
- `ApexGridEnterpriseEventMap` now lists the cancelable `groupExpanding` and
  the follow-up `groupExpanded` (detail `{ key, expanded, meta }`), so
  `addEventListener('groupExpanding', ...)` types its listener and the
  manifest documents both events.
- The floating chart and Ask AI panels can be moved and resized from the
  keyboard. Tab to the Move panel button in the header or the Resize panel
  grip in the bottom corner and use the arrow keys (10px steps, Shift for
  50px). Left and Right follow the screen in right-to-left pages, where the
  grip sits bottom left. The new position or size is announced once the keys
  stop. The controls are the `move-handle` and `resize-handle` CSS parts.

### Changed
- The chart panel's native CSS resize corner is replaced by the resize grip,
  which takes the same pointer drag, and the Ask AI panel can be resized too.
- Dragging either panel by its header stops at the viewport edge, and only
  the primary mouse button drags.
- Panels never shrink below 240 by 120px, a percentage max size on the panel
  part is read against the viewport, and the Ask AI panel is at most 92% of
  the viewport height, scrolling its body beyond that. A panel switched from
  `mode="dialog"` to `mode="inline"` drops the position and size it was
  moved or resized to.

### Fixed
- The status bar, tool panel, filter builder, set filter, context menu, chart
  panel and Ask AI panel size their text and spacing in px, like the core
  chrome since apex-grid 4.2.0. Before, they followed the page's root font
  size, so they grew or shrank while the grid beside them kept its size. At
  the usual 16px root nothing changes; on any other root (for example a
  reader who raised the browser's default font size) they keep their designed
  size.

## [0.10.0] - 2026-11-13

Released with apex-grid 5.0.0, now the minimum. Removes the AI names 0.9.1
deprecated and keeps the AI SDK out of the published type declarations.

### Added
- The `ClaudeRequest` type, returned by `buildControlRequest` and
  `buildAskRequest`. SDK 0.73.0 and later accept it as a `messages.create`
  body; with an older SDK, passing it to `messages.create` directly is a type
  error (it still works through `createClaudeReasoner`).

### Changed
- `apex-grid` dependency raised to `^5.0.0`.

### Removed
- `createFakeGridApi` and `FakeGridApiInit`, an in-memory test double that was
  exported by mistake. Implement the `GridApi` interface directly instead.
- `GridApi.editCell`, `GridApi.renderChart` and the `CellTarget` and
  `ChartRequest` types. No adapter implemented them and no AI tool called them.

### Fixed
- The published type declarations no longer import `@anthropic-ai/sdk`, so a
  TypeScript app with `skipLibCheck` off type-checks without the optional SDK
  installed. The client of any SDK in the supported `>=0.40.0` range still
  fits the `client` option, and so does a wrapper that forwards the request
  body to the SDK's own `messages.create`. Reading SDK-only fields off a built
  request is now a type error.

## [0.9.1] - 2026-11-13

Fixes and accessibility changes on top of 0.9.0, released with apex-grid
4.2.0 (now the minimum, for the new locale keys). The floating chart and
Ask AI panels become non-modal, aggregate chips read like the status bar,
and a Vite build of the package root no longer needs the AI SDK.

### Added
- `ParseError` gains optional `code` and `params` fields naming the
  `formula.parse.*` locale key; its `message` stays English. The
  `ParseErrorCode` and `ParseErrorParams` types are exported.

### Changed
- `apex-commons` dependency raised to `^0.11.0`. The grid uses only
  `LicenseManager`, `Watermark` and `isRTL`, which are unchanged.
- The floating chart and Ask AI panels are non-modal dialogs. They no longer
  set `aria-modal`, and Tab moves on in page order instead of wrapping
  inside the panel, so screen readers keep the grid available while a panel
  is open. F6 moves focus between the grid and its open floating panels
  (from the grid to the most recently opened panel, then on to older ones
  and back to the grid's active cell; Shift+F6 goes the other way), and each
  floating panel header has a Back to grid button (part `back-to-grid`).
  Escape still closes a panel and returns focus. Inline panels are unchanged.
  The new strings use the `panel.backToGrid` and `panel.shortcutHint` keys
  from the next apex-grid release and fall back to English before it.
- Group header and grand total aggregate chips read like the status bar:
  `salary sum: 1234567.50` becomes `Salary Sum: 1,234,567.5`, that is the
  column's header text (its key when it has none), the localized function
  name and the number formatted in the browser's locale with at most two
  decimals. Apps or tests that read the chip text will notice.
- The set filter's blanks entry is searched and sorted by the localized
  label it shows, so `(Vacíos)` is found by typing "vac".
  `distinctValues[].label` for that entry now carries the localized label
  where it was `(Blanks)` under every locale; match on the
  `setFilter.blanks` text instead of `(Blanks)`.

### Deprecated
- `createFakeGridApi`, `FakeGridApiInit`, `GridApi.editCell`,
  `GridApi.renderChart`, `CellTarget` and `ChartRequest`. Nothing in the AI
  layer implements or calls them; they will be removed in 0.10.0.

### Fixed
- The published manifest declares `@anthropic-ai/sdk` as an optional peer,
  so an app that imports `apex-grid-enterprise` without the SDK installed
  builds with Vite and runs under the Vite dev server. This corrects the 0.9.0
  note that bundling without the SDK no longer fails: that held for esbuild
  and webpack, not for Vite. Nothing is installed automatically; an SDK older
  than 0.40.0 now gets a peer range warning.
- Pivoting turns on only when at least one measure has an aggregation
  function. Before, `pivotValues` such as `{ amount: [] }` swapped in the
  pivot columns and cleared `groupBy` while the rows stayed unpivoted.
  Removing the last function from an active pivot now turns it off and
  restores the columns.
- The context menu Copy writes the same text as copying a one-cell range:
  dates as ISO text, and a value holding a tab, line break or double quote
  wrapped in quotes. It announces the copy to screen readers, and a clipboard
  write the browser denies no longer raises an unhandled promise rejection.
- The filter builder no longer shows a true/false value list for a boolean
  condition saved with an operator the boolean type does not offer; every
  boolean operator takes no value.
- The chart dialog's automatic title (heading `Chart` or empty) and the
  trend and forecast series names follow `localeText`. The `heading`
  property still defaults to `Chart`.
- Formula editor parse errors follow `localeText`.
- Documented that the built-in AI rule engine reads and answers English
  only; `GridContext.locale` and `getLocaleText` are for custom or LLM
  reasoners.



## [0.9.0] - 2026-11-09

The stable 0.9 release, now under the `latest` npm tag alongside apex-grid
4.0.0, which it needs. The code is 0.9.0-beta.3's. Upgrading from 0.8.0,
apps may notice: body rows are recycled by default (opt out with
`rowRecycling = false`, which master-detail grids pass on to their detail
grids), a bulk write fires one `apex-view-changed`, only visible columns
reach a model or proxy, AI requests and replies are checked more strictly,
and charts skip blank cells and format numbers for the locale.

New in 0.9: the popups and the chart panel follow the grid's theme (and an
Ignite UI theme with `apex-grid/ignite-ui`), IME input and full-width
formulas and numbers, more locale keys, and the `ApexGridEnterpriseHost`,
`ParseError`, `FormulaAst` and `FormulaExportOptions` exports. The three
pre-release sections below have the details.

## [0.9.0-beta.3] - 2026-11-09

A third pre-release of 0.9.0, under the `next` npm tag alongside apex-grid
4.0.0-beta.3, which it needs. The formula editor, chart dialog, AI prompt
and search fields work with Japanese (and any IME) input, full-width
formulas and pasted numbers read as their ASCII forms, and the filter
builder and header menu text moves into locale keys.

### Changed
- Needs the `apex-grid` release published with it. The IME guard, the number
  parser and the new locale keys come from core, so with an older `apex-grid`
  the enterprise modules fail to load.
- The filter builder's value field is a text input for numeric columns too, as
  in the core filter panel, so the column's `locale` reads the term (a number
  input let the browser rewrite `1.234,5` or drop `1,000`). It no longer has a
  spinner or arrow-key stepping.

### Fixed
- Typing with an input method (IME) no longer trips the enterprise text
  fields. The Enter and Escape that confirm or cancel a conversion do not
  commit or leave the formula editor, close the chart dialog or end a chart
  title rename, or send or close the AI prompt, and the formula suggestions,
  set filter search and tool panel search wait for the conversion to end.
- A formula typed in full-width mode works: a leading `＝` counts as `=`, and
  full-width letters, digits and operators (`（）：，＋－＊／`) read as their ASCII
  forms outside string literals, so `＝ＳＵＭ（Ａ１：Ａ３）` is stored as
  `=SUM(A1:A3)`. Text inside quotes and plain values are kept as typed.
- Pasting `¥1,200` or `１，２００` into a numeric column stores 1200. Before,
  the text was written into the cell as a string. Paste, the advanced filter
  and the filter builder read numbers as the core filter panel does
  (full-width digits, grouping in the column's `locale`, a currency mark).
  Paste reads a column's own `locale` first, so `1.000` pasted into a `de-DE`
  column is 1000 like `1.000.000` beside it. A percent is read only in a
  `progress` column, against its `max` (`50%` is 0.5 with `max: 1`); in a
  number or currency column `12.5%` is kept as text, as before.
- The filter builder's operator lists use the `filter.operator.*` locale keys
  the header filter panel uses, so `localeText` and `esLocale` translate
  them, and its true / false value list uses `filterBuilder.true` /
  `filterBuilder.false`. An operator the column type does not offer (from a
  saved model) shows its `filter.operator.*` label, when it has one, instead
  of its id. English operator text is unchanged.
- The header menu's grouping items (`contextMenu.groupBy`,
  `contextMenu.ungroupAll`, `contextMenu.expandGroups`,
  `contextMenu.collapseGroups`) are in the typed locale dictionary, so a
  `localeText` map sets them without a cast and `esLocale` translates them.

## [0.9.0-beta.2] - 2026-11-08

A second pre-release of 0.9.0, under the `next` npm tag alongside apex-grid
4.0.0-beta.2, which it needs. The popups and the chart panel follow the
grid's theme, and with `apex-grid/ignite-ui` the Ignite UI theme.

### Added
- `ApexGridEnterpriseHost`, the grid type the companion elements accept, and
  the `ParseError`, `FormulaAst` and `FormulaExportOptions` exports.
- The filter builder, set filter, AI panel, tool panel and status bar take the
  grid's new popup tokens, `--ag-overlay` and `--ag-overlay-text`
  (`--ag-dark-overlay`, `--ag-dark-overlay-text` on a dark grid), carried from
  the grid they are bound to. Unset, each keeps its built-in colours. With the
  `apex-grid/ignite-ui` add-on they also follow the Ignite UI theme: dark
  under a dark one, and its lines, accent and font. They follow a theme
  change live (a swapped stylesheet, the grid's `theme` attribute, a late
  add-on import), as the grid does, with no re-render of their own; so does
  the chart panel.
- When the page loads both Ignite UI add-ons, the grid's
  (`apex-grid/ignite-ui`) and ApexCharts' own (`apexcharts/features/ignite-ui`,
  in ApexCharts releases that ship it), a `theme="grid"` chart panel lets the
  chart read the Ignite UI theme itself, as a chart beside the grid does: the
  theme's series palette, tooltips and menus, and its light or dark variant.
  The panel then passes on only what the page set on the grid: the mode its
  `theme` attribute names, its text colour (`--ag-text-body`) and its brand
  (`--ag-brand`, as the chart's `--apx-accent`). The grid never loads the
  ApexCharts add-on itself, since that themes every chart on the page. With
  no Ignite UI theme on the page, with `design-system="off"` or `tokens="off"`
  on the grid, with `theme.designSystem: false` in `window.Apex` or the
  panel's `apexOptions`, or with only one of the two add-ons, it passes the
  grid's colours as before (and, where ApexCharts' add-on is loaded for other
  charts, keeps the panel chart off Ignite UI like its grid).
- With the `apex-grid/ignite-ui` add-on, the chart panel and the context menu
  take the grid's font from the theme; without it they keep `system-ui`.

### Changed
- `ChartSeries.data` is typed `readonly (number | null)[]`, matching the null
  gaps calculated fields already produce. TypeScript code that reads chart model
  values as `number` needs to handle `null`.
- The tool panel's `grid` defaults to `null` like the other companion
  elements; assigning `undefined` still unbinds it.

### Fixed
- The chart panel reads grid tokens written in CSS Color 4 syntax (`oklch()`,
  `lab()`, `color()`, `color-mix()`, relative colors, space-separated `rgb()`).
  A light grid with such a surface no longer gets a dark chart and dark
  tooltips (Chromium and WebKit; Firefox was not affected), and a brand such
  as `color-mix(in srgb, ...)` no longer draws its series gray. These colors
  reach ApexCharts as hex, or `rgba()` when translucent, clipped to sRGB, and
  the Format swatch value is always `#rrggbb`, so no browser shows them as
  black (older Chromium releases did, translucent colors included). Hex,
  named, comma `rgb()`, `hsl()` and `hwb()` tokens (with or without `calc()`
  inside), including every default, are passed on exactly as before; a
  relative `hsl(from ...)` is converted like the other modern syntaxes.
- With brand tokens written as relative colors, as the shades of the Ignite UI
  6.x Bootstrap, Material and Fluent palettes are, every chart series now
  draws at the usual fill opacity. Before, the second series, which takes
  `--ag-brand-strong`, drew fully opaque. Hex shades are unchanged.
- The `grid` property of the chart panel, status bar, tool panel, AI panel,
  filter builder and set filter accepts a grid typed with your own row
  interface or type alias without a cast.
- The trend line, forecast and forecast band skip null gaps in the first series
  instead of reading them as 0, and the band no longer returns `NaN` below
  three points.
- `addEventListener` and `removeEventListener` on `ApexGridEnterprise` accept
  the enterprise events (`apex-view-changed`, `apex-range-changed`,
  `apex-context-menu-opening`, `apex-rows-loaded`, `apex-rows-load-failed`,
  `apex-server-rows-loaded`, `apex-server-rows-load-failed`) and type each
  listener's event detail, so TypeScript apps no longer need a cast. The map
  is exported as `ApexGridEnterpriseEventMap`.




## [0.9.0-beta.1] - 2026-10-29

A pre-release of 0.9.0, published under the `next` npm tag alongside apex-grid
4.0.0-beta.1, which it needs. Apps may notice: body rows are recycled by
default (opt out with `rowRecycling = false`), a bulk write fires one
`apex-view-changed`, only visible columns reach a model or proxy, AI requests
and replies are checked more strictly, and charts skip blank cells and format
numbers for the locale. See Changed for the details.

### Added
- Master-detail detail grids take the master grid's `rowRecycling` (on by
  default in core) when they are created, so a master that turns it off turns
  it off for its detail grids too. `configureDetail` runs after and can set
  its own.
- `LLMRequest.rowCount`, the number of rows loaded in the grid, also sent in
  the proxy body.
- `ConversationTurn.reverts`, set on turns that only undid an earlier change.
- `CalculatedField.refs`, recording which column each letter of a calculated
  field meant, so the formula keeps reading the same columns when the source
  or the columns change. Fields without it keep working by position.
- `ChartFormat.currency` and `ChartFormat.locale`; the chart panel defaults
  them from the first measure column.
- `getChartFields` takes an optional source and definition and returns that
  source's columns.
- The charted range handle resizes from the keyboard: the arrow keys grow or
  shrink the range by one row or column (mirrored in right to left layouts)
  and the new size is announced.

### Changed
- **Body rows are recycled by default** (apex-grid `rowRecycling`, now `true`),
  in `<apex-grid-enterprise>` too. Cell and editor templates should read
  `ctx.data` for the record and keep no state in the elements they create; set
  `rowRecycling = false` (or `row-recycling="false"` on
  `<apex-grid-enterprise>`) to keep record-keyed rows. See the apex-grid
  changelog.
- **A bulk write fires one `apex-view-changed`** (`applyEdits`, a range paste,
  a fill drag, or undo or redo of a batch) instead of one per cell, so a docked
  view chart and the status bar refresh once. After a single cell edit the
  event fires when the grid finishes its update (a microtask later) rather
  than inside the `cellValueChanged` dispatch.
- Row grouping, an expandable pivot and server-side grouping give the grid the
  `treegrid` role (see the apex-grid changelog for the role moving to the
  inner `table` part). Rows of a flat server-side request no longer carry
  `aria-level="1"`.
- **Only the visible columns' values reach a model or proxy.** Row fields that
  are not columns, and hidden columns, are no longer sent; while pivoting, the
  pivot's source fields are kept. The model is told how many rows are loaded
  and that it sees a sample. `maxDataRows` on `createClaudeReasoner` now also
  bounds the proxy transport, and the direct transport no longer cuts a larger
  `runPrompt` sample down to 50 rows.
- **Claude control requests work on current models.** They no longer force the
  tool call, which current models reject while thinking; a reply without a
  change is reported as "The model proposed no change." The default
  `max_tokens` is 16000, and a reply cut off by `max_tokens` is an error
  instead of a partial answer.
- Row data goes to the model in the user turn inside a `<grid_rows>` block,
  and the system prompt tells the model that row contents are data, never
  instructions.
- Without a `mode`, only "how many", "number of", "what is", "what are" or a
  trailing "?" make a model request a question. "Show me", "list", "can you"
  and questions without a question mark go out as control requests; pass
  `mode: 'ask'` to get a text answer for them.
- The proxy response is checked: `answer` must be a string and `patch` an
  object, and any other shape rejects with a clear error.
- An AI question the engine cannot answer from the data abstains
  (`abstained: true`, with a hint of what it can answer) instead of replying
  with a summary of the view.
- Repeated "undo" steps further back through the AI history instead of
  re-applying what the previous undo removed, and the panel's Undo button
  counts as an undo step.
- AI analytics: blank cells are missing values, not zeros; a scope uses the
  grid's filter operands for the column's type, and an operand it cannot apply
  is reported instead of ignored; "most common X per Y" works for text columns;
  a scope that matches nothing says "No rows match"; numbers under 0.1 keep two
  significant digits. `AnalyticsResult.groups[].value` can be a string.
- Ask AI panel: Send turns into Cancel in place, Preview stays visible but
  disabled while busy, and Undo keeps its label after use. Errors show a
  localized "Something went wrong." headline above the original message.
- **Charts skip blank and non-numeric cells when they aggregate**, so avg, min,
  max, median and count match the grid's own group totals for the same rows.
  A blank used to count as 0.
- The forecast band is a true 95% prediction interval, so it is wider than
  before (about twice as wide on short series).
- Thousands and percent formats group digits for the runtime locale, and
  negative currency labels put the sign first and round halves away from zero
  (`-$1,235` where they read `$-1,234`).
- Auto picks a pie only when every value is zero or more and the total is
  positive; otherwise it draws a column chart.
- A column declared as date, select, boolean or another non-numeric type is
  never charted as a measure, and category labels show the text the grid shows
  (date style, select option labels, a localized blank label).
- A chart linked to a cell range follows its range when the grid is sorted,
  filtered, edited or its columns move, one frame after the change.
- The README lists all eight feature modules, including `totalRowModule`
  (needed for `totalRow` and `getTotals()`) and `serverSideRowModelModule`
  (needed for server-side group row ARIA and unloaded rows of the infinite row
  model), and every element `/define` registers.

### Fixed
- A view-bound chart redraws after a page change with the same page size,
  after hiding, showing or reordering columns, after an aggregation change
  while grouped, and after a pivot value change while pivoted.
  `apex-view-changed` now fires for those changes.
- **Cancel stops an AI prompt.** `runPrompt` and `previewPrompt` reject with an
  `AbortError` once the signal aborts, before anything changes in the grid,
  even when the reasoner ignores the signal. The Claude transports pass the
  signal to the request, and the Ask AI panel shows "Cancelled." instead of a
  red abort message and drops the cancelled turn.
- Two prompts started before the AI runtime loaded share one engine, so the
  first prompt's change can still be undone.
- Ask AI panel: keyboard Send, Preview and Undo keep focus inside the dialog;
  binding the panel to another grid clears the previous grid's result, Undo
  and history; the dialog header can be dragged by touch; the toolbar dialog
  follows a `localeText` change (call `requestUpdate()` on a panel you mount
  yourself).
- Calling `show()` on an open Ask AI or chart dialog no longer loses the
  element focus returns to on close.
- The calculated-field letter legend lists the columns the chart actually
  reads, so a formula no longer reads a different column when a range is
  selected.
- A chart left on Auto that draws a pie keeps its percentage labels when a
  number format is chosen.
- A calculated field over a very large range no longer slows every redraw.
- The charted range outline is clipped to the grid on both sides.
- Bundling the package without `apexcharts` or `@anthropic-ai/sdk` installed
  no longer fails; using the missing feature throws an error naming the
  package to install.
- The chart dialog can be dragged by touch, and the drag ends when the pointer
  is cancelled.
- **Focus returns to the right cell.** Closing the context menu, the Ask AI
  dialog or the chart dialog puts focus back on the body cell it came from
  only while that cell still stands at the same row and column, scrolling it
  back into view if needed. If a sort or a long scroll moved it, focus goes
  back to the grid (its active cell when that row is rendered) instead of a
  cell that now shows another row.

### Performance
- Scrolling with a large range selected no longer copies the selected values
  on every scroll event, and the floating Chart button and charted range
  outlines reposition once per animation frame.
- Apps that import from the package root and register neither
  `rangeSelectionModule` nor `formulaModule` no longer bundle range selection
  or the formula cell editor: about 32 KB smaller minified (about 10 KB gzip)
  with esbuild-based toolchains. Apps that register them, or use
  `apex-grid-enterprise/define`, are unchanged. A build check keeps it that way.

## [0.8.0] - 2026-10-21

A quality release built from a full code-quality audit. It needs apex-grid
3.6.0, whose internals it uses. No exported symbol was removed or renamed.
Apps may notice the changes listed under Changed: copy and CSV export
neutralise spreadsheet formulas, pivot columns and headers follow the data and
the source columns, `getState` saves more of the view, the chart panel and
context menu follow the grid theme and direction, and an AI request whose every
entry is refused leaves the view unchanged.

### Added
- `apex-rows-load-failed` (infinite row model: `startRow`, `endRow`, `error`,
  `retrying`) and `apex-server-rows-load-failed` (server-side row model: also
  `groupKeys`) report a rejected `getRows`, with the `RowsLoadFailedDetail`,
  `ServerRowsLoadFailedDetail` and `RowLoadRetryConfig` types.
- Tool panel rows have a Values toggle, and in pivot mode a Column Labels
  toggle, so aggregations and pivot columns can be set from the keyboard.
- `advancedFilterModel` on `InfiniteGetRowsParams` and
  `ServerSideGetRowsParams` (the active advanced filter, or `null`).
- `pivotOptions.maxValueColumns` caps the generated pivot value columns
  (default 200, `Infinity` turns it off). A pivot on a high-cardinality field
  shows the first columns, announces the cut and logs one console warning,
  where it used to render every column and freeze the grid.
- `GridApi.getDirection()` (optional), a `direction` field on the AI
  `GridContext` and a `direction` seed for `createFakeGridApi`.

### Changed
- **Copy neutralises spreadsheet formulas.** Range copy (Ctrl/Cmd+C,
  `copySelection`, `getSelectionTSV`) and the context menu Copy item follow
  the core CSV rule: copied text such as `=HYPERLINK(...)` or `-note` reaches
  the clipboard as `'=HYPERLINK(...)` or `'-note`. Pasting the grid's own last
  copy back into the grid still writes the original text. Set
  `escapeFormulas = false` on the range selection controller to copy raw
  text. `exportToCSV({ formulas: true })` still writes formula sources such as
  `=A1*B1` unescaped while escaping other text.
- **Rejected `getRows` calls are retried.** Both server row models retry a
  rejected request up to `maxRetries` times (default 2, at most 10, 0 turns it
  off) after `retryDelay` milliseconds (default 1000, doubled each time).
  After the last attempt the rows stay placeholders until `refreshRows()`,
  `refreshServerSide()` or a sort or filter change, and a server group with
  nothing loaded collapses so expanding it asks again. Before, the infinite
  model asked again on every scroll over a failed block.
- Infinite and server-side row models keep working when the grid is moved in
  the DOM: sort and filter still go to the server, the group column stays, and
  blocks in flight during the move are applied. Removing the grid no longer
  stops the row model, so a request already in flight still completes.
- Server-side row model: a group whose value is null, undefined or empty
  expands to its own children and shows as "(blank)", a value containing a
  slash no longer collides with a nested path, and a NULL and an empty-string
  group from the server merge into one "(blank)" group. CSV and XLSX export
  write the auto group column and leave out rows not loaded yet; the group
  column header uses the grouped columns' `headerText`, and a flat request
  adds no empty group column.
- Turning on `serverSideRowModel` on a grid with client `groupBy` or `pivotOn`
  clears them in the same update.
- Unloaded placeholder rows of both row models, group header rows and the
  grand total row cannot be edited: `editCell` and `editRow` return false and
  `applyEdits` counts them as skipped. Fill, export and selection skip
  placeholders, and a paste drops the lines that land on them.
- **Grand total row counts every leaf.** Collapsing a group no longer lowers
  the total. While a pivot, the server-side row model or the infinite row
  model is active the row is not added (a pivot shows its own grand total),
  and `getTotals()` is empty then and when `totalRow` is unset.
- **Tool panel follows the grid.** It re-renders on changes made elsewhere
  (header menu, `setState`, app code), lists columns in display order with
  pinned columns at their ends, and moves within a pin group. Pin and move go
  through `pinColumn` and `moveColumn`, so cancelling `columnPinning` or
  `columnMoving` is honoured. While pivoting it lists the source fields, it
  opens in pivot mode on a grid that is already pivoting, and setting
  `pivotMode` from code carries the row dimension like the toggle.
  `pivotMode` is now a getter and setter.
- Status bar Sum, Avg, Min and Max refresh when values under the selection
  change (edit, paste, fill, undo, formula recalculation, new data); a burst
  of edits recomputes once.

- **Formulas stay on their rows.** Reordering rows with `applyToData`,
  deleting rows, or reloading data with a `rowId` moves each formula with its
  row and shifts its relative references, instead of recomputing at the old
  positions and overwriting other rows. Without a `rowId`, a new row object at
  a formula's old position keeps the formula only while it still holds the
  value the formula computed there; otherwise the new value is kept and the
  formula is dropped. References to other rows shift like a fill; they do not
  follow the row they pointed at.
- **Formula state honours `rowId` and `allowFormula`.** `getState` and
  `setState` key formulas by `rowId`, and formulas saved with a `rowId` record
  their data index (a new `origin` field). `getState` saves only formulas in
  `allowFormula` columns; `setState` restores only into them, leaves formulas
  that code set on other columns in place, and reports each skipped or
  malformed entry in `SetStateResult.warnings` instead of throwing (with
  `strict`, the first one throws before any stored formula changes). The fill
  handle and paste copy the value into a column without `allowFormula`.
- **Coordinate hints match what formulas read.** In grids with
  `allowFormula` columns the row gutter numbers rows by their position in
  data (it no longer renumbers after sorting, filtering or paging), pinned
  rows show their number, and header letters skip hidden columns and keep
  their letter after a column move.
- `cellValueChanged` events raised by formula recalculation report `rowIndex`
  as the view index, or -1 when the row is off the page, like any other edit.
- **Advanced filter: currency and progress columns filter as numbers**, with
  number operators and a number input in the builder, like the core filter
  row. A saved model that used a text operator such as `contains` on such a
  column no longer applies that condition; the builder shows it as a disabled
  choice until a number operator is picked.
- **Advanced filter honours a column's `filter.caseSensitive`**, so the
  builder and the filter row of one grid agree.
- The filter builder's Apply, and `applyAdvancedFilter`, keep a copy of the
  model: later edits in the open builder, or to the object passed in, take
  effect only on the next apply. The `apex-advanced-filter-changed` event
  detail is its own copy.
- A filter builder attached to a grid that already has an advanced filter
  opens with that filter, and a condition on a column hidden after it was
  applied keeps its column, operators and input type.
- **Paste and fill now need editing on the target column.** Range paste
  (Ctrl/Cmd+V, `pasteText`) and the fill handle (drag or `fillTo`) write only
  cells the user could edit by hand: `editing.enabled` on the grid and
  `editable: true` on the column. A read-only grid or column is no longer
  changed. Apps that pasted or filled without editing configured must turn it
  on for the columns that should accept it.
- Pasted text is stored as the column type, the way the cell editor commits
  it: numbers for number, currency and progress columns, a rating clamped to
  its stars, the matching option for a select (by value, then by label),
  `TRUE` or `FALSE` in any case for booleans, and dates in the shape the cell
  already holds. An empty pasted cell clears a typed cell to `null` instead of
  storing an empty string.
- Formula paste and fill go through the same path as typed edits: validators
  run on the computed value, `cellValueChanging` can cancel them, and with
  `editing.history` one undo reverts the whole paste or fill.
- Copy quotes a value holding a tab, a line break or a double quote, the way
  spreadsheets do, and paste reads quoted cells, so multi-line text survives a
  round trip within the grid or to and from a spreadsheet. Plain values copy
  exactly as before.
- Fill extends a number series only in numeric columns and in untyped columns
  that hold real numbers; text that looks numeric, such as a zip code `02139`,
  is copied unchanged.
- **Grouping keys.** Equal dates group together even when each row holds its
  own `Date` object. Rows whose value is `null`, `undefined` or `''` share one
  (Blank) group. Group keys are now unique: a value containing `/` is escaped
  (`A/B` becomes `//A%2FB`), a literal `(blank)` value gets its own key, and a
  date with milliseconds keys by its ISO instant. Every other value keeps the
  key earlier releases wrote, so saved expand and collapse state still
  restores the same groups.
- Collapse all and expand all survive `getState` and `setState` through a new
  optional `groupDefaultExpanded` state field; older snapshots restore as
  before. `groupingOptions.defaultExpanded` is applied only when its value
  changes, so a later `groupBy` or `aggregations` change, or a framework
  passing an equal inline `groupingOptions` on every render, no longer undoes
  collapse all. Call `expandAllGroups()` to re-expand.
- Aggregations (group headers, total row, pivot) skip `NaN` and `Infinity`
  cells and count numeric strings, the rule the status bar uses, so one `NaN`
  cell no longer shows `NaN` for sum, avg, min or max. A column of numeric
  strings now sums to its real total instead of 0.
- **Formula results that change.** A `Date` cell reads as its epoch
  milliseconds in arithmetic, comparisons and text (`=A1+86400000` is one day
  later); any other object reads as `#VALUE!`. A blank cell equals `""`, `0`
  and `FALSE`, so `=A1=""` and `=A1=0` are TRUE for an empty `A1`. The `%`
  operator follows the MOD rule, taking the sign of the divisor (`=-7%3` is 2,
  was -1). A result that is not a finite number is `#VALUE!`, so
  `=POWER(0,-1)` and `=10^308*10` no longer write `Infinity`. A range of more
  than one cell passed to a fixed-argument function such as `ROUND`, `ABS` or
  `LEFT` is `#VALUE!` instead of feeding later cells in as extra arguments.
  Numbers turned into text keep 15 significant digits (`=(0.1+0.2)&" kg"` is
  `0.3 kg`), and text reads as a number only when it is a plain decimal, so
  `0x10` or `1e999` is `#VALUE!`.
- Filling or pasting a formula up or left past row 1 or column A, or moving a
  formula's row above the references it reads, writes `#REF!` for the
  references that leave the sheet instead of pointing them at row 1 or
  column A.
- Custom functions whose names contain digits, underscores or dots (`LOG10`,
  `VAT_RATE`, `STDEV.S`) can be called from formulas, and
  `registerFormulaFunction` throws a `TypeError` for a name no formula could
  call, including `IF`, `TRUE` and `FALSE`. Formulas accept exponent notation
  such as `2E5`. Formula error positions count from the text as typed,
  including the leading `=`.
- **Server row models receive the advanced filter.** With `infiniteRowModel`
  or `serverSideRowModel`, the advanced filter (filter builder Apply,
  `applyAdvancedFilter`) is sent to `getRows` as `advancedFilterModel`, and
  applying or clearing it reloads from the first block. The grid no longer
  filters the partly loaded rows on the client, which hid unloaded rows and
  never reached the server, so a datasource must now apply the model itself
  (the exported `filterRows` evaluates it the way the grid does).
- The grid owns `dataPipelineConfiguration` while the advanced filter or a
  server row model runs and composes them over the app's own configuration.
  An app assignment made while a server row model runs is kept and takes
  effect when the row model stops, instead of disabling it.
- Range selection acts on Escape, Ctrl/Cmd+C, Ctrl/Cmd+V and Shift+Arrow only
  when the key comes from the grid's own body: not from a cell editor
  (including custom editors), a control inside a cell, a master/detail child
  grid, or a key another handler already handled.
- Shift+ArrowLeft and Shift+ArrowRight follow the arrow on screen in
  right-to-left grids, keyboard range extension scrolls the moving corner
  into view, and dragging a range past the left or right edge scrolls the
  columns.
- **Chart series colors fill from the palette.** A `format.colors` list
  shorter than the series count colors the remaining series from
  `apexOptions.colors` or the theme palette instead of repeating the list
  (three series with `colors: ['#ff0000']` used to draw all three red).
- Trend line and forecast are ignored for horizontal bars and the other chart
  types they do not apply to, and the Format popover hides those controls; a
  saved bar chart with a trend line used to render as vertical columns.
- In the chart's empty state the toolbar shows only the Data control.
- AI rule engine: the first command word in a prompt wins, so a column label
  such as Group Name or Order Status no longer triggers grouping or a sort.
  Reset and undo run only as whole commands: "clear all filters" clears the
  column filters and the quick filter (keeping sort and grouping), "reset
  sort" clears the sort, and "go back to page 1" paginates instead of undoing.
- AI rule engine: a condition a column cannot express is reported with a
  note instead of applying the column's first operand, and removing rows by
  starts with or ends with reports that it cannot be expressed.
- `getSchema` marks rating and progress columns aggregatable, as the
  aggregation engine already treats them.
- **AI filters add to the active filters.** An AI filter replaces only a
  filter on the same column instead of clearing the others, so a compound
  prompt keeps every clause ("clear all filters" still clears).
- AI undo restores only what the AI turn changed: formulas, ranges and later
  view or column changes are kept, and the "undo" prompt passes over turns
  that changed nothing. AI column prompts and an `applyState` patch with a
  partial `columns` list keep the column order, widths and other pins (a list
  naming every column is still the full layout), and `pinned: null` unpins.
- **Formula entry runs the edit pipeline.** A formula entered in the formula
  editor is judged by the column validators and the cancellable
  `cellValueChanging` on its computed value, dispatches one
  `cellValueChanged`, is staged with the row in row editing mode, and is
  undoable; a validator that rejects error values now rejects such a formula.
- Context menu sorts replace the current sort like a header click and fire
  `sorting` and `sorted`; the sort items are omitted on columns that are not
  sortable and while a manual row order is active; menu pins go through
  `pinColumn`, so `columnPinning` and `columnPinned` fire.
- A right-click inside a text field of a cell editor keeps the browser's menu.
- A custom AI tool that throws becomes a warning and the applied steps can
  still be undone; the analyze tool refuses a malformed query; AI `pivotOn`
  accepts several fields; `AIResult.skipped` lists only slices a step asked
  for that were not applied.
- **Create chart and Ask AI appear only when their panels are registered.**
  Without `<apex-grid-chart>` the toolbar Create chart button, the floating
  chart button, Alt+F1 and the Chart range menu entry are not offered, and
  without `<apex-grid-ai>` the Ask AI button is not shown. The `/define`
  entry registers both, so its users see no change.
- **Formula export uses file coordinates.** `exportToCSV({ formulas: true })`
  writes references that point at the cells of the file (below the header, in
  the exported order): `=A1*B1` on the first data row is written `=A2*B2`. A
  formula that reads a cell the export leaves out or reorders, or calls a
  registered custom function, exports its value. Exported formulas use the
  spreadsheet spelling (`MOD`, `AVERAGE`, `CONCAT` over a range).
  `exportToXLSX({ formulas: true })` writes real formula cells with their
  computed value.
- Charts of a pivot view use the row labels and leave subtotal and total rows
  out, and cross-filter charts detect numeric columns from their values.
- Set filter: toggling, Select all and Clear filter change only its own
  condition, so other `and` conditions on the column stay; the selection is
  saved by `getState()` and restored by `setState()`; a column with very many
  values lists the first 1000 and asks to search.
- Chart dialog: Escape inside an open popover closes only that popover; the
  Format and Data popovers are named groups instead of menus; snapshot charts
  ignore selection and view changes, and live charts no longer redraw on
  selection changes.
- **Pivot columns follow the data.** Pivoting on several fields creates
  columns only for value combinations that occur, so a hierarchy such as
  category then subcategory no longer produces mostly empty columns. Columns
  are ordered by value: numbers and dates in order, then text with numeric
  collation (item2 before item10), blanks last.
- **Pivot headers use the source columns.** Row dimension and measure headers
  take the source column's `headerText`, and the function name is the long
  localized one, so `salary (avg)` reads `Salary (Average)`. Headers follow
  `localeText` changes, and a measure from a currency column keeps its
  currency format. Code or tests that match on pivot header text need
  updating.
- An empty pivot intersection shows a blank cell for avg, min and max (count
  and sum stay 0). Charting the pivot view still plots those cells as 0.
- Chart dialogs and charted range outlines stay with their grid: they leave
  the page while the grid is detached (an enterprise detail grid whose master
  row scrolls out, for example) and come back when it is attached again,
  instead of closing for good. The Ask AI dialog follows the same rule; a
  request it had in flight is cancelled without an error.
- **`getState` saves the advanced filter, `pivotOptions` and the pivot
  tree's collapsed nodes**, and `setState` restores them. Changing any of them
  fires `stateChanged`, so apps that persist on that event write more often.
  A `maxValueColumns` of `Infinity` is saved as `null`.
- **The enterprise `setState` follows the core defensive contract.** A
  malformed field under `modules.enterprise` (`groupBy: null`, for example)
  is skipped with a message in `result.warnings` instead of throwing; with
  `strict` it throws before anything is applied. Accepted fields are listed
  in `result.applied` as `modules.enterprise.<field>`, and unrestorable
  formula entries are counted in two warnings like the core row slices.
- `getSchema` advertises grouping, pivot and aggregation, and marks columns
  groupable, pivotable or aggregatable, only when those modules are
  registered, so the AI toolkit stops offering actions a smaller grid cannot
  show.
- The chart panel and the Create chart dialog take their surface, borders and
  text from the grid theme: beside a dark grid they are drawn dark with
  readable chart text. A forced `'dark'` chart theme gets a dark panel and a
  forced `'light'` one keeps a light panel.
- The context menu follows the grid's direction even when only the grid sets
  `dir`: under RTL it aligns right, submenus open to the left, ArrowLeft
  opens and ArrowRight closes a submenu. A left to right grid on a right to
  left page gets a left to right menu.
- AI Toolkit: when every entry of a request is refused (sorting by a column
  that is not sortable, grouping by an unknown column), that part of the view
  stays as it is and the turn warns "no valid entries, left unchanged".
  Before, the refused request cleared it and was reported as applied. An
  explicitly empty list still clears.
- AI Toolkit: `sanitizePatch` keeps only typed fields: column layout entries
  keep `hidden` (boolean), `pinned` and `width`, selection items keep
  `{ id }` or `{ index }`, and fields outside the advertised schema
  (`groupExpand`, `ranges` and the rest) are dropped with a warning each.
  `toJSONSchema` and `sanitizePatch` agree on each column's aggregation
  functions.

### Fixed
- **The context menu, the charted-range outline and the chart dialog follow
  the grid's theme.** They are mounted on the page body so the grid never
  clips them, which also put them outside the grid's styles: they painted
  fixed light colours over a dark grid, and the range outline was always
  violet. They now take the grid's resolved theme (surface, text, lines,
  brand) when they open, wherever that theme was set, and the outline uses
  the brand colour.
- **Integrated charts show cell text as text.** Categories and series names
  in the legend and tooltip are escaped, so a cell holding markup can no
  longer run script when it is charted. Ordinary labels such as `<18`,
  `a < b` or `R&D` look exactly as before. A `legend.formatter`,
  `tooltip.x.formatter` or tooltip title formatter passed through
  `apexOptions` still wins and must escape its own output.
- Min and max aggregations (total row, grouped aggregates, pivot values,
  `getAggregations`), grouping with a very large expanded group, AI questions
  about the minimum, maximum or range of a column, and formulas over very
  large ranges such as `=SUM(A1:A200000)` no longer throw on more than about
  120k values.
- Writing a literal over a formula cell by paste, fill, `applyEdits`, undo or
  redo replaces the formula, as typing in the editor already did.
- An app listener that edits a cell while formulas recalculate updates that
  cell's dependents; `clearFormula` refreshes show formulas and emits
  `stateChanged` even when nothing depends on the cleared cell.
- With show formulas on, cells without a formula keep their column type
  rendering, and formula sources read left to right in RTL grids.
- Formulas that read a `Date` cell no longer throw a `TypeError`.
- `ROUND`, `ROUNDUP` and `ROUNDDOWN` round in decimal: `=ROUNDUP(0.07,2)` is
  0.07 and `=ROUND(1.005,2)` is 1.01.
- A custom function that throws shows `#VALUE!` in its cell instead of
  stopping recalculation.
- Typing a very large range such as `=SUM(A1:J1000000)` on a small grid no
  longer freezes the page: only cells that exist are read, and the part past
  the data still gives `#REF!`.
- `setState` with a malformed `groupExpand` (null, a number or an array)
  reports a warning, or throws in strict mode before applying anything,
  instead of throwing after `groupBy` and `aggregations` were already applied.
- Paste, fill and copy skip group header rows and the grand total row, and an
  in-grid formula paste onto a range that overlaps its source reads the
  source formulas as they were before the paste.
- Keyboard copy and paste work where the async Clipboard API is unavailable,
  such as an http origin: the grid uses the browser's copy and paste events.
  Inside a cell editor the keys keep their usual text behaviour.
- Infinite row model: when blocks answer out of order, the exact row count
  from the last block is kept, so no placeholder rows stay at the end.
- Server-side row model with `blockSize`: rows on a local page past the first,
  or after pinned rows, load instead of staying placeholders.
- Both server row models refetch when only a filter's AND/OR criteria or
  `caseSensitive` changes.
- Status bar and tool panel keep working after being moved in the DOM, switch
  language with the grid's `localeText`, and no longer throw when bound to a
  grid that is not upgraded yet.
- Tool panel icon buttons are announced by their localized label, dropping
  text that is not a column key onto a zone is ignored, and the first pin
  click on a column whose `pinned` is null pins it to the start.
- Starting and stopping the advanced filter, the infinite row model and the
  server-side row model in any order no longer brings back a stopped row
  model or drops an advanced filter the grid still reports.
- An advanced filter on a numeric field works while pivoting.
- A cancelled pointer or removing the grid from the page ends a range or fill
  drag without applying it, `selectRange` and Shift+Arrow drop an abandoned
  fill preview, a click in a pinned row no longer selects the body row at the
  same position, and `setState` with malformed ranges skips them instead of
  throwing.
- Picking one series color in the chart Format popover no longer turns the
  other series white, and the swatches show the drawn colors; saved configs
  with blank color slots draw the palette instead of white.
- Toggling a chart measure keeps calculated fields on the secondary axis, a
  fractional, negative or very large forecast no longer freezes the chart,
  author `apexOptions.chart.events` merge with the cross filter handler, the
  Data and Format selects follow `restore()`, and an all-numeric grid offers
  a None category.
- AI rule engine: operators are no longer read inside column names ("where
  discount > 5") or values ("Overdue", "Hanover"); range phrasing ("high to
  low", "z to a") sets the sort direction; filler words after filter stay
  out of the value; column names with hyphens, apostrophes, #, %, /, . or
  accented letters resolve; negations keep their meaning; column mentions
  match whole words and an empty header never matches; rating and progress
  columns count as numeric.
- AI analytics: an "in X" scope is found in every row, not only the first 50;
  a numeric scope binds to the column named next to it; "at least" and "most
  common" no longer change the metric; under the highest-score routing policy
  the rule engine competes with its grounded plan confidence; "it" refers to
  the columns of a previous analytics answer or LLM state change.
- Opening the formula editor on a cell and leaving it unchanged no longer
  rewrites the value, a typed literal is read by the column type (text such
  as 00123 stays text, booleans and dates keep their type), and a literal
  over a formula that a validator or a cancelled `cellValueChanging` rejects
  keeps the formula.
- Formula suggestions and the parse error paint above the following rows and
  follow scrolling, moving the caret dismisses the suggestions, the input is
  announced as a combobox, and a formula grid inside a master-detail panel no
  longer blocks clicks on the parent grid.
- The context menu of a master-detail child grid acts on that grid, a
  right-click on a pinned row targets that row's record, and pressing the
  header kebab again closes its menu (with `aria-expanded` set while open).
- `context-menu="false"` and `range-selection="false"` turn those features
  off as documented.
- The "export as csv" and "export to excel" AI prompts export from the grid,
  "page size 50 and go to page 3" keeps the new page size, AI answers skip
  blank cells and match keywords as whole words, and under a server row
  model they count only loaded rows.
- Paste and fill compute a formula's value with ranges clipped to the sheet,
  matching the value the stored formula then computes.
- XLSX export of very large grids no longer fails with an invalid string
  length error, and an invalid date is written as an empty cell.
- An open Ask AI dialog closes when its grid is removed (and stays open when
  the grid is only moved).
- Set filter: `refresh()` and a freshly mounted panel show the values the
  applied filter keeps instead of everything checked, and Date values are
  listed in date order with distinct labels.
- Chart cross-filter: clicking another category switches the filter instead
  of stacking it, clearing it keeps your own filters on that column, and
  rebinding the chart releases the old grid's filter.
- Chart heading rename: leaving it unchanged keeps the automatic title,
  Escape cancels, Tab stays in the dialog, and Enter, Space or F2 start it.
- A chart panel moved in the page keeps drawing, removing one mid-draw no
  longer reports an error, and drag-selecting or dragging the range handle no
  longer rescans the whole view per cell.
- Setting `masterDetail` back to `null` turns master-detail off: rows stop
  being expandable and the `expansion` config the grid had before is restored
  (one the app set in the meantime is left alone).
- A `getDetailData` that rejects, throws or returns a thenable is handled: no
  unhandled rejection, the detail shows empty and the data is requested again
  the next time that detail is shown.
- Master-detail no longer logs the `[apex-grid] Host display has been
  overridden` warning when a row expands.
- `::part()` rules for the group header (`group-header`, `group-label` and
  the rest), total row (`total-row-content`, `total-row-label`,
  `total-row-values`, `total-row-value`) and master-detail (`master-detail`,
  `detail-grid`) parts now apply.
- In expandable pivot mode, equal dates and all blank values (null, empty,
  missing) form one node each, and flat mode shows the localized blank label.
- A field hidden in the flat view is no longer hidden when it becomes a pivot
  row dimension.
- Pivot subtotals no longer fail with a RangeError when one row group holds
  more than about 120,000 rows.
- A chart following the grid theme picks dark mode for any dark surface,
  including hex values such as the built in dark theme's `#0f172a`.
- Group, pivot and server-side group chevrons honour reduced motion and the
  `--ag-dur-med` token like the core chevrons.
- AI Toolkit: in a right to left grid, "pin X to the left" pins to the side
  the user named. A model sending `groupExpand: null` no longer makes the
  turn throw.
- The AI panel names applied enterprise fields (`Applied: groupBy`).

### Performance
- Range formulas index their precedents instead of one key per cell, so a
  share of total or running total filled down no longer builds a graph that
  grows with the square of the row count, and a full recalculation signals a
  bound chart once.
- Advanced filter evaluation compiles the model once per run instead of per
  row.
- Aggregations collect count, sum, min and max in one pass per column instead
  of one reduction per function.
- Range selection stats and cell decoration no longer build a string key per
  selected cell or rebuild the display columns per rendered cell.
- Pivot views read every row once per run instead of once per value column,
  and a data assignment while pivoting requests one pipeline run instead of
  three.

## [0.7.1] - 2026-10-09

### Changed
- **ApexCharts 8 installs next to the grid without a peer conflict.** The
  optional `apexcharts` peer range is now `^5.15.0 || ^6.0.0 || ^7.0.0 || ^8.0.0`.
  No code change: the integrated charts (bar, line, area, pie, donut) all stay
  in the ApexCharts 8 default bundle.

### Fixed
- The licence text no longer describes a free Community tier, which
  ApexGrid Enterprise does not have: it is licensed from the Premium plan.
  The file is renamed `LICENSE.md` so GitHub renders it.

## [0.7.0] - 2026-09-12

Built on `apex-grid` 3.5.0. Everything new is opt-in and
`<apex-grid-enterprise>` stays a drop-in replacement for `<apex-grid>`. The
headline additions are pivoting v2, an advanced filter builder, a server-side
row model with real depth, and a live chart range handle.

### Added
- **Pivoting v2.** Opt-in grand total and subtotals (`pivotOptions`), spanning
  column headers built on core column groups, multi-field `pivotOn`
  (`string | string[]`), and expandable nested row groups
  (`pivotOptions.expandable`) under one auto group column with indent and
  chevrons, where each parent carries its subtree aggregate. Column width and
  pin state carry across a re-pivot. `getPivotColumnGroups()`,
  `getPivotMeta()` and `PIVOT_GROUP_KEY` are exposed, and the surface is
  localized (en, es).
- **Advanced filter builder.** A nested AND / OR visual query builder as
  `<apex-grid-filter-builder>`, backed by a pure, DOM-free model and evaluator
  that reuses the existing operand tables. `applyAdvancedFilter()`,
  `clearAdvancedFilter()` and `advancedFilterModel` evaluate client-side through
  the `dataPipelineConfiguration.filter` hook, so there is no core change;
  while a model is active it owns column filtering. Localized (en, es).
- **Server-side row model depth.** A lazy, level-at-a-time row model alongside
  the flat infinite one: the grid asks a `ServerSideDataSource` for one group
  level at a time and fetches a group's children on expand, with the server
  computing the aggregates shown on group rows. Configured through
  `serverSideRowModel` (datasource, `rowGroupCols`, `valueCols`) with
  `expandServerGroup` / `collapseServerGroup` / `refreshServerSide` /
  `isServerSideRowModel`. Server-side pivot via `pivotCols`, where the server
  returns `pivotResultFields` and the grid installs them as the value columns.
  Opt-in intra-group block pagination via `blockSize` windows a group's
  children, rendering unloaded rows as placeholders and fetching blocks as the
  virtualizer scrolls into them, with `grid.isRowLoading` covering them. Group
  rows carry `aria-level` and `aria-expanded`. Mutually exclusive with
  `infiniteRowModel` and with client-side `groupBy` / `pivotOn`, since the
  server owns shaping. Module count goes from 6 to 7.
- **In-grid chart range handle.** Charting a selection used to take a snapshot
  and forget where it came from. The source range now stays outlined in the grid
  with a bottom-right drag handle, and pulling it resizes the range and live
  redraws the linked chart. The outline is drawn on `document.body`, like the
  chart affordance and dialogs, so the grid never clips it, and it is torn down
  when the chart closes or the grid disconnects.
- **`grid.totalRow`**, a grand-total row over the whole view. Row grouping
  totals a group's leaves and pivot has its own grand total, but a flat or
  grouped grid had no way to answer "what is the sum of this column".
  Configured with the same `AggregationConfig` as everything else, positionable
  top or bottom, and it follows filtering, so a filtered grid totals what it
  shows. Group-header rows are excluded.
- **Shift+Arrow range extension.** Range selection was pointer-only. Shift with
  the arrow keys now grows and shrinks the focus corner, Shift+Home / End reach
  the row edges, and adding Ctrl/Cmd reaches the grid corners, with the anchor
  staying put. This was the highest item left on the 2026-07 accessibility
  audit's backlog.

### Changed
- **ApexCharts 7.x support.** The optional `apexcharts` peer dependency now
  accepts `^5.15.0 || ^6.0.0 || ^7.0.0` (was `^5.15.0 || ^6.0.0`). ApexCharts
  7.x is the current default install from npm, so the previous range had gone
  stale in exactly the way 0.6.1 fixed for 6.x: an app on the new major sees
  `npm ls` report the peer as invalid, and one that also depends on a package
  requiring 7.x (`apexstock` 0.5.x does) has no satisfiable resolution at all.
  The entire ApexCharts surface the integrated charts touch is four calls, the
  constructor plus `render()`, `updateOptions()`, `dataURI()` and `destroy()`,
  and the full enterprise suite (539 tests, the four chart test files included)
  passes identically against 5.16.0 and 7.1.0. No config changes are required
  and 5.x remains supported.

  The `apexcharts` **devDependency** stays on `^5.15.0` deliberately: CI tests
  the floor of the supported range, so the oldest supported major is the one
  continuously exercised.
- **`apex-grid` dependency raised to `^3.5.0`** and **`apex-commons` to
  `^0.7.0`**.
- **The licence watermark is painted by `apex-commons`' `Watermark`** instead of
  a private copy of the overlay. Same z-index and inset, plus tamper-resistant
  styling the copy did not have. The documented `license-watermark` CSS part is
  preserved, stamped onto the shared node.
- **The Ignite UI peer dependency is gone**, following core dropping it. See the
  `apex-grid` 3.5.0 entry.

### Fixed
- **A forged licence key could permanently lift the watermark.** Verification is
  asynchronous while the watermark decision is synchronous, so a well-formed
  forgery read as valid, removed the watermark, and was never re-checked once
  the signature verdict flipped. The grid now subscribes to
  `LicenseManager.onChange` and re-reconciles, so the watermark returns a
  microtask later.
- **In RTL, the range fill handle and the chart-range handle were grabbable on
  the wrong side.** Both are drawn at the cell's `inset-inline-end` corner, so
  they already mirrored to the physical left, while the grab band still tested
  the physical right.

## [0.6.1] - 2026-07-27

### Changed
- **ApexCharts 6.x support.** The optional `apexcharts` peer dependency now
  accepts `^5.15.0 || ^6.0.0` (was `^5.15.0`). ApexCharts 6.x is the current
  default install from npm, so this removes the peer conflict (and the
  `--legacy-peer-deps` workaround) for apps already on the new major, letting a
  single ApexCharts copy serve both the grid's integrated charts and any charts
  the app draws itself. The integrated-charts API surface (render,
  `updateOptions`, image export, destroy) is validated against 6.x; no config
  changes are required, and 5.x remains supported.

## [0.6.0] - 2026-07-17

Built on `apex-grid` `3.4.0` (required: this release consumes new core locale
keys). Two areas headline: a much larger integrated-charts feature set, and a
rework of the AI layer that **replaces** the 0.5.0 adapter API (breaking
changes listed below).

### Added
- **Integrated charts, expanded.**
  - **View-bound charts**: `getViewChartModel()` charts the current view on
    any grid (not just grouping / pivot) and the chart panel live-redraws as
    the grid sorts, filters, or edits.
  - **Data mapping and aggregation**: a Data popover picks the category
    column, measure columns (each with a secondary-axis toggle), and the
    aggregation (`sum`, `avg`, `count`, `min`, `max`, `median`), driving a
    `ChartDefinition`; `getChartFields()` lists mappable columns and
    `buildValueAxes()` builds a dual-axis layout.
  - **Calculated fields**: formula-defined series (`=B1/A1*100` style, A1
    letters over the numeric columns) evaluated aggregate-then-compute via the
    formula engine (`computeCalculatedSeries`, `isValidChartFormula`);
    calculated fields can sit on the secondary axis.
  - **Format popover**: per-series colors, legend / data-label / gridline
    toggles, number format (applied to the value axis), axis titles, and
    analytics overlays: trend line, forecast with optional confidence band
    (`linearTrend`, `linearForecast`, `linearForecastBand`), reference line
    and shaded reference band.
  - **Multiple charts** at once (each Create Chart opens an independent
    dialog), a **Suggested** chart type, a grouped type gallery, inline
    heading rename with auto-titles, and swap-axes.
  - **Save and restore**: per-chart `toJSON()` / `restore(config)`
    (`ChartConfig`), JSON-safe for app-owned storage.
  - **Export**: PNG / SVG download and copy-image from the panel toolbar.
  - **Entry points**: a floating Create Chart affordance over a selected
    range, Alt+F1, and a context-menu item that charts the view while
    grouping / pivot is active.
- **Formula authoring, spreadsheet-style reference entry.** While editing a
  formula: click a cell to insert its reference, drag across cells to insert
  a live `A1:C3` range (with a dashed marquee), click again to re-pick the
  reference, Shift-click for absolute, and press F4 to cycle `$` markers
  (`A1`, `$A$1`, `A$1`, `$A1`). Arrow keys always move the text caret and
  never start referencing. Errors like `#VALUE!` now render visibly in typed
  columns (core fix).
- **AI, deterministic first.** `grid.runPrompt()` / `grid.previewPrompt()`
  run offline through a rule-based engine (no key, no network): compound
  commands, order-agnostic filters, first-class abstention ("I couldn't map
  that"), and a read-only analytics layer that answers data questions
  ("who earns the most", "average salary by department"). An LLM is an
  optional escalation via `grid.aiReasoner = createClaudeReasoner(...)` or
  `createLLMReasoner({ complete })`. `<apex-grid-ai>` gains a source badge
  (rule vs AI), a Preview mode, and a transcript.
- **Range selection**: holding a drag at the top / bottom edge auto-scrolls
  and keeps extending the selection.
- **Accessibility**: dialogs and menus restore focus on close, the status bar
  is a polite live region, set-filter options are label-wrapped, and the tool
  panel search is labelled (part of the core 3.4.0 a11y pass).

### Breaking (AI adapter API replaced)
The 0.5.0 adapter API is removed with no back-compat layer:
- Removed exports: `AIAdapter`, `AIRequest`, `AIResponse`,
  `createClaudeAdapter`, `ClaudeAdapterConfig`, `createMockAdapter`,
  `MockAdapterOptions`, `MockRule`.
- Removed grid property: `aiAdapter` (use `aiReasoner`; the rule engine now
  runs with no reasoner set, so `runPrompt` no longer rejects without one).
- Reshaped: `AIResult` is now `{ plan, applied, skipped, warnings, undo }`
  (`undo()` returns `void`); `RunPromptOptions` adds `maxDataRows`.
- Moved (same names, import from the package root as before): `sanitizePatch`,
  `AIMode`, `ClaudeClient`, `ClaudeMessage`, `buildAskRequest`,
  `buildControlRequest`, `extractAnswer`, `extractPatch`.
- Core locale key `ai.noAdapter` was removed; new `ai.*` keys cover the
  abstention, preview, source-badge, and history strings.

## [0.5.0] - 2026-07-02

A large additive release built on `apex-grid` `3.3.0`. Everything is opt-in and
`<apex-grid-enterprise>` stays a drop-in replacement for `<apex-grid>`.

### Added
- **Formula engine (spreadsheet formulas).** Mark a column `allowFormula` and its
  cells accept `=` formulas through an injected formula editor. A1 references are
  positional over the grid data (stable across sort, filter, and paging), with a
  dependency graph, cycle detection, and topological recalculation. Ships a
  function library and Excel-style error values (`#DIV/0!`, `#REF!`, `#VALUE!`,
  and so on). Formulas participate in `getState()` / `setState()` and are
  localized.
  - **References and authoring.** Relative and absolute (`$`) references; drag-fill
    and paste that rewrite references; function-name autocomplete; and
    click-to-insert of a clicked cell's reference.
  - **Reference highlighting.** While a formula cell is edited, each referenced
    cell is highlighted in the grid in its own color, and spreadsheet coordinates
    (a row-number gutter plus A / B / C column letters) are shown by default for
    grids with `allowFormula` columns, so entering a formula never shifts the
    layout.
  - **Show formulas** toggle (reveal the source instead of the computed value) and
    **Export formulas** to CSV.
- **AI Toolkit.** An `<apex-grid-ai>` prompt panel plus an "Ask AI" toolbar entry.
  `runPrompt(...)` runs a natural-language prompt against a pluggable adapter
  contract, with a Claude reference adapter (proxy and dev-key modes) and an
  offline mock. The grid's JSON schema is emitted for the model, and the UI is
  localized.
- **Context menu (and header column menu).** A right-click menu, also opened from
  each column header's kebab (three-dot) button, via the `contextMenu` config
  (enabled by default, `context-menu="false"` to disable, or supply custom
  `items`). Built-in actions: sort, pin, hide, copy (cells), the grouping actions
  (group by column, un-group all, expand / collapse all groups) when the grouping
  module is present, and a "Chart range" submenu that charts the current
  selection. The kebab and the right-click menu share the same items. An
  `apex-context-menu-opening` event allows per-target tweaks.
- **Integrated charts v2.** Opt-in chart modules, range charting, and an
  `<apex-grid-chart>` panel.
  - **Cross-filtering.** Set `crossFilter` on `<apex-grid-chart>` so clicking a
    chart category filters the grid to that value (click again to clear), using a
    type-independent equality operation.

### Changed
- **`apex-grid` dependency raised to `^3.3.0`.** The formula coordinates use
  core's `coordinateHints`, and the enterprise features build on the 3.3.0 core
  seams.

### Fixed
- The chart panel refits its container on resize, and chart dialog accessibility
  was polished.

## [0.2.1] — 2026-06-23

Documentation-only patch (no runtime, API, or dependency changes).

### Documentation
- Expanded the package README with full feature coverage (row grouping,
  pivoting, integrated charts, tool panel, range selection / status bar,
  spreadsheet editing, set filter, master / detail, infinite row model).

## [0.2.0] — 2026-06-19

First feature release on top of the new `apex-grid` `3.1.0` module seams.
Everything is additive — `<apex-grid-enterprise>` stays a drop-in replacement
for `<apex-grid>`.

### Added
- **Row grouping** — `groupBy` with nested, expandable group headers and
  per-group aggregates computed over the filtered leaves.
- **Pivoting** — `pivotOn` / `pivotRows` / `pivotValues`; distinct
  column-dimension values expand into dynamic columns of computed aggregates.
  (Grouping and pivoting are mutually exclusive.)
- **Integrated charts** — `getChartModel()` / `renderChart()` chart the group /
  pivot aggregates with **ApexCharts** (dynamically imported) into a
  caller-supplied container.
- **Columns tool panel** — `<apex-grid-tool-panel>` sibling element: per-column
  show/hide, pin cycle, reorder, and search, plus drag-and-drop **Row Groups /
  Values / Column Labels** zones and a grouping ⇄ pivot mode toggle.
- **Cell range selection** — click-drag / shift-click range with a perimeter
  box; Ctrl/⌘-click adds disjoint ranges; exposes bounds, TSV, and
  count / sum / avg / min / max stats; fires `apex-range-changed`. Toggle via
  the `range-selection` attribute.
- **Status bar** — `<apex-grid-status-bar>` sibling element showing live
  selection aggregates.
- **Spreadsheet editing** — clipboard copy (Ctrl/⌘+C) and paste (Ctrl/⌘+V,
  `pasteText`, coerced to the column type), plus a drag **fill handle**
  (`fillTo` — numeric ranges extrapolate a linear series, otherwise tile).
- **Set filter** — `<apex-grid-set-filter>`: Excel-style distinct-value
  checklist with search and (Select all); composes with other filters through
  the grid's public `filter()` / `clearFilter()`.
- **Master / detail** — declarative embedded detail grids via the `masterDetail`
  config (`columns` + `getDetailData(row)`, sync or async); `refreshDetail(row)`.
- **Infinite (server-side) row model** — `infiniteRowModel = { datasource,
  blockSize }` lazily fetches fixed-size blocks from
  `datasource.getRows({ startRow, endRow, sortModel, filterModel, quickFilter })`
  as the user scrolls and pushes sort / filter / quick-filter to the server.
  `isRowLoading(row)`, `refreshRows()`; fires `apex-rows-loaded`.

### Changed
- **`apex-grid` dependency raised to `^3.1.0`** — these features build on the
  row / cell module seams added in that release.

## [0.1.1] — 2026-06-10

Documentation-only patch (no runtime or API changes).

### Documentation
- README: added a licensing example (`ApexGridEnterprise.setLicense(key)`) and a
  column-aggregations example (`aggregations` property + `getAggregations()`
  result shape); removed the dangling "licensing docs" reference.
- JSDoc: added `@element apex-grid-enterprise`, documented the
  `license-watermark` CSS part, and noted that all `apex-grid` events are
  inherited.

## [0.1.0] — 2026-06-09

Initial release. Pro-licensed grid that extends the community
[`apex-grid`](https://www.npmjs.com/package/apex-grid) and registers as
`<apex-grid-enterprise>` — a drop-in replacement for `<apex-grid>`.

### Added
- **Licensing** (offline, non-hostile): `ApexGridEnterprise.setLicense(key)`.
  Without a valid key the grid keeps working but renders a watermark and logs a
  console notice. Re-exports `LicenseManager` from `apex-commons`.
- **Column aggregations** — sum / avg / min / max / count per column via the
  `aggregations` property and `getAggregations()`.
- **Excel (XLSX) export** — `exportToXLSX({ filename, sheetName, source, columns })`
  plus an "Export XLSX" entry in the toolbar export menu. Numbers, booleans, and
  `Date` values keep their native Excel cell types. (Moved here from the
  community package in apex-grid v3; CSV export stays free in core.)

### Dependencies
- `apex-grid` `^3.0.0`, `apex-commons` `^0.1.0`. Peer deps: `lit`, `@lit/context`,
  `igniteui-webcomponents` (shared single copy with core).

[0.5.0]: https://github.com/apexcharts/apex-grid/releases
[0.2.1]: https://github.com/apexcharts/apex-grid/releases
[0.2.0]: https://github.com/apexcharts/apex-grid/releases
[0.1.1]: https://github.com/apexcharts/apex-grid/releases
[0.1.0]: https://github.com/apexcharts/apex-grid/releases
