import { expect, nextFrame } from '@open-wc/testing';
import { resetMouse, setViewport } from '@web/test-runner-commands';
import type { ColumnConfiguration } from 'apex-grid';
import { ApexGridAI, ApexGridChart, ApexGridEnterprise, enterpriseModules } from '../src/index.js';
import { layerOf, mountedIn } from './overlay-layer.js';
import { settle } from './settle.js';

// The context menu keeps its own width wherever the layer that holds it sits (a page with a wide
// gutter, a right-to-left dialog), so a long custom item neither wraps near the edge nor has its
// submenu laid over it. An app that removes a panel itself leaves no empty layer behind. A
// scroller a script moves every frame no longer keeps the Create chart button from noticing a bar
// laid over it.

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

const LONG = 'A rather long custom menu item label for testing';
const LONG_SUB = 'A rather long custom submenu item label for testing';

const made: Element[] = [];

function add<E extends Element>(el: E, parent: Node = document.body): E {
  parent.appendChild(el);
  if (parent === document.body) made.push(el);
  return el;
}

async function mount(parent: Node = document.body, width = ''): Promise<Grid> {
  const grid = document.createElement('apex-grid-enterprise') as Grid;
  grid.style.height = '360px';
  if (width) grid.style.width = width;
  grid.columns = columns;
  grid.data = DATA.map((row) => ({ ...row }));
  add(grid, parent);
  await settle(grid);
  return grid;
}

async function frames(count = 3) {
  for (let i = 0; i < count; i += 1) await nextFrame();
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function cellElement(grid: Grid, rowIndex: number, key: keyof Row): HTMLElement {
  const row = grid.rows.find((r) => r.index === rowIndex)!;
  return row.cells.find((c) => String(c.column.key) === key) as unknown as HTMLElement;
}

/** Right-click the cell's inline-end edge (the one nearer the viewport's right edge in LTR). */
function openMenuAt(grid: Grid, key: keyof Row): HTMLElement {
  const cell = cellElement(grid, 1, key);
  const r = cell.getBoundingClientRect();
  cell.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      composed: true,
      cancelable: true,
      clientX: Math.round(r.right - 4),
      clientY: Math.round(r.top + 4),
    })
  );
  return document.querySelector<HTMLElement>('.apex-grid-context-menu')!;
}

function withLongItems(grid: Grid): void {
  grid.addEventListener('apex-context-menu-opening', (event) => {
    (event as CustomEvent).detail.items = [
      { id: 'long', label: LONG, run() {} },
      {
        id: 'more',
        label: 'More',
        submenu: [
          { id: 'x', label: LONG_SUB, run() {} },
          { id: 'y', label: 'Y', run() {} },
        ],
      },
      { id: 'short', label: 'Short', run() {} },
    ];
  });
}

/** Run `body` with the Popover API gone, as in a browser without it. */
async function withoutPopoverApi(body: () => Promise<void>): Promise<void> {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'showPopover')!;
  Object.defineProperty(HTMLElement.prototype, 'showPopover', {
    value: undefined,
    configurable: true,
  });
  try {
    await body();
  } finally {
    Object.defineProperty(HTMLElement.prototype, 'showPopover', descriptor);
  }
}

/** The menu and its submenu each fit their longest item on one line, in view, side by side. */
function expectWholeMenus(): void {
  const [menu, sub] = document.querySelectorAll<HTMLElement>('.apex-grid-context-menu');
  expect(sub, 'the submenu opened').to.exist;
  const width = document.documentElement.clientWidth;
  for (const [el, name] of [
    [menu, 'menu'],
    [sub, 'submenu'],
  ] as const) {
    const items = [...el.querySelectorAll<HTMLElement>('.agcm-item')].map(
      (item) => item.getBoundingClientRect().height
    );
    const r = el.getBoundingClientRect();
    expect(Math.max(...items) - Math.min(...items), `${name}: no item wraps`).to.be.lessThan(2);
    expect(r.left, `${name} left`).to.be.at.least(0);
    expect(r.right, `${name} right`).to.be.at.most(width);
  }
  const a = menu.getBoundingClientRect();
  const b = sub.getBoundingClientRect();
  const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  expect(overlap, 'the submenu sits beside its menu').to.be.at.most(10);
}

function affordance(): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.style.position === 'fixed' && b.style.zIndex === '10900'
  );
}

function shown(el: HTMLElement | null | undefined): boolean {
  return !!el && el.isConnected && el.style.display !== 'none';
}

