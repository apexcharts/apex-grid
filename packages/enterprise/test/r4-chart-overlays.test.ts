import { expect, nextFrame } from '@open-wc/testing';
import { resetMouse, sendKeys, setViewport } from '@web/test-runner-commands';
import type { ColumnConfiguration } from 'apex-grid';
import { ApexGridAI, ApexGridChart, ApexGridEnterprise, enterpriseModules } from '../src/index.js';
import { inTopLayer, layerOf, mountedIn, removeLayers } from './overlay-layer.js';
import { settle } from './settle.js';

// A page's CSS for its own popovers reaches none of the grid's overlays: the chart and Ask AI
// panels in a modal dialog get no box that takes the dialog's clicks, and the context menu and the
// chart's Format, Data and Export popovers keep their look and place, while an app's own rules for
// them still apply. Another scroller on the page (a second grid, a side pane) costs the Create
// chart button no hit test per frame, and a grid with nothing to chart arms no cover timer.

interface Row {
  name: string;
  region: string;
  q1: number;
  q2: number;
}

const columns: ColumnConfiguration<Row>[] = [
  { key: 'name', type: 'string', headerText: 'Name', sort: true },
  { key: 'region', type: 'string', headerText: 'Region' },
  { key: 'q1', type: 'number', headerText: 'Q1' },
  { key: 'q2', type: 'number', headerText: 'Q2' },
];

const DATA: Row[] = Array.from({ length: 200 }, (_, i) => ({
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

async function mount(parent: Node = document.body, height = '400px'): Promise<Grid> {
  const grid = document.createElement('apex-grid-enterprise') as Grid;
  grid.style.height = height;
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

function pageCss(css: string): HTMLStyleElement {
  const style = add(document.createElement('style'));
  style.textContent = css;
  return style;
}

function modal(): HTMLDialogElement {
  const dialog = add(document.createElement('dialog'));
  Object.assign(dialog.style, {
    width: '900px',
    maxWidth: 'none',
    padding: '0',
    margin: '20px auto',
  });
  dialog.showModal();
  return dialog;
}

function cellElement(grid: Grid, rowIndex: number, key: keyof Row): HTMLElement {
  const row = grid.rows.find((r) => r.index === rowIndex)!;
  return row.cells.find((c) => String(c.column.key) === key) as unknown as HTMLElement;
}

function openContextMenu(grid: Grid): HTMLElement {
  const cell = cellElement(grid, 1, 'name');
  const r = cell.getBoundingClientRect();
  cell.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      composed: true,
      cancelable: true,
      clientX: Math.round(r.left + 4),
      clientY: Math.round(r.top + 4),
    })
  );
  return document.querySelector<HTMLElement>('.apex-grid-context-menu')!;
}

function runAction(grid: Grid, id: string) {
  grid.toolbarActions.find((action) => action.id === id)!.run();
}

function affordance(): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.style.position === 'fixed' && b.style.zIndex === '10900'
  );
}

function shown(el: HTMLElement | null | undefined): boolean {
  return !!el && el.isConnected && el.style.display !== 'none';
}

/** Count the document's and shadow roots' hit tests while `run` goes. */
async function countHitTests(run: () => Promise<void>): Promise<number> {
  const doc = Document.prototype.elementsFromPoint;
  const shadow = ShadowRoot.prototype.elementsFromPoint;
  let calls = 0;
  Document.prototype.elementsFromPoint = function (this: Document, x: number, y: number) {
    calls += 1;
    return doc.call(this, x, y);
  };
  ShadowRoot.prototype.elementsFromPoint = function (this: ShadowRoot, x: number, y: number) {
    calls += 1;
    return shadow.call(this, x, y);
  };
  try {
    await run();
  } finally {
    Document.prototype.elementsFromPoint = doc;
    ShadowRoot.prototype.elementsFromPoint = shadow;
  }
  return calls;
}

/** A live chart panel (a snapshot has no Data popover), drawn, in `parent`. */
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

async function openPopover(panel: ApexGridChart, name: string): Promise<HTMLElement> {
  part(panel, `${name}-button`).click();
  await panel.updateComplete;
  await frames(2);
  const menu = part(panel, `${name}-menu`);
  expect(inTopLayer(menu), `${name} in the top layer`).to.equal(true);
  return menu;
}

async function closePopover(panel: ApexGridChart, name: string): Promise<void> {
  part(panel, `${name}-button`).click();
  await panel.updateComplete;
  await frames(2);
}

