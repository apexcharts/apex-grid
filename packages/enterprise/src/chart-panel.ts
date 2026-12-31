import { type GridLocaleKey, localize } from 'apex-grid';
import {
  designSystemName,
  isComposing,
  registerComponent,
  setInTopLayer,
  trackCompositions,
  viewportSize,
} from 'apex-grid/internal';
import type { default as ApexCharts, ApexOptions } from 'apexcharts';
import { html, LitElement, nothing, svg } from 'lit';
import { property, state } from 'lit/decorators.js';
import { carryGridTheme, watchGridTheme } from './features/carry-theme.js';
import {
  buildValueAxes,
  type CalculatedField,
  type ChartAggregation,
  type ChartDefinition,
  type ChartField,
  type ChartFormat,
  type ChartModel,
  type ChartType,
  chartDesignSystemLoaded,
  chartModelToApexOptions,
  DEFAULT_MAX_CHART_CATEGORIES,
  DENSE_CHART_CATEGORIES,
  formatToApexOptions,
  limitChartModel,
  linearForecast,
  linearForecastBand,
  linearTrend,
  type RenderChartOptions,
  recommendChartType,
  renderApexChart,
} from './features/chart.js';
import { isValidChartFormula } from './features/chart-calc.js';
import { chartColor, isDark, toHex } from './features/chart-color.js';
import {
  captureFocus,
  type FocusReturn,
  focusGrid,
  isPanelCycleKey,
  returnFocus,
} from './features/focus-return.js';
import { indexToColumnLetter } from './features/formula/refs.js';
import { cssZoom, OVERLAY_LAYER_STYLE } from './features/overlay-host.js';
import { PanelGeometry } from './features/panel-geometry.js';
import { RANGE_CHANGED_EVENT } from './features/range-selection.js';
import { type ApexGridEnterpriseHost, VIEW_CHANGED_EVENT } from './grid-enterprise.js';

export const CHART_TAG = 'apex-grid-chart';

/** Where the chart panel pulls its model from. */
export type ChartSource = 'auto' | 'selection' | 'view';

/**
 * A serializable snapshot of a chart's configuration, returned by {@link ApexGridChart.toJSON} and
 * consumed by {@link ApexGridChart.restore}. Plain JSON (no functions), so an app can persist it
 * anywhere (localStorage, a server, a saved view) and rebuild the chart later. Excludes
 * `apexOptions`, which is author code (may hold functions) and is reapplied by the app, not restored.
 */
export interface ChartConfig {
  readonly type?: ChartType | 'auto';
  readonly source?: ChartSource;
  readonly definition?: ChartDefinition;
  readonly format?: ChartFormat;
  readonly heading?: string;
  readonly crossFilter?: boolean;
  /** A frozen model, present for snapshot charts (see {@link ApexGridChart.staticModel}). */
  readonly staticModel?: ChartModel | null;
}

/**
 * The gallery grouped by family, so related types sit together (cartesian, then circular, then the
 * statistical/other set). `'auto'` is pulled out as a "Suggested" badge rather than a peer button.
 */
const TYPE_GROUPS: ReadonlyArray<ReadonlyArray<ChartType>> = [
  ['column', 'bar', 'line', 'area'],
  ['pie', 'donut'],
  ['scatter', 'radar', 'combo'],
];

// Brand + semantic accent tokens, in palette order, read off the grid for theme="grid".
const PALETTE_TOKENS = [
  '--_ag-brand',
  '--_ag-brand-strong',
  '--_ag-good-text',
  '--_ag-watch-text',
  '--_ag-risk-text',
  '--_ag-gold-text',
];

/** What a `theme="grid"` chart's look depends on besides the palette (see `#themeSignature`). */
const THEME_SIGNATURE_TOKENS = [
  '--_ag-surface',
  '--_ag-surface-elevated',
  '--_ag-text-body',
  '--_ag-text-muted',
  '--_ag-hairline',
  '--_ag-overlay-font',
  '--ag-text-body',
  '--ag-dark-text-body',
  '--ag-brand',
  '--ig-theme-variant',
  '--ig-primary-500',
  '--ig-gray-800',
  '--ig-font-family',
];

// Chrome for a forced theme="dark": the grid's built in dark palette, so the panel matches the
// ApexCharts dark mode the chart draws in, whatever the bound grid looks like. A forced "light"
// sets nothing and lets the stylesheet's light literals apply.
const FORCED_DARK_CHROME: Readonly<Record<string, string>> = {
  surface: '#0f172a',
  'surface-elevated': '#1e2532',
  'row-hover': 'color-mix(in srgb, #fff 7%, #0f172a)',
  text: '#f1f5f9',
  'text-body': '#e2e8f0',
  'text-muted': '#94a3b8',
  'text-subtle': '#64748b',
  border: 'rgb(255 255 255 / 12%)',
  hairline: 'rgb(255 255 255 / 12%)',
  'pin-line': 'rgb(255 255 255 / 28%)',
};

/** The words of a grid's `theme` attribute (`dark`, `light`, `tinted`). */
function themeWords(grid: Element): string[] {
  return (grid.getAttribute('theme') ?? '').split(/\s+/);
}

/** The tokens whose presence means an Ignite UI theme is on the page (the commons adapter's probe). */
const IGNITE_UI_PROBE = ['--ig-primary-seed', '--ig-primary-500'];

/** Whether ApexCharts options turn the chart's design-system layer off (`theme.designSystem`). */
function layerOff(options: unknown): boolean {
  const theme = (options as { theme?: { designSystem?: unknown; tokens?: unknown } } | undefined)
    ?.theme;
  return theme?.designSystem === false || theme?.tokens === false;
}

/**
 * Whether a `theme="grid"` chart reads the theme itself: the page loaded the grid's design-system
 * add-on (`apex-grid/ignite-ui`) and ApexCharts' own (`apexcharts/features/ignite-ui`), an Ignite
 * UI theme reaches the grid, the grid follows it (neither `design-system="off"` nor
 * `tokens="off"`), and the chart does too (no `theme.designSystem: false` or `theme.tokens:
 * false`, page-wide in `window.Apex` or in the panel's `apexOptions`). Otherwise the panel hands
 * the chart the grid's resolved colours, as it does without the add-on.
 */
function followsLayer(grid: Element, cs: CSSStyleDeclaration, apexOptions?: unknown): boolean {
  return (
    !layerOff(apexOptions) &&
    !layerOff((globalThis as { Apex?: unknown }).Apex) &&
    designSystemName() === 'igniteui' &&
    chartDesignSystemLoaded() &&
    grid.getAttribute('design-system') !== 'off' &&
    grid.getAttribute('tokens') !== 'off' &&
    IGNITE_UI_PROBE.some((name) => cs.getPropertyValue(name).trim() !== '')
  );
}

/**
 * Whether a grid that {@link followsLayer} draws dark: its `theme` attribute, else the Ignite UI
 * variant in effect where it sits, as the add-on's rules decide it.
 */
function layerDark(grid: Element, cs: CSSStyleDeclaration): boolean {
  const words = themeWords(grid);
  if (words.includes('dark')) return true;
  if (words.includes('light')) return false;
  return cs.getPropertyValue('--ig-theme-variant').trim() === 'dark';
}

/**
 * A colour the page set on the grid, as a concrete colour, or '' when the page set none. With the
 * add-on loaded the colour tokens it follows have no root default (`--ag-brand` never has one), so
 * a value means the page set it, on the grid or an ancestor.
 */
function pageSetColor(cs: CSSStyleDeclaration, name: string): string {
  const value = cs.getPropertyValue(name).trim();
  return value ? chartColor(value) : '';
}

/**
 * Theme options for `theme="grid"` when the chart {@link followsLayer}: the chart takes the theme
 * itself, as a chart beside the grid does, so the panel passes only what the page set on the grid.
 * That is its mode when its `theme` attribute names one (left unset, ApexCharts follows the Ignite
 * UI variant as the grid does) and its text colour when the page set one (`--ag-text-body`,
 * `--ag-dark-text-body` on a dark grid). A brand the page set reaches the chart as its
 * `--apx-accent` (see `#forwardBrand`): series 1, with the theme's palette after it. A key the
 * page did not set is left out, never written as `undefined`: ApexCharts would copy that over its
 * own default and the layer would never fill it. An update cannot take a key back, so the panel
 * redraws from scratch when the keys it passes change (see `#themeShape`). The colours the page
 * set for the chart (`apexOptions.colors`, the Format popover) are layered over these.
 */
function layerThemeOptions(
  grid: Element,
  cs: CSSStyleDeclaration
): Partial<NonNullable<RenderChartOptions['apexOptions']>> {
  const words = themeWords(grid);
  const prefix = layerDark(grid, cs) ? '--ag-dark-' : '--ag-';
  const foreColor = pageSetColor(cs, `${prefix}text-body`);
  const mode = words.includes('dark') ? 'dark' : words.includes('light') ? 'light' : '';
  return {
    ...(mode ? { theme: { mode } } : {}),
    chart: { background: 'transparent', ...(foreColor ? { foreColor } : {}) },
  };
}

/**
 * The switches for a chart that does not {@link followsLayer} while the page loaded ApexCharts'
 * add-on, so the panel matches its grid: off Ignite UI (`designSystem: false`) unless the grid
 * follows it, and off the family tokens too (`tokens: false`) with `tokens="off"`. Only a switch
 * turned off is written: both are on by default, and writing `true` would override a page-wide
 * `window.Apex` setting. ApexCharts releases without the add-on never get here.
 */
function chartSwitches(grid: Element | null): Record<string, boolean> {
  if (!chartDesignSystemLoaded()) return {};
  const tokensOff = grid?.getAttribute('tokens') === 'off';
  const followsGrid =
    !!grid && designSystemName() === 'igniteui' && grid.getAttribute('design-system') !== 'off';
  return {
    ...(tokensOff || !followsGrid ? { designSystem: false } : {}),
    ...(tokensOff ? { tokens: false } : {}),
  };
}

/**
 * The option paths a theme hands ApexCharts (`theme.mode`, `chart.foreColor`, ...). An update
 * merges into the drawn config and cannot remove one, so a change here redraws from scratch.
 */
function optionShape(options: object): string {
  return Object.entries(options)
    .flatMap(([key, value]) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.keys(value).map((inner) => `${key}.${inner}`)
        : [key]
    )
    .sort()
    .join();
}

/** The toolbar popovers, each a `[part=<name>]` wrapper holding `<name>-button` and `<name>-menu`. */
const POPOVERS = ['export', 'format', 'data'] as const;

type PopoverName = (typeof POPOVERS)[number];

/**
 * What closes an open toolbar popover when it lands outside it: a press that goes down and comes
 * up outside it (a touch pan, which ends in `pointercancel`, keeps it open, as the platform's
 * light dismiss does), a context menu opening, and focus moving into another floating panel.
 */
const DISMISS_EVENTS = [
  'pointerdown',
  'pointerup',
  'pointercancel',
  'contextmenu',
  'focusin',
] as const;

/** The dialog box of a floating chart or Ask AI panel (the box PanelGeometry moves). */
const isFloatingPanel = (node: EventTarget): boolean =>
  node instanceof Element && node.matches('[part="panel"][role="dialog"]');

/** Space kept between an open popover and the viewport edges. */
const POPOVER_MARGIN = 8;
/** Space between an open popover and its toggle. */
const POPOVER_GAP = 4;
/** The widest an open popover grows before its content wraps (the stylesheet's cap too). */
const POPOVER_MAX_WIDTH = 320;

/**
 * The host of the outermost closed shadow root `el` sits in, or null. A document listener sees
 * an event inside it on a path that stops at that host.
 */
function closedShadowHost(el: Element): Element | null {
  let hidden: Element | null = null;
  for (let root = el.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) {
    if (root.mode === 'closed') hidden = root.host;
  }
  return hidden;
}

/**
 * Write one inline length, in px, only when it moves, so a placement repeated every frame is free.
 * Compared as a number: an engine reads a fractional length back rounded (`273.333px`).
 */
function setPx(style: CSSStyleDeclaration, name: string, value: number): void {
  const current = Number.parseFloat(style.getPropertyValue(name));
  if (!(Math.abs(current - value) < 0.01)) style.setProperty(name, `${value}px`);
}

/**
 * Place the fixed `menu` from its `toggle`: below it, or above when only that side has room for
 * all of it, with its height capped to the room on that side (it scrolls past that). Its `align`
 * edge (inline start or end) lines up with the toggle's, flips to the other edge when only that
 * keeps it on screen, and it is then held inside the viewport.
 *
 * The toggle's rect and the viewport are in viewport pixels, while the offsets, caps and sizes of
 * the menu's own box are in its CSS pixels, which a page's or an ancestor's CSS zoom scales. The
 * placement works in viewport pixels, with the gaps and caps scaled as the rest of the panel is,
 * and divides by the menu's zoom once, where it writes them.
 */
function placePopover(menu: HTMLElement, toggle: HTMLElement, align: 'start' | 'end'): void {
  // The viewport without scrollbars, which a quirks-mode page reports on <body>.
  const { width: vw, height: vh } = viewportSize(menu.ownerDocument);
  const zoom = cssZoom(menu);
  const style = menu.style;
  // Viewport pixels in, the menu's own CSS pixels out.
  const write = (name: string, value: number) => setPx(style, name, value / zoom);
  const gap = POPOVER_GAP * zoom;
  const margin = POPOVER_MARGIN * zoom;
  const anchor = toggle.getBoundingClientRect();
  const cap = Math.min(POPOVER_MAX_WIDTH * zoom, vw - 2 * margin);
  write('max-inline-size', Math.max(0, cap));
  // The height the content asks for, whatever cap an earlier placement left on it.
  const natural = (menu.scrollHeight + menu.offsetHeight - menu.clientHeight) * zoom;
  const below = vh - anchor.bottom - gap - margin;
  const above = anchor.top - gap - margin;
  const up = natural > below && above > below;
  const room = Math.max(0, up ? above : below);
  write('max-block-size', room);
  write('top', up ? anchor.top - gap - Math.min(natural, room) : anchor.bottom + gap);
  const width = menu.offsetWidth * zoom;
  const rtl = getComputedStyle(toggle).direction === 'rtl';
  const startEdge = rtl ? anchor.right - width : anchor.left;
  const endEdge = rtl ? anchor.left : anchor.right - width;
  const fits = (left: number) => left >= margin && left + width <= vw - margin;
  const [preferred, other] = align === 'start' ? [startEdge, endEdge] : [endEdge, startEdge];
  const left = fits(preferred) || !fits(other) ? preferred : other;
  write('left', Math.max(margin, Math.min(left, vw - margin - width)));
}

