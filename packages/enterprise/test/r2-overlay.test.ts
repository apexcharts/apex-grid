import { expect, nextFrame } from '@open-wc/testing';
import { resetMouse, sendMouse, setViewport } from '@web/test-runner-commands';
import type { ColumnConfiguration } from 'apex-grid';
import { ApexGridChart, ApexGridEnterprise, enterpriseModules } from '../src/index.js';
import { inTopLayer, mountedIn, removeLayers } from './overlay-layer.js';
import { settle } from './settle.js';

// The enterprise overlays against what moves them or covers them: an overlay opened later paints
// above one opened earlier (the context menu over an open chart popover), the chart popovers close
// on a press outside them, the outline and the Create chart button follow the chrome over the body
// and an ancestor hidden with `visibility`, a range change places the button once a frame, and the
// button stays on screen on a quirks-mode page.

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

/** Append `el` to the body and remove it after the test. */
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

function cellElement(grid: Grid, rowIndex: number, key: keyof Row): HTMLElement {
  const row = grid.rows.find((r) => r.index === rowIndex)!;
  return row.cells.find((c) => String(c.column.key) === key) as unknown as HTMLElement;
}

function center(el: Element): [number, number] {
  const r = el.getBoundingClientRect();
  return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];
}

/** What a real pointer at the centre of `el` reaches, hit-tested in `el`'s own tree. */
function hits(el: Element): boolean {
  const root = el.getRootNode() as Document | ShadowRoot;
  const hit = root.elementFromPoint(...center(el));
  return hit === el || el.contains(hit);
}

function chartShortcut(grid: Grid) {
  grid.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'F1',
      altKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    })
  );
}

/** Shift+F10 on a cell: the context menu from the keyboard, with no press anywhere. */
function menuKey(cell: HTMLElement) {
  cell.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'F10',
      shiftKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    })
  );
}

function affordance(): HTMLButtonElement | undefined {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    b.title.startsWith('Chart the selection')
  );
}

function shown(el: HTMLElement | null | undefined): boolean {
  return !!el && el.isConnected && el.style.display !== 'none';
}

function contextMenu(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.apex-grid-context-menu');
}

