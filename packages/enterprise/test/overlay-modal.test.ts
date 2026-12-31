import { expect, nextFrame } from '@open-wc/testing';
import { resetMouse, sendKeys, sendMouse } from '@web/test-runner-commands';
import type { ColumnConfiguration } from 'apex-grid';
import { ApexGridAI, ApexGridChart, ApexGridEnterprise, enterpriseModules } from '../src/index.js';
import { inTopLayer, mountedIn, removeLayers } from './overlay-layer.js';
import { settle } from './settle.js';

// The grid's floating overlays (context menu, chart and Ask AI dialogs, the Create chart button,
// the charted-range outline) in the hosts the audit found them broken in: a grid inside a modal
// <dialog>, a grid scrolled away or hidden with its tab, and a paginated grid.

interface Row {
  name: string;
  region: string;
  q1: number;
}

const columns: ColumnConfiguration<Row>[] = [
  { key: 'name', type: 'string', headerText: 'Name', sort: true },
  { key: 'region', type: 'string', headerText: 'Region' },
  { key: 'q1', type: 'number', headerText: 'Q1' },
];

const DATA: Row[] = Array.from({ length: 40 }, (_, i) => ({
  name: `R${i}`,
  region: i % 2 ? 'North' : 'South',
  q1: i * 10,
}));

type Grid = ApexGridEnterprise<Row>;

// No render animation: a late frame after teardown would throw inside ApexCharts.
(window as unknown as { Apex?: unknown }).Apex = { chart: { animations: { enabled: false } } };

const made: Element[] = [];

/** Mount a grid into `parent` (a fresh 400px box on the body by default). */
async function mount(parent?: Node, height = '400px'): Promise<Grid> {
  const grid = document.createElement('apex-grid-enterprise') as Grid;
  grid.style.height = height;
  grid.columns = columns;
  grid.data = DATA.map((row) => ({ ...row }));
  const into = parent ?? document.body;
  into.appendChild(grid);
  if (into === document.body) made.push(grid);
  await settle(grid);
  return grid;
}

function modal(): HTMLDialogElement {
  const dialog = document.createElement('dialog');
  dialog.style.width = '700px';
  document.body.appendChild(dialog);
  made.push(dialog);
  dialog.showModal();
  return dialog;
}

async function frames(count = 3) {
  for (let i = 0; i < count; i += 1) await nextFrame();
}

function cellElement(grid: Grid, rowIndex: number, key: keyof Row): HTMLElement {
  const row = grid.rows.find((r) => r.index === rowIndex)!;
  return row.cells.find((c) => String(c.column.key) === key) as unknown as HTMLElement;
}

function rightClick(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  el.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      composed: true,
      cancelable: true,
      clientX: rect.left + 4,
      clientY: rect.top + 4,
    })
  );
}

function chartShortcut(grid: Grid): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'F1',
    altKey: true,
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  grid.dispatchEvent(event);
  return event;
}

function affordance(): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    b.title.startsWith('Chart the selection')
  );
}

function shown(el: HTMLElement | null | undefined): boolean {
  return !!el && el.style.display !== 'none' && el.isConnected;
}

/** Whether a real pointer at the centre of `el` would reach it (nothing inert or above it). */
function hittable(el: Element): boolean {
  const r = el.getBoundingClientRect();
  // Hit-tested in el's own tree, so a shadow host does not stand in for it.
  const root = el.getRootNode() as Document | ShadowRoot;
  const hit = root.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return hit === el || el.contains(hit);
}

function runAction(grid: Grid, id: string) {
  grid.toolbarActions.find((action) => action.id === id)!.run();
}