/** What a page rule could change on an overlay: its place, size, layout, colours, font and box. */
function look(el: HTMLElement) {
  const s = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const first = el.firstElementChild?.getBoundingClientRect();
  return {
    rect: [r.left, r.top, r.width, r.height].map(Math.round),
    first: first && [first.left, first.top, first.width].map(Math.round),
    display: s.display,
    gap: s.rowGap,
    background: s.backgroundColor,
    color: s.color,
    font: `${s.fontSize} ${s.lineHeight} ${s.fontFamily}`,
    padding: s.padding,
    border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
    radius: s.borderTopLeftRadius,
    shadow: s.boxShadow,
    opacity: s.opacity,
    margin: s.margin,
    transform: `${s.transform} ${s.translate} ${s.rotate} ${s.scale}`,
  };
}

/** Every generic rule a page writes for its own popovers, each property set to something else. */
const HOSTILE_CSS = `
  [popover] {
    display: grid; gap: 12px; background: rgb(17, 17, 17); color: rgb(255, 255, 0);
    font: 22px/2 serif; padding: 24px; border: 6px solid rgb(255, 0, 0); border-radius: 0;
    box-shadow: none; opacity: 0.4; width: 520px; height: 300px; inset: 0; margin: 30px;
    transform: translate(-50%, -50%) scale(0.8); translate: 0 40px; rotate: 4deg; scale: 1.1;
    filter: blur(1px); contain: paint; overflow: hidden; min-width: 300px; min-height: 200px;
  }
  [popover]:popover-open {
    display: flex; gap: 20px; background: rgb(30, 30, 30); color: rgb(0, 255, 255);
    font: 20px/2 serif; padding: 30px; border: 3px dashed lime; width: 600px; height: 420px;
    inset: 10px; transform: rotate(10deg); opacity: 0.5;
  }
  :popover-open { box-shadow: 0 0 40px red; border-radius: 40px; }
  [popover]::backdrop { background: rgba(0, 0, 0, 0.6); }`;

