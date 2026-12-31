import { expect, nextFrame } from '@open-wc/testing';
import { resetMouse, sendKeys, setViewport } from '@web/test-runner-commands';
import type { ColumnConfiguration } from 'apex-grid';
import type { ChartModel } from '../src/features/chart.js';
import { type ChartRangeHost, ChartRangeManager } from '../src/features/chart-range.js';
import { ApexGridAI, ApexGridChart, ApexGridEnterprise, enterpriseModules } from '../src/index.js';
import { inTopLayer, layerOf, removeLayers } from './overlay-layer.js';
import { settle } from './settle.js';

// The Create chart button is placed once and left alone while only the grid's body scrolls or its
// range moves, and hit-tested again when something on the page may have covered it, for a new
// selection, for a change in the grid after a pause and once a burst of them stops. The charted
// range's outline hides when none of the body is in view. Page CSS for the page's own popovers
// neither moves nor restyles the grid's popovers, nor dims the page under them. A chart's open
// popovers close when focus moves into another floating panel, which they would paint over.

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

const DATA: Row[] = Array.from({ length: 60 }, (_, i) => ({
  name: `R${i}`,
  region: i % 2 ? 'North' : 'South',
  q1: i * 10,
  q2: i * 3,
}));

type Grid = ApexGridEnterprise<Row>;

// No render animation: a late frame after teardown would throw inside ApexCharts.
(window as unknown as { Apex?: unknown }).Apex = { chart: { animations: { enabled: false } } };

const made: Element[] = [];

function add<E extends Element>(el: E): E {
  document.body.appendChild(el);
  made.push(el);
  return el;
}

async function mount(parent?: Node, height = '400px'): Promise<Grid> {
  const grid = document.createElement('apex-grid-enterprise') as Grid;
  grid.style.height = height;
  grid.columns = columns;
  grid.data = DATA.map((row) => ({ ...row }));
  if (parent) parent.appendChild(grid);
  else add(grid);
  await settle(grid);
  return grid;
}

async function frames(count = 3) {
  for (let i = 0; i < count; i += 1) await nextFrame();
}

/**
 * Longer than the pause after which a change in the grid tests the Create chart button's cover
 * again (COVER_QUIET in grid-enterprise.ts), with room for a late timer.
 */
const COVER_QUIET_MS = 300;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function cellElement(grid: Grid, rowIndex: number, key: keyof Row): HTMLElement {
  const row = grid.rows.find((r) => r.index === rowIndex)!;
  return row.cells.find((c) => String(c.column.key) === key) as unknown as HTMLElement;
}

function affordance(): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.style.position === 'fixed' && b.style.zIndex === '10900'
  );
}

function shown(el: HTMLElement | null | undefined): boolean {
  return !!el && el.isConnected && el.style.display !== 'none';
}

/** Count the document's hit tests while `run` goes. */
async function countHitTests(run: () => Promise<void>): Promise<number> {
  const original = Document.prototype.elementsFromPoint;
  let calls = 0;
  Document.prototype.elementsFromPoint = function (this: Document, x: number, y: number) {
    calls += 1;
    return original.call(this, x, y);
  };
  try {
    await run();
  } finally {
    Document.prototype.elementsFromPoint = original;
  }
  return calls;
}

/** A fixed bar of the page over `el`. */
function barOver(el: Element): HTMLElement {
  const r = el.getBoundingClientRect();
  const bar = add(document.createElement('div'));
  Object.assign(bar.style, {
    position: 'fixed',
    left: '0',
    right: '0',
    top: `${Math.round(r.top) - 4}px`,
    height: `${Math.round(r.height) + 8}px`,
    zIndex: '5',
    background: '#123',
  });
  return bar;
}

const part = (panel: ApexGridChart, name: string) =>
  panel.querySelector<HTMLElement>(`[part="${name}"]`)!;

async function openFormat(panel: ApexGridChart): Promise<HTMLElement> {
  part(panel, 'format-button').click();
  await panel.updateComplete;
  await frames(2);
  const menu = part(panel, 'format-menu');
  expect(inTopLayer(menu), 'Format is open').to.equal(true);
  return menu;
}

function runAction(grid: Grid, id: string) {
  grid.toolbarActions.find((action) => action.id === id)!.run();
}

/** The chart dialogs on the page, oldest first. */
function charts(): ApexGridChart[] {
  return [...document.querySelectorAll<ApexGridChart>('apex-grid-chart')];
}

