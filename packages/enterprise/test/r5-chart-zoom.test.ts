import { expect, nextFrame } from '@open-wc/testing';
import { resetMouse, setViewport } from '@web/test-runner-commands';
import type { ColumnConfiguration } from 'apex-grid';
import { viewportSize } from 'apex-grid/internal';
import { cssZoom } from '../src/features/overlay-host.js';
import { ApexGridAI, ApexGridChart, ApexGridEnterprise, enterpriseModules } from '../src/index.js';
import { inTopLayer, mountedIn } from './overlay-layer.js';
import { settle } from './settle.js';

// Under a page's CSS zoom (html { zoom: 1.5 }) or a zoomed modal dialog, the chart's Format, Data
// and Export popovers open next to their toggle, on screen, and take their clicks, and a context
// submenu opens beside its menu. Rects are in viewport pixels while an overlay's offsets are in its
// own CSS pixels, which the zoom scales: the placement measures in the one and writes in the other.

interface Row {
  name: string;
  region: string;
  q1: number;
  q2: number;
}

const columns: ColumnConfiguration<Row>[] = [
  { key: 'name', type: 'string', headerText: 'Name' },
  { key: 'region', type: 'string', headerText: 'Region' },
  { key: 'q1', type: 'number', headerText: 'Q1' },
  { key: 'q2', type: 'number', headerText: 'Q2' },
];

const DATA: Row[] = Array.from({ length: 40 }, (_, i) => ({
  name: `R${i}`,
  region: i % 2 ? 'North' : 'South',
  q1: i * 10,
  q2: i * 3,
}));

type Grid = ApexGridEnterprise<Row>;

// No render animation: a late frame after teardown would throw inside ApexCharts.
(window as unknown as { Apex?: unknown }).Apex = { chart: { animations: { enabled: false } } };

const made: Element[] = [];

function add<E extends Element>(el: E, parent: Node = document.body): E {
  parent.appendChild(el);
  if (parent === document.body) made.push(el);
  return el;
}

async function mount(parent: Node = document.body, width = '600px'): Promise<Grid> {
  const grid = document.createElement('apex-grid-enterprise') as Grid;
  grid.style.height = '300px';
  grid.style.width = width;
  grid.columns = columns;
  grid.data = DATA.map((row) => ({ ...row }));
  add(grid, parent);
  await settle(grid);
  return grid;
}

async function frames(count = 3) {
  for (let i = 0; i < count; i += 1) await nextFrame();
}

/** Zoom the whole page, as `html { zoom: 1.5 }` does, in the direction `dir`. */
function zoomPage(zoom: number, dir: 'ltr' | 'rtl' = 'ltr'): void {
  document.documentElement.style.zoom = String(zoom);
  document.documentElement.dir = dir;
}

/** A live chart panel (a snapshot has no Data popover) in dialog mode, drawn, in `parent`. */
async function livePanel(grid: Grid, parent: Node = document.body): Promise<ApexGridChart> {
  const chart = document.createElement('apex-grid-chart') as ApexGridChart;
  Object.assign(chart, { grid, mode: 'dialog' });
  const created = new Promise((resolve) =>
    chart.addEventListener('apex-chart-created', resolve, { once: true })
  );
  add(chart, parent);
  chart.show();
  await created;
  await chart.updateComplete;
  await frames(2);
  return chart;
}

const part = (panel: ApexGridChart, name: string) =>
  panel.querySelector<HTMLElement>(`[part="${name}"]`)!;

async function toggle(panel: ApexGridChart, name: string): Promise<void> {
  part(panel, `${name}-button`).click();
  await panel.updateComplete;
  await frames(2);
}

/**
 * Where an open popover sits against its toggle and the viewport: its gap to the toggle (below
 * or above it), whether it is all on screen, and the controls whose centre a click cannot reach.
 */
function placement(menu: HTMLElement, button: HTMLElement) {
  const m = menu.getBoundingClientRect();
  const t = button.getBoundingClientRect();
  // In viewport pixels, as the rects are. (The test page has no doctype, and in quirks mode the
  // root element's client size is its own, which the zoom scales down.)
  const { width: vw, height: vh } = viewportSize(document);
  const gap = Math.min(Math.abs(m.top - t.bottom), Math.abs(t.top - m.bottom));
  const overlapsToggle = Math.min(m.right, t.right) - Math.max(m.left, t.left);
  const unreachable = [...menu.querySelectorAll<HTMLElement>('input, select, button')]
    .filter((control) => control.getClientRects().length > 0)
    .filter((control) => {
      control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = control.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x >= vw || y >= vh) return true;
      const hit = document.elementFromPoint(x, y);
      return !(
        hit &&
        (hit === control || control.contains(hit) || control.closest('label')?.contains(hit))
      );
    })
    .map((control) => control.closest('label')?.textContent?.trim() || control.outerHTML);
  return {
    gap,
    onScreen: m.left >= 0 && m.top >= 0 && m.right <= vw && m.bottom <= vh,
    // The popover lines up with an edge of its toggle, so they share some columns.
    besideToggle: overlapsToggle > 0,
    unreachable,
  };
}

/** Open each popover of `panel` and check it sits next to its toggle, as `zoom` scales the gap. */
async function expectPopoversPlaced(panel: ApexGridChart, zoom: number): Promise<void> {
  for (const name of ['format', 'data', 'export']) {
    await toggle(panel, name);
    const menu = part(panel, `${name}-menu`);
    expect(inTopLayer(menu), `${name} in the top layer`).to.equal(true);
    const at = placement(menu, part(panel, `${name}-button`));
    // 4 CSS pixels, scaled as the rest of the panel is.
    expect(Math.abs(at.gap - 4 * zoom), `${name} next to its toggle (gap ${at.gap})`).to.be.below(
      1.5
    );
    expect(at.besideToggle, `${name} lined up with its toggle`).to.equal(true);
    expect(at.onScreen, `${name} on screen`).to.equal(true);
    expect(at.unreachable, `${name} controls a click cannot reach`).to.eql([]);
    await toggle(panel, name);
  }
}

