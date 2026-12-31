import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration, GridRowReorderingConfiguration } from 'apex-grid';
import { ApexGridEnterprise, enterpriseModules } from '../src/index.js';
import { settle } from './settle.js';

// The core long-press rule on the enterprise surfaces: a finger that rests on
// a cell arms a range drag, a still long press opens the context menu the
// platform fired during the hold (on a cell, a reorderable header and a
// whole-row reorder row), and a pen drags like a mouse unless the device has
// a touch screen. Real touch cannot be sent from here: these drive the
// handlers with synthetic pointer events, and a CDP touch probe covers the
// real gesture.

interface Row {
  id: number;
  name: string;
  amount: number;
  score: number;
}

const columns: ColumnConfiguration<Row>[] = [
  { key: 'id', type: 'number', width: '100px' },
  { key: 'name', type: 'string', width: '120px' },
  { key: 'amount', type: 'number', width: '120px' },
  { key: 'score', type: 'number', width: '120px' },
];

const rows = (count = 20): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: String.fromCharCode(65 + (i % 26)),
    amount: (i + 1) * 10,
    score: (i + 1) * 100,
  }));

type Grid = ApexGridEnterprise<Row>;

/** Just past the hold (TOUCH_HOLD_MS is 350). */
const HOLD = 420;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function mount(
  options: { columnReordering?: boolean; rowReordering?: GridRowReorderingConfiguration } = {}
): Promise<Grid> {
  const parent = document.createElement('div');
  Object.assign(parent.style, { height: '400px', width: '700px' });
  const grid = await fixture<Grid>(
    html`<apex-grid-enterprise
      style="height: 100%"
      ?column-reordering=${options.columnReordering ?? false}
      .rowReordering=${options.rowReordering}
      .data=${rows()}
      .columns=${columns}
    ></apex-grid-enterprise>`,
    { parentNode: parent }
  );
  await settle(grid);
  return grid;
}

function cellAt(grid: Grid, rowIndex: number, key: keyof Row): HTMLElement {
  const row = grid.rows.find((r) => r.index === rowIndex)!;
  return row.cells.find((cell) => String(cell.column.key) === key) as unknown as HTMLElement;
}

function headerAt(grid: Grid, key: keyof Row): HTMLElement {
  const headerRow = grid.renderRoot.querySelector('apex-grid-header-row')!;
  return [...headerRow.shadowRoot!.querySelectorAll('apex-grid-header')].find(
    (h) => String((h as unknown as { column: { key: string } }).column.key) === key
  ) as HTMLElement;
}

const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2 };
};

let nextId = 40;

/** One finger (or pen): synthetic pointer events sharing a pointer id. */
function finger(pointerType: 'touch' | 'pen' = 'touch') {
  const pointerId = nextId++;
  const fire = (target: EventTarget, type: string, x: number, y: number) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        composed: true,
        cancelable: true,
        pointerId,
        pointerType,
        isPrimary: true,
        button: type === 'pointermove' ? -1 : 0,
        buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0,
        clientX: x,
        clientY: y,
      })
    );
  return {
    pointerId,
    down: (el: Element, at = centre(el)) => fire(el, 'pointerdown', at.x, at.y),
    move: (el: Element, at = centre(el)) => fire(el, 'pointermove', at.x, at.y),
    up: (el: EventTarget, at: { x: number; y: number }) => fire(el, 'pointerup', at.x, at.y),
    cancel: (el: EventTarget, at: { x: number; y: number }) =>
      fire(el, 'pointercancel', at.x, at.y),
  };
}

/** The platform's long-press menu, as Android fires it while the finger rests. */
function longPressMenu(target: EventTarget, at: { x: number; y: number }) {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    composed: true,
    cancelable: true,
    clientX: at.x,
    clientY: at.y,
  });
  target.dispatchEvent(event);
  return event;
}

function touchMoveCancelled(target: EventTarget) {
  const move = new TouchEvent('touchmove', { bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(move);
  return move.defaultPrevented;
}

const menus = () => document.querySelectorAll('.apex-grid-context-menu');
const menuItem = (label: string) =>
  [...document.querySelectorAll('.apex-grid-context-menu .agcm-item')].some(
    (b) => b.textContent?.replace('›', '').trim() === label
  );

async function withTouchPoints(points: number, body: () => Promise<void> | void) {
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: points });
  try {
    await body();
  } finally {
    Reflect.deleteProperty(navigator, 'maxTouchPoints');
  }
}