describe('enterprise overlays and their host', () => {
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
  });

  describe('a grid inside a modal dialog', () => {
    it('opens a usable context menu above the dialog, and Escape closes only the menu', async () => {
      const dialog = modal();
      const grid = await mount(dialog, '300px');
      rightClick(cellElement(grid, 1, 'name'));
      const menu = document.querySelector<HTMLElement>('.apex-grid-context-menu')!;
      expect(mountedIn(menu)).to.equal(dialog);
      expect(inTopLayer(menu)).to.equal(true);
      const first = menu.querySelector<HTMLElement>('.agcm-item')!;
      expect(hittable(first), 'not inert').to.equal(true);
      expect(menu.contains(document.activeElement), 'focus in the menu').to.equal(true);
      await sendKeys({ press: 'Escape' });
      await frames(2);
      expect(document.querySelector('.apex-grid-context-menu')).to.equal(null);
      expect(dialog.open, 'the host dialog stays open').to.equal(true);
    });

    it('runs a menu item from a real click', async () => {
      const dialog = modal();
      const grid = await mount(dialog, '300px');
      rightClick(cellElement(grid, 1, 'name'));
      const sort = [...document.querySelectorAll<HTMLElement>('.agcm-item')].find(
        (b) => b.textContent?.trim() === 'Sort ascending'
      )!;
      const r = sort.getBoundingClientRect();
      const at: [number, number] = [
        Math.round(r.left + r.width / 2),
        Math.round(r.top + r.height / 2),
      ];
      await sendMouse({ type: 'click', position: at });
      await grid.updateComplete;
      expect(grid.sortExpressions.map((s) => s.key)).to.eql(['name']);
    });

    it('opens the chart dialog, its outline and the Create chart button inside the dialog', async () => {
      const dialog = modal();
      const grid = await mount(dialog, '300px');
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      await frames();
      const button = affordance()!;
      expect(button.parentNode).to.equal(dialog);
      expect(shown(button)).to.equal(true);
      expect(hittable(button), 'the button takes a click').to.equal(true);
      chartShortcut(grid);
      const chart = document.querySelector<ApexGridChart>('apex-grid-chart')!;
      expect(mountedIn(chart)).to.equal(dialog);
      expect(inTopLayer(chart), 'in the top layer').to.equal(true);
      const outline = document.querySelector('[part="chart-range-outline"]')!;
      expect(outline.parentNode).to.equal(dialog);
      await chart.updateComplete;
      await frames();
      const close = chart.querySelector<HTMLElement>('[part="close"]')!;
      expect(hittable(close), 'the chart takes a click').to.equal(true);
      expect(document.activeElement).to.equal(close);
      await sendKeys({ press: 'Escape' });
      await frames(2);
      expect(document.querySelector('apex-grid-chart'), 'the chart closed').to.equal(null);
      expect(dialog.open, 'the host dialog stays open').to.equal(true);
    });

    it('opens Ask AI inside the dialog, where it takes typing and Escape stays its own', async () => {
      const dialog = modal();
      const grid = await mount(dialog, '300px');
      runAction(grid, 'ask-ai');
      const ai = document.querySelector<ApexGridAI>('apex-grid-ai')!;
      expect(mountedIn(ai)).to.equal(dialog);
      expect(inTopLayer(ai)).to.equal(true);
      await ai.updateComplete;
      await frames();
      const input = ai.shadowRoot!.querySelector('textarea')!;
      input.focus();
      await sendKeys({ type: 'hi' });
      expect(input.value).to.equal('hi');
      await sendKeys({ press: 'Escape' });
      await frames(2);
      expect(document.querySelector('apex-grid-ai')).to.equal(null);
      expect(dialog.open).to.equal(true);
    });

    it('closes the chart and AI dialogs and the menu when the host dialog closes', async () => {
      const dialog = modal();
      const grid = await mount(dialog, '300px');
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      chartShortcut(grid);
      runAction(grid, 'ask-ai');
      rightClick(cellElement(grid, 1, 'name'));
      expect(document.querySelectorAll('apex-grid-chart, apex-grid-ai')).to.have.length(2);
      expect(document.querySelector('.apex-grid-context-menu')).to.exist;
      dialog.close();
      await frames();
      expect(document.querySelectorAll('apex-grid-chart, apex-grid-ai')).to.have.length(0);
      expect(document.querySelector('.apex-grid-context-menu')).to.equal(null);
      expect(document.querySelector('[part="chart-range-outline"]')).to.equal(null);
    });

    it('places the overlays against the viewport inside a transformed dialog', async () => {
      const dialog = modal();
      dialog.style.transform = 'translate(-40px, 30px) scale(0.9)';
      const grid = await mount(dialog, '300px');
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      await frames();
      const button = affordance()!;
      const b = button.getBoundingClientRect();
      const g = grid.getBoundingClientRect();
      expect(shown(button)).to.equal(true);
      expect(b.left).to.be.greaterThan(g.left);
      expect(b.right).to.be.at.most(g.right);
      expect(b.bottom).to.be.at.most(g.bottom);
      expect(hittable(button)).to.equal(true);
      chartShortcut(grid);
      const chart = document.querySelector<ApexGridChart>('apex-grid-chart')!;
      await chart.updateComplete;
      await frames();
      const panel = chart.querySelector('[part="panel"]')!.getBoundingClientRect();
      // In the top layer: anchored 24px from the viewport's corner, not the dialog's, unscaled.
      expect(Math.round(document.documentElement.clientWidth - panel.right)).to.equal(24);
      expect(Math.round(panel.width)).to.equal(460);
      expect(hittable(chart.querySelector('[part="close"]')!)).to.equal(true);
    });

    it('follows a grid moved into a modal dialog with its open chart', async () => {
      const grid = await mount();
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      chartShortcut(grid);
      const chart = document.querySelector<ApexGridChart>('apex-grid-chart')!;
      expect(chart.parentNode).to.equal(document.body);
      expect(chart.hasAttribute('popover')).to.equal(false);
      const dialog = modal();
      dialog.appendChild(grid);
      await settle(grid);
      expect(mountedIn(chart)).to.equal(dialog);
      expect(inTopLayer(chart)).to.equal(true);
      grid.dispatchEvent(new CustomEvent('apex-view-changed'));
      await frames();
      expect(document.querySelector('[part="chart-range-outline"]')!.parentNode).to.equal(dialog);
    });

    it('styles a menu mounted in the modal dialog of a component shadow root', async () => {
      const component = document.createElement('div');
      document.body.appendChild(component);
      made.push(component);
      const root = component.attachShadow({ mode: 'open' });
      const dialog = document.createElement('dialog');
      dialog.style.width = '700px';
      root.appendChild(dialog);
      dialog.showModal();
      const grid = await mount(dialog, '300px');
      rightClick(cellElement(grid, 1, 'name'));
      const menu = root.querySelector<HTMLElement>('.apex-grid-context-menu')!;
      expect(mountedIn(menu)).to.equal(dialog);
      expect(root.querySelector('#apex-grid-context-menu-style')).to.exist;
      expect(getComputedStyle(menu).minInlineSize).to.equal('180px');
      expect(hittable(menu.querySelector('.agcm-item')!)).to.equal(true);
      dialog.close();
      await frames();
    });
  });

  describe('the Create chart button', () => {
    it('hides once the page scrolls the grid away, and comes back with it', async () => {
      const grid = await mount();
      const spacer = document.createElement('div');
      spacer.style.height = '4000px';
      document.body.appendChild(spacer);
      made.push(spacer);
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      await frames();
      expect(shown(affordance())).to.equal(true);
      window.scrollTo(0, 2500);
      await frames();
      expect(shown(affordance()), 'grid above the viewport').to.equal(false);
      window.scrollTo(0, 0);
      await frames();
      expect(shown(affordance())).to.equal(true);
    });

    it('hides with a hidden tab and the outline goes too, with no window event', async () => {
      const tab = document.createElement('div');
      document.body.appendChild(tab);
      made.push(tab);
      const grid = await mount(tab);
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      chartShortcut(grid);
      await frames();
      const outline = document.querySelector<HTMLElement>('[part="chart-range-outline"]')!;
      expect(shown(affordance())).to.equal(true);
      expect(outline.style.display).to.equal('block');
      tab.style.display = 'none';
      await frames(4);
      expect(shown(affordance())).to.equal(false);
      expect(outline.style.display).to.equal('none');
      tab.style.display = '';
      await frames(4);
      expect(shown(affordance())).to.equal(true);
      expect(outline.style.display).to.equal('block');
    });

    it('hides when a pane in a shadow root scrolls the grid out of it', async () => {
      const shell = document.createElement('div');
      document.body.appendChild(shell);
      made.push(shell);
      const pane = document.createElement('div');
      Object.assign(pane.style, { height: '300px', overflow: 'auto' });
      shell.attachShadow({ mode: 'open' }).appendChild(pane);
      const grid = await mount(pane, '250px');
      const spacer = document.createElement('div');
      spacer.style.height = '2000px';
      pane.appendChild(spacer);
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      await frames();
      expect(shown(affordance())).to.equal(true);
      pane.scrollTop = 1200;
      await frames(4);
      expect(shown(affordance())).to.equal(false);
    });

    it('hides when the visible body is too small to hold it', async () => {
      const pane = document.createElement('div');
      Object.assign(pane.style, { height: '600px', overflow: 'hidden' });
      document.body.appendChild(pane);
      made.push(pane);
      const grid = await mount(pane, '400px');
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      await frames();
      expect(shown(affordance())).to.equal(true);
      const header = grid.renderRoot.querySelector('apex-grid-header-row')!;
      const headerBottom = header.getBoundingClientRect().bottom - pane.getBoundingClientRect().top;
      pane.style.height = `${Math.ceil(headerBottom) + 20}px`;
      await frames(4);
      expect(shown(affordance()), 'only 20px of body in view').to.equal(false);
    });

    it('hides under a fixed bar of the page, and not under its own chart dialog', async () => {
      const grid = await mount();
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      await frames();
      const button = affordance()!;
      expect(shown(button)).to.equal(true);
      const b = button.getBoundingClientRect();
      const bar = document.createElement('div');
      Object.assign(bar.style, {
        position: 'fixed',
        left: '0',
        right: '0',
        top: `${Math.round(b.top) - 4}px`,
        height: '60px',
        zIndex: '5',
        background: '#123',
      });
      document.body.appendChild(bar);
      made.push(bar);
      window.dispatchEvent(new Event('scroll'));
      await frames();
      expect(shown(button), 'the bar keeps its clicks').to.equal(false);
      bar.remove();
      chartShortcut(grid);
      await document.querySelector<ApexGridChart>('apex-grid-chart')!.updateComplete;
      const panel = document.querySelector('apex-grid-chart [part="panel"]')!;
      Object.assign((panel as HTMLElement).style, {
        left: `${Math.round(b.left) - 20}px`,
        top: `${Math.round(b.top) - 20}px`,
        right: 'auto',
        bottom: 'auto',
      });
      window.dispatchEvent(new Event('scroll'));
      await frames();
      expect(shown(button), 'a chart dialog over it does not count').to.equal(true);
    });

    it('sits above the paginator, inside the visible body', async () => {
      const grid = await mount(undefined, '360px');
      grid.pagination = { enabled: true, pageSize: 10 };
      await settle(grid);
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      await frames();
      const button = affordance()!;
      expect(shown(button)).to.equal(true);
      const paginator = grid.renderRoot.querySelector('[part~="paginator-host"]')!;
      const b = button.getBoundingClientRect();
      const p = paginator.getBoundingClientRect();
      expect(b.bottom).to.be.at.most(p.top);
      expect(b.right).to.be.at.most(grid.getBoundingClientRect().right);
      for (const control of paginator.shadowRoot!.querySelectorAll('button')) {
        expect(hittable(control), control.getAttribute('aria-label') ?? '').to.equal(true);
      }
    });

    it('is not offered for a lone text cell, and is for a number or a wider range', async () => {
      const grid = await mount();
      grid.selectRange({ row: 1, column: 'name' }, { row: 1, column: 'name' });
      await frames();
      expect(shown(affordance()), 'one text cell').to.equal(false);
      expect(chartShortcut(grid).defaultPrevented, 'Alt+F1 has nothing to chart').to.equal(false);
      expect(document.querySelector('apex-grid-chart')).to.equal(null);
      grid.selectRange({ row: 1, column: 'q1' }, { row: 1, column: 'q1' });
      await frames();
      expect(shown(affordance()), 'one number').to.equal(true);
      grid.selectRange({ row: 1, column: 'name' }, { row: 2, column: 'name' });
      await frames();
      expect(shown(affordance()), 'two cells').to.equal(true);
    });
  });
});