describe('enterprise overlays, round 4 repair', () => {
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
    affordance()?.remove();
    document.body.style.paddingInlineStart = '';
    document.documentElement.dir = '';
    await setViewport({ width: 800, height: 600 });
  });

  describe('a long context menu near the right edge', () => {
    for (const api of ['with', 'without'] as const) {
      it(`keeps its width on a page with a wide gutter before the grid (${api} the Popover API)`, async () => {
        await setViewport({ width: 1000, height: 700 });
        // Where the menu's layer (or, without the API, the menu) sits before it is placed: past
        // the gutter, 300px from the viewport's right edge, less than the menu needs.
        document.body.style.paddingInlineStart = '700px';
        const grid = await mount(document.body, '280px');
        withLongItems(grid);
        const run = async () => {
          const menu = openMenuAt(grid, 'q1');
          const more = [...menu.querySelectorAll<HTMLElement>('.agcm-item')][1];
          more.click();
          await frames(1);
          expectWholeMenus();
        };
        if (api === 'with') await run();
        else await withoutPopoverApi(run);
      });
    }

    it('keeps its width in a right-to-left modal dialog, and so does its submenu', async () => {
      await setViewport({ width: 1000, height: 700 });
      document.documentElement.dir = 'rtl';
      const dialog = add(document.createElement('dialog'));
      Object.assign(dialog.style, {
        width: '900px',
        maxWidth: 'none',
        padding: '0',
        margin: '0',
        border: '0',
        inset: '0',
      });
      dialog.showModal();
      const grid = await mount(dialog);
      withLongItems(grid);
      // The first column sits at the right edge in RTL.
      const menu = openMenuAt(grid, 'name');
      expect(mountedIn(menu)).to.equal(dialog);
      const more = [...menu.querySelectorAll<HTMLElement>('.agcm-item')][1];
      more.click();
      await frames(1);
      expectWholeMenus();
    });
  });

  describe('a panel an app removes itself', () => {
    it('leaves no empty layer in the modal dialog, and the grid opens it again', async () => {
      const dialog = add(document.createElement('dialog'));
      dialog.showModal();
      const grid = await mount(dialog);
      grid.toolbarActions.find((action) => action.id === 'create-chart')!.run();
      grid.toolbarActions.find((action) => action.id === 'ask-ai')!.run();
      const chart = document.querySelector<ApexGridChart>('apex-grid-chart')!;
      const ai = document.querySelector<ApexGridAI>('apex-grid-ai')!;
      await chart.updateComplete;
      await ai.updateComplete;
      expect(dialog.querySelectorAll(':scope > [data-apex-overlay]')).to.have.length(2);
      // remove() in place of close(): the layers go with the panels.
      chart.remove();
      ai.remove();
      await Promise.resolve();
      expect(dialog.querySelectorAll('[data-apex-overlay]'), 'no layer left').to.have.length(0);
      // Asked again, the grid mounts Ask AI (it keeps that one panel) in a layer once more.
      grid.toolbarActions.find((action) => action.id === 'ask-ai')!.run();
      await ai.updateComplete;
      expect(ai.isConnected).to.equal(true);
      expect(layerOf(ai)?.parentNode).to.equal(dialog);
      expect(layerOf(ai)?.matches(':popover-open')).to.equal(true);
    });

    it('keeps the layer when the grid moves the panel back in the same script', async () => {
      const dialog = add(document.createElement('dialog'));
      dialog.showModal();
      const grid = await mount(dialog);
      grid.toolbarActions.find((action) => action.id === 'ask-ai')!.run();
      const ai = document.querySelector<ApexGridAI>('apex-grid-ai')!;
      await ai.updateComplete;
      const layer = layerOf(ai)!;
      // Taken out and put back by the same script, before any microtask runs.
      ai.remove();
      layer.appendChild(ai);
      await Promise.resolve();
      await frames(1);
      expect(layer.isConnected).to.equal(true);
      expect(layerOf(ai)).to.equal(layer);
    });
  });

  describe('the Create chart button beside a ticker', () => {
    it('notices a bar laid over it while a script scrolls another element every frame', async () => {
      const ticker = add(document.createElement('div'));
      Object.assign(ticker.style, { width: '300px', overflow: 'hidden', whiteSpace: 'nowrap' });
      ticker.textContent = 'news '.repeat(400);
      const grid = await mount();
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      const button = affordance()!;
      expect(shown(button)).to.equal(true);
      await pause(300);
      let running = true;
      const tick = () => {
        if (!running) return;
        ticker.scrollLeft = (ticker.scrollLeft + 2) % 2000;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      try {
        await pause(300);
        expect(shown(button), 'nothing over it yet').to.equal(true);
        // A bar laid over the button with no event the grid hears, while the ticker runs.
        const r = button.getBoundingClientRect();
        const bar = add(document.createElement('div'));
        Object.assign(bar.style, {
          position: 'fixed',
          left: `${Math.round(r.left) - 10}px`,
          top: `${Math.round(r.top) - 10}px`,
          width: `${Math.round(r.width) + 20}px`,
          height: `${Math.round(r.height) + 20}px`,
          zIndex: '20000',
          background: '#123',
        });
        await pause(1300);
        expect(ticker.scrollLeft, 'the ticker is running').to.be.greaterThan(0);
        expect(shown(button), 'the bar keeps its clicks while the ticker still runs').to.equal(
          false
        );
      } finally {
        running = false;
      }
    });
  });
});