/** Forecast periods beyond this are capped: the axis would be unreadable long before it. */
const MAX_FORECAST = 1000;

/** A forecast as whole periods from 0 to {@link MAX_FORECAST} (NaN reads as 0). */
const forecastPeriods = (value: unknown): number =>
  Math.min(MAX_FORECAST, Math.max(0, Math.floor(Number(value))) || 0);

/**
 * What a Format number field holds after an edit: its number, `null` when it was emptied (which
 * clears the setting), or `undefined` when the browser could not read the entry. Firefox keeps any
 * text a number field is given (`60,000`, `$5`) and reports it as an empty value with
 * `validity.badInput`, which must not pass for a cleared field: the setting keeps its last value
 * and the field is marked invalid until it holds a number again.
 */
function readNumberField(input: HTMLInputElement): number | null | undefined {
  const bad = input.validity.badInput;
  if (bad) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
  if (bad) return undefined;
  return input.value === '' ? null : Number(input.value);
}

/**
 * Built-in chart panel for `<apex-grid-enterprise>`. Mount it beside (or below) a grid and set its
 * `grid` property: it renders the grid's current chart model (cell selection, or grouping/pivot
 * view) with ApexCharts, switches chart type from a gallery, and **live-redraws** as the selection
 * or view changes.
 *
 * Two container modes via `mode`: `'inline'` renders in place; `'dialog'` (default) renders a
 * floating, draggable panel — append it to `document.body` and call {@link show}. ApexCharts is
 * dynamically imported, so registering the element costs nothing until a chart is drawn.
 *
 * The dialog is non-modal: it floats beside the live grid, so Tab moves on out of it in document
 * order. Escape closes it and returns focus to where it came from; F6 or the header's "Back to
 * grid" button moves focus to the grid's active cell, and F6 in the grid comes back.
 *
 * Unlike the other companion elements, this one renders in **light DOM**: ApexCharts injects global
 * styles and measures layout and cannot render inside a shadow root.
 *
 * @element apex-grid-chart
 *
 * @fires apex-chart-created - After a chart renders: `{ chart, type }`.
 * @fires apex-chart-type-changed - When the gallery changes type: `{ type }`.
 * @fires apex-chart-closed - When a dialog panel is dismissed.
 *
 * @csspart panel - The panel container.
 * @csspart header - Dialog header (drag handle + title + close).
 * @csspart move-handle - Dialog header button that moves the panel with the arrow keys.
 * @csspart resize-handle - Dialog corner grip that resizes the panel (arrow keys or drag).
 * @csspart back-to-grid - Dialog header button that moves focus to the grid.
 * @csspart toolbar - The type gallery / theme switcher row.
 * @csspart type-button - A chart-type button in the gallery.
 * @csspart canvas - The light-DOM element ApexCharts renders into.
 * @csspart notice - Says how many categories are drawn when the model is cut to `maxCategories`.
 * @csspart placeholder - Shown when there is nothing to chart.
 */
export class ApexGridChart extends LitElement {
  public static get tagName(): string {
    return CHART_TAG;
  }

  public static register(): void {
    registerComponent(ApexGridChart);
  }

  // Light DOM: ApexCharts cannot render inside a shadow root.
  protected override createRenderRoot(): this {
    return this;
  }

  /** The enterprise grid to chart. Setting it (re)binds the live listeners. */
  @property({ attribute: false })
  public grid: ApexGridEnterpriseHost | null = null;

  /** Resolve a locale key against the bound grid's overrides (English when unbound). */
  #t = (key: GridLocaleKey, fallback?: string): string =>
    localize(this.grid?.localeText, key, undefined, fallback);

  /** `'inline'` renders in place; `'dialog'` (default) is a floating, draggable panel. */
  @property({ reflect: true })
  public mode: 'inline' | 'dialog' = 'dialog';

  /** Active chart type, or `'auto'` (the recommended-type heuristic). */
  @property()
  public type: ChartType | 'auto' = 'auto';

  /** Which model to chart: selection if present else view (`'auto'`), or force one. */
  @property()
  public source: ChartSource = 'auto';

  /**
   * How the grid data is mapped to the chart: category column, measure columns, and per-series
   * aggregation (see {@link ChartDefinition}). An empty definition (the default) keeps the automatic
   * mapping — first non-numeric column is the category, every numeric column a series, summed per
   * category. Applies to the selection and flat-view models (not grouping/pivot, which carry their
   * own aggregation).
   */
  @property({ attribute: false })
  public definition: ChartDefinition = {};

  /**
   * A frozen model to chart instead of reading the live grid. When set, the panel ignores
   * `source`/`definition`/cross-filter and always renders this snapshot — how several independent
   * charts coexist (each captures a different slice at creation). `null` (default) keeps the panel
   * live-bound to the grid.
   */
  @property({ attribute: false })
  public staticModel: ChartModel | null = null;

  /**
   * The handful of frequently-changed formatting options (colors, legend, data labels, gridlines,
   * number format) surfaced by the Format popover. Only fields you set are applied, layered over
   * `apexOptions`, so it never clobbers author options you didn't touch. See {@link ChartFormat}.
   */
  @property({ attribute: false })
  public format: ChartFormat = {};

  /**
   * Palette. Defaults to `'grid'`: the chart follows the grid's theme, deriving its colors and
   * light/dark mode from the grid's tokens. Set `'light'`/`'dark'` to force a mode (programmatic
   * escape hatch — there is no built-in theme picker).
   */
  @property()
  public theme: 'grid' | 'light' | 'dark' = 'grid';

  /** Dialog open state (no-op for `mode="inline"`). */
  @property({ type: Boolean, reflect: true })
  public open = false;

  /**
   * Panel heading (dialog mode).
   *
   * @remarks
   * The default `'Chart'` and an empty string both mean the automatic title:
   * the mapped series and category (for example "Revenue by Region"), or the
   * localized `chart.title` ("Chart" in English) when there is nothing to
   * chart. Any other text is shown as is.
   */
  @property()
  public heading = 'Chart';

  /** Chart height in px. Applies to `mode="inline"`; a dialog chart fills its (resizable) panel. */
  @property({ type: Number })
  public height = 320;

  /**
   * Cross-filter mode: clicking a category filters the grid to it (and toggles off on re-click).
   * The chart reads the grid's full, unfiltered data, so it keeps all categories rather than
   * collapsing to the filtered subset.
   */
  @property({ type: Boolean, reflect: true, attribute: 'cross-filter' })
  public crossFilter = false;

  /** Extra ApexCharts options, merged last (escape hatch — the thin-Format story). */
  @property({ attribute: false })
  public apexOptions: RenderChartOptions['apexOptions'] = {};

  /**
   * The {@link maxCategories} of every panel that sets none, the dialogs the grid opens (Create
   * chart, Alt+F1, the context menu) among them. 500 by default. A change applies from each
   * panel's next draw.
   */
  public static defaultMaxCategories: number = DEFAULT_MAX_CHART_CATEGORIES;

  /**
   * The most categories the chart draws. A longer model (a large range or view, live or frozen)
   * is cut to its first `maxCategories` before ApexCharts draws it, so the panel opens without
   * stalling the page, and a notice in the panel says how many categories it shows. `null` (the
   * default), or anything below 1, uses {@link ApexGridChart.defaultMaxCategories}; `Infinity`
   * draws every category. Past 100 categories the category axis labels an evenly spaced sample
   * and data labels are off.
   */
  @property({ type: Number, attribute: 'max-categories' })
  public maxCategories: number | null = null;

  @state()
  private hasModel = false;

  /** The drawn and the full category count while the model is cut to the budget, else null. */
  @state()
  private truncation: { shown: number; total: number } | null = null;

  /** Whether the drawn model is past {@link DENSE_CHART_CATEGORIES} (no data labels then). */
  @state()
  private dense = false;

  /** Whether the Export dropdown in the toolbar is open. */
  @state()
  private exportOpen = false;

  /** Whether the Format popover in the toolbar is open. */
  @state()
  private formatOpen = false;

  /** Whether the Data (mapping) popover in the toolbar is open. */
  @state()
  private dataOpen = false;

  /** Whether the dialog heading is in inline-rename mode. */
  @state()
  private headingEditing = false;

  /** Draft name/formula for the Data popover's "add calculated field" form. */
  @state()
  private calcName = '';

  @state()
  private calcFormula = '';

  /** Chartable columns from the grid (key/label/numeric), for the Data popover + secondary-axis map. */
  @state()
  private dataFields: ChartField[] = [];

  /** Series names from the last rendered model, so the Format popover can offer a swatch per series. */
  @state()
  private seriesNames: string[] = [];