describe('enterprise overlays, round 4', () => {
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

  describe('the chart and Ask AI panels in a modal dialog', () => {
    const sizes = {
      size: '[popover]:popover-open { width: 600px; height: 420px; }',
      full: '[popover]:popover-open { inset: 0; width: auto; height: auto; }',
      minsize: '[popover] { min-width: 300px; min-height: 200px; }',
    };

    for (const [name, css] of Object.entries(sizes)) {
      it(`leave every click outside them to the grid under a page's popover ${name} rule`, async () => {
        await setViewport({ width: 1280, height: 900 });
        pageCss(css);
        const dialog = modal();
        const grid = await mount(dialog, '600px');
        runAction(grid, 'create-chart');
        runAction(grid, 'ask-ai');
        const chart = document.querySelector<ApexGridChart>('apex-grid-chart')!;
        const ai = document.querySelector<ApexGridAI>('apex-grid-ai')!;
        await chart.updateComplete;
        await ai.updateComplete;
        await frames(2);
        const panels = [
          chart.querySelector('[part="panel"]')!.getBoundingClientRect(),
          ai.shadowRoot!.querySelector('[part="panel"]')!.getBoundingClientRect(),
        ];
        const g = grid.getBoundingClientRect();
        let tested = 0;
        const missed: number[][] = [];
        for (let y = g.top + 60; y < Math.min(g.bottom, innerHeight) - 10; y += 23) {
          for (let x = g.left + 10; x < Math.min(g.right, innerWidth) - 10; x += 37) {
            if (panels.some((p) => x >= p.left && x <= p.right && y >= p.top && y <= p.bottom))
              continue;
            tested += 1;
            const hit = document.elementFromPoint(x, y);
            if (hit !== grid && !grid.contains(hit)) missed.push([Math.round(x), Math.round(y)]);
          }
        }
        expect(tested).to.be.greaterThan(100);
        expect(missed, 'points outside the panels that do not reach the grid').to.eql([]);
        // Each panel is held in an empty layer with no box, in the dialog's top layer.
        for (const panel of [chart, ai]) {
          expect(mountedIn(panel), panel.localName).to.equal(dialog);
          expect(inTopLayer(panel), panel.localName).to.equal(true);
          expect(panel.hasAttribute('popover'), 'the panel is no popover itself').to.equal(false);
          const l = layerOf(panel)!.getBoundingClientRect();
          expect([l.width, l.height], `${panel.localName} layer`).to.eql([0, 0]);
        }
        // The panels themselves take their clicks.
        const close = part(chart, 'close').getBoundingClientRect();
        const hit = document.elementFromPoint(close.left + 4, close.top + 4);
        expect(hit === part(chart, 'close') || part(chart, 'close').contains(hit)).to.equal(true);
      });
    }

    it('keep the dialog open on Escape and close with it, leaving no layer behind', async () => {
      pageCss(sizes.full);
      const dialog = modal();
      const grid = await mount(dialog, '300px');
      runAction(grid, 'create-chart');
      runAction(grid, 'ask-ai');
      const ai = document.querySelector<ApexGridAI>('apex-grid-ai')!;
      await ai.updateComplete;
      await frames(2);
      expect(dialog.querySelectorAll(':scope > [data-apex-overlay]')).to.have.length(2);
      ai.shadowRoot!.querySelector('textarea')!.focus();
      await sendKeys({ press: 'Escape' });
      await frames(2);
      expect(document.querySelector('apex-grid-ai'), 'Ask AI closed').to.equal(null);
      expect(dialog.open, 'the host dialog stays open').to.equal(true);
      expect(
        dialog.querySelectorAll(':scope > [data-apex-overlay]'),
        'its layer went'
      ).to.have.length(1);
      dialog.close();
      await frames(2);
      expect(document.querySelector('apex-grid-chart')).to.equal(null);
      expect(dialog.querySelectorAll('[data-apex-overlay]'), 'no layer left').to.have.length(0);
    });

    it("keep their place when the grid leaves the dialog, without the dialog's layer", async () => {
      const dialog = modal();
      const grid = await mount(dialog, '300px');
      runAction(grid, 'create-chart');
      const chart = document.querySelector<ApexGridChart>('apex-grid-chart')!;
      await chart.updateComplete;
      const layer = layerOf(chart)!;
      expect(layer.parentNode).to.equal(dialog);
      document.body.appendChild(grid);
      made.push(grid);
      await settle(grid);
      expect(chart.parentNode, 'a plain fixed element on the body').to.equal(document.body);
      expect(layer.isConnected, 'the layer in the dialog went').to.equal(false);
      expect(chart.open).to.equal(true);
    });
  });

  describe("page CSS for the page's own popovers", () => {
    /** The look of the context menu and of each chart popover, and whether each was layered. */
    async function readAll(grid: Grid, panel: ApexGridChart) {
      const layered: boolean[] = [];
      const menu = openContextMenu(grid);
      layered.push(inTopLayer(menu));
      const out: Record<string, ReturnType<typeof look>> = { menu: look(menu) };
      await sendKeys({ press: 'Escape' });
      for (const name of ['format', 'data', 'export']) {
        part(panel, `${name}-button`).click();
        await panel.updateComplete;
        await frames(2);
        const popover = part(panel, `${name}-menu`);
        out[name] = look(popover);
        const layer = layerOf(popover);
        layered.push(
          !!layer && inTopLayer(popover) && getComputedStyle(layer, '::backdrop').display === 'none'
        );
        await closePopover(panel, name);
      }
      return { looks: out, layered };
    }

    for (const [label, theme, dir] of [
      ['light', '', 'ltr'],
      ['dark', 'dark', 'ltr'],
      ['right-to-left', '', 'rtl'],
    ]) {
      it(`neither moves nor restyles the context menu or the chart popovers (${label})`, async () => {
        await setViewport({ width: 1280, height: 900 });
        const wrap = add(document.createElement('div'));
        wrap.dir = dir;
        const grid = await mount(wrap);
        if (theme) grid.setAttribute('theme', theme);
        await settle(grid);
        const panel = await livePanel(grid, wrap);
        const before = await readAll(grid, panel);
        const style = pageCss(HOSTILE_CSS);
        const after = await readAll(grid, panel);
        expect(after.looks).to.eql(before.looks);
        // Each in the top layer, held in a layer with no backdrop.
        expect(after.layered).to.eql([true, true, true, true]);
        // The theme reaches them through their layers.
        if (theme) expect(before.looks.menu.background).to.not.equal('rgb(255, 255, 255)');
        style.remove();
      });
    }

    it("applies an app's own rules for the menu and the popovers, as before they joined the top layer", async () => {
      await setViewport({ width: 1280, height: 900 });
      pageCss(`
        body .apex-grid-context-menu { padding: 12px; border: 3px solid rgb(0, 128, 0); }
        html apex-grid-chart [part="format-menu"] { padding: 20px; border: 3px solid rgb(0, 128, 0); }
        html apex-grid-chart [part="data-menu"] { padding: 18px; }
        html apex-grid-chart [part="export-menu"] { padding: 16px; }`);
      const grid = await mount();
      const panel = await livePanel(grid);
      const menu = look(openContextMenu(grid));
      expect(menu.padding).to.equal('12px');
      expect(menu.border).to.equal('3px solid rgb(0, 128, 0)');
      await sendKeys({ press: 'Escape' });
      const format = look(await openPopover(panel, 'format'));
      expect(format.padding).to.equal('20px');
      expect(format.border).to.equal('3px solid rgb(0, 128, 0)');
      await closePopover(panel, 'format');
      expect(look(await openPopover(panel, 'data')).padding).to.equal('18px');
      await closePopover(panel, 'data');
      expect(look(await openPopover(panel, 'export')).padding).to.equal('16px');
    });

    it('keeps the menu working under the page CSS: the keyboard, Escape and focus return', async () => {
      await setViewport({ width: 1280, height: 900 });
      pageCss(HOSTILE_CSS);
      const grid = await mount();
      const cell = cellElement(grid, 1, 'name');
      cell.focus();
      const menu = openContextMenu(grid);
      const items = [...menu.querySelectorAll<HTMLElement>('.agcm-item:not([disabled])')];
      expect(document.activeElement).to.equal(items[0]);
      await sendKeys({ press: 'ArrowDown' });
      expect(document.activeElement).to.equal(items[1]);
      const box = items[1].getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + 8, box.top + box.height / 2);
      expect(hit === items[1] || items[1].contains(hit), 'the item takes the click').to.equal(true);
      await sendKeys({ press: 'Escape' });
      expect(document.querySelector('.apex-grid-context-menu')).to.equal(null);
      expect(document.querySelector('body > [data-apex-overlay]'), 'its layer went').to.equal(null);
    });
  });

  describe('the Create chart button while something else scrolls', () => {
    async function scrollFor(scroller: Element, steps: number): Promise<void> {
      for (let i = 0; i < steps; i += 1) {
        scroller.scrollTop += 40;
        await nextFrame();
      }
    }

    it('is not hit-tested every frame while a side pane scrolls', async () => {
      const row = add(document.createElement('div'));
      row.style.display = 'flex';
      const pane = add(document.createElement('div'), row);
      Object.assign(pane.style, {
        height: '400px',
        width: '200px',
        overflow: 'auto',
        flex: 'none',
      });
      add(document.createElement('div'), pane).style.height = '5000px';
      const grid = await mount(row);
      grid.style.flex = '1';
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      expect(shown(affordance())).to.equal(true);
      await pause(300);
      const calls = await countHitTests(async () => {
        await scrollFor(pane, 20);
        await pause(300);
        await frames();
      });
      expect(pane.scrollTop).to.be.greaterThan(0);
      // Once where the burst starts after a pause and once where it stops, not four a frame.
      expect(calls).to.be.at.most(8);
      expect(shown(affordance())).to.equal(true);
    });

    it('is not hit-tested every frame while another grid scrolls', async () => {
      const row = add(document.createElement('div'));
      row.style.display = 'flex';
      const other = await mount(row);
      const grid = await mount(row);
      other.style.flex = grid.style.flex = '1';
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      expect(shown(affordance())).to.equal(true);
      await pause(300);
      const calls = await countHitTests(async () => {
        await scrollFor(other, 20);
        await pause(300);
        await frames();
      });
      expect(other.scrollTop).to.be.greaterThan(0);
      expect(calls).to.be.at.most(8);
    });

    it('still notices a bar that covers it once another scroller stops', async () => {
      const row = add(document.createElement('div'));
      row.style.display = 'flex';
      const pane = add(document.createElement('div'), row);
      Object.assign(pane.style, {
        height: '400px',
        width: '200px',
        overflow: 'auto',
        flex: 'none',
      });
      add(document.createElement('div'), pane).style.height = '5000px';
      const grid = await mount(row);
      grid.style.flex = '1';
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      const button = affordance()!;
      expect(shown(button)).to.equal(true);
      // A toast over the button with no event the grid hears, then the side pane scrolls.
      const r = button.getBoundingClientRect();
      const toast = add(document.createElement('div'));
      Object.assign(toast.style, {
        position: 'fixed',
        left: `${Math.round(r.left) - 10}px`,
        top: `${Math.round(r.top) - 10}px`,
        width: `${Math.round(r.width) + 20}px`,
        height: `${Math.round(r.height) + 20}px`,
        zIndex: '5',
        background: '#123',
      });
      await scrollFor(pane, 6);
      await pause(300);
      await frames();
      expect(shown(button), 'the toast keeps its clicks').to.equal(false);
    });

    it('arms no cover timer while a grid with nothing to chart scrolls', async () => {
      const grid = await mount();
      const original = window.setTimeout;
      let timers = 0;
      const spy = ((handler: TimerHandler, ms?: number, ...rest: unknown[]) => {
        if (ms === 200) timers += 1;
        return original(handler, ms, ...rest);
      }) as typeof window.setTimeout;
      const scroll = async () => {
        window.setTimeout = spy;
        try {
          for (const top of [80, 160, 240, 320]) {
            grid.scrollTop = top;
            await nextFrame();
          }
          await frames(2);
        } finally {
          window.setTimeout = original;
        }
      };
      await scroll();
      expect(timers, 'nothing to chart').to.equal(0);
      // With a chartable range the button is placed, and a scroll burst arms the timer.
      grid.selectRange({ row: 10, column: 'q1' }, { row: 12, column: 'q2' });
      await frames();
      expect(shown(affordance())).to.equal(true);
      grid.scrollTop = 0;
      await frames();
      await pause(300);
      await scroll();
      expect(timers, 'a button to keep uncovered').to.be.greaterThan(0);
    });
  });
});