const LONG = 'A rather long custom menu item label';

function withSubmenu(grid: Grid): void {
  grid.addEventListener('apex-context-menu-opening', (event) => {
    (event as CustomEvent).detail.items = [
      { id: 'long', label: LONG, run() {} },
      {
        id: 'more',
        label: 'More',
        submenu: [
          { id: 'x', label: 'Sub one', run() {} },
          { id: 'y', label: 'Sub two', run() {} },
        ],
      },
    ];
  });
}

function openContextMenu(grid: Grid, key: keyof Row): HTMLElement {
  const row = grid.rows.find((r) => r.index === 2)!;
  const cell = row.cells.find((c) => String(c.column.key) === key) as unknown as HTMLElement;
  const r = cell.getBoundingClientRect();
  cell.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      composed: true,
      cancelable: true,
      clientX: Math.round(r.left + r.width / 2),
      clientY: Math.round(r.top + r.height / 2),
    })
  );
  return document.querySelector<HTMLElement>('.apex-grid-context-menu')!;
}

describe('enterprise overlays under CSS zoom, round 5', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
    ApexGridChart.register();
    ApexGridAI.register();
  });

  afterEach(async () => {
    await resetMouse();
    for (const dialog of document.querySelectorAll('dialog')) if (dialog.open) dialog.close();
    for (const el of made.splice(0)) el.remove();
    const leftovers = '.apex-grid-context-menu, apex-grid-chart, apex-grid-ai, [data-apex-overlay]';
    for (const el of document.querySelectorAll(leftovers)) el.remove();
    document.documentElement.style.zoom = '';
    document.documentElement.dir = '';
    await setViewport({ width: 800, height: 600 });
  });

  for (const [zoom, dir] of [
    [1.5, 'ltr'],
    [1.5, 'rtl'],
    [0.8, 'ltr'],
  ] as const) {
    it(`opens the Format, Data and Export popovers at their toggle under page zoom ${zoom} (${dir})`, async () => {
      await setViewport({ width: 1280, height: 900 });
      zoomPage(zoom, dir);
      const grid = await mount();
      const panel = await livePanel(grid);
      await expectPopoversPlaced(panel, zoom);
    });
  }

  it('opens them at their toggle in a zoomed modal dialog', async () => {
    await setViewport({ width: 1280, height: 900 });
    const dialog = add(document.createElement('dialog'));
    Object.assign(dialog.style, { zoom: '1.5', width: '760px', maxWidth: 'none', padding: '0' });
    dialog.showModal();
    const grid = await mount(dialog, '700px');
    const panel = await livePanel(grid, dialog);
    expect(mountedIn(panel)).to.equal(dialog);
    await expectPopoversPlaced(panel, 1.5);
  });

  for (const dir of ['ltr', 'rtl'] as const) {
    it(`opens a context submenu beside its menu under page zoom (${dir})`, async () => {
      await setViewport({ width: 1280, height: 900 });
      zoomPage(1.5, dir);
      const grid = await mount();
      withSubmenu(grid);
      const menu = openContextMenu(grid, 'region');
      [...menu.querySelectorAll<HTMLElement>('.agcm-item')][1].click();
      await frames(1);
      const sub = document.querySelectorAll<HTMLElement>('.apex-grid-context-menu')[1];
      expect(sub, 'the submenu opened').to.exist;
      const a = menu.getBoundingClientRect();
      const b = sub.getBoundingClientRect();
      // On the inline-end side, where there is room, from the item's edge: it covers no more of
      // the menu than the menu's padding and border (5 CSS pixels, zoomed).
      const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      expect(overlap, 'beside the menu').to.be.at.most(5 * 1.5 + 1);
      if (dir === 'ltr') expect(b.left, 'after the menu').to.be.above(a.left);
      else expect(b.right, 'before the menu').to.be.below(a.right);
      expect(b.right).to.be.at.most(viewportSize(document).width);
      expect(b.left).to.be.at.least(0);
      const first = sub.querySelector<HTMLElement>('.agcm-item')!.getBoundingClientRect();
      const hit = document.elementFromPoint(first.left + 8, first.top + first.height / 2);
      expect(sub.contains(hit), 'the submenu takes the click').to.equal(true);
    });
  }

  describe('cssZoom', () => {
    it("reads an element's zoom, its own times its ancestors', and measures it without the API", () => {
      zoomPage(1.5);
      const wrap = add(document.createElement('div'));
      wrap.style.zoom = '2';
      const el = add(document.createElement('div'), wrap);
      Object.assign(el.style, { position: 'fixed', width: '100.5px', height: '10px' });
      expect(cssZoom(el)).to.equal(3);
      // An engine without currentCSSZoom: measured from its box against its offset size.
      Object.defineProperty(el, 'currentCSSZoom', { value: undefined, configurable: true });
      expect(cssZoom(el)).to.be.closeTo(3, 0.02);
      // A fractional width whose offset size is rounded is no zoom at all.
      zoomPage(1);
      wrap.style.zoom = '';
      expect(cssZoom(el)).to.equal(1);
      // No box: nothing to measure.
      el.style.display = 'none';
      expect(cssZoom(el)).to.equal(1);
    });
  });
});