  #chart: ApexCharts | null = null;
  /** Concrete chart type last rendered (after resolving `'auto'`), so a type switch rebuilds. */
  #renderedType: ChartType | null = null;
  /** Re-entrancy guard for {@link refresh} + a trailing-rerun flag (see the method). */
  #refreshing = false;
  #refreshPending = false;
  /** Set when {@link format} changes: the next render tears down and rebuilds (see {@link updated}). */
  #formatDirty = false;
  /** Refits the chart when its container resizes (dialog resize handle / flex layout changes). */
  #resizeObserver: ResizeObserver | null = null;
  #lastWidth = 0;
  #lastHeight = 0;
  #boundGrid: HTMLElement | null = null;
  /** Stops the theme watcher of the bound grid (see `#onThemeChanged`). */
  #stopThemeWatch: (() => void) | null = null;
  /**
   * The cross-filter this panel installed: the grid and column it went on, the category, and the
   * condition object, so only that expression is removed (a user filter on the column stays).
   */
  #crossFilter: {
    grid: ApexGridEnterpriseHost;
    key: string;
    value: string;
    condition: object;
  } | null = null;
  /** A view signal arrived: re-read the chartable columns on the next render pass. */
  #fieldsDirty = false;
  /** The text the rename input opened with, so committing it unchanged keeps the auto-title. */
  #renameSeed = '';
  #rafHandle = 0;
  /** Header drag, the Move panel control and the Resize panel grip of the dialog. */
  #geometry = new PanelGeometry(this, {
    panelBox: () => this.renderRoot.querySelector<HTMLElement>('[part="panel"]'),
    localeText: () => this.grid?.localeText,
    announcer: () => this.grid,
    floating: () => this.mode === 'dialog',
  });
  /** What had focus before {@link show}, so a dialog close can put focus back. */
  #restoreFocus: FocusReturn | null = null;

  public override disconnectedCallback(): void {
    this.#detach();
    this.#clearCrossFilter();
    this.#destroyChart();
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    if (this.#rafHandle) cancelAnimationFrame(this.#rafHandle);
    this.#rafHandle = 0;
    cancelAnimationFrame(this.#popoverFrame);
    this.#popoverFrame = 0;
    this.#listenForDismiss(false);
    super.disconnectedCallback();
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    trackCompositions();
    // A moved panel was torn down on disconnect: rebind, which also redraws. The first connect
    // binds from willUpdate.
    if (this.hasUpdated) {
      this.#attach();
      // Removal took an open popover out of the top layer: bring it back once whoever moved the
      // panel is done with it. The grid shows a floating panel in the top layer right after it
      // appends it (a grid moved into a modal dialog); the top layer paints in the order elements
      // join it, so a popover shown first would sit under its own panel.
      queueMicrotask(this.#syncPopovers);
    }
  }

  protected override willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has('grid')) {
      // A filter this panel put on the previous grid goes with the old binding.
      if (this.#crossFilter?.grid !== this.grid) this.#clearCrossFilter();
      this.#attach();
    }
    // Theme the chrome now, not only on a draw, so an empty panel (a selection chart before the
    // first selection) already matches its grid.
    if (changed.has('grid') || changed.has('theme')) this.#syncChrome();
    // A closed dialog takes its popovers with it, however it was closed.
    if (changed.has('open') && !this.open && this.mode === 'dialog') {
      for (const name of POPOVERS) this[`${name}Open`] = false;
    }
  }

  protected override updated(changed: Map<PropertyKey, unknown>): void {
    // Turning cross-filter off drops any filter it applied.
    if (changed.has('crossFilter') && !this.crossFilter) this.#clearCrossFilter();
    // A format OR mapping change forces a full rebuild rather than an in-place updateOptions:
    // ApexCharts does not repaint value-axis label formatters or a changed yaxis (e.g. adding a
    // secondary axis) on a second updateOptions, so it would keep the previous config. These edits
    // are rare and interactive, so the rebuild is imperceptible; live data / sort / filter (which
    // arrive via the grid signal, not a property change) keep the smooth updateOptions path.
    if (changed.has('format') || changed.has('definition')) this.#formatDirty = true;
    // A snapshot ignores view signals, so a panel turned live again re-reads the fields. A
    // snapshot replaced by another (the range handle on each drag step) does not.
    if (changed.has('staticModel') && changed.get('staticModel') && !this.staticModel) {
      this.#fieldsDirty = true;
    }
    // The fields follow the source's columns (see #refreshFields).
    if (changed.has('source') || changed.has('definition')) this.#fieldsDirty = true;
    // Type / source / theme / cross-filter changes (and a fresh grid) all force a redraw.
    if (
      changed.has('type') ||
      changed.has('source') ||
      changed.has('theme') ||
      changed.has('grid') ||
      changed.has('crossFilter') ||
      changed.has('definition') ||
      changed.has('staticModel') ||
      changed.has('format') ||
      changed.has('maxCategories')
    ) {
      this.#scheduleRefresh();
    }
    this.#syncPopovers();
  }

  // --- public API ----------------------------------------------------------

  /** Open the dialog panel (and move focus into it so Escape / tabbing work). */
  public show(): void {
    this.open = true;
    // Remember where focus came from so close() can put it back (dialog a11y).
    if (!this.matches(':focus-within')) this.#restoreFocus = captureFocus();
    this.#scheduleRefresh();
    void this.updateComplete.then(() => {
      this.renderRoot.querySelector<HTMLElement>('[part="close"]')?.focus();
    });
  }

  /** Close the dialog panel and notify (e.g. so a launcher can remove it). */
  public close(): void {
    this.open = false;
    // A move announced after the close would talk over the focus returning to the grid.
    this.#geometry.cancel();
    this.dispatchEvent(new CustomEvent('apex-chart-closed', { bubbles: true, composed: true }));
    const previous = this.#restoreFocus;
    this.#restoreFocus = null;
    // A body cell gets focus back by its address: rows may have re-bound while open.
    if (this.mode === 'dialog') returnFocus(previous);
  }

  /**
   * Escape closes an open toolbar popover first (focus back on its toggle), else dismisses an open
   * dialog panel. The dialog is non-modal, so Tab is left alone and F6 moves to the grid (a grid
   * that opened the panel handles F6 first, to cycle through its open panels).
   */
  #onKeydown = (event: KeyboardEvent): void => {
    // Escape in an IME conversion (the heading, a calculated field)
    // belongs to the input method, not to the popover or the dialog.
    if (isComposing(event)) return;
    if (event.key === 'Escape' && this.#closePopover(event.target as Element)) {
      event.stopPropagation();
      return;
    }
    if (this.mode !== 'dialog' || !this.open) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.close();
    } else if (isPanelCycleKey(event) && !event.defaultPrevented && focusGrid(this.grid)) {
      event.preventDefault();
    }
  };

  /**
   * Close the open popover `target` sits in (else every open one) and focus its toggle. False when
   * no popover is open, so Escape falls through to the dialog.
   */
  #closePopover(target: Element): boolean {
    const open = POPOVERS.filter((name) => this[`${name}Open`]);
    if (open.length === 0) return false;
    const own = open.find((name) => target.closest?.(`[part="${name}"]`));
    for (const name of own ? [own] : open) this[`${name}Open`] = false;
    this.renderRoot.querySelector<HTMLElement>(`[part="${own ?? open[0]}-button"]`)?.focus();
    return true;
  }

  /** The live ApexCharts instance, or `null`. */
  public getChart(): ApexCharts | null {
    return this.#chart;
  }

  /**
   * A serializable {@link ChartConfig} capturing this chart's configuration (type, source, mapping,
   * format, heading, cross-filter, and any frozen snapshot). Named `toJSON` so `JSON.stringify(panel)`
   * just works. `apexOptions` is deliberately excluded — it is author code and may hold functions.
   */
  public toJSON(): ChartConfig {
    return {
      type: this.type,
      source: this.source,
      definition: this.definition,
      format: this.format,
      heading: this.heading,
      crossFilter: this.crossFilter,
      staticModel: this.staticModel,
    };
  }

  /**
   * Apply a {@link ChartConfig} (from a previous {@link toJSON}) to this chart, then redraw. Only the
   * fields present in `config` are set, so a partial config patches the current state. Bind `grid`
   * separately (a config is data, not a grid reference).
   */
  public restore(config: ChartConfig): void {
    if (config.type !== undefined) this.type = config.type;
    if (config.source !== undefined) this.source = config.source;
    if (config.definition !== undefined) this.definition = config.definition;
    if (config.format !== undefined) this.format = config.format;
    if (config.heading !== undefined) this.heading = config.heading;
    if (config.crossFilter !== undefined) this.crossFilter = config.crossFilter;
    if (config.staticModel !== undefined) this.staticModel = config.staticModel;
  }

  /**
   * Download the current chart as a raster **PNG** (`'png'`, default) or a scalable **SVG**
   * (`'svg'`). Resolves `false` when there is no chart yet or the browser can't produce the file.
   * PNG goes through ApexCharts' own `dataURI()` (so it captures exactly what's drawn); SVG
   * serializes the rendered `<svg>` directly.
   */
  public async exportImage(format: 'png' | 'svg' = 'png'): Promise<boolean> {
    if (format === 'svg') {
      const svg = this.renderRoot.querySelector<SVGElement>('[part="canvas"] svg');
      if (!svg) return false;
      const source = new XMLSerializer().serializeToString(svg);
      const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }));
      this.#triggerDownload(url, 'chart.svg');
      URL.revokeObjectURL(url);
      return true;
    }
    const chart = this.#chart;
    if (!chart) return false;
    const result = await chart.dataURI();
    const objectUrl = 'blob' in result ? URL.createObjectURL(result.blob) : null;
    const href = objectUrl ?? (result as { imgURI: string }).imgURI;
    this.#triggerDownload(href, 'chart.png');
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    return true;
  }

  /**
   * Copy the current chart to the clipboard as a PNG image. Resolves `false` when there is no chart,
   * the Clipboard `write` API / `ClipboardItem` is unavailable, or the write is blocked.
   */
  public async copyImage(): Promise<boolean> {
    const chart = this.#chart;
    if (!chart || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false;
    try {
      const result = await chart.dataURI();
      const blob =
        'blob' in result
          ? result.blob
          : await (await fetch((result as { imgURI: string }).imgURI)).blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      this.grid?.announce(this.#t('chart.imageCopied'));
      return true;
    } catch {
      return false;
    }
  }

  /** Fire an anchor download for a data/object URL, then clean up the anchor. */
  #triggerDownload(href: string, filename: string): void {
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  /** Run an export action from the toolbar menu, then close the menu. */
  #runExport(action: () => Promise<boolean>): void {
    this.exportOpen = false;
    void action();
  }

  #toggleExportMenu = (): void => {
    this.exportOpen = !this.exportOpen;
  };

  /** Close the export menu when focus leaves it (blur to outside the panel). */
  #onExportBlur = (event: FocusEvent): void => {
    const next = event.relatedTarget as Node | null;
    const menu = this.renderRoot.querySelector<HTMLElement>('[part="export"]');
    if (!menu || !next || !menu.contains(next)) this.exportOpen = false;
  };

  #toggleFormatMenu = (): void => {
    this.formatOpen = !this.formatOpen;
  };

  #toggleDataMenu = (): void => {
    this.dataOpen = !this.dataOpen;
    if (this.dataOpen) this.#refreshFields();
  };

  /** The pending frame that keeps the open popovers on their toggles. */
  #popoverFrame = 0;

  /**
   * Show each open toolbar popover in the top layer and place it from its toggle, so neither the
   * panel's clip, a clipping ancestor of an inline panel, nor the viewport edge can cut it; take
   * the closed ones out. Each is held in an empty layer that is the manual popover (see
   * OVERLAY_LAYER_STYLE), so a page's rules for its own popovers never reach the popover itself.
   * Browsers without the Popover API keep the same fixed placement. The popovers stay inside the
   * panel in the DOM, so focus order, Escape and the theme tokens are unchanged. While one is
   * open this runs every frame, as the core column menu does: a panel drag or resize, a window
   * resize, a page or ancestor scroll and the toolbar rewrapping all move the toggle, and no one
   * event covers them all. A toggle that is not rendered (a closed dialog) takes its popover down.
   */
  #syncPopovers = (): void => {
    cancelAnimationFrame(this.#popoverFrame);
    this.#popoverFrame = 0;
    let tracking = false;
    for (const name of POPOVERS) {
      const menu = this.renderRoot.querySelector<HTMLElement>(`[part="${name}-menu"]`);
      const toggle = this.renderRoot.querySelector<HTMLElement>(`[part="${name}-button"]`);
      if (!menu || !toggle) continue;
      const open = this[`${name}Open`] && this.isConnected && toggle.getClientRects().length > 0;
      setInTopLayer(menu.parentElement!, open);
      if (!open) continue;
      // Data opens from its start edge, Export and Format (at the toolbar's end) from their end.
      placePopover(menu, toggle, name === 'data' ? 'start' : 'end');
      tracking = true;
    }
    this.#listenForDismiss(tracking);
    if (tracking) this.#popoverFrame = requestAnimationFrame(this.#syncPopovers);
  };

  /** The document {@link #onDismissEvent} listens on while a popover is open, else null. */
  #dismissDoc: Document | null = null;

  /** The press that went down outside these open popovers, which its release outside closes. */
  #pressOutside: { pointerId: number; names: PopoverName[] } | null = null;

  /** Listen for presses outside the open popovers while one is open, and only then. */
  #listenForDismiss(on: boolean): void {
    const doc = on ? this.ownerDocument : null;
    if (doc === this.#dismissDoc) return;
    for (const type of DISMISS_EVENTS) {
      this.#dismissDoc?.removeEventListener(type, this.#onDismissEvent, true);
      doc?.addEventListener(type, this.#onDismissEvent, true);
    }
    this.#dismissDoc = doc;
    this.#pressOutside = null;
  }

  /**
   * Close each open popover a press or a context menu lands outside of, as a light-dismiss
   * popover would. Their manual popover layers hold them in the top layer, so one left open
   * would paint over what the user goes on to open below it, the grid's context menu for one,
   * and take the clicks meant for it. In the capture phase, so the popover is gone before that
   * menu opens.
   *
   * A press closes them once it comes up outside them too, never on the way down: a finger that
   * pans the page ends in `pointercancel` and leaves them open. A context menu closes them at
   * once, before the grid's menu opens over them. So does focus moving into another floating
   * panel (one the grid opens from the keyboard, or F6 to it), which the popovers would otherwise
   * paint over from the top layer; focus going back to the grid leaves them open.
   */
  #onDismissEvent = (event: Event): void => {
    const { pointerId } = event as PointerEvent;
    switch (event.type) {
      case 'focusin': {
        // Focus inside this chart is its own. One in a closed shadow root (this chart's or
        // another's) puts no panel on a document listener's path, so it closes nothing.
        const path = event.composedPath();
        if (path.includes(this) || !path.some(isFloatingPanel)) return;
        for (const name of POPOVERS) this[`${name}Open`] = false;
        return;
      }
      case 'pointerdown': {
        const names = this.#landsOutside(event);
        this.#pressOutside = names.length ? { pointerId, names } : null;
        return;
      }
      case 'pointercancel':
        if (this.#pressOutside?.pointerId === pointerId) this.#pressOutside = null;
        return;
      case 'pointerup': {
        const press = this.#pressOutside;
        if (press?.pointerId !== pointerId) return;
        this.#pressOutside = null;
        const outside = this.#landsOutside(event);
        for (const name of press.names) if (outside.includes(name)) this[`${name}Open`] = false;
        return;
      }
      default:
        for (const name of this.#landsOutside(event)) this[`${name}Open`] = false;
    }
  };

  /**
   * The open popovers `event` lands outside of. A popover's toggle counts as inside, so a press
   * there is left to its click, and so does where this panel's own move or resize starts (its
   * header, not a control in it other than the move handle, and its resize grip): a drag there
   * moves the toggle, which the popover follows.
   */
  #landsOutside(event: Event): PopoverName[] {
    const open = POPOVERS.filter((name) => this[`${name}Open`]);
    if (!open.length) return open;
    const path = event.composedPath();
    const { clientX: x, clientY: y } = event as MouseEvent;
    // A panel in a closed shadow root is not on a document listener's path, which stops at that
    // root's host: an event that reaches the host is placed by where it lands (the popovers paint
    // above the page in the top layer).
    const hidden = closedShadowHost(this);
    const reached = !hidden || path.includes(hidden);
    const lands = (el: Element | null): boolean => {
      if (!el || !reached) return false;
      if (!hidden) return path.includes(el);
      const r = el.getBoundingClientRect();
      return x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    };
    const part = (name: string) => this.renderRoot.querySelector(`[part="${name}"]`);
    const header = part('header');
    const headerControls = header
      ? [...header.querySelectorAll('button:not([part="move-handle"]), input')]
      : [];
    const onDragSurface =
      lands(part('resize-handle')) ||
      lands(part('move-handle')) ||
      (lands(header) && !headerControls.some(lands));
    if (onDragSurface) return [];
    return open.filter((name) => !lands(part(`${name}-menu`)) && !lands(part(`${name}-button`)));
  }

  /**
   * Scroll a capped popover so the row of the control that took focus shows whole. Browsers
   * reveal a focused control themselves, but Firefox counts one at the very edge of the scrolled
   * box (a checkbox there shows 0px) as visible and leaves it cut off.
   */
  #revealInPopover = (event: FocusEvent): void => {
    const menu = event.currentTarget as HTMLElement;
    const target = event.target as HTMLElement;
    if (target === menu) return;
    const row = target.closest<HTMLElement>('label, [part="format-row"]') ?? target;
    const rect = row.getBoundingClientRect();
    const top = menu.getBoundingClientRect().top + menu.clientTop;
    const bottom = top + menu.clientHeight;
    if (rect.bottom > bottom) menu.scrollTop += rect.bottom - bottom + POPOVER_GAP;
    else if (rect.top < top) menu.scrollTop -= top - rect.top + POPOVER_GAP;
  };

  /** Merge a patch into {@link format} (reassigns so Lit sees the change and redraws). */
  #patchFormat(patch: Partial<ChartFormat>): void {
    this.format = { ...this.format, ...patch };
  }

  /** Merge a patch into {@link definition} (reassigns so Lit sees the change and redraws). */
  #patchDefinition(patch: Partial<ChartDefinition>): void {
    this.definition = { ...this.definition, ...patch };
  }

  /** The effective category key: an explicit choice, else the first non-numeric column. */
  #categoryKey(): string {
    if (this.definition.category != null) return this.definition.category;
    return this.dataFields.find((field) => !field.numeric)?.key ?? '';
  }

  /** The effective measure keys: an explicit list, else every numeric column bar the category. */
  #measureKeys(): string[] {
    const explicit = this.definition.measures;
    if (explicit && explicit.length > 0) return [...explicit];
    const category = this.#categoryKey();
    return this.dataFields.filter((f) => f.numeric && f.key !== category).map((f) => f.key);
  }

  /**
   * Secondary-axis entries mapped to their series names, for {@link buildValueAxes}. An entry is a
   * measure column key (→ its label) or, for a calculated field, its name (→ itself, since a calc
   * field's series name IS its name).
   */
  #secondaryNames(): string[] {
    const ids = this.definition.secondaryMeasures;
    if (!ids || ids.length === 0) return [];
    const labelOf = new Map(this.dataFields.map((f) => [f.key, f.label]));
    return ids.map((id) => labelOf.get(id) ?? id);
  }

  #setCategory(key: string): void {
    this.#patchDefinition({ category: key || undefined });
  }

  #setAggregation(fn: ChartAggregation): void {
    this.#patchDefinition({ aggregation: fn });
  }

  /** Toggle a measure (Y series) on/off, keeping column order and dropping it from the 2nd axis. */
  #toggleMeasure(key: string): void {
    const active = new Set(this.#measureKeys());
    if (active.has(key)) active.delete(key);
    else active.add(key);
    const measures = this.dataFields.filter((f) => active.has(f.key)).map((f) => f.key);
    // Only the toggled measure can leave the 2nd axis: other entries may be calculated-field names.
    const secondary = (this.definition.secondaryMeasures ?? []).filter(
      (k) => k !== key || active.has(k)
    );
    this.#patchDefinition({
      measures,
      secondaryMeasures: secondary.length ? secondary : undefined,
    });
  }

  /**
   * Toggle whether a series is drawn against the secondary (opposite) value axis. `id` is a measure
   * column key or a calculated field's name (both are valid series identifiers).
   */
  #toggleSecondary(id: string): void {
    const set = new Set(this.definition.secondaryMeasures ?? []);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    this.#patchDefinition({ secondaryMeasures: set.size ? [...set] : undefined });
  }

  /**
   * The numeric columns available to a calculated-field formula, each with its A1 letter (A1, B1,
   * …): the numeric non-category columns of the source the chart reads, the frame the model
   * evaluates a field without `refs` in.
   */
  #calcColumns(): { letter: string; key: string; label: string }[] {
    const category = this.#categoryKey();
    return this.dataFields
      .filter((f) => f.numeric && f.key !== category)
      .map((f, i) => ({ letter: indexToColumnLetter(i), key: f.key, label: f.label }));
  }

  /**
   * Add the draft calculated field (name + formula) to the definition, then clear the form. The
   * field records the column each legend letter meant (`refs`), so it keeps reading those columns
   * when the source's columns change. With no lettered column there is nothing to pin, so the
   * field stays positional and reads the numeric columns of a later source.
   */
  #addCalculatedField(): void {
    const name = this.calcName.trim();
    if (name === '' || !isValidChartFormula(this.calcFormula)) return;
    const columns = this.#calcColumns();
    const refs = columns.length
      ? { refs: Object.fromEntries(columns.map((c) => [c.letter, c.key])) }
      : {};
    const next: CalculatedField[] = [
      ...(this.definition.calculatedFields ?? []),
      { name, formula: this.calcFormula.trim(), ...refs },
    ];
    this.#patchDefinition({ calculatedFields: next });
    this.calcName = '';
    this.calcFormula = '';
  }

  #removeCalculatedField(index: number): void {
    const next = (this.definition.calculatedFields ?? []).filter((_, i) => i !== index);
    this.#patchDefinition({ calculatedFields: next.length ? next : undefined });
  }

  /** Insert an A1 letter (from a legend chip) at the end of the draft formula. */
  #insertCalcRef(letter: string): void {
    this.calcFormula = `${this.calcFormula}${letter}`;
    void this.updateComplete.then(() => {
      this.renderRoot.querySelector<HTMLInputElement>('[part="calc-formula"]')?.focus();
    });
  }

  // The Format number fields commit on change and again on blur: a field emptied after an entry
  // the browser could not read fires no change (its value was '' all along), yet an empty field
  // clears its setting. A commit that would not change the setting is skipped, so the blur after
  // a change costs nothing.

  /** Commit the reference line field (see `readNumberField`). */
  #commitReferenceLine = (event: Event): void => {
    const value = readNumberField(event.target as HTMLInputElement);
    if (value === undefined || (value ?? undefined) === this.format.referenceLine) return;
    this.#patchFormat({ referenceLine: value ?? undefined });
  };

  /**
   * Commit one edge of the reference band from its field. The partial edge is kept (so a user can
   * fill `from` then `to`); `formatToApexOptions` only draws the band once both edges are finite.
   * Clears the band entirely once both edges are blank so an emptied band draws nothing.
   */
  #commitBand(edge: 'from' | 'to', event: Event): void {
    const value = readNumberField(event.target as HTMLInputElement);
    const band = this.format.referenceBand;
    if (value === undefined || Object.is(value ?? Number.NaN, band?.[edge] ?? Number.NaN)) return;
    const next = { ...(band ?? { from: Number.NaN, to: Number.NaN }), [edge]: value ?? Number.NaN };
    const bothBlank = !Number.isFinite(next.from) && !Number.isFinite(next.to);
    this.#patchFormat({ referenceBand: bothBlank ? undefined : next });
  }

  /** Commit the forecast field as the whole periods it stores and shows. */
  #commitForecast = (event: Event): void => {
    const input = event.target as HTMLInputElement;
    const value = readNumberField(input);
    if (value === undefined) return;
    const periods = forecastPeriods(value);
    input.value = periods ? String(periods) : '';
    const next = value === null ? undefined : periods;
    // No forecast reads the same as 0 periods.
    if ((next || 0) !== (this.format.forecast || 0)) this.#patchFormat({ forecast: next });
  };

  /** Update one axis title, dropping the whole `axisTitles` object when both sides are blank. */
  #patchAxisTitle(axis: 'x' | 'y', value: string): void {
    const next = { ...this.format.axisTitles, [axis]: value || undefined };
    const empty = !next.x && !next.y;
    this.#patchFormat({ axisTitles: empty ? undefined : next });
  }

  /**
   * The color of every series: a picked color, else the author's `apexOptions.colors`, else the
   * theme palette, both read now so a theme change is followed. Only a forced light/dark theme
   * with no author colors has no palette here: that slot falls back to the drawn color, then gray.
   * Never blank (ApexCharts draws an empty color as white). With `stored`, a slot the author or
   * theme colors is left blank instead, so the saved list pins only real picks.
   */
  #seriesColors(stored = false): string[] {
    const picked = this.format.colors ?? [];
    const author = (this.apexOptions as { colors?: unknown[] } | undefined)?.colors ?? [];
    const palette = (this.#themeOptions() as { colors?: string[] }).colors ?? [];
    const drawn = (this.#chart as { w?: { globals?: { colors?: string[] } } } | null)?.w?.globals
      ?.colors;
    return Array.from({ length: Math.max(this.seriesNames.length, picked.length) }, (_, i) => {
      const own = author[i % author.length]; // ApexCharts repeats a short list; a function is skipped
      const base = (typeof own === 'string' && own) || palette[i % palette.length];
      return picked[i] || (base ? (stored ? '' : base) : drawn?.[i] || '#888888');
    });
  }

  /** Update one series color (by index) within {@link format.colors}. */
  #setSeriesColor(index: number, color: string): void {
    const colors = this.#seriesColors(true);
    colors[index] = color;
    this.#patchFormat({ colors });
  }

  /**
   * Re-read the model and redraw (called automatically on live signals).
   *
   * Serialized: creating/updating an ApexCharts instance is async, so without a guard two
   * overlapping refreshes (rapid drag-select plus a view signal) could both observe `#chart === null`
   * and render twice into the same canvas — the flicker / "sometimes it doesn't render" failure mode.
   * One render runs at a time; any calls that arrive mid-render collapse into a single trailing rerun
   * that picks up the latest model.
   */
  public async refresh(): Promise<void> {
    if (this.#refreshing) {
      this.#refreshPending = true;
      return;
    }
    this.#refreshing = true;
    try {
      do {
        this.#refreshPending = false;
        await this.#renderOnce();
      } while (this.#refreshPending && this.isConnected);
    } finally {
      this.#refreshing = false;
    }
  }

  /** One pass of model resolution + ApexCharts render. Never call directly — go through {@link refresh}. */
  async #renderOnce(): Promise<void> {
    if (this.#fieldsDirty) {
      this.#fieldsDirty = false;
      this.#refreshFields();
    }
    // The budget applies before anything else reads the model: the overlays fit and project what
    // is drawn, and ApexCharts never sees the cut categories.
    const { model, total } = limitChartModel(this.#resolveModel(), this.#categoryBudget());
    const shown = model.categories.length;
    const truncated = total > shown && model.series.length > 0;
    const layoutChanged = truncated !== !!this.truncation;
    if (truncated && (this.truncation?.shown !== shown || this.truncation?.total !== total)) {
      this.truncation = { shown, total };
    } else if (!truncated && this.truncation) {
      this.truncation = null;
    }
    this.dense = shown > DENSE_CHART_CATEGORIES;
    const next = model.series.length > 0;
    // Remember series names so the Format popover can offer a color swatch per series.
    const names = model.series.map((series) => series.name);
    if (
      names.length !== this.seriesNames.length ||
      names.some((n, i) => n !== this.seriesNames[i])
    ) {
      this.seriesNames = names;
    }
    if (next !== this.hasModel || layoutChanged) {
      this.hasModel = next;
      // The canvas is measured for the chart height below: let the placeholder or notice settle.
      await this.updateComplete;
    }
    const canvas = this.renderRoot.querySelector<HTMLElement>('[part="canvas"]');
    // A removed panel draws nothing: ApexCharts rejects a detached canvas.
    if (!next || !canvas || !this.isConnected) {
      this.#destroyChart();
      return;
    }
    // Resolve `'auto'` to a concrete type first: the format overlay differs for a pie, and the
    // overlays below only suit some types.
    const type = this.type === 'auto' ? recommendChartType(model) : this.type;
    if (this.type === 'auto') this.#autoType = type;
    // Trend/forecast overlays augment the series set + force combo rendering, so fold them in first.
    const { model: renderModel, options } = this.#withOverlays(model, this.#options(type));
    // Read with the options, synchronously: what this draw hands over and depends on.
    const themeShape = this.#themeShape;
    const themeSignature = this.#themeSignature();
    // A type switch (including any cartesian↔circular move) tears down and rebuilds rather than
    // mutating in place: ApexCharts' updateOptions is unreliable across those transitions,
    // another source of the "sometimes blank" chart.
    const resolvedType = options.type as ChartType;
    // A type switch OR a format edit rebuilds from scratch (see updated() for why format does).
    if (
      this.#chart &&
      (resolvedType !== this.#renderedType ||
        this.#formatDirty ||
        themeShape !== this.#drawnThemeShape)
    )
      this.#destroyChart();
    this.#formatDirty = false;
    try {
      if (this.#chart) {
        await this.#chart.updateOptions(
          chartModelToApexOptions(renderModel, options),
          false,
          false
        );
      } else {
        this.#chart = await renderApexChart(canvas, renderModel, options);
      }
    } catch (error) {
      if (this.isConnected) throw error;
    }
    // Removed while ApexCharts loaded or drew: drop what it made and stop.
    if (!this.isConnected) {
      this.#destroyChart();
      return;
    }
    this.#renderedType = resolvedType;
    this.#drawnThemeShape = themeShape;
    this.#drawnThemeSignature = themeSignature;
    // Open swatches show the drawn colors, which exist only now.
    if (this.formatOpen) this.requestUpdate();
    this.#ensureResizeObserver();
    this.dispatchEvent(
      new CustomEvent('apex-chart-created', {
        detail: { chart: this.#chart, type: this.type },
        bubbles: true,
        composed: true,
      })
    );
  }

  /**
   * Observe the panel so the chart refits when its container changes size — the dialog's resize
   * handle, or a flex/grid layout shift. (ApexCharts already handles window resizes itself.) The
   * chart fills the panel, so re-rendering doesn't change the panel's size and can't feed back into
   * another resize; a >1px threshold guards against sub-pixel churn either way.
   */
  #ensureResizeObserver(): void {
    if (this.#resizeObserver || typeof ResizeObserver === 'undefined') return;
    const panel = this.renderRoot.querySelector<HTMLElement>('[part="panel"]');
    if (!panel) return;
    this.#lastWidth = panel.clientWidth;
    this.#lastHeight = panel.clientHeight;
    this.#resizeObserver = new ResizeObserver((entries) => {
      const { width = 0, height = 0 } = entries[0]?.contentRect ?? {};
      if (Math.abs(width - this.#lastWidth) < 1 && Math.abs(height - this.#lastHeight) < 1) return;
      this.#lastWidth = width;
      this.#lastHeight = height;
      if (this.#chart) this.#scheduleRefresh();
    });
    this.#resizeObserver.observe(panel);
  }

  // --- internals -----------------------------------------------------------

  #attach(): void {
    this.#detach();
    const grid = this.grid as unknown as HTMLElement | null;
    if (!grid) return;
    grid.addEventListener(RANGE_CHANGED_EVENT, this.#onRangeChanged);
    grid.addEventListener(VIEW_CHANGED_EVENT, this.#onViewChanged);
    this.#stopThemeWatch = watchGridTheme(grid, this.#onThemeChanged);
    this.#boundGrid = grid;
    this.#refreshFields();
    this.#scheduleRefresh();
  }

  #detach(): void {
    this.#boundGrid?.removeEventListener(RANGE_CHANGED_EVENT, this.#onRangeChanged);
    this.#boundGrid?.removeEventListener(VIEW_CHANGED_EVENT, this.#onViewChanged);
    this.#stopThemeWatch?.();
    this.#stopThemeWatch = null;
    this.#boundGrid = null;
  }

  /**
   * Only charts fed by the selection redraw on a range change: not a snapshot, nor a view chart
   * without cross-filter. Their fields are the range's columns, so they are re-read too.
   */
  #onRangeChanged = (): void => {
    if (!this.staticModel && (this.source !== 'view' || this.crossFilter)) {
      this.#fieldsDirty = true;
      this.#scheduleRefresh();
    }
  };

  /** A view change can change the fields: re-read them once, on the coalesced render pass. */
  #onViewChanged = (): void => {
    if (this.staticModel) return;
    this.#fieldsDirty = true;
    this.#scheduleRefresh();
  };

  /**
   * Re-read the chartable columns of the source the chart reads (drives the Data popover, the
   * calculated-field letters and the secondary-axis mapping), so they match the model's columns.
   */
  #refreshFields(): void {
    const next = this.grid?.getChartFields(this.source, this.definition) ?? [];
    const changed =
      next.length !== this.dataFields.length ||
      next.some(
        (f, i) => f.key !== this.dataFields[i]?.key || f.numeric !== this.dataFields[i]?.numeric
      );
    if (changed) this.dataFields = next;
  }

  /** Coalesce rapid signals (e.g. drag-select) to one redraw per frame. */
  #scheduleRefresh(): void {
    if (this.#rafHandle) return;
    this.#rafHandle = requestAnimationFrame(() => {
      this.#rafHandle = 0;
      void this.refresh();
    });
  }

  #resolveModel(): ChartModel {
    // A frozen snapshot wins over any live source (independent multi-chart).
    if (this.staticModel) return this.staticModel;
    const grid = this.grid;
    if (!grid) return { categories: [], series: [] };
    // The filtered column is kept with the filter (selectCategory), not this range's category.
    if (this.crossFilter) return grid.getCrossFilterModel().model;
    if (this.source === 'selection') return grid.getRangeChartModel(this.definition);
    if (this.source === 'view') return grid.getViewChartModel(this.definition);
    return grid.getChartModel(this.definition);
  }

  /**
   * Chart types the trend/forecast overlays make sense for (a straight line over the series). Not a
   * horizontal bar: overlays render as a combo, and a combo cannot be horizontal.
   */
  static #TRENDABLE: ReadonlySet<ChartType | 'auto'> = new Set(['column', 'line', 'area']);

  /** The type `'auto'` last resolved to, so the Format popover can hide no-op overlay rows. */
  #autoType: ChartType | null = null;

  /**
   * Fold the analytical overlays into the render. A **trend line** (`format.trendline`) appends a
   * least-squares series over the first series' history; a **forecast** (`format.forecast > 0`)
   * extends the category axis with future periods and adds a projected continuation. Either overlay
   * switches to a combo render so the base series keep their type while overlays draw as lines. A
   * no-op for empty models or types the overlays don't suit (bar/pie/donut/scatter/radar/combo).
   */
  #withOverlays(
    model: ChartModel,
    options: RenderChartOptions
  ): { model: ChartModel; options: RenderChartOptions } {
    const base = options.type as ChartType;
    // The one place a forecast is normalised (popover input, `format`, restore()): whole periods,
    // never negative, capped, so a fractional or huge value cannot break the padded arrays below.
    const periods = forecastPeriods(this.format.forecast);
    const wants = this.format.trendline || periods > 0;
    if (!wants || model.series.length === 0 || !ApexGridChart.#TRENDABLE.has(base)) {
      return { model, options };
    }
    const primary = model.series[0].data;
    const n = primary.length;
    // With a forecast the category axis grows; every series is padded to the full length with
    // trailing nulls so ApexCharts keeps the string categories (a length mismatch makes it fall
    // back to 1, 2, 3 …). Without a forecast, total === n and nothing is padded.
    const total = n + periods;
    const pad = (data: readonly (number | null)[]): (number | null)[] =>
      data.length >= total ? [...data] : [...data, ...new Array(total - data.length).fill(null)];

    const categories =
      periods > 0
        ? [...model.categories, ...Array.from({ length: periods }, (_, k) => `+${k + 1}`)]
        : model.categories;

    type OverlaySeries = { name: string; data: (number | null)[]; color?: string };
    const series: OverlaySeries[] = model.series.map((s) => ({ name: s.name, data: pad(s.data) }));
    const comboTypes: ChartType[] = model.series.map(() => base as ChartType);
    // Base series draw solid (dash 0); each analytical overlay draws dashed in a distinct color so a
    // projection is never mistaken for real data. Aligned to the final series order.
    const dashArray: number[] = model.series.map(() => 0);
    const pushOverlay = (
      name: string,
      data: (number | null)[],
      color: string,
      dash: number
    ): void => {
      series.push({ name, data, color });
      comboTypes.push('line');
      dashArray.push(dash);
    };

    const FORECAST_COLOR = '#f59e0b'; // amber — clearly not a data-series blue
    if (this.format.trendline) {
      pushOverlay(this.#t('chart.series.trend', 'Trend'), pad(linearTrend(primary)), '#64748b', 6);
    }
    if (periods > 0) {
      // Null across history, seeded at the last actual point so the line connects, then the future.
      const project = (future: number[]): (number | null)[] => {
        const data: (number | null)[] = new Array(total).fill(null);
        if (n > 0) data[n - 1] = primary[n - 1];
        for (let k = 0; k < periods; k += 1) data[n + k] = future[k];
        return data;
      };
      pushOverlay(
        this.#t('chart.series.forecast', 'Forecast'),
        project(linearForecast(primary, periods)),
        FORECAST_COLOR,
        5
      );
      if (this.format.forecastBand) {
        const { upper, lower } = linearForecastBand(primary, periods);
        pushOverlay(
          this.#t('chart.series.forecastUpper', 'Upper'),
          project(upper),
          FORECAST_COLOR,
          2
        );
        pushOverlay(
          this.#t('chart.series.forecastLower', 'Lower'),
          project(lower),
          FORECAST_COLOR,
          2
        );
      }
    }

    const augmented: ChartModel = { categories, series };
    const apexOptions: RenderChartOptions['apexOptions'] = {
      ...options.apexOptions,
      // Dash the overlay lines (0 = solid for the base series); chartModelToApexOptions supplies the
      // matching per-series stroke WIDTH from the combo types, so the two compose into one `stroke`.
      stroke: { dashArray, ...options.apexOptions?.stroke },
      // Null-padded combo series make ApexCharts fall back to numeric x-labels; pin the axis to
      // 'category' when forecasting so the (string) category names — history plus the future
      // markers — are kept.
      ...(periods > 0
        ? { xaxis: { type: 'category' as const, ...options.apexOptions?.xaxis } }
        : {}),
    };
    return { model: augmented, options: { ...options, type: 'combo', comboTypes, apexOptions } };
  }

  /**
   * The format with its currency and locale defaulted from the first measure column, so the
   * chart's currency labels match the grid's cells.
   */
  #numberFormat(): ChartFormat {
    const key = this.#measureKeys()[0];
    const column = this.grid?.columns.find((c) => String(c.key) === key);
    return {
      ...this.format,
      currency: this.format.currency ?? column?.currency,
      locale: this.format.locale ?? column?.locale,
    };
  }

  /** Render options for the resolved (never `'auto'`) chart `type`. */
  #options(type: ChartType): RenderChartOptions {
    const theme = this.#themeOptions();
    const user = this.apexOptions ?? {};
    const format = this.#numberFormat();
    // Format popover overlay, layered last so the user's interactive choices win over author
    // `apexOptions` — but only for the keys they actually set (see formatToApexOptions).
    const overlay = formatToApexOptions(format, type) as Record<string, unknown>;
    // A saved config may hold blank color slots (ApexCharts draws them white): fill them.
    if (overlay.colors) overlay.colors = this.#seriesColors();
    const userRec = user as Record<string, unknown>;
    const userChart = userRec.chart as { events?: Record<string, any> } | undefined;
    const merged: Record<string, unknown> = { ...theme, ...user, ...overlay };
    merged.chart = {
      // ApexCharts' own floating toolbar is off by default: the panel provides a single,
      // consistent Export control in its toolbar row. A caller can turn it back on via
      // `apexOptions.chart.toolbar`.
      toolbar: { show: false },
      ...(theme as { chart?: object }).chart,
      ...userChart,
      // Cross-filter wires ApexCharts' point-selection event to the grid filter, keeping the
      // author's other events and calling their own dataPointSelection first.
      ...(this.crossFilter
        ? {
            events: {
              ...userChart?.events,
              dataPointSelection: (
                event: unknown,
                ctx: unknown,
                config: { dataPointIndex?: number }
              ) => {
                userChart?.events?.dataPointSelection?.(event, ctx, config);
                this.selectCategory(config?.dataPointIndex ?? -1);
              },
            },
          }
        : {}),
    };
    // Shallow-merge the nested keys the overlay touches so a caller's other sub-keys survive
    // (these are all plain objects — never the multi-axis `yaxis` array the overlay stays off).
    for (const key of ['legend', 'grid', 'dataLabels', 'tooltip', 'xaxis']) {
      if (userRec[key] || overlay[key]) {
        merged[key] = { ...(userRec[key] as object), ...(overlay[key] as object) };
      }
    }
    // yaxis title: apply the overlay's title to the primary axis WITHOUT collapsing a caller's
    // multi-axis array into a numeric-keyed object.
    if (overlay.yaxis) {
      if (Array.isArray(userRec.yaxis)) {
        const axes = [...(userRec.yaxis as object[])];
        axes[0] = { ...(axes[0] as object), ...(overlay.yaxis as object) };
        merged.yaxis = axes;
      } else {
        merged.yaxis = { ...(userRec.yaxis as object), ...(overlay.yaxis as object) };
      }
    } else if (userRec.yaxis) {
      merged.yaxis = userRec.yaxis;
    }
    // Secondary axis: when the mapping puts some measures on the opposite axis, replace yaxis with
    // the dual-axis array (built from the current series names). Wins over the single-object yaxis
    // above; the number format + primary title ride along so both axes stay consistent.
    const secondaryNames = this.#secondaryNames();
    if (secondaryNames.length > 0 && this.seriesNames.length > 0) {
      merged.yaxis = buildValueAxes(this.seriesNames, secondaryNames, {
        ...format,
        primaryTitle: format.axisTitles?.y,
      });
    }
    // Data labels default OFF and the popover toggle is authoritative: ApexCharts turns labels ON
    // for bars by default, which otherwise leaves the (unchecked) checkbox out of sync with a chart
    // that is already showing labels. Force the flag to match the toggle either way. A dense
    // chart has no room for a label per point, so it draws none (the toggle is disabled then).
    merged.dataLabels = {
      ...(merged.dataLabels as object | undefined),
      enabled: (this.format.dataLabels ?? false) && !this.dense,
    };
    return {
      type,
      height: this.#resolveHeight(),
      // The model is already cut to this panel's budget; a forecast may then add periods past it.
      maxCategories: Number.POSITIVE_INFINITY,
      apexOptions: merged,
    };
  }

  /**
   * This panel's category budget: its own {@link maxCategories} when that is a usable budget (at
   * least 1, or `Infinity`), else the page-wide default.
   */
  #categoryBudget(): number {
    const own = this.maxCategories;
    return typeof own === 'number' && own >= 1 ? own : ApexGridChart.defaultMaxCategories;
  }

  /**
   * Height to hand ApexCharts. Inline uses the fixed `height` prop. A dialog chart fills its
   * (resizable) panel, so we measure the canvas box and pass that pixel height rather than
   * ApexCharts' `'100%'`, which reads the wrong ancestor here and overshoots (chart clipped). Falls
   * back to `height` before the panel has laid out (canvas not yet measurable).
   */
  #resolveHeight(): number {
    if (this.mode !== 'dialog') return this.height;
    const canvas = this.renderRoot.querySelector<HTMLElement>('[part="canvas"]');
    const measured = canvas?.clientHeight ?? 0;
    return measured > 0 ? measured : this.height;
  }

  /**
   * Toggle the cross-filter on the category at `index` (the programmatic form of clicking a chart
   * segment): filters the grid to that category, or clears it if it was already active. Reads the
   * grid's full data so it is independent of the current filter.
   */
  public selectCategory(index: number): void {
    const grid = this.grid;
    if (!grid) return;
    const { categoryKey, model } = grid.getCrossFilterModel();
    const value = model.categories[index];
    if (categoryKey == null || value === undefined) return;
    const active = this.#crossFilter;
    // A re-click toggles off, unless the filter was cleared from the grid meanwhile.
    const again =
      active?.grid === grid &&
      active.key === categoryKey &&
      active.value === value &&
      this.#crossFilterApplied();
    // Another category replaces the filter rather than adding an AND of both (which matches none).
    this.#clearCrossFilter();
    if (again) return;
    // A self-contained equality operation (not an operand-name string) so it works regardless of
    // the category column's declared type.
    const condition = {
      name: 'crossFilterEquals',
      unary: false,
      logic: (target: unknown) => String(target ?? '') === value,
    };
    grid.filter({ key: categoryKey, searchTerm: value, condition } as never);
    this.#crossFilter = { grid, key: categoryKey, value, condition };
  }

  /**
   * Drop the filter this panel applied via cross-filter, on the grid it went on. Any other filter
   * on that column (the user's own) is put back.
   */
  #clearCrossFilter(): void {
    const active = this.#crossFilter;
    const applied = this.#crossFilterApplied();
    this.#crossFilter = null;
    if (!active || !applied) return;
    const { grid, key, condition } = active;
    const rest = grid.filterExpressions.filter(
      (each) => each.key === key && each.condition !== condition
    );
    grid.clearFilter(key);
    if (rest.length > 0) grid.filter(rest);
  }

  /** Whether the recorded cross-filter is still among its grid's filter expressions. */
  #crossFilterApplied(): boolean {
    const active = this.#crossFilter;
    return !!active && active.grid.filterExpressions.some((e) => e.condition === active.condition);
  }

  /**
   * The option paths the last {@link #themeOptions} call handed over (see `optionShape`). A draw
   * whose shape differs from the drawn one rebuilds the chart: an update cannot take a key back (a
   * `colors` list, a `foreColor`, a `designSystem: false`).
   */
  #themeShape = '';
  #drawnThemeShape = '';

  /** Derive ApexCharts theme options from the grid's tokens (or a forced light/dark mode). */
  #themeOptions(): Partial<NonNullable<RenderChartOptions['apexOptions']>> {
    const options = this.#readThemeOptions();
    this.#themeShape = optionShape(options);
    return options;
  }

  #readThemeOptions(): Partial<NonNullable<RenderChartOptions['apexOptions']>> {
    const grid = this.grid as unknown as HTMLElement | null;
    // Re-sync on every draw so the chrome follows a grid theme change along with the chart.
    this.#syncChrome();
    if (this.theme !== 'grid') {
      const theme = { mode: this.theme, ...chartSwitches(grid) };
      return { theme: theme as NonNullable<ApexOptions['theme']> };
    }
    if (!grid) return {};
    const cs = getComputedStyle(grid);
    if (followsLayer(grid, cs, this.apexOptions)) return layerThemeOptions(grid, cs);
    const read = (name: string) => cs.getPropertyValue(name).trim();
    // As concrete colors: ApexCharts misreads oklch(), color-mix() and the like (hex passes as is).
    const colors = PALETTE_TOKENS.map(read).filter(Boolean).map(chartColor);
    const foreColor = chartColor(read('--_ag-text-body'));
    const mode = isDark(read('--_ag-surface')) ? 'dark' : 'light';
    return {
      ...(colors.length ? { colors } : {}),
      theme: { mode, ...chartSwitches(grid) } as NonNullable<ApexOptions['theme']>,
      chart: { background: 'transparent', ...(foreColor ? { foreColor } : {}) },
    };
  }

  /**
   * What the chart's theme depends on, read from the grid: the tokens the chrome carries, the
   * palette, the Ignite UI variant and the layer state. The theme watcher redraws only when it
   * changes, so an unrelated style or class change on the page costs one read, not a redraw.
   */
  #themeSignature(): string {
    const grid = this.grid as unknown as Element | null;
    if (this.theme !== 'grid' || !grid) return this.theme;
    const cs = getComputedStyle(grid);
    const names = [...THEME_SIGNATURE_TOKENS, ...PALETTE_TOKENS];
    const values = names.map((name) => cs.getPropertyValue(name).trim());
    const layer = followsLayer(grid, cs, this.apexOptions);
    return [layer, chartDesignSystemLoaded(), ...values].join('|');
  }

  #drawnThemeSignature = '';

  /** The grid's theme can have changed (see `watchGridTheme`): redraw when it did. */
  #onThemeChanged = (): void => {
    if (this.theme !== 'grid' || this.#themeSignature() === this.#drawnThemeSignature) return;
    this.#syncChrome();
    if (this.#chart) this.#scheduleRefresh();
  };

  /**
   * Point the chrome's var(--_ag-*) tokens at the same theme the chart draws in. The panel often
   * sits outside the grid's cascade (beside it, or on the body), so for theme="grid" it carries
   * the grid's resolved tokens onto itself. A forced theme drops whatever was carried before (a
   * panel switched off "grid", or a dialog the grid themed when it opened) and uses the fixed
   * chrome for that mode, so a forced light chart never lands on a dark grid's surface.
   */
  #syncChrome(): void {
    const style = this.style;
    for (let i = style.length - 1; i >= 0; i--) {
      const name = style.item(i);
      if (name.startsWith('--_ag-')) style.removeProperty(name);
    }
    if (this.theme === 'grid') {
      if (this.grid) carryGridTheme(this.grid, this);
    } else if (this.theme === 'dark') {
      for (const [name, value] of Object.entries(FORCED_DARK_CHROME)) {
        style.setProperty(`--_ag-${name}`, value);
      }
    }
    this.#forwardBrand();
  }

  /** The `--apx-accent` this panel set on itself, so it never removes one the page set. */
  #forwardedAccent = '';

  /**
   * When the chart reads the theme itself ({@link followsLayer}), a brand the page set on the grid
   * (`--ag-brand`) reaches it as its family accent, `--apx-accent` on this panel: the chart's first
   * series then matches the grid's brand, and the theme's palette fills the rest.
   */
  #forwardBrand(): void {
    const grid = this.grid as unknown as Element | null;
    const cs = this.theme === 'grid' && grid ? getComputedStyle(grid) : null;
    const accent =
      grid && cs && followsLayer(grid, cs, this.apexOptions) ? pageSetColor(cs, '--ag-brand') : '';
    const style = this.style;
    if (accent) {
      style.setProperty('--apx-accent', accent);
    } else if (
      this.#forwardedAccent &&
      style.getPropertyValue('--apx-accent') === this.#forwardedAccent
    ) {
      style.removeProperty('--apx-accent');
    }
    this.#forwardedAccent = accent;
  }

  #destroyChart(): void {
    this.#chart?.destroy();
    this.#chart = null;
    this.#renderedType = null;
  }

  #selectType(type: ChartType | 'auto'): void {
    if (type === this.type) return;
    this.type = type;
    this.dispatchEvent(
      new CustomEvent('apex-chart-type-changed', {
        detail: { type },
        bubbles: true,
        composed: true,
      })
    );
  }

  // --- render --------------------------------------------------------------

  #renderStyle() {
    // Light-DOM component: scope every rule under the tag so it does not leak. Neither the toolbar
    // popovers nor the panel are popovers themselves: each joins the top layer held in an empty
    // layer element (see OVERLAY_LAYER_STYLE), so a page's rules for its own popovers
    // ([popover], :popover-open, [popover]::backdrop) reach only those layers, and these rules
    // and an app's own rules for the parts apply as on any element.
    return html`<style>
      apex-grid-chart {
        display: block;
        font: 12.8px/1.4 var(--_ag-overlay-font, system-ui, sans-serif);
        color: var(--_ag-text-body, #1f2328);
      }
      apex-grid-chart[mode='dialog'] {
        position: fixed;
        inset: auto 24px 24px auto;
        z-index: 11000;
      }
      apex-grid-chart[mode='dialog']:not([open]) {
        display: none;
      }
      apex-grid-chart [part='panel'] {
        box-sizing: border-box;
        background: var(--_ag-surface, #fff);
        border: 1px solid var(--_ag-pin-line, #d8dade);
        border-radius: 8px;
      }
      apex-grid-chart[mode='dialog'] [part='panel'] {
        position: fixed;
        /* Each new dialog cascades down-left by its index (--chart-cascade) so stacked charts
           don't land exactly on top of one another. */
        inset: auto calc(24px + var(--chart-cascade, 0) * 28px)
          calc(24px + var(--chart-cascade, 0) * 28px) auto;
        display: flex;
        flex-direction: column;
        inline-size: 460px;
        max-inline-size: 92vw;
        max-block-size: 92vh;
        box-shadow: 0 12px 40px rgba(0, 0, 0, 0.18);
        /* Clip, don't scroll: ApexCharts can render a hair larger than its box
           (esp. pie/donut), which under overflow:auto produced spurious H+V
           scrollbars. clip rather than hidden: a hidden box still scrolls to
           reveal a focused control, which pushed the header out of view. The
           resize-handle grip replaces the native resize corner: it takes a
           pointer drag the same way and the arrow keys too, and two handles in
           one corner would fight. */
        overflow: hidden;
        overflow: clip;
      }
      apex-grid-chart [part='move-handle'],
      apex-grid-chart [part='resize-handle'] {
        display: inline-grid;
        place-items: center;
        flex: none;
        padding: 0;
        border: none;
        border-radius: 4px;
        background: none;
        color: var(--_ag-text-muted, #6b7280);
        touch-action: none;
      }
      apex-grid-chart [part='move-handle'] {
        inline-size: 24px;
        block-size: 24px;
        margin-inline-start: -6px;
        cursor: move;
      }
      apex-grid-chart [part='resize-handle'] {
        position: absolute;
        inset-block-end: 2px;
        inset-inline-end: 2px;
        z-index: 1;
        inline-size: 16px;
        block-size: 16px;
        cursor: nwse-resize;
      }
      apex-grid-chart [part='resize-handle']:dir(rtl) {
        cursor: nesw-resize;
      }
      apex-grid-chart [part='resize-handle']:dir(rtl) svg {
        transform: scaleX(-1);
      }
      /* Give the panel a definite height only while a chart is showing, so the
         canvas can fill it — the chart tracks the panel on resize instead of
         leaving empty space below a fixed-height chart. The empty/placeholder
         state keeps auto height and shrinks to its text. */
      apex-grid-chart[mode='dialog']
        [part='panel']:has([part='canvas']:not([hidden])) {
        block-size: 440px;
      }
      apex-grid-chart [part='header'] {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 12px;
        border-block-end: 1px solid var(--_ag-hairline, #eef0f4);
        cursor: move;
        touch-action: none;
        font-weight: 600;
      }
      apex-grid-chart [part='heading'] {
        border-radius: 4px;
        padding: 1px 4px;
        margin-inline-start: -4px;
        cursor: text;
      }
      apex-grid-chart [part='heading']:hover {
        background: var(--_ag-surface-elevated, #f1f3f9);
      }
      apex-grid-chart [part='heading-input'] {
        font: inherit;
        font-weight: 600;
        flex: 1 1 auto;
        min-inline-size: 0;
        padding: 1px 4px;
        border: 1px solid var(--_ag-pin-line, #9aa4b2);
        border-radius: 4px;
        color: var(--_ag-text-body, #1f2328);
      }
      apex-grid-chart [part='back-to-grid'] {
        margin-inline-start: auto;
        padding: 2px 8px;
        border: 1px solid var(--_ag-pin-line, #d0d5dd);
        border-radius: 4px;
        background: none;
        font: inherit;
        font-size: 11.52px;
        font-weight: 500;
        color: var(--_ag-text-body, #1f2328);
        cursor: pointer;
        min-height: 24px;
      }
      apex-grid-chart [part='close'] {
        cursor: pointer;
        border: none;
        background: none;
        font-size: 16px;
        line-height: 1;
        color: var(--_ag-text-muted, #6b7280);
      }
      apex-grid-chart [part='toolbar'] {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        padding: 8px 12px;
        border-block-end: 1px solid var(--_ag-hairline, #eef0f4);
      }
      apex-grid-chart [part='type-button'] {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font: inherit;
        font-size: 12px;
        padding: 3px 8px;
        border: 1px solid var(--_ag-pin-line, #d0d5dd);
        background: var(--_ag-surface, #fff);
        border-radius: 4px;
        cursor: pointer;
        color: var(--_ag-text-body, #1f2328);
      }
      apex-grid-chart [part='type-button'] svg {
        color: var(--_ag-text-muted, #5b6472);
      }
      apex-grid-chart [part='type-button'][aria-pressed='true'] {
        background: var(--_ag-text, #1f2328);
        color: var(--_ag-surface, #fff);
        border-color: var(--_ag-text, #1f2328);
      }
      apex-grid-chart [part='type-button'][aria-pressed='true'] svg {
        color: var(--_ag-surface, #fff);
      }
      apex-grid-chart [part='type-divider'] {
        inline-size: 1px;
        align-self: stretch;
        min-block-size: 18px;
        background: var(--_ag-row-hover, #e3e6eb);
        margin-inline: 2px;
      }
      apex-grid-chart [part='suggest-button'] {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font: inherit;
        font-size: 12px;
        padding: 3px 8px;
        border: 1px dashed var(--_ag-pin-line, #c0c6d0);
        background: var(--_ag-surface, #fff);
        border-radius: 4px;
        cursor: pointer;
        color: var(--_ag-text-muted, #5b6472);
      }
      apex-grid-chart [part='suggest-button'][aria-pressed='true'] {
        border-style: solid;
        border-color: var(--_ag-text, #1f2328);
        color: var(--_ag-text-body, #1f2328);
      }
      apex-grid-chart [part='export'] {
        position: relative;
        margin-inline-start: auto;
      }
      apex-grid-chart [part='export-button'] {
        font: inherit;
        font-size: 12px;
        padding: 3px 9px;
        border: 1px solid var(--_ag-pin-line, #d0d5dd);
        background: var(--_ag-surface, #fff);
        border-radius: 4px;
        cursor: pointer;
        color: var(--_ag-text-body, #1f2328);
      }
      apex-grid-chart [part='export-button']:hover {
        background: var(--_ag-surface-elevated, #f7f9fc);
      }
      /* The toolbar popovers sit in the top layer while open, each held in its
         layer (see #syncPopovers), and are placed from their toggle every
         frame. Fixed either way, so the panel's clip cannot cut them.
         max-content keeps the width independent of where the box sat before it
         was placed; the inline cap and the block cap the placement writes make
         long content wrap and scroll instead. */
      apex-grid-chart [part='export-menu'],
      apex-grid-chart [part='format-menu'],
      apex-grid-chart [part='data-menu'] {
        position: fixed;
        box-sizing: border-box;
        inline-size: max-content;
        max-inline-size: min(320px, calc(100vw - 16px));
        overflow-y: auto;
        overscroll-behavior: contain;
      }
      apex-grid-chart [data-apex-overlay]::backdrop {
        display: none !important;
      }
      apex-grid-chart [part='export-menu'] {
        z-index: 5;
        display: flex;
        flex-direction: column;
        min-inline-size: min(150px, calc(100vw - 16px));
        background: var(--_ag-surface, #fff);
        border: 1px solid var(--_ag-pin-line, #d8dade);
        border-radius: 6px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
        padding: 4px;
      }
      apex-grid-chart [part='export-menu'][hidden] {
        display: none;
      }
      apex-grid-chart [part='export-item'] {
        font: inherit;
        font-size: 12.8px;
        text-align: start;
        padding: 6px 10px;
        border: none;
        background: none;
        border-radius: 4px;
        cursor: pointer;
        color: var(--_ag-text-body, #1f2328);
      }
      apex-grid-chart [part='export-item']:hover {
        background: var(--_ag-surface-elevated, #f1f3f9);
      }
      apex-grid-chart [part='format'] {
        position: relative;
      }
      apex-grid-chart [part='format-button'] {
        font: inherit;
        font-size: 12px;
        padding: 3px 9px;
        border: 1px solid var(--_ag-pin-line, #d0d5dd);
        background: var(--_ag-surface, #fff);
        border-radius: 4px;
        cursor: pointer;
        color: var(--_ag-text-body, #1f2328);
      }
      apex-grid-chart [part='format-button']:hover {
        background: var(--_ag-surface-elevated, #f7f9fc);
      }
      apex-grid-chart [part='format-menu'] {
        z-index: 6;
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-inline-size: min(200px, calc(100vw - 16px));
        background: var(--_ag-surface, #fff);
        border: 1px solid var(--_ag-pin-line, #d8dade);
        border-radius: 6px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
        padding: 10px 12px;
      }
      apex-grid-chart [part='format-menu'][hidden] {
        display: none;
      }
      apex-grid-chart [part='format-heading'] {
        display: block;
        font-size: 11.2px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: var(--_ag-text-muted, #6b7280);
        margin-block-end: 4px;
      }
      apex-grid-chart [part='format-group'] {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding-block-end: 8px;
        border-block-end: 1px solid var(--_ag-hairline, #eef0f4);
      }
      apex-grid-chart [part='format-swatch'] {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 12.8px;
      }
      apex-grid-chart [part='format-swatch'] input[type='color'] {
        inline-size: 26px;
        block-size: 20px;
        padding: 0;
        border: 1px solid var(--_ag-pin-line, #d0d5dd);
        border-radius: 4px;
        cursor: pointer;
      }
      apex-grid-chart [part='format-row'] {
        display: flex;
        /* A long label in a capped popover pushes its field onto a line of its own. */
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 8px;
        font-size: 13.12px;
        justify-content: space-between;
      }
      apex-grid-chart [part='format-row'] input[type='checkbox'] {
        margin: 0;
      }
      apex-grid-chart [part='format-row'] select,
      apex-grid-chart [part='format-number'],
      apex-grid-chart [part='format-text'] {
        font: inherit;
        font-size: 12.8px;
        padding: 2px 6px;
        border: 1px solid var(--_ag-pin-line, #d0d5dd);
        border-radius: 4px;
        background: var(--_ag-surface, #fff);
        color: var(--_ag-text-body, #1f2328);
      }
      /* A long option list or locale may not fit the popover's capped width:
         the select gives way rather than overflowing it. */
      apex-grid-chart [part='format-row'] select {
        min-inline-size: 0;
      }
      apex-grid-chart [part='format-number'] {
        inline-size: 90px;
      }
      apex-grid-chart [part='format-number'][aria-invalid='true'] {
        border-color: var(--_ag-risk, #e11d48);
      }
      apex-grid-chart [part='format-text'] {
        inline-size: 120px;
      }
      apex-grid-chart [part='format-band'] {
        display: flex;
        gap: 6px;
      }
      apex-grid-chart [part='format-band'] [part='format-number'] {
        inline-size: 60px;
      }
      apex-grid-chart [part='data'] {
        position: relative;
      }
      apex-grid-chart [part='data-button'] {
        font: inherit;
        font-size: 12px;
        padding: 3px 9px;
        border: 1px solid var(--_ag-pin-line, #d0d5dd);
        background: var(--_ag-surface, #fff);
        border-radius: 4px;
        cursor: pointer;
        color: var(--_ag-text-body, #1f2328);
      }
      apex-grid-chart [part='data-button']:hover {
        background: var(--_ag-surface-elevated, #f7f9fc);
      }
      apex-grid-chart [part='data-menu'] {
        z-index: 6;
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-inline-size: min(220px, calc(100vw - 16px));
        background: var(--_ag-surface, #fff);
        border: 1px solid var(--_ag-pin-line, #d8dade);
        border-radius: 6px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.14);
        padding: 10px 12px;
      }
      apex-grid-chart [part='data-menu'][hidden] {
        display: none;
      }
      apex-grid-chart [part='data-group'] {
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding-block: 4px 8px;
        border-block: 1px solid var(--_ag-hairline, #eef0f4);
      }
      apex-grid-chart [part='data-measure'] {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        font-size: 13.12px;
      }
      apex-grid-chart [part='data-measure-name'] {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      apex-grid-chart [part='data-axis'] {
        display: flex;
        align-items: center;
        gap: 4px;
        font-size: 11.2px;
        color: var(--_ag-text-muted, #6b7280);
      }
      apex-grid-chart [part='data-axis'][hidden] {
        display: none;
      }
      apex-grid-chart [part='data-menu'] select {
        font: inherit;
        font-size: 12.8px;
        padding: 2px 6px;
        border: 1px solid var(--_ag-pin-line, #d0d5dd);
        border-radius: 4px;
        background: var(--_ag-surface, #fff);
        color: var(--_ag-text-body, #1f2328);
      }
      apex-grid-chart [part='calc-group'] {
        display: flex;
        flex-direction: column;
        gap: 5px;
        padding-block-start: 8px;
        border-block-start: 1px solid var(--_ag-hairline, #eef0f4);
      }
      apex-grid-chart [part='calc-item'] {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12.8px;
      }
      apex-grid-chart [part='calc-item-name'] {
        font-weight: 600;
      }
      apex-grid-chart [part='calc-item-formula'] {
        flex: 1 1 auto;
        min-inline-size: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 11.52px;
        color: var(--_ag-text-muted, #6b7280);
        background: var(--_ag-surface-elevated, #f1f3f9);
        padding: 0 4px;
        border-radius: 3px;
      }
      apex-grid-chart [part='calc-remove'] {
        border: none;
        background: none;
        cursor: pointer;
        color: var(--_ag-text-subtle, #9aa4b2);
        font-size: 12.8px;
        line-height: 1;
        padding: 2px;
      }
      apex-grid-chart [part='calc-name'],
      apex-grid-chart [part='calc-formula'] {
        font: inherit;
        font-size: 12.8px;
        padding: 3px 6px;
        border: 1px solid var(--_ag-pin-line, #d0d5dd);
        border-radius: 4px;
        background: var(--_ag-surface, #fff);
        color: var(--_ag-text-body, #1f2328);
      }
      apex-grid-chart [part='calc-formula'] {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 12px;
      }
      apex-grid-chart [part='calc-formula'][aria-invalid='true'] {
        border-color: var(--_ag-risk, #e11d48);
      }
      apex-grid-chart [part='calc-legend'] {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
      }
      apex-grid-chart [part='calc-chip'] {
        font: inherit;
        font-size: 10.88px;
        padding: 1px 6px;
        border: 1px solid var(--_ag-pin-line, #d0d5dd);
        border-radius: 10px;
        background: var(--_ag-surface-elevated, #f7f9fc);
        cursor: pointer;
        color: var(--_ag-text-muted, #4b5563);
      }
      apex-grid-chart [part='calc-chip']:hover {
        background: var(--_ag-surface-elevated, #eef2f8);
      }
      apex-grid-chart [part='calc-add'] {
        font: inherit;
        font-size: 12px;
        padding: 3px 9px;
        border: 1px solid var(--_ag-text, #1f2328);
        background: var(--_ag-text, #1f2328);
        color: var(--_ag-surface, #fff);
        border-radius: 4px;
        cursor: pointer;
        align-self: flex-start;
      }
      apex-grid-chart [part='calc-add']:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      apex-grid-chart [part='placeholder'] {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        padding: 28px 16px;
        color: var(--_ag-text-muted, #6b7280);
        text-align: center;
      }
      /* Author display rules outrank the UA [hidden] rule: restore it. */
      apex-grid-chart [part='placeholder'][hidden],
      apex-grid-chart [part='toolbar'][hidden],
      apex-grid-chart [part='toolbar'][data-empty] > :not([part='data']),
      apex-grid-chart [part='format-row'][hidden] {
        display: none;
      }
      apex-grid-chart [part='empty-icon'] {
        color: var(--_ag-text-subtle, #c0c6d0);
      }
      apex-grid-chart [part='empty-title'] {
        font-weight: 600;
        color: var(--_ag-text-muted, #4b5563);
      }
      apex-grid-chart [part='empty-paths'] {
        margin: 0;
        padding: 0;
        list-style: none;
        display: flex;
        flex-direction: column;
        gap: 3px;
        font-size: 12.8px;
      }
      apex-grid-chart [part='notice'] {
        padding: 4px 12px;
        font-size: 11.52px;
        color: var(--_ag-text-muted, #5b6472);
      }
      /* Empty, it takes no room but stays a live region, so the text it gets is announced. */
      apex-grid-chart [part='notice']:empty {
        padding: 0;
      }
      apex-grid-chart [part='canvas'] {
        padding: 4px;
      }
      apex-grid-chart[mode='dialog'] [part='canvas'] {
        flex: 1 1 auto;
        /* ApexCharts sets an inline min-height on its container equal to the chart height; left
           alone it pins the canvas to the tallest chart ever drawn, so shrinking the panel clips
           instead of refitting. Force 0 (over the inline style) so the flex item tracks the panel;
           the chart's real height comes from the measured box (see #resolveHeight). */
        min-height: 0 !important;
        /* No padding: the chart fills the measured canvas box exactly. */
        padding: 0;
        overflow: hidden;
      }
    </style>`;
  }

  /** "Showing the first 500 of 15,000 categories" while the model is cut to the budget. */
  #renderTruncation() {
    const cut = this.truncation;
    if (!cut) return nothing;
    return localize(this.grid?.localeText, 'chart.truncated', {
      shown: cut.shown.toLocaleString(),
      total: cut.total.toLocaleString(),
    });
  }

  /** Current single aggregation for the popover select (a per-measure map shows as its `sum` base). */
  #currentAggregation(): ChartAggregation {
    const agg = this.definition.aggregation;
    return typeof agg === 'string' ? agg : 'sum';
  }

  /** A small monochrome glyph for a chart type (inherits `currentColor`, so it themes). */
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: a flat glyph lookup table.
  #typeIcon(type: ChartType | 'auto') {
    switch (type) {
      case 'bar':
        return svg`<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="1" y="2" width="9" height="3"/><rect x="1" y="6.5" width="14" height="3"/><rect x="1" y="11" width="6" height="3"/></svg>`;
      case 'line':
        return svg`<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="1,12 5.5,6 9,9 15,2"/></svg>`;
      case 'area':
        return svg`<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 12 L5.5 6 L9 9 L15 2 L15 15 L1 15 Z" fill="currentColor" opacity="0.3"/><polyline points="1,12 5.5,6 9,9 15,2" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`;
      case 'pie':
        return svg`<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="8" cy="8" r="7" opacity="0.35"/><path d="M8 8 L8 1 A7 7 0 0 1 15 8 Z"/></svg>`;
      case 'donut':
        return svg`<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="3.4" aria-hidden="true"><circle cx="8" cy="8" r="5.4"/></svg>`;
      case 'scatter':
        return svg`<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="11.5" r="1.6"/><circle cx="7" cy="6" r="1.6"/><circle cx="11" cy="9" r="1.6"/><circle cx="13.5" cy="3.5" r="1.6"/></svg>`;
      case 'radar':
        return svg`<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" fill-opacity="0.4" stroke="currentColor" stroke-width="1" stroke-linejoin="round" aria-hidden="true"><polygon points="8,1 15,6 12,15 4,15 1,6"/></svg>`;
      case 'combo':
        return svg`<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="8" width="3.5" height="7" fill="currentColor"/><rect x="6.5" y="5" width="3.5" height="10" fill="currentColor" opacity="0.55"/><polyline points="1.5,7 6.5,4 11,6 15,2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      case 'auto':
        return svg`<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1 L9.4 5.8 L14.4 6.3 L10.4 9.4 L11.8 14.4 L8 11.4 L4.2 14.4 L5.6 9.4 L1.6 6.3 L6.6 5.8 Z"/></svg>`;
      default: // column
        return svg`<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="1" y="7" width="3.4" height="8"/><rect x="6.3" y="3" width="3.4" height="12"/><rect x="11.6" y="9" width="3.4" height="6"/></svg>`;
    }
  }

  /** A single chart-type button (icon + label) for the gallery. */
  #renderTypeButton(type: ChartType | 'auto') {
    const label = this.#t(`chart.type.${type}` as GridLocaleKey);
    return html`<button
      part="type-button"
      type="button"
      aria-pressed=${this.type === type ? 'true' : 'false'}
      aria-label=${label}
      title=${label}
      @click=${() => this.#selectType(type)}
    >
      ${this.#typeIcon(type)}<span part="type-label">${label}</span>
    </button>`;
  }

  /**
   * Auto-derived title from the mapping (e.g. "Revenue by Region"); series names when no category,
   * and the localized `chart.title` when there are no series.
   */
  #autoHeading(): string {
    const names = this.seriesNames;
    if (names.length === 0) return this.#t('chart.title', 'Chart');
    const series = names.join(', ');
    // A snapshot chart's category isn't recoverable from the frozen model, so don't guess one.
    if (this.staticModel) return series;
    const categoryLabel = this.dataFields.find((f) => f.key === this.#categoryKey())?.label;
    return categoryLabel ? `${series} ${this.#t('chart.by')} ${categoryLabel}` : series;
  }

  /** The heading to show: an explicit (user-set) heading, else the auto-title from the mapping. */
  #effectiveHeading(): string {
    return this.heading && this.heading !== 'Chart' ? this.heading : this.#autoHeading();
  }

  #startRenameHeading = (): void => {
    this.#renameSeed = this.#effectiveHeading();
    this.headingEditing = true;
    void this.updateComplete.then(() => {
      const input = this.renderRoot.querySelector<HTMLInputElement>('[part="heading-input"]');
      input?.focus();
      input?.select();
    });
  };

  /** Enter, Space (it is a button) or F2 on the focused heading renames it, like a grid cell. */
  #onHeadingTitleKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'F2') return;
    event.preventDefault();
    this.#startRenameHeading();
  };

  /**
   * Commit the inline rename: a blank value reverts to the auto-title (heading = default 'Chart'),
   * and the untouched seed keeps whatever heading there was. Ignored once the rename ended (the
   * blur an Escape causes by removing the input).
   */
  #commitHeading = (event: Event): void => {
    if (!this.headingEditing) return;
    const value = (event.target as HTMLInputElement).value.trim();
    if (value !== this.#renameSeed) this.heading = value || 'Chart';
    this.headingEditing = false;
  };

  /** Enter commits and Escape cancels, both returning focus to the heading; Tab moves on. */
  #onHeadingKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    // Confirming or backing out of an IME conversion keeps the rename open.
    if (isComposing(event)) {
      event.stopPropagation();
      return;
    }
    event.stopPropagation(); // don't let Escape bubble to the dialog's close handler
    if (event.key === 'Enter') this.#commitHeading(event);
    else this.headingEditing = false;
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLElement>('[part="heading"]')?.focus()
    );
  };

  /**
   * The Data (mapping) popover: category (X), measures (Y) with a per-series secondary-axis toggle,
   * and the aggregation. Hidden for snapshot charts (`staticModel` bakes the mapping) and when the
   * grid exposes no fields (grouping/pivot views, which carry their own aggregation).
   */
  #renderDataMenu() {
    if (this.staticModel || this.dataFields.length === 0) return nothing;
    const category = this.#categoryKey();
    const measures = this.#measureKeys();
    const secondary = this.definition.secondaryMeasures ?? [];
    const aggregations: ChartAggregation[] = ['sum', 'avg', 'count', 'min', 'max', 'median'];
    return html`<div part="data">
      <button
        part="data-button"
        type="button"
        aria-expanded=${this.dataOpen ? 'true' : 'false'}
        @click=${this.#toggleDataMenu}
      >
        ${this.#t('chart.data')} ▾
      </button>
      <div popover="manual" data-apex-overlay style=${OVERLAY_LAYER_STYLE}><div
        part="data-menu"
        role="group"
        aria-label=${this.#t('chart.data')}
        ?hidden=${!this.dataOpen}
        @focusin=${this.#revealInPopover}
      >
        <label part="format-row">
          <span>${this.#t('chart.mapCategory')}</span>
          <select @change=${(e: Event) => this.#setCategory((e.target as HTMLSelectElement).value)}>
            ${
              // No non-numeric column means no category: say so rather than show the first column.
              this.dataFields.every((f) => f.numeric)
                ? html`<option value="" .selected=${category === ''}>${this.#t('chart.mapCategoryNone')}</option>`
                : nothing
            }
            ${this.dataFields.map(
              (f) =>
                html`<option value=${f.key} .selected=${category === f.key}>${f.label}</option>`
            )}
          </select>
        </label>
        <div part="data-group">
          <span part="format-heading">${this.#t('chart.mapSeries')}</span>
          ${this.dataFields
            .filter((f) => f.numeric && f.key !== category)
            .map((f) => {
              const on = measures.includes(f.key);
              return html`<div part="data-measure">
                <label part="data-measure-name">
                  <input
                    type="checkbox"
                    .checked=${on}
                    @change=${() => this.#toggleMeasure(f.key)}
                  />
                  <span>${f.label}</span>
                </label>
                <label part="data-axis" ?hidden=${!on} title=${this.#t('chart.secondaryAxis')}>
                  <input
                    type="checkbox"
                    .checked=${secondary.includes(f.key)}
                    @change=${() => this.#toggleSecondary(f.key)}
                  />
                  <span>${this.#t('chart.secondaryAxisShort')}</span>
                </label>
              </div>`;
            })}
        </div>
        <label part="format-row">
          <span>${this.#t('chart.mapAggregation')}</span>
          <select
            @change=${(e: Event) =>
              this.#setAggregation((e.target as HTMLSelectElement).value as ChartAggregation)}
          >
            ${aggregations.map(
              (fn) => html`<option value=${fn} .selected=${this.#currentAggregation() === fn}>
                ${this.#t(`chart.agg.${fn}` as GridLocaleKey)}
              </option>`
            )}
          </select>
        </label>
        ${
          this.type === 'column' || this.type === 'bar'
            ? html`<label part="format-row" title=${this.#t('chart.swapAxesHint')}>
                <input
                  type="checkbox"
                  .checked=${this.type === 'bar'}
                  @change=${(e: Event) =>
                    this.#selectType((e.target as HTMLInputElement).checked ? 'bar' : 'column')}
                />
                <span>${this.#t('chart.swapAxes')}</span>
              </label>`
            : nothing
        }
        ${this.#renderCalculatedFields()}
      </div></div>
    </div>`;
  }

  /** The "Calculated fields" block inside the Data popover: existing fields + an add form + legend. */
  #renderCalculatedFields() {
    const fields = this.definition.calculatedFields ?? [];
    const columns = this.#calcColumns();
    const formulaValid = this.calcFormula === '' || isValidChartFormula(this.calcFormula);
    const canAdd = this.calcName.trim() !== '' && isValidChartFormula(this.calcFormula);
    return html`<div part="calc-group">
      <span part="format-heading">${this.#t('chart.calcFields')}</span>
      ${fields.map(
        (field, i) => html`<div part="calc-item">
          <span part="calc-item-name">${field.name}</span>
          <code part="calc-item-formula">${field.formula}</code>
          <label part="data-axis" title=${this.#t('chart.secondaryAxis')}>
            <input
              type="checkbox"
              .checked=${(this.definition.secondaryMeasures ?? []).includes(field.name)}
              @change=${() => this.#toggleSecondary(field.name)}
            />
            <span>${this.#t('chart.secondaryAxisShort')}</span>
          </label>
          <button
            part="calc-remove"
            type="button"
            aria-label=${this.#t('chart.calcRemove')}
            @click=${() => this.#removeCalculatedField(i)}
          >
            ✕
          </button>
        </div>`
      )}
      <input
        part="calc-name"
        type="text"
        placeholder=${this.#t('chart.calcName')}
        aria-label=${this.#t('chart.calcName')}
        .value=${this.calcName}
        @input=${(e: Event) => {
          this.calcName = (e.target as HTMLInputElement).value;
        }}
      />
      <input
        part="calc-formula"
        type="text"
        placeholder=${this.#t('chart.calcFormula')}
        aria-label=${this.#t('chart.calcFormula')}
        aria-invalid=${formulaValid ? 'false' : 'true'}
        .value=${this.calcFormula}
        @input=${(e: Event) => {
          this.calcFormula = (e.target as HTMLInputElement).value;
        }}
      />
      ${
        columns.length > 0
          ? html`<div part="calc-legend">
              ${columns.map(
                (c) => html`<button
                  part="calc-chip"
                  type="button"
                  title=${c.label}
                  @click=${() => this.#insertCalcRef(`${c.letter}1`)}
                >
                  ${c.letter}1=${c.label}
                </button>`
              )}
            </div>`
          : nothing
      }
      <button part="calc-add" type="button" ?disabled=${!canAdd} @click=${() => this.#addCalculatedField()}>
        ${this.#t('chart.calcAdd')}
      </button>
    </div>`;
  }

  protected override render() {
    const empty = !this.hasModel;
    // Swatches are only read while the Format popover is open (opening it re-renders).
    const colors = this.formatOpen ? this.#seriesColors() : [];
    const trendable = ApexGridChart.#TRENDABLE.has(
      this.type === 'auto' ? (this.#autoType ?? 'auto') : this.type
    );
    // Empty: only the Data popover stays, as the mapping itself may be what emptied the chart.
    const dataMenu = this.#renderDataMenu();
    const dialog = this.mode === 'dialog';
    return html`${this.#renderStyle()}
      <div
        part="panel"
        role=${dialog ? 'dialog' : nothing}
        tabindex=${dialog ? '-1' : nothing}
        aria-label=${dialog ? this.#effectiveHeading() : nothing}
        aria-description=${
          dialog
            ? this.#t('panel.shortcutHint', 'Press F6 to move between the grid and this panel')
            : nothing
        }
        @keydown=${this.#onKeydown}
      >
        ${
          dialog
            ? html`<div
                part="header"
                @pointerdown=${this.#geometry.onHeaderPointerDown}
                @pointermove=${this.#geometry.onHeaderPointerMove}
                @pointerup=${this.#geometry.onHeaderPointerUp}
                @pointercancel=${this.#geometry.onHeaderPointerUp}
                @lostpointercapture=${this.#geometry.onHeaderPointerUp}
              >
                ${this.#geometry.renderMoveHandle()}
                ${
                  this.headingEditing
                    ? html`<input
                        part="heading-input"
                        .value=${this.#effectiveHeading()}
                        @keydown=${this.#onHeadingKeydown}
                        @blur=${this.#commitHeading}
                        @pointerdown=${(e: Event) => e.stopPropagation()}
                      />`
                    : html`<span
                        part="heading"
                        role="button"
                        tabindex="0"
                        title=${this.#t('chart.renameHint')}
                        @dblclick=${this.#startRenameHeading}
                        @keydown=${this.#onHeadingTitleKeydown}
                        >${this.#effectiveHeading()}</span
                      >`
                }
                ${
                  this.grid
                    ? html`<button
                        part="back-to-grid"
                        type="button"
                        @click=${() => focusGrid(this.grid)}
                      >
                        ${this.#t('panel.backToGrid', 'Back to grid')}
                      </button>`
                    : nothing
                }
                <button
                  part="close"
                  type="button"
                  aria-label=${this.#t('chart.close')}
                  @click=${() => this.close()}
                >
                  ✕
                </button>
              </div>`
            : nothing
        }
        <div part="toolbar" ?hidden=${empty && dataMenu === nothing} ?data-empty=${empty}>
          ${TYPE_GROUPS.map(
            (group, i) =>
              html`${i > 0 ? html`<span part="type-divider" aria-hidden="true"></span>` : nothing}${group.map(
                (type) => this.#renderTypeButton(type)
              )}`
          )}
          <span part="type-divider" aria-hidden="true"></span>
          <button
            part="suggest-button"
            type="button"
            aria-pressed=${this.type === 'auto' ? 'true' : 'false'}
            title=${this.#t('chart.suggestedHint')}
            @click=${() => this.#selectType('auto')}
          >
            ${this.#typeIcon('auto')}<span>${this.#t('chart.suggested')}</span>
          </button>
          ${dataMenu}
          <div part="export" @focusout=${this.#onExportBlur}>
            <button
              part="export-button"
              type="button"
              aria-haspopup="menu"
              aria-expanded=${this.exportOpen ? 'true' : 'false'}
              @click=${this.#toggleExportMenu}
            >
              ${this.#t('chart.export')} ▾
            </button>
            <div popover="manual" data-apex-overlay style=${OVERLAY_LAYER_STYLE}><div
              part="export-menu"
              role="menu"
              ?hidden=${!this.exportOpen}
              @focusin=${this.#revealInPopover}
            >
              <button
                part="export-item"
                type="button"
                role="menuitem"
                @click=${() => this.#runExport(() => this.exportImage('png'))}
              >
                ${this.#t('chart.exportPng')}
              </button>
              <button
                part="export-item"
                type="button"
                role="menuitem"
                @click=${() => this.#runExport(() => this.exportImage('svg'))}
              >
                ${this.#t('chart.exportSvg')}
              </button>
              <button
                part="export-item"
                type="button"
                role="menuitem"
                @click=${() => this.#runExport(() => this.copyImage())}
              >
                ${this.#t('chart.copyImage')}
              </button>
            </div></div>
          </div>
          <div part="format">
            <button
              part="format-button"
              type="button"
              aria-expanded=${this.formatOpen ? 'true' : 'false'}
              @click=${this.#toggleFormatMenu}
            >
              ${this.#t('chart.format')} ▾
            </button>
            <div popover="manual" data-apex-overlay style=${OVERLAY_LAYER_STYLE}><div
              part="format-menu"
              role="group"
              aria-label=${this.#t('chart.format')}
              ?hidden=${!this.formatOpen}
              @focusin=${this.#revealInPopover}
            >
              ${
                this.seriesNames.length > 0
                  ? html`<div part="format-group">
                      <span part="format-heading">${this.#t('chart.seriesColors')}</span>
                      ${this.seriesNames.map(
                        (name, i) => html`<label part="format-swatch">
                          <input
                            type="color"
                            .value=${toHex(colors[i])}
                            @input=${(e: Event) =>
                              this.#setSeriesColor(i, (e.target as HTMLInputElement).value)}
                          />
                          <span>${name}</span>
                        </label>`
                      )}
                    </div>`
                  : nothing
              }
              <label part="format-row">
                <input
                  type="checkbox"
                  .checked=${this.format.legend ?? true}
                  @change=${(e: Event) =>
                    this.#patchFormat({ legend: (e.target as HTMLInputElement).checked })}
                />
                <span>${this.#t('chart.legend')}</span>
              </label>
              <label part="format-row">
                <input
                  type="checkbox"
                  .checked=${this.format.dataLabels ?? false}
                  ?disabled=${this.dense}
                  @change=${(e: Event) =>
                    this.#patchFormat({ dataLabels: (e.target as HTMLInputElement).checked })}
                />
                <span>${this.#t('chart.dataLabels')}</span>
              </label>
              <label part="format-row">
                <input
                  type="checkbox"
                  .checked=${this.format.gridlines ?? true}
                  @change=${(e: Event) =>
                    this.#patchFormat({ gridlines: (e.target as HTMLInputElement).checked })}
                />
                <span>${this.#t('chart.gridlines')}</span>
              </label>
              <label part="format-row">
                <span>${this.#t('chart.numberFormat')}</span>
                <select
                  @change=${(e: Event) =>
                    this.#patchFormat({
                      numberFormat: (e.target as HTMLSelectElement)
                        .value as ChartFormat['numberFormat'],
                    })}
                >
                  ${(['none', 'currency', 'percent', 'thousands'] as const).map(
                    (value) => html`<option
                      value=${value}
                      .selected=${(this.format.numberFormat ?? 'none') === value}
                    >
                      ${this.#t(`chart.format.${value}` as GridLocaleKey)}
                    </option>`
                  )}
                </select>
              </label>
              <label part="format-row" ?hidden=${!trendable}>
                <input
                  type="checkbox"
                  .checked=${this.format.trendline ?? false}
                  @change=${(e: Event) =>
                    this.#patchFormat({ trendline: (e.target as HTMLInputElement).checked })}
                />
                <span>${this.#t('chart.trendline')}</span>
              </label>
              <label part="format-row">
                <span>${this.#t('chart.referenceLine')}</span>
                <input
                  part="format-number"
                  type="number"
                  .value=${this.format.referenceLine == null ? '' : String(this.format.referenceLine)}
                  @change=${this.#commitReferenceLine}
                  @blur=${this.#commitReferenceLine}
                />
              </label>
              <div part="format-row">
                <span>${this.#t('chart.referenceBand')}</span>
                <span part="format-band">
                  <input
                    part="format-number"
                    type="number"
                    aria-label=${this.#t('chart.bandFrom')}
                    placeholder=${this.#t('chart.bandFrom')}
                    .value=${this.format.referenceBand ? String(this.format.referenceBand.from) : ''}
                    @change=${(e: Event) => this.#commitBand('from', e)}
                    @blur=${(e: Event) => this.#commitBand('from', e)}
                  />
                  <input
                    part="format-number"
                    type="number"
                    aria-label=${this.#t('chart.bandTo')}
                    placeholder=${this.#t('chart.bandTo')}
                    .value=${this.format.referenceBand ? String(this.format.referenceBand.to) : ''}
                    @change=${(e: Event) => this.#commitBand('to', e)}
                    @blur=${(e: Event) => this.#commitBand('to', e)}
                  />
                </span>
              </div>
              <label part="format-row" ?hidden=${!trendable}>
                <span>${this.#t('chart.forecast')}</span>
                <input
                  part="format-number"
                  type="number"
                  min="0"
                  step="1"
                  .value=${this.format.forecast ? String(this.format.forecast) : ''}
                  @change=${this.#commitForecast}
                  @blur=${this.#commitForecast}
                />
              </label>
              <label part="format-row" ?hidden=${!trendable}>
                <input
                  type="checkbox"
                  .checked=${this.format.forecastBand ?? false}
                  @change=${(e: Event) =>
                    this.#patchFormat({ forecastBand: (e.target as HTMLInputElement).checked })}
                />
                <span>${this.#t('chart.forecastBand')}</span>
              </label>
              <label part="format-row">
                <span>${this.#t('chart.axisTitleX')}</span>
                <input
                  part="format-text"
                  type="text"
                  .value=${this.format.axisTitles?.x ?? ''}
                  @change=${(e: Event) => this.#patchAxisTitle('x', (e.target as HTMLInputElement).value)}
                />
              </label>
              <label part="format-row">
                <span>${this.#t('chart.axisTitleY')}</span>
                <input
                  part="format-text"
                  type="text"
                  .value=${this.format.axisTitles?.y ?? ''}
                  @change=${(e: Event) => this.#patchAxisTitle('y', (e.target as HTMLInputElement).value)}
                />
              </label>
            </div></div>
          </div>
        </div>
        <div part="notice" role="status">${this.#renderTruncation()}</div>
        <div part="placeholder" ?hidden=${!empty}>
          <svg part="empty-icon" width="40" height="40" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M1.5 1.5 V14.5 H14.5" />
            <rect x="3.5" y="9" width="2.2" height="4" fill="currentColor" stroke="none" />
            <rect x="7" y="6" width="2.2" height="7" fill="currentColor" stroke="none" />
            <rect x="10.5" y="3.5" width="2.2" height="9.5" fill="currentColor" stroke="none" />
          </svg>
          <div part="empty-title">${this.#t('chart.emptyTitle')}</div>
          <ul part="empty-paths">
            <li>${this.#t('chart.emptyRange')}</li>
            <li>${this.#t('chart.emptyView')}</li>
          </ul>
        </div>
        <div part="canvas" ?hidden=${empty}></div>
        ${dialog ? this.#geometry.renderResizeHandle() : nothing}
      </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    [CHART_TAG]: ApexGridChart;
  }
}