async function createChart(grid: Grid): Promise<ApexGridChart> {
  const before = charts().length;
  runAction(grid, 'create-chart');
  const chart = charts()[before];
  await chart.updateComplete;
  await frames(2);
  return chart;
}

describe('enterprise overlays, round 3', () => {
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
    const leftovers =
      '.apex-grid-context-menu, apex-grid-chart, apex-grid-ai, [part^="chart-range"]';
    for (const el of document.querySelectorAll(leftovers)) el.remove();
    removeLayers();
    affordance()?.remove();
    window.scrollTo(0, 0);
    await setViewport({ width: 800, height: 600 });
  });

  describe('the Create chart button, placed once', () => {
    it('is not hit-tested or rewritten while only the range moves or the body scrolls', async () => {
      const grid = await mount();
      grid.selectRange({ row: 1, column: 'q1' });
      await frames();
      const button = affordance()!;
      expect(shown(button)).to.equal(true);
      const at = button.getBoundingClientRect();
      const changes: MutationRecord[] = [];
      const watch = new MutationObserver((records) => changes.push(...records));
      watch.observe(button, {
        attributes: true,
        childList: true,
        characterData: true,
        subtree: true,
      });
      const calls = await countHitTests(async () => {
        // A held arrow key: a one-cell numeric range moves every frame.
        for (let row = 2; row <= 6; row += 1) {
          grid.selectRange({ row, column: 'q1' });
          await nextFrame();
        }
        // A wheel scroll of the body.
        for (const top of [80, 160, 240]) {
          grid.scrollTop = top;
          await nextFrame();
        }
        await frames(2);
      });
      changes.push(...watch.takeRecords());
      watch.disconnect();
      expect(grid.scrollTop, 'the body scrolled').to.be.greaterThan(0);
      expect(calls, 'no hit test').to.equal(0);
      expect(changes, 'no write to the button').to.eql([]);
      expect(shown(button)).to.equal(true);
      expect(button.getBoundingClientRect().top).to.equal(at.top);
    });

    it('is hit-tested again after the page changes around it, where its box did not move', async () => {
      const wrap = add(document.createElement('div'));
      const grid = await mount(wrap);
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      const button = affordance()!;
      expect(shown(button)).to.equal(true);
      // A bar the page puts over it, then a class change on an ancestor (no scroll or resize).
      const bar = barOver(button);
      wrap.className = 'with-bar';
      await frames();
      expect(shown(button), 'the bar keeps its clicks').to.equal(false);
      // The range moving leaves it hidden under the bar.
      grid.selectRange({ row: 2, column: 'q1' }, { row: 4, column: 'q2' });
      await frames();
      expect(shown(button), 'still under the bar').to.equal(false);
      bar.remove();
      window.dispatchEvent(new Event('resize'));
      await frames();
      expect(shown(button), 'back once the bar is gone').to.equal(true);
    });

    it('follows a locale change on its label and its hint', async () => {
      const grid = await mount();
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      const button = affordance()!;
      expect(button.textContent).to.contain('Create chart');
      grid.localeText = {
        'toolbar.createChart': 'Crear gráfico',
        'chart.selectionHint': 'Graficar la selección (Alt+F1)',
      };
      await settle(grid);
      grid.dispatchEvent(new Event('scroll'));
      await frames();
      expect(button.textContent).to.contain('Crear gráfico');
      expect(button.title).to.equal('Graficar la selección (Alt+F1)');
      expect(button.getAttribute('aria-label')).to.equal('Graficar la selección (Alt+F1)');
      expect(shown(button)).to.equal(true);
    });

    it('follows a locale change to its hint alone', async () => {
      const grid = await mount();
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      const button = affordance()!;
      grid.localeText = { 'chart.selectionHint': 'Custom hint (Alt+F1)' };
      await settle(grid);
      grid.selectRange({ row: 2, column: 'q1' }, { row: 4, column: 'q2' });
      await frames();
      expect(button.textContent).to.contain('Create chart');
      expect(button.title).to.equal('Custom hint (Alt+F1)');
      expect(button.getAttribute('aria-label')).to.equal('Custom hint (Alt+F1)');
    });

    it('is tested afresh for a new selection after a bar over it went away with no event', async () => {
      const grid = await mount();
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      const button = affordance()!;
      expect(shown(button)).to.equal(true);
      // A cookie banner over it, noticed on a page scroll.
      const bar = barOver(button);
      window.dispatchEvent(new Event('scroll'));
      await frames();
      expect(shown(button), 'under the banner').to.equal(false);
      // The banner is dismissed: no scroll, no resize, nothing the grid hears.
      bar.remove();
      await frames();
      // A text cell (nothing to chart), then a new numeric range straight after.
      grid.selectRange({ row: 2, column: 'name' });
      await frames();
      expect(shown(button), 'nothing to chart').to.equal(false);
      grid.selectRange({ row: 2, column: 'q1' }, { row: 5, column: 'q2' });
      await frames();
      expect(shown(button), 'back for the new range').to.equal(true);
    });

    it('is tested again for a change in the grid after a pause', async () => {
      const grid = await mount();
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      const button = affordance()!;
      // A toast appears over it with no event the grid hears.
      const toast = barOver(button);
      await pause(COVER_QUIET_MS);
      grid.selectRange({ row: 2, column: 'q1' }, { row: 4, column: 'q2' });
      await frames();
      expect(shown(button), 'the toast keeps its clicks').to.equal(false);
      // It goes away, again with no event; the body scrolls a little later.
      toast.remove();
      await pause(COVER_QUIET_MS);
      grid.scrollTop = 40;
      await frames();
      expect(grid.scrollTop).to.be.greaterThan(0);
      expect(shown(button), 'back once the toast is gone').to.equal(true);
    });

    it('is tested again once a burst of changes in the grid stops', async () => {
      const grid = await mount();
      grid.selectRange({ row: 1, column: 'q1' }, { row: 1, column: 'q2' });
      await frames();
      const button = affordance()!;
      expect(shown(button)).to.equal(true);
      let toast: HTMLElement | null = null;
      const calls = await countHitTests(async () => {
        // A held arrow key, with a toast showing up over the button part way through.
        for (let row = 2; row <= 12; row += 1) {
          grid.selectRange({ row, column: 'q1' }, { row, column: 'q2' });
          if (row === 5) toast = barOver(button);
          await nextFrame();
        }
        await pause(COVER_QUIET_MS);
        await frames();
      });
      expect(toast).to.not.equal(null);
      expect(shown(button), 'hidden once the burst stopped').to.equal(false);
      // One test where the burst stopped (a covered corner ends it early), at most one more where
      // it started: not one a frame, which would be at least 20 here.
      expect(calls).to.be.within(1, 8);
    });
  });

  describe('the charted-range outline with no body in view', () => {
    function host(viewportRect?: () => null): ChartRangeHost {
      const gridElement = add(document.createElement('div'));
      Object.assign(gridElement.style, {
        position: 'fixed',
        top: '0',
        left: '0',
        width: '400px',
        height: '300px',
      });
      return {
        gridElement,
        localize: (_k, _p, fallback) => fallback ?? 'label',
        boundsClientRect: () => new DOMRectReadOnly(20, 20, 120, 60),
        cellAtPoint: () => null,
        modelForBounds: () => ({ categories: [], series: [] }),
        ...(viewportRect ? { viewportRect } : {}),
      };
    }

    const chart = () => ({ staticModel: null as ChartModel | null }) as unknown as ApexGridChart;

    it('hides when the host says none of the body is in view, though the grid shows', () => {
      const manager = new ChartRangeManager(host(() => null));
      manager.link(chart(), { top: 0, bottom: 1, left: 0, right: 1 });
      const outline = document.querySelector<HTMLElement>('[part="chart-range-outline"]')!;
      const handle = document.querySelector<HTMLElement>('[part="chart-range-handle"]')!;
      expect(outline.style.display).to.equal('none');
      expect(handle.style.display).to.equal('none');
      manager.destroy();
    });

    it('clips to the visible grid when the host does not measure its body', () => {
      const manager = new ChartRangeManager(host());
      manager.link(chart(), { top: 0, bottom: 1, left: 0, right: 1 });
      const outline = document.querySelector<HTMLElement>('[part="chart-range-outline"]')!;
      expect(outline.style.display).to.equal('block');
      manager.destroy();
    });
  });

  describe("page CSS for the page's own popovers", () => {
    function pageCss(): void {
      const style = add(document.createElement('style'));
      style.textContent = `
        [popover]:popover-open {
          padding: 24px; border: 4px solid red; inset: 0; margin: auto; overflow: hidden;
        }
        [popover]::backdrop { background: rgba(0, 0, 0, 0.5); }`;
    }

    it('neither moves nor restyles the context menu, nor dims the page under it', async () => {
      await setViewport({ width: 1280, height: 900 });
      pageCss();
      const grid = await mount();
      const cell = cellElement(grid, 1, 'name');
      const r = cell.getBoundingClientRect();
      const [x, y] = [Math.round(r.left + 4), Math.round(r.top + 4)];
      cell.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          composed: true,
          cancelable: true,
          clientX: x,
          clientY: y,
        })
      );
      const menu = document.querySelector<HTMLElement>('.apex-grid-context-menu')!;
      expect(inTopLayer(menu), 'in the top layer').to.equal(true);
      const style = getComputedStyle(menu);
      expect(style.paddingTop).to.equal('4px');
      expect(style.borderTopWidth).to.equal('1px');
      expect(style.borderTopColor).to.not.equal('rgb(255, 0, 0)');
      const box = menu.getBoundingClientRect();
      expect([Math.round(box.left), Math.round(box.top)], 'at the pointer').to.eql([x, y]);
      expect(menu.scrollHeight, 'nothing clipped').to.be.at.most(menu.clientHeight);
      expect(getComputedStyle(layerOf(menu)!, '::backdrop').display).to.equal('none');
    });

    function openMenuAt(cell: HTMLElement): { menu: HTMLElement; x: number; y: number } {
      const r = cell.getBoundingClientRect();
      const [x, y] = [Math.round(r.left + 4), Math.round(r.top + 4)];
      cell.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          composed: true,
          cancelable: true,
          clientX: x,
          clientY: y,
        })
      );
      return { menu: document.querySelector<HTMLElement>('.apex-grid-context-menu')!, x, y };
    }

    it("keeps the context menu at the pointer under a page's centring transform", async () => {
      await setViewport({ width: 1280, height: 900 });
      const style = add(document.createElement('style'));
      style.textContent = `
        [popover] { top: 50%; left: 50%; transform: translate(-50%, -50%); }
        [popover]:popover-open { translate: 0 40px; rotate: 2deg; scale: 1.1; }`;
      const grid = await mount();
      const { menu, x, y } = openMenuAt(cellElement(grid, 1, 'name'));
      expect(inTopLayer(menu), 'in the top layer').to.equal(true);
      const box = menu.getBoundingClientRect();
      expect([Math.round(box.left), Math.round(box.top)], 'at the pointer').to.eql([x, y]);
      const computed = getComputedStyle(menu);
      expect(computed.transform).to.equal('none');
      expect(computed.translate).to.equal('none');
    });

    it("lets an app's own CSS cap a long context menu and scroll it", async () => {
      const style = add(document.createElement('style'));
      style.textContent = '.apex-grid-context-menu { max-height: 80px; overflow: auto; }';
      const grid = await mount();
      const { menu } = openMenuAt(cellElement(grid, 1, 'name'));
      expect(getComputedStyle(menu).overflowY).to.equal('auto');
      expect(menu.scrollHeight, 'its items scroll').to.be.greaterThan(menu.clientHeight);
    });

    it('keeps the chart Format popover its own size and on its toggle under page sizes and transforms', async () => {
      await setViewport({ width: 1280, height: 900 });
      const style = add(document.createElement('style'));
      style.textContent = `
        [popover] { top: 50%; left: 50%; transform: translate(-50%, -50%); }
        [popover]:popover-open {
          width: 480px; height: 200px; min-width: 400px; box-sizing: content-box; translate: 0 40px;
        }`;
      const grid = await mount();
      const chart = await createChart(grid);
      const format = await openFormat(chart);
      const m = format.getBoundingClientRect();
      expect(m.width, 'no wider than its cap').to.be.at.most(320);
      const computed = getComputedStyle(format);
      expect(computed.transform).to.equal('none');
      expect(computed.translate).to.equal('none');
      expect(computed.height).to.not.equal('200px');
      const t = part(chart, 'format-button').getBoundingClientRect();
      const gap = Math.min(Math.abs(m.top - t.bottom), Math.abs(t.top - m.bottom));
      expect(Math.round(gap), 'next to its toggle').to.equal(4);
    });

    it('keeps the chart Format popover on its toggle, unstyled by it and with no backdrop', async () => {
      await setViewport({ width: 1280, height: 900 });
      pageCss();
      const grid = await mount();
      const chart = await createChart(grid);
      const format = await openFormat(chart);
      const style = getComputedStyle(format);
      expect(style.paddingTop).to.equal('10px');
      expect(style.borderTopWidth).to.equal('1px');
      expect(style.marginTop).to.equal('0px');
      expect(style.overflowY).to.equal('auto');
      const m = format.getBoundingClientRect();
      const t = part(chart, 'format-button').getBoundingClientRect();
      // Below its toggle, or above it when only that side has room: 4px off either way.
      const gap = Math.min(Math.abs(m.top - t.bottom), Math.abs(t.top - m.bottom));
      expect(Math.round(gap), 'next to its toggle').to.equal(4);
      expect(getComputedStyle(layerOf(format)!, '::backdrop').display).to.equal('none');
    });

    it('dims nothing under the chart and Ask AI panels in the top layer of a modal dialog', async () => {
      pageCss();
      const dialog = add(document.createElement('dialog'));
      dialog.style.width = '700px';
      dialog.showModal();
      const grid = await mount(dialog, '300px');
      const chart = await createChart(grid);
      runAction(grid, 'ask-ai');
      const ai = document.querySelector<ApexGridAI>('apex-grid-ai')!;
      await ai.updateComplete;
      for (const panel of [chart, ai]) {
        expect(inTopLayer(panel), `${panel.localName} in the top layer`).to.equal(true);
        expect(getComputedStyle(layerOf(panel)!, '::backdrop').display, panel.localName).to.equal(
          'none'
        );
      }
      dialog.close();
      await frames();
    });

    it("keeps a page's popover transform off the chart panel's host in a modal dialog", async () => {
      const style = add(document.createElement('style'));
      style.textContent = '[popover] { transform: translate(-50%, -50%); translate: 0 40px; }';
      const dialog = add(document.createElement('dialog'));
      dialog.style.width = '700px';
      dialog.showModal();
      const grid = await mount(dialog, '300px');
      const chart = await createChart(grid);
      expect(inTopLayer(chart), 'in the top layer').to.equal(true);
      // A transformed host or layer would hold the fixed panel inside it and carry it off its place.
      for (const el of [chart, layerOf(chart)!]) {
        const computed = getComputedStyle(el);
        expect(computed.transform).to.equal('none');
        expect(computed.translate).to.equal('none');
      }
      dialog.close();
      await frames();
    });
  });

  describe('chart popovers and a newer floating panel', () => {
    it('closes Format when a chart opened from the keyboard takes focus', async () => {
      await setViewport({ width: 1280, height: 900 });
      const grid = await mount();
      const first = await createChart(grid);
      const format = await openFormat(first);
      formatCheckboxIn(format).focus();
      // Back to the grid with F6: the popover stays open.
      await sendKeys({ press: 'F6' });
      await first.updateComplete;
      expect(first.matches(':focus-within'), 'focus left the panel').to.equal(false);
      expect(inTopLayer(format), 'open while the grid has focus').to.equal(true);
      // Alt+F1 on a range: a second chart opens and takes focus.
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      grid.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'F1',
          altKey: true,
          bubbles: true,
          composed: true,
          cancelable: true,
        })
      );
      const second = charts()[1];
      await second.updateComplete;
      await frames(2);
      expect(second.contains(document.activeElement), 'the new chart has focus').to.equal(true);
      await first.updateComplete;
      expect(inTopLayer(format), 'Format closed').to.equal(false);
      expect(part(first, 'format-button').getAttribute('aria-expanded')).to.equal('false');
    });

    it('closes Data when the Ask AI panel takes focus, and keeps it for focus inside', async () => {
      await setViewport({ width: 1280, height: 900 });
      const grid = await mount();
      // A live chart: a snapshot (what Create chart opens) has no Data popover.
      const chart = document.createElement('apex-grid-chart') as ApexGridChart;
      Object.assign(chart, { grid, mode: 'dialog' });
      const created = new Promise((resolve) =>
        chart.addEventListener('apex-chart-created', resolve, { once: true })
      );
      add(chart);
      chart.show();
      await created;
      await chart.updateComplete;
      part(chart, 'data-button').click();
      await chart.updateComplete;
      await frames(2);
      const data = part(chart, 'data-menu');
      expect(inTopLayer(data), 'Data is open').to.equal(true);
      data.querySelector<HTMLElement>('select, input')!.focus();
      part(chart, 'close').focus();
      await chart.updateComplete;
      expect(inTopLayer(data), 'focus elsewhere in the chart').to.equal(true);
      runAction(grid, 'ask-ai');
      const ai = document.querySelector<ApexGridAI>('apex-grid-ai')!;
      await ai.updateComplete;
      await frames(2);
      expect(ai.matches(':focus-within'), 'Ask AI has focus').to.equal(true);
      await chart.updateComplete;
      expect(inTopLayer(data), 'Data closed').to.equal(false);
    });
  });
});

/** A focusable control inside the Format popover. */
function formatCheckboxIn(menu: HTMLElement): HTMLElement {
  return menu.querySelector<HTMLElement>('input, select, button')!;
}
