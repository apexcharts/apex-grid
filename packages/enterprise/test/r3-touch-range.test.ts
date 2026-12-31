import { expect, fixture, fixtureCleanup, html } from '@open-wc/testing';
import { sendKeys } from '@web/test-runner-commands';
import type { ColumnConfiguration, GridRowReorderingConfiguration } from 'apex-grid';
import { ApexGridEnterprise, enterpriseModules } from '../src/index.js';
import { settle } from './settle.js';

// The touch long-press range drag, after it arms: focus on the cell it
// pressed (as a tap or a mouse press leaves it), its touch moves held even
// once the virtualizer let the pressed row go, and the press-owner rule it
// shares with whole-row reorder. Real touch cannot be sent from here: these
// drive the handlers with synthetic pointer and touch events, and a CDP
// touch probe covers the real gesture.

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

const rows = (count: number): Row[] =>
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
  options: {
    count?: number;
    rowRecycling?: boolean;
    rowReordering?: GridRowReorderingConfiguration;
    columns?: ColumnConfiguration<Row>[];
  } = {}
): Promise<Grid> {
  const parent = document.createElement('div');
  Object.assign(parent.style, { height: '400px', width: '700px' });
  const grid = await fixture<Grid>(
    html`<apex-grid-enterprise
      style="height: 100%"
      .rowReordering=${options.rowReordering}
      .data=${rows(options.count ?? 20)}
      .columns=${options.columns ?? columns}
    ></apex-grid-enterprise>`,
    { parentNode: parent }
  );
  if (options.rowRecycling !== undefined) grid.rowRecycling = options.rowRecycling;
  await settle(grid);
  return grid;
}

function cellAt(grid: Grid, rowIndex: number, key: keyof Row): HTMLElement {
  const row = grid.rows.find((r) => r.index === rowIndex)!;
  return row.cells.find((cell) => String(cell.column.key) === key) as unknown as HTMLElement;
}

const centre = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + Math.min(20, r.width / 2), y: r.top + r.height / 2 };
};

let nextId = 140;

/** One finger: synthetic touch pointer events sharing a pointer id. */
function finger() {
  const pointerId = nextId++;
  const fire = (target: EventTarget, type: string, x: number, y: number) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        composed: true,
        cancelable: true,
        pointerId,
        pointerType: 'touch',
        isPrimary: true,
        button: type === 'pointermove' ? -1 : 0,
        buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0,
        clientX: x,
        clientY: y,
      })
    );
  return {
    down: (el: Element, at = centre(el)) => fire(el, 'pointerdown', at.x, at.y),
    move: (el: Element, at = centre(el)) => fire(el, 'pointermove', at.x, at.y),
    up: (el: EventTarget, at: { x: number; y: number }) => fire(el, 'pointerup', at.x, at.y),
  };
}