/** A chart panel bound to `grid` and drawn, its `attrs` set before it connects. */
async function mountPanel(
  grid: Grid,
  attrs: Partial<ApexGridChart> = {},
  parent: Node = document.body
): Promise<ApexGridChart> {
  const panel = document.createElement('apex-grid-chart') as ApexGridChart;
  Object.assign(panel, { grid, ...attrs });
  const created = new Promise((resolve) =>
    panel.addEventListener('apex-chart-created', resolve, { once: true })
  );
  parent.appendChild(panel);
  if (parent === document.body) made.push(panel);
  if (panel.mode === 'dialog') panel.show();
  await created;
  await panel.updateComplete;
  return panel;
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

/** The Format checkbox labelled `label`. */
function formatCheckbox(menu: HTMLElement, label: string): HTMLInputElement {
  return [...menu.querySelectorAll('[part="format-row"]')]
    .find((row) => row.textContent?.includes(label))!
    .querySelector('input')!;
}

describe('enterprise overlays: stacking, light dismiss and what moves them', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
    ApexGridChart.register();
  });

  afterEach(async () => {
    await resetMouse();
    for (const dialog of document.querySelectorAll('dialog')) if (dialog.open) dialog.close();
    for (const el of made.splice(0)) el.remove();
    const leftovers = '.apex-grid-context-menu, apex-grid-chart, [part^="chart-range"]';
    for (const el of document.querySelectorAll(leftovers)) el.remove();
    removeLayers();
    affordance()?.remove();
    window.scrollTo(0, 0);
    await setViewport({ width: 800, height: 600 });
  });

  describe('the context menu and the chart popovers', () => {
    it('paints the context menu above a Format popover opened before it', async () => {
      await setViewport({ width: 1280, height: 900 });
      const grid = await mount();
      const panel = await mountPanel(grid, { mode: 'dialog' });
      const format = await openFormat(panel);
      // From the keyboard: no press, so the popover stays open under the menu.
      menuKey(cellElement(grid, 1, 'name'));
      const menu = contextMenu()!;
      expect(mountedIn(menu)).to.equal(document.body);
      expect(inTopLayer(format), 'Format still open').to.equal(true);
      // Laid over the middle of the popover.
      const f = format.getBoundingClientRect();
      menu.style.left = `${Math.round(f.left + 10)}px`;
      menu.style.top = `${Math.round(f.top + 10)}px`;
      const items = [...menu.querySelectorAll<HTMLElement>('.agcm-item')];
      expect(items.length).to.be.greaterThan(2);
      for (const item of items) expect(hits(item), item.textContent!.trim()).to.equal(true);
      expect(inTopLayer(menu), 'in the top layer').to.equal(true);
      // A frame of the popover's own tracking does not lift it back over the menu.
      await frames(2);
      expect(hits(items[0])).to.equal(true);
    });

    it('closes Format on a right-click on the grid, so the menu it opens takes the clicks', async () => {
      await setViewport({ width: 1280, height: 900 });
      const grid = await mount();
      const panel = await mountPanel(grid, { mode: 'dialog' });
      const format = await openFormat(panel);
      await sendMouse({
        type: 'click',
        button: 'right',
        position: center(cellElement(grid, 2, 'q1')),
      });
      await panel.updateComplete;
      expect(inTopLayer(format), 'Format closed').to.equal(false);
      expect(part(panel, 'format-button').getAttribute('aria-expanded')).to.equal('false');
      const hide = [...contextMenu()!.querySelectorAll<HTMLElement>('.agcm-item')].find(
        (b) => b.textContent?.trim() === 'Hide column'
      )!;
      await sendMouse({ type: 'click', position: center(hide) });
      await grid.updateComplete;
      expect(grid.columns.find((c) => c.key === 'q1')!.hidden).to.equal(true);
    });

    it('keeps Format open for a press inside it and on its toggle, and closes it elsewhere', async () => {
      await setViewport({ width: 1280, height: 900 });
      const grid = await mount();
      const panel = await mountPanel(grid, { mode: 'dialog' });
      const format = await openFormat(panel);
      await sendMouse({ type: 'click', position: center(formatCheckbox(format, 'Gridlines')) });
      await panel.updateComplete;
      expect(inTopLayer(format), 'a press inside').to.equal(true);
      expect(panel.format.gridlines).to.equal(false);
      // The toggle closes it with its click, and opens it again.
      await sendMouse({ type: 'click', position: center(part(panel, 'format-button')) });
      await panel.updateComplete;
      expect(inTopLayer(format), 'the toggle closes it').to.equal(false);
      await sendMouse({ type: 'click', position: center(part(panel, 'format-button')) });
      await panel.updateComplete;
      await frames(1);
      expect(inTopLayer(format), 'and opens it').to.equal(true);
      // A press on the chart dialog's own chart, clear of the popover, is outside it.
      const canvas = part(panel, 'canvas').getBoundingClientRect();
      const at: [number, number] = [Math.round(canvas.left + 6), Math.round(canvas.bottom - 6)];
      expect(format.contains(document.elementFromPoint(...at))).to.equal(false);
      await sendMouse({ type: 'click', position: at });
      await panel.updateComplete;
      expect(inTopLayer(format), 'a press outside').to.equal(false);
    });

    it('stays open and follows while the dialog is dragged by its header or resized by its grip', async () => {
      await setViewport({ width: 1280, height: 900 });
      const grid = await mount();
      const panel = await mountPanel(grid, { mode: 'dialog' });
      const format = await openFormat(panel);
      const offset = () => {
        const m = format.getBoundingClientRect();
        const t = part(panel, 'format-button').getBoundingClientRect();
        return [Math.round(m.right - t.right), Math.round(m.top - t.bottom)];
      };
      const before = offset();
      const drag = async (from: [number, number], dx: number, dy: number) => {
        await sendMouse({ type: 'move', position: from });
        await sendMouse({ type: 'down' });
        for (let i = 1; i <= 4; i += 1) {
          await sendMouse({ type: 'move', position: [from[0] + dx * i, from[1] + dy * i] });
          await frames(1);
        }
        await sendMouse({ type: 'up' });
        await panel.updateComplete;
        await frames(2);
      };
      const box = () => part(panel, 'panel').getBoundingClientRect();
      // By the move handle, and by the heading (the header drags from anywhere but its buttons).
      const start = box();
      await drag(center(part(panel, 'move-handle')), -20, 15);
      expect(box().left, 'the panel moved').to.be.below(start.left - 40);
      expect(inTopLayer(format), 'open after a move-handle drag').to.equal(true);
      expect(offset(), 'on its toggle').to.eql(before);
      const moved = box();
      await drag(center(part(panel, 'heading')), 0, -10);
      expect(box().top, 'moved again').to.be.below(moved.top - 20);
      expect(inTopLayer(format), 'open after a header drag').to.equal(true);
      const width = box().width;
      await drag(center(part(panel, 'resize-handle')), 10, 5);
      expect(box().width, 'the panel grew').to.be.above(width + 20);
      expect(inTopLayer(format), 'open after a resize').to.equal(true);
      expect(offset(), 'still on its toggle').to.eql(before);
      // A button in the header is not where a drag starts: a press there is outside. (Pressed by
      // events on it, as the popover may now sit over it.)
      const backToGrid = part(panel, 'back-to-grid');
      for (const type of ['pointerdown', 'pointerup']) {
        backToGrid.dispatchEvent(
          new PointerEvent(type, { pointerId: 1, bubbles: true, composed: true, cancelable: true })
        );
      }
      await panel.updateComplete;
      expect(inTopLayer(format), 'Back to grid closes it').to.equal(false);
    });

    it('closes on a tap outside it but not on a touch pan that starts outside it', async () => {
      await setViewport({ width: 1280, height: 900 });
      const grid = await mount();
      const panel = await mountPanel(grid, { mode: 'dialog' });
      const format = await openFormat(panel);
      const cell = cellElement(grid, 1, 'name');
      const [x, y] = center(cell);
      const touch = (type: string, pointerId: number, at = y) =>
        cell.dispatchEvent(
          new PointerEvent(type, {
            pointerId,
            pointerType: 'touch',
            isPrimary: true,
            clientX: x,
            clientY: at,
            bubbles: true,
            composed: true,
            cancelable: type !== 'pointercancel',
          })
        );
      // A pan: down, then the browser takes the gesture over and cancels the pointer.
      touch('pointerdown', 11);
      touch('pointercancel', 11, y - 120);
      touch('pointerup', 11, y - 120);
      await panel.updateComplete;
      expect(inTopLayer(format), 'open after a pan').to.equal(true);
      // The release of another pointer does not finish a press it never made.
      touch('pointerdown', 12);
      touch('pointerup', 13);
      await panel.updateComplete;
      expect(inTopLayer(format), 'open after another pointer lifts').to.equal(true);
      touch('pointerup', 12);
      await panel.updateComplete;
      expect(inTopLayer(format), 'a tap closes it').to.equal(false);
    });

    it('stays open for a press that goes down outside and comes up on it', async () => {
      await setViewport({ width: 1280, height: 900 });
      const grid = await mount();
      const panel = await mountPanel(grid, { mode: 'dialog' });
      const format = await openFormat(panel);
      const at = center(part(panel, 'canvas'));
      const [cx, cy] = [part(panel, 'canvas').getBoundingClientRect().left + 6, at[1]];
      expect(format.contains(document.elementFromPoint(cx, cy))).to.equal(false);
      await sendMouse({ type: 'move', position: [Math.round(cx), Math.round(cy)] });
      await sendMouse({ type: 'down' });
      await sendMouse({ type: 'move', position: center(formatCheckbox(format, 'Gridlines')) });
      await sendMouse({ type: 'up' });
      await panel.updateComplete;
      expect(inTopLayer(format)).to.equal(true);
    });

    it('knows a press on its popover by where it lands inside a closed shadow root', async () => {
      await setViewport({ width: 1280, height: 900 });
      const grid = await mount(undefined, '240px');
      const host = add(document.createElement('div'));
      const root = host.attachShadow({ mode: 'closed' });
      const panel = await mountPanel(grid, { mode: 'inline', source: 'view' }, root);
      const format = await openFormat(panel);
      await sendMouse({ type: 'click', position: center(formatCheckbox(format, 'Gridlines')) });
      await panel.updateComplete;
      expect(inTopLayer(format), 'a press on the popover').to.equal(true);
      expect(panel.format.gridlines).to.equal(false);
      await sendMouse({ type: 'click', position: center(cellElement(grid, 1, 'name')) });
      await panel.updateComplete;
      expect(inTopLayer(format), 'a press on the grid').to.equal(false);
    });

    it('stops listening once no popover is open and when the panel leaves', async () => {
      const grid = await mount();
      const panel = await mountPanel(grid, { mode: 'dialog' });
      const added: string[] = [];
      const removed: string[] = [];
      const doc = document as Document & Record<string, unknown>;
      const { addEventListener: add0, removeEventListener: remove0 } = document;
      doc.addEventListener = function (this: Document, type: string, ...rest: unknown[]) {
        added.push(type);
        return (add0 as (...args: unknown[]) => void).call(this, type, ...rest);
      } as typeof document.addEventListener;
      doc.removeEventListener = function (this: Document, type: string, ...rest: unknown[]) {
        removed.push(type);
        return (remove0 as (...args: unknown[]) => void).call(this, type, ...rest);
      } as typeof document.removeEventListener;
      try {
        await openFormat(panel);
        await frames(3);
        expect(
          added.filter((t) => t === 'pointerdown'),
          'added once'
        ).to.have.length(1);
        part(panel, 'format-button').click();
        await panel.updateComplete;
        expect(
          removed.filter((t) => t === 'pointerdown'),
          'closed'
        ).to.have.length(1);
        await openFormat(panel);
        panel.remove();
        expect(
          removed.filter((t) => t === 'contextmenu'),
          'removed'
        ).to.have.length(2);
      } finally {
        // Back to the prototype's.
        Reflect.deleteProperty(document, 'addEventListener');
        Reflect.deleteProperty(document, 'removeEventListener');
      }
    });

    it('keeps an open popover above its panel when the grid moves into a modal dialog', async () => {
      await setViewport({ width: 1280, height: 900 });
      const grid = await mount();
      grid.selectRange({ row: 0, column: 'region' }, { row: 3, column: 'q1' });
      chartShortcut(grid);
      const panel = document.querySelector<ApexGridChart>('apex-grid-chart')!;
      await panel.updateComplete;
      await frames(2);
      const format = await openFormat(panel);
      const dialog = add(document.createElement('dialog'));
      dialog.style.width = '700px';
      dialog.showModal();
      dialog.appendChild(grid);
      await settle(grid);
      await frames(2);
      expect(mountedIn(panel)).to.equal(dialog);
      expect(inTopLayer(panel), 'the panel is in the top layer').to.equal(true);
      expect(inTopLayer(format), 'Format came back').to.equal(true);
      const box = part(panel, 'panel').getBoundingClientRect();
      const covered = [...format.querySelectorAll<HTMLElement>('input, select')]
        .filter((control) => control.getClientRects().length > 0)
        .filter((control) => {
          control.scrollIntoView({ block: 'nearest' });
          const [x, y] = center(control);
          // Only where the popover lies over its own panel can the panel cover it.
          if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
          const hit = document.elementFromPoint(x, y);
          return !(hit && (control.contains(hit) || control.closest('label')?.contains(hit)));
        });
      expect(covered.map((c) => c.closest('label')?.textContent?.trim())).to.eql([]);
    });
  });

  describe('the charted-range outline and the Create chart button', () => {
    /** The outline's top against the top of the charted range's first cell. */
    function outlineGap(grid: Grid): number {
      const outline = document.querySelector<HTMLElement>('[part="chart-range-outline"]')!;
      expect(outline.style.display).to.equal('block');
      return Math.round(
        outline.getBoundingClientRect().top - cellElement(grid, 1, 'q1').getBoundingClientRect().top
      );
    }

    it('follows the chrome over the body when it changes size and the grid does not', async () => {
      const grid = await mount();
      grid.selectRange({ row: 1, column: 'q1' }, { row: 4, column: 'q2' });
      chartShortcut(grid);
      await frames();
      expect(outlineGap(grid)).to.equal(0);
      const button = affordance()!;
      expect(shown(button)).to.equal(true);
      // The toolbar grows a row (as it does when it wraps): the rows move down, nothing scrolls,
      // and the grid keeps its size.
      const toolbar = grid.renderRoot.querySelector<HTMLElement>('[part~="toolbar-host"]')!;
      const size = grid.getBoundingClientRect().height;
      toolbar.style.paddingBlockEnd = '40px';
      await frames();
      expect(grid.getBoundingClientRect().height).to.equal(size);
      expect(outlineGap(grid), 'the outline moved with its cells').to.equal(0);
    });

    it('watches the chrome a later render adds, and stops when the grid leaves', async () => {
      const grid = await mount();
      grid.selectRange({ row: 1, column: 'q1' }, { row: 4, column: 'q2' });
      chartShortcut(grid);
      await frames();
      grid.pagination = { enabled: true, pageSize: 10 };
      await settle(grid);
      const paginator = grid.renderRoot.querySelector<HTMLElement>('[part~="paginator-host"]')!;
      // A detach drops the button and the next placement makes a new one: read it each time.
      const bottom = () => {
        const button = affordance()!;
        expect(shown(button), 'the button is shown').to.equal(true);
        return Math.round(button.getBoundingClientRect().bottom);
      };
      const before = bottom();
      expect(before).to.be.at.most(Math.round(paginator.getBoundingClientRect().top));
      paginator.style.paddingBlockStart = '30px';
      await frames();
      expect(bottom(), 'the button stays above the taller paginator').to.equal(before - 30);
      // Moved: still watched from the new place, with no render.
      const box = add(document.createElement('div'));
      box.appendChild(grid);
      await frames();
      paginator.style.paddingBlockStart = '0px';
      await frames();
      expect(bottom()).to.equal(before);
    });

    it('hides the button when an ancestor turns invisible, with no scroll or resize', async () => {
      const wrap = add(document.createElement('div'));
      const grid = await mount(wrap);
      grid.selectRange({ row: 0, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      expect(shown(affordance())).to.equal(true);
      wrap.style.visibility = 'hidden';
      await frames();
      expect(shown(affordance()), 'over an invisible grid').to.equal(false);
      wrap.style.visibility = '';
      await frames();
      expect(shown(affordance())).to.equal(true);
    });

    it('places the button once a frame however many range changes come before it', async () => {
      const grid = await mount();
      grid.selectRange({ row: 0, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      const original = Document.prototype.elementsFromPoint;
      let calls = 0;
      Document.prototype.elementsFromPoint = function (this: Document, x: number, y: number) {
        calls += 1;
        return original.call(this, x, y);
      };
      try {
        for (let row = 1; row <= 5; row += 1) {
          grid.selectRange({ row, column: 'q1' }, { row: row + 3, column: 'q2' });
          // And a page scroll, which may move page content over the button: a range change
          // alone leaves the button's box and the page around it as they were, and skips the test.
          window.dispatchEvent(new Event('scroll'));
        }
        expect(calls, 'no layout read inside the change').to.equal(0);
        await nextFrame();
        await nextFrame();
        // One placement: the hit test of the button's four corners.
        expect(calls).to.equal(4);
        expect(shown(affordance())).to.equal(true);
      } finally {
        Document.prototype.elementsFromPoint = original;
      }
    });

    it('keeps the button on screen on a quirks-mode page that scrolls', async () => {
      // The runner page has no doctype: its root reports the whole page as its client box.
      expect(document.compatMode).to.equal('BackCompat');
      await setViewport({ width: 900, height: 600 });
      const grid = await mount(undefined, '1200px');
      const spacer = add(document.createElement('div'));
      spacer.style.height = '800px';
      grid.selectRange({ row: 1, column: 'q1' }, { row: 3, column: 'q2' });
      await frames();
      expect(document.documentElement.clientHeight).to.be.greaterThan(innerHeight);
      const button = affordance()!;
      expect(shown(button)).to.equal(true);
      const b = button.getBoundingClientRect();
      expect(b.bottom, 'above the bottom of the viewport').to.be.at.most(innerHeight);
      expect(hits(button)).to.equal(true);
    });
  });
});