function rangeEvents(grid: Grid) {
  const counter = { fired: 0 };
  grid.addEventListener('apex-range-changed', () => {
    counter.fired += 1;
  });
  return counter;
}

const activeOf = (grid: Grid) =>
  (grid as unknown as { stateController: { active: { column: string; row: number } } })
    .stateController.active;

describe('Touch long press (enterprise)', function () {
  this.timeout(15000);
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
  });
  afterEach(() => {
    for (const m of menus()) m.remove();
    fixtureCleanup();
  });

  describe('range selection', () => {
    it('a long press anchors a range on the cell, in one range event, before the finger lifts', async () => {
      const grid = await mount();
      grid.selectRange({ row: 5, column: 'id' }, { row: 6, column: 'score' });
      await settle(grid);
      const counter = rangeEvents(grid);
      const f = finger();
      f.down(cellAt(grid, 1, 'name'));
      expect(touchMoveCancelled(grid), 'a swipe may still pan').to.equal(false);
      await pause(HOLD);
      expect(grid.getSelectionRanges()).to.eql([{ top: 1, bottom: 1, left: 1, right: 1 }]);
      expect(activeOf(grid)).to.eql({ column: 'name', row: 1 });
      expect(counter.fired).to.equal(1);
      expect(touchMoveCancelled(grid), 'armed: the touch moves are held').to.equal(true);
      f.up(cellAt(grid, 1, 'name'), centre(cellAt(grid, 1, 'name')));
      expect(counter.fired, 'a still release changes no range').to.equal(1);
      expect(touchMoveCancelled(grid), 'released').to.equal(false);
    });

    it('dragging the armed press extends the range and opens no menu', async () => {
      const grid = await mount();
      const counter = rangeEvents(grid);
      const from = cellAt(grid, 1, 'name');
      const f = finger();
      f.down(from);
      await pause(HOLD);
      expect(longPressMenu(from, centre(from)).defaultPrevented, 'held back').to.equal(true);
      f.move(cellAt(grid, 2, 'amount'));
      f.move(cellAt(grid, 3, 'amount'));
      expect(grid.getSelectionRanges()).to.eql([{ top: 1, bottom: 3, left: 1, right: 2 }]);
      const to = cellAt(grid, 3, 'amount');
      f.up(to, centre(to));
      expect(grid.getSelectionRanges()).to.eql([{ top: 1, bottom: 3, left: 1, right: 2 }]);
      expect(menus(), 'a drag gives the menu up').to.have.length(0);
      expect(counter.fired).to.be.greaterThan(1);
    });

    it('a long press lifted where it rested opens the context menu at the press point', async () => {
      const grid = await mount();
      const counter = rangeEvents(grid);
      const cell = cellAt(grid, 2, 'amount');
      const at = centre(cell);
      const reached: number[] = [];
      grid.addEventListener('contextmenu', (event) => reached.push(event.clientX));
      const f = finger();
      f.down(cell, at);
      await pause(HOLD);
      longPressMenu(cell, at);
      expect(menus(), 'not mid-press').to.have.length(0);
      f.up(cell, { x: at.x + 3, y: at.y + 2 });
      expect(menus()).to.have.length(1);
      expect(menuItem('Copy'), 'the cell menu').to.equal(true);
      expect(reached).to.eql([at.x]);
      expect(grid.getSelectionRanges()).to.eql([{ top: 2, bottom: 2, left: 2, right: 2 }]);
      expect(counter.fired).to.equal(1);
    });

    it('a long press lifted off the cells ends the drag there, with its menu', async () => {
      const grid = await mount();
      const cell = cellAt(grid, 2, 'amount');
      const at = centre(cell);
      const f = finger();
      f.down(cell, at);
      await pause(HOLD);
      longPressMenu(cell, at);
      f.up(document.body, at);
      expect(menus()).to.have.length(1);
      expect(touchMoveCancelled(grid)).to.equal(false);
    });

    it('a long press the browser cancels keeps its range and opens no menu', async () => {
      const grid = await mount();
      const cell = cellAt(grid, 2, 'amount');
      const at = centre(cell);
      const f = finger();
      f.down(cell, at);
      await pause(HOLD);
      longPressMenu(cell, at);
      f.cancel(cell, at);
      expect(menus()).to.have.length(0);
      expect(grid.getSelectionRanges()).to.eql([{ top: 2, bottom: 2, left: 2, right: 2 }]);
      expect(touchMoveCancelled(grid)).to.equal(false);
    });

    it('a pan is no range drag, however long the finger stays down', async () => {
      const grid = await mount();
      grid.selectRange({ row: 5, column: 'id' });
      await settle(grid);
      const counter = rangeEvents(grid);
      const cell = cellAt(grid, 1, 'name');
      const at = centre(cell);
      const f = finger();
      f.down(cell, at);
      f.move(cell, { x: at.x, y: at.y + 30 });
      await pause(HOLD);
      expect(touchMoveCancelled(grid)).to.equal(false);
      f.up(cell, { x: at.x, y: at.y + 30 });
      expect(grid.getSelectionRanges()).to.eql([{ top: 5, bottom: 5, left: 0, right: 0 }]);
      expect(counter.fired).to.equal(0);
    });

    it('a tap still selects on its pointerup', async () => {
      const grid = await mount();
      const counter = rangeEvents(grid);
      const cell = cellAt(grid, 4, 'score');
      const f = finger();
      f.down(cell);
      expect(counter.fired).to.equal(0);
      f.up(cell, centre(cell));
      expect(grid.getSelectionRanges()).to.eql([{ top: 4, bottom: 4, left: 3, right: 3 }]);
      expect(counter.fired).to.equal(1);
      await pause(HOLD);
      expect(touchMoveCancelled(grid), 'a tap arms nothing').to.equal(false);
    });

    it('a grid with range selection off holds no touches', async () => {
      const grid = await mount();
      grid.rangeSelection = false;
      await settle(grid);
      const f = finger();
      const cell = cellAt(grid, 1, 'name');
      f.down(cell);
      await pause(HOLD);
      expect(touchMoveCancelled(grid)).to.equal(false);
      f.up(cell, centre(cell));
      grid.rangeSelection = true;
      await settle(grid);
      const g = finger();
      g.down(cell);
      await pause(HOLD);
      expect(touchMoveCancelled(grid), 'back on').to.equal(true);
      g.up(cell, centre(cell));
    });

    it('range selection turned off while the finger rests drops the press', async () => {
      const grid = await mount();
      const counter = rangeEvents(grid);
      const cell = cellAt(grid, 1, 'name');
      const at = centre(cell);
      const f = finger();
      f.down(cell, at);
      grid.rangeSelection = false;
      await settle(grid);
      await pause(HOLD);
      expect(grid.getSelectionRanges()).to.eql([]);
      expect(counter.fired).to.equal(0);
      expect(touchMoveCancelled(grid)).to.equal(false);
      longPressMenu(cell, at);
      expect(menus(), 'the menu is not held back').to.have.length(1);
      f.up(cell, at);
      expect(menus()).to.have.length(1);
    });

    it('a pen on a desktop drag-selects at once, like a mouse', async () => {
      const grid = await mount();
      await withTouchPoints(0, () => {
        const f = finger('pen');
        f.down(cellAt(grid, 1, 'name'));
        expect(grid.getSelectionRanges(), 'applied at pointerdown').to.eql([
          { top: 1, bottom: 1, left: 1, right: 1 },
        ]);
        f.move(cellAt(grid, 3, 'amount'));
        const to = cellAt(grid, 3, 'amount');
        f.up(to, centre(to));
        expect(grid.getSelectionRanges()).to.eql([{ top: 1, bottom: 3, left: 1, right: 2 }]);
      });
    });

    it('a pen on a touch screen waits for its pointerup like a finger', async () => {
      const grid = await mount();
      grid.selectRange({ row: 5, column: 'id' });
      await settle(grid);
      await withTouchPoints(2, () => {
        const f = finger('pen');
        const cell = cellAt(grid, 1, 'name');
        f.down(cell);
        expect(grid.getSelectionRanges()).to.eql([{ top: 5, bottom: 5, left: 0, right: 0 }]);
        f.up(cell, centre(cell));
        expect(grid.getSelectionRanges()).to.eql([{ top: 1, bottom: 1, left: 1, right: 1 }]);
      });
    });

    it('a long press in an open editor arms nothing: the browser keeps its menu and the moves', async () => {
      const parent = document.createElement('div');
      Object.assign(parent.style, { height: '400px', width: '700px' });
      const grid = await fixture<Grid>(
        html`<apex-grid-enterprise
          style="height: 100%"
          .data=${rows()}
          .columns=${columns.map((c) => ({ ...c, editable: true }))}
          .editing=${{ enabled: true }}
        ></apex-grid-enterprise>`,
        { parentNode: parent }
      );
      await settle(grid);
      expect(await grid.editCell(2, 'name')).to.equal(true);
      await settle(grid);
      const cell = cellAt(grid, 2, 'name') as HTMLElement & { editing: boolean };
      const input = cell.shadowRoot!.querySelector('input')!;
      const ranges = grid.getSelectionRanges();
      const counter = rangeEvents(grid);
      const at = centre(input);
      const f = finger();
      f.down(input, at);
      await pause(HOLD);
      expect(touchMoveCancelled(grid), 'the caret keeps its moves').to.equal(false);
      expect(longPressMenu(input, at).defaultPrevented, 'paste and spellcheck').to.equal(false);
      expect(menus()).to.have.length(0);
      f.move(input, { x: at.x + 60, y: at.y });
      f.up(input, { x: at.x + 60, y: at.y });
      expect(counter.fired, 'no range anchored or dragged').to.equal(0);
      expect(grid.getSelectionRanges()).to.eql(ranges);
      expect(cell.editing).to.equal(true);
    });

    it('a long press on a link in a cell keeps the link menu, and a tap on it still selects', async () => {
      const parent = document.createElement('div');
      Object.assign(parent.style, { height: '400px', width: '700px' });
      const linked = columns.map((c) =>
        c.key === 'name'
          ? { ...c, cellTemplate: (ctx: { value: unknown }) => html`<a href="#r">${ctx.value}</a>` }
          : c
      ) as ColumnConfiguration<Row>[];
      const grid = await fixture<Grid>(
        html`<apex-grid-enterprise
          style="height: 100%"
          .contextMenu=${false}
          .data=${rows()}
          .columns=${linked}
        ></apex-grid-enterprise>`,
        { parentNode: parent }
      );
      await settle(grid);
      const link = cellAt(grid, 2, 'name').shadowRoot!.querySelector('a')!;
      const at = centre(link);
      const f = finger();
      f.down(link, at);
      await pause(HOLD);
      expect(touchMoveCancelled(grid)).to.equal(false);
      expect(longPressMenu(link, at).defaultPrevented, 'open or copy the link').to.equal(false);
      f.up(link, at);
      expect(grid.getSelectionRanges(), 'lifted where it rested').to.eql([
        { top: 2, bottom: 2, left: 1, right: 1 },
      ]);
    });

    it('a second finger leaves the gesture to the browser: neither press arms', async () => {
      const grid = await mount();
      grid.selectRange({ row: 5, column: 'id' });
      await settle(grid);
      const counter = rangeEvents(grid);
      const a = finger();
      const b = finger();
      a.down(cellAt(grid, 1, 'name'));
      b.down(cellAt(grid, 3, 'amount'));
      await pause(HOLD);
      expect(touchMoveCancelled(grid), 'the pinch keeps its moves').to.equal(false);
      a.move(cellAt(grid, 2, 'amount'));
      b.move(cellAt(grid, 4, 'score'));
      a.up(cellAt(grid, 2, 'amount'), centre(cellAt(grid, 2, 'amount')));
      b.up(cellAt(grid, 4, 'score'), centre(cellAt(grid, 4, 'score')));
      expect(grid.getSelectionRanges()).to.eql([{ top: 5, bottom: 5, left: 0, right: 0 }]);
      expect(counter.fired).to.equal(0);
    });

    it('a second finger on an armed long press ends its drag and keeps the range it anchored', async () => {
      const grid = await mount();
      const counter = rangeEvents(grid);
      const a = finger();
      const b = finger();
      const from = cellAt(grid, 1, 'name');
      a.down(from);
      await pause(HOLD);
      expect(counter.fired).to.equal(1);
      longPressMenu(from, centre(from));
      b.down(cellAt(grid, 4, 'score'));
      expect(touchMoveCancelled(grid), 'the browser takes the gesture').to.equal(false);
      a.move(cellAt(grid, 3, 'amount'));
      b.up(cellAt(grid, 4, 'score'), centre(cellAt(grid, 4, 'score')));
      a.up(cellAt(grid, 3, 'amount'), centre(cellAt(grid, 3, 'amount')));
      expect(grid.getSelectionRanges()).to.eql([{ top: 1, bottom: 1, left: 1, right: 1 }]);
      expect(counter.fired).to.equal(1);
      expect(menus(), 'no menu from the dropped press').to.have.length(0);
    });

    it('another finger lifting leaves an armed long press dragging', async () => {
      const grid = await mount();
      const a = finger();
      const b = finger();
      a.down(cellAt(grid, 1, 'name'));
      await pause(HOLD);
      // A second finger outside the cells never reaches the range press.
      b.up(document.body, { x: 1, y: 1 });
      a.move(cellAt(grid, 3, 'amount'));
      expect(grid.getSelectionRanges()).to.eql([{ top: 1, bottom: 3, left: 1, right: 2 }]);
      a.up(cellAt(grid, 3, 'amount'), centre(cellAt(grid, 3, 'amount')));
      expect(touchMoveCancelled(grid)).to.equal(false);
    });
  });

  describe('the context menu on the reorder surfaces', () => {
    it('a still long press on a reorderable header opens the header menu, and moves nothing', async () => {
      const grid = await mount({ columnReordering: true });
      const header = headerAt(grid, 'name');
      const at = centre(header);
      const f = finger();
      f.down(header, at);
      await pause(HOLD);
      expect(header.hasAttribute('data-dragging'), 'armed').to.equal(true);
      expect(longPressMenu(header, at).defaultPrevented).to.equal(true);
      expect(menus()).to.have.length(0);
      f.up(document.body, at);
      expect(menus()).to.have.length(1);
      expect(menuItem('Copy'), 'the header menu').to.equal(false);
      expect(grid.columns.map((c) => c.key)).to.eql(['id', 'name', 'amount', 'score']);
      expect(header.hasAttribute('data-dragging')).to.equal(false);
    });

    it('a long press that drags a header reorders it and opens no menu', async () => {
      const grid = await mount({ columnReordering: true });
      const header = headerAt(grid, 'name');
      const at = centre(header);
      const target = headerAt(grid, 'amount').getBoundingClientRect();
      const f = finger();
      f.down(header, at);
      await pause(HOLD);
      longPressMenu(header, at);
      const drop = { x: target.left + target.width * 0.75, y: at.y };
      f.move(document.body, drop);
      await grid.updateComplete;
      await nextFrame();
      f.up(document.body, drop);
      expect(grid.columns.map((c) => c.key)).to.eql(['id', 'amount', 'name', 'score']);
      expect(menus()).to.have.length(0);
    });

    it('a still long press on a whole-row reorder row opens one cell menu, with range selection on', async () => {
      const grid = await mount({ rowReordering: { enabled: true, handle: false } });
      const cell = cellAt(grid, 2, 'name');
      const at = centre(cell);
      let reached = 0;
      grid.addEventListener('contextmenu', () => reached++);
      const f = finger();
      f.down(cell, at);
      await pause(HOLD);
      const reorder = (
        grid as unknown as { stateController: { rowReorder: { dragging: unknown } } }
      ).stateController.rowReorder;
      expect(reorder.dragging, 'the row lifted').to.equal(grid.pageItems[2]);
      expect(longPressMenu(cell, at).defaultPrevented).to.equal(true);
      f.up(cell, at);
      expect(reorder.dragging).to.equal(null);
      expect(menus()).to.have.length(1);
      expect(reached, 'one menu for the two holds on the press').to.equal(1);
      expect(menuItem('Copy')).to.equal(true);
      expect(grid.pageItems.map((r) => r.id).slice(0, 4)).to.eql([1, 2, 3, 4]);
    });
  });
});