function touchMoveCancelled(target: EventTarget) {
  const move = new TouchEvent('touchmove', { bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(move);
  return move.defaultPrevented;
}

/** The focused element, looked up through open shadow roots. */
function deepActiveElement(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

const activeOf = (grid: Grid) =>
  (grid as unknown as { stateController: { active: { column: string; row: number } } })
    .stateController.active;

/** A copy aimed at the document, as a keyboard shortcut sends it with no text selected. */
function copyAtDocument(): string | null {
  const copy = new ClipboardEvent('copy', {
    clipboardData: new DataTransfer(),
    bubbles: true,
    cancelable: true,
  });
  document.body.dispatchEvent(copy);
  return copy.defaultPrevented ? (copy.clipboardData?.getData('text/plain') ?? '') : null;
}

describe('Touch long-press range drag (round 3)', function () {
  this.timeout(15000);
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
  });
  afterEach(() => fixtureCleanup());

  describe('focus after the long press', () => {
    for (const rowRecycling of [true, false]) {
      it(`rowRecycling ${rowRecycling}: the pressed cell takes focus, so the keyboard acts on the range`, async () => {
        const grid = await mount({ rowRecycling });
        (document.activeElement as HTMLElement | null)?.blur();
        const from = cellAt(grid, 1, 'name');
        const f = finger();
        f.down(from);
        await pause(HOLD);
        await settle(grid);
        expect(deepActiveElement(), 'the cell the press moved to').to.equal(
          cellAt(grid, 1, 'name')
        );
        f.move(cellAt(grid, 2, 'amount'));
        f.move(cellAt(grid, 3, 'amount'));
        const to = cellAt(grid, 3, 'amount');
        f.up(to, centre(to));
        expect(grid.getSelectionRanges()).to.eql([{ top: 1, bottom: 3, left: 1, right: 2 }]);
        expect(deepActiveElement()).to.equal(cellAt(grid, 1, 'name'));

        // The copy shortcut copies the range the finger drew.
        expect(copyAtDocument()).to.equal('B\t20\nC\t30\nD\t40');

        // An arrow moves the cursor from the active cell and collapses the range.
        await sendKeys({ press: 'ArrowDown' });
        await settle(grid);
        expect(activeOf(grid)).to.eql({ column: 'name', row: 2 });
        expect(grid.getSelectionRanges()).to.eql([{ top: 2, bottom: 2, left: 1, right: 1 }]);
      });
    }
  });

  describe('the pressed row scrolled away', () => {
    for (const rowRecycling of [true, false]) {
      it(`rowRecycling ${rowRecycling}: the touch moves stay held on the pressed cell until the finger lifts`, async () => {
        const grid = await mount({ count: 400, rowRecycling });
        const pressed = cellAt(grid, 1, 'name');
        const f = finger();
        f.down(pressed);
        await pause(HOLD);
        expect(touchMoveCancelled(pressed), 'armed').to.equal(true);
        // What the edge auto-scroll does during a long drag: the pressed row
        // leaves the rendered window. Without recycling its element leaves the
        // document, and the browser still aims the touch moves at it.
        grid.scrollTop = grid.scrollHeight;
        await settle(grid);
        await settle(grid);
        if (!rowRecycling) expect(pressed.isConnected, 'the pressed cell is gone').to.equal(false);
        expect(touchMoveCancelled(pressed), 'still held: no pan cancels the drag').to.equal(true);
        const last = grid.rows[grid.rows.length - 1] as unknown as Element;
        f.up(last, centre(last));
        expect(touchMoveCancelled(pressed), 'released').to.equal(false);
      });
    }
  });

  describe('the press-owner rule', () => {
    it('a long press on editable content in a cell arms neither the range nor the whole-row reorder', async () => {
      const editable = columns.map((c) =>
        c.key === 'name'
          ? {
              ...c,
              cellTemplate: (ctx: { value: unknown }) =>
                html`<span class="probe" contenteditable>${ctx.value}</span>`,
            }
          : c
      ) as ColumnConfiguration<Row>[];
      const grid = await mount({
        columns: editable,
        rowReordering: { enabled: true, handle: false },
      });
      grid.selectRange({ row: 5, column: 'id' });
      await settle(grid);
      const probe = cellAt(grid, 2, 'name').shadowRoot!.querySelector<HTMLElement>('.probe')!;
      const at = centre(probe);
      const f = finger();
      f.down(probe, at);
      await pause(HOLD);
      const reorder = (
        grid as unknown as { stateController: { rowReorder: { dragging: unknown } } }
      ).stateController.rowReorder;
      expect(reorder.dragging, 'no row lifted').to.equal(null);
      expect(grid.getSelectionRanges(), 'no range anchored').to.eql([
        { top: 5, bottom: 5, left: 0, right: 0 },
      ]);
      expect(touchMoveCancelled(probe), 'the caret keeps its moves').to.equal(false);
      f.up(probe, at);
      expect(reorder.dragging).to.equal(null);
    });
  });
});
