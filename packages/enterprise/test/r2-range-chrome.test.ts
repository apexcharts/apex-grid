import { aTimeout, expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration } from 'apex-grid';
import type { TemplateResult } from 'lit';
import { ApexGridEnterprise, enterpriseModules, type RangeBounds } from '../src/index.js';
import { settle as settleLayout } from './settle.js';

// A range and the row's own controls: a click on a row's checkbox, its
// expansion chevron or a group row's toggle moves the cursor to that row but
// leaves a dragged range alone, and the arrow keys that follow collapse it
// onto the cursor again. Holding an arrow redraws only the cells the
// one-cell range leaves and reaches, not every rendered cell.

interface Row {
  id: number;
  region: string;
  amount: number;
  score: number;
}

const columns: ColumnConfiguration<Row>[] = [
  { key: 'id', type: 'number' },
  { key: 'region' },
  { key: 'amount', type: 'number' },
  { key: 'score', type: 'number' },
];

const makeData = (count = 40): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    id: i,
    region: ['EMEA', 'AMER', 'APAC'][i % 3],
    amount: (i + 1) * 10,
    score: (i + 1) * 100,
  }));

type Grid = ApexGridEnterprise<Row>;

type CellEl = HTMLElement & { column: { key: string } };
type RowEl = HTMLElement & { index: number; cells: CellEl[]; presentedCell: HTMLElement | null };

interface Active {
  column: string;
  row: number;
  detail?: boolean;
}

interface Internals {
  stateController: {
    active: Active;
    module(id: string): {
      decorateCell(ctx: { rowIndex: number; column: { key: unknown } }): unknown;
    };
  };
  scrollContainer: HTMLElement;
}

const internals = (grid: Grid) => grid as unknown as Internals;
const activeOf = (grid: Grid) => ({ ...internals(grid).stateController.active });
const rowsOf = (grid: Grid) =>
  Array.from(internals(grid).scrollContainer.querySelectorAll('apex-grid-row')) as RowEl[];
const rowAt = (grid: Grid, index: number) => rowsOf(grid).find((row) => row.index === index);
const cellAt = (grid: Grid, index: number, key: string) =>
  rowAt(grid, index)?.cells.find((cell) => String(cell.column.key) === key);
const control = (grid: Grid, index: number, part: string) =>
  rowAt(grid, index)!.shadowRoot!.querySelector<HTMLElement>(`[part~="${part}"]`)!;

/** Cells of the rendered body rows that carry `data-range`, as `row:key`. */
const rangeCells = (grid: Grid) =>
  rowsOf(grid).flatMap((row) =>
    row.cells
      .filter((cell) => cell.hasAttribute('data-range'))
      .map((cell) => `${row.index}:${cell.column.key}`)
  );

function deepActive(): Element | null {
  let el: Element | null = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

const waitFor = async (check: () => boolean, ms = 1500) => {
  const end = performance.now() + ms;
  while (!check() && performance.now() < end) await aTimeout(16);
  return check();
};

async function settle(grid: Grid, frames = 3) {
  await grid.updateComplete;
  for (let i = 0; i < frames; i += 1) await nextFrame();
}

async function mount(template: TemplateResult): Promise<Grid> {
  const wrap = await fixture<HTMLDivElement>(
    html`<div style="height:420px;width:700px">${template}</div>`
  );
  const grid = wrap.querySelector('apex-grid-enterprise') as Grid;
  await settleLayout(grid);
  await waitFor(() => rowsOf(grid).length > 0);
  await settle(grid);
  return grid;
}

function pointer(cell: HTMLElement, type: 'pointerdown' | 'pointermove' | 'pointerup') {
  const rect = cell.getBoundingClientRect();
  cell.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      composed: true,
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' ? 0 : 1,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    })
  );
}

/** A mouse drag from one cell to another, as the browser reports it. */
async function drag(grid: Grid, from: [number, string], to: [number, string]) {
  const start = cellAt(grid, ...from)!;
  const end = cellAt(grid, ...to)!;
  pointer(start, 'pointerdown');
  pointer(end, 'pointermove');
  pointer(end, 'pointerup');
  // The click lands on what both ends share, the body: no cell to activate.
  internals(grid).scrollContainer.click();
  await settle(grid);
}

function press(target: Element, key: string, shiftKey = false) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, composed: true, cancelable: true })
  );
}

/** A button after the grid, to move focus out of it and back. */
function outsideButton(grid: Grid): HTMLButtonElement {
  const button = document.createElement('button');
  button.textContent = 'after';
  grid.parentElement!.append(button);
  return button;
}

function countRangeEvents(grid: Grid) {
  const counter = { fired: 0 };
  grid.addEventListener('apex-range-changed', () => {
    counter.fired += 1;
  });
  return counter;
}

const dragged: RangeBounds[] = [{ top: 1, bottom: 3, left: 2, right: 3 }];

describe('range selection and row controls', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
  });
  afterEach(() => fixtureCleanup());

  /**
   * Drags rows 1 to 3 over amount and score, clicks `target` on row `row`,
   * and checks the range, the events and the cursor. Returns the event counter.
   */
  async function clickKeepsRange(grid: Grid, row: number, target: () => HTMLElement) {
    await drag(grid, [1, 'amount'], [3, 'score']);
    expect(grid.getSelectionRanges(), 'dragged').to.eql(dragged);
    const counter = countRangeEvents(grid);
    const el = target();
    el.focus();
    el.click();
    expect(grid.getSelectionRanges(), 'range kept on the click').to.eql(dragged);
    expect(activeOf(grid).row, 'the cursor moved to the row').to.equal(row);
    await settle(grid);
    // The click hands focus to the row: that seeds nothing either.
    await waitFor(() => deepActive() !== el);
    expect(grid.getSelectionRanges(), 'range kept once focus moved').to.eql(dragged);
    expect(grid.getSelectionStats().count).to.equal(6);
    expect(counter.fired, 'no range event').to.equal(0);
    return counter;
  }

  it('a selection checkbox click keeps a dragged range; the next arrow collapses it', async () => {
    const grid = await mount(html`<apex-grid-enterprise
      .data=${makeData()}
      .columns=${columns}
      .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
    ></apex-grid-enterprise>`);
    const counter = await clickKeepsRange(grid, 6, () => control(grid, 6, 'selection-checkbox'));
    expect(
      grid.selectedRows.map((row) => row.id),
      'the click still selects the row'
    ).to.eql([6]);
    expect(activeOf(grid)).to.eql({ column: 'amount', row: 6 });
    await waitFor(() => deepActive() === cellAt(grid, 6, 'amount'));

    press(cellAt(grid, 6, 'amount')!, 'ArrowDown');
    expect(counter.fired, 'one event for the collapse').to.equal(1);
    expect(grid.getSelectionRanges()).to.eql([{ top: 7, bottom: 7, left: 2, right: 2 }]);
    await settle(grid);
    expect(rangeCells(grid)).to.eql(['7:amount']);
  });

  it('a row control click inside the range keeps it too', async () => {
    const grid = await mount(html`<apex-grid-enterprise
      .data=${makeData()}
      .columns=${columns}
      .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
    ></apex-grid-enterprise>`);
    await clickKeepsRange(grid, 2, () => control(grid, 2, 'selection-checkbox'));
  });

  it('an expansion chevron click (detail rows) keeps the range', async () => {
    const grid = await mount(html`<apex-grid-enterprise
      .data=${makeData()}
      .columns=${columns}
      .expansion=${{ enabled: true, detailTemplate: () => html`<p>detail</p>` }}
    ></apex-grid-enterprise>`);
    await clickKeepsRange(grid, 6, () => control(grid, 6, 'expansion-toggle'));
    expect(grid.expandedRows.map((row) => row.id)).to.eql([6]);
  });

  it('a master-detail chevron click keeps the range', async () => {
    const grid = await mount(html`<apex-grid-enterprise
      .data=${makeData()}
      .columns=${columns}
      .masterDetail=${{ columns: [{ key: 'sku' }], getDetailData: () => [{ sku: 'a' }] }}
    ></apex-grid-enterprise>`);
    await clickKeepsRange(grid, 6, () => control(grid, 6, 'expansion-toggle'));
    expect(grid.expandedRows.map((row) => row.id)).to.eql([6]);
  });

  it('a group row toggle click keeps the range', async () => {
    const grid = await mount(html`<apex-grid-enterprise
      .data=${makeData()}
      .columns=${columns}
      .groupBy=${['region']}
    ></apex-grid-enterprise>`);
    const header = rowsOf(grid)
      .filter((row) => row.presentedCell && row.index > 3)
      .sort((a, b) => a.index - b.index)[0];
    const index = header.index;
    await clickKeepsRange(
      grid,
      index,
      () => header.presentedCell!.querySelector<HTMLElement>('[part~="group-toggle"]')!
    );
  });

  it('a row control click with no range seeds none; the next arrow starts one', async () => {
    const grid = await mount(html`<apex-grid-enterprise
      .data=${makeData()}
      .columns=${columns}
      .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
    ></apex-grid-enterprise>`);
    const counter = countRangeEvents(grid);
    const box = control(grid, 4, 'selection-checkbox');
    box.focus();
    box.click();
    await settle(grid);
    expect(await waitFor(() => deepActive() === cellAt(grid, 4, 'id'))).to.equal(true);
    expect(grid.getSelectionBounds()).to.equal(null);
    expect(counter.fired).to.equal(0);

    press(cellAt(grid, 4, 'id')!, 'ArrowDown');
    expect(grid.getSelectionRanges()).to.eql([{ top: 5, bottom: 5, left: 0, right: 0 }]);
    expect(counter.fired).to.equal(1);
  });

  describe('the focus a row control click hands to the row', () => {
    const mountSelectable = () =>
      mount(html`<apex-grid-enterprise
        .data=${makeData()}
        .columns=${columns}
        .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
      ></apex-grid-enterprise>`);

    /** Moves focus out of the grid and back onto the cell at (`row`, `key`). */
    async function outAndBack(grid: Grid, row: number, key: string) {
      outsideButton(grid).focus();
      await settle(grid, 1);
      cellAt(grid, row, key)!.focus();
      await settle(grid, 1);
    }

    it('seeds nothing when it comes into the grid from outside', async () => {
      const grid = await mountSelectable();
      const counter = countRangeEvents(grid);
      (document.activeElement as HTMLElement | null)?.blur();
      // No focus on the checkbox first: the row's cell takes focus from outside.
      control(grid, 4, 'selection-checkbox').click();
      expect(await waitFor(() => deepActive() === cellAt(grid, 4, 'id'))).to.equal(true);
      expect(grid.getSelectionBounds()).to.equal(null);
      expect(counter.fired).to.equal(0);

      // Focus the user brings back later still seeds a range.
      await outAndBack(grid, 4, 'id');
      expect(grid.getSelectionRanges()).to.eql([{ top: 4, bottom: 4, left: 0, right: 0 }]);
      expect(counter.fired).to.equal(1);
    });

    it('leaves the next focus seed alone when focus stayed on the row', async () => {
      const grid = await mountSelectable();
      const cell = cellAt(grid, 4, 'region')!;
      cell.click();
      await settle(grid);
      press(cell, 'Escape');
      await settle(grid);
      expect(grid.getSelectionBounds(), 'cleared').to.equal(null);
      expect(deepActive()).to.equal(cell);
      const counter = countRangeEvents(grid);

      // The row's own checkbox: the cell it hands focus to already has it.
      control(grid, 4, 'selection-checkbox').click();
      await settle(grid);
      expect(deepActive()).to.equal(cell);
      expect(grid.getSelectionBounds()).to.equal(null);

      await outAndBack(grid, 4, 'region');
      expect(grid.getSelectionRanges()).to.eql([{ top: 4, bottom: 4, left: 1, right: 1 }]);
      expect(counter.fired).to.equal(1);
    });

    it('leaves the next focus seed alone when the checkbox held focus', async () => {
      const grid = await mountSelectable();
      const counter = countRangeEvents(grid);
      const box = control(grid, 4, 'selection-checkbox');
      // As a mouse press does: the checkbox takes focus, then the click moves it on.
      box.focus();
      box.click();
      expect(await waitFor(() => deepActive() === cellAt(grid, 4, 'id'))).to.equal(true);
      expect(grid.getSelectionBounds()).to.equal(null);

      await outAndBack(grid, 4, 'id');
      expect(grid.getSelectionRanges()).to.eql([{ top: 4, bottom: 4, left: 0, right: 0 }]);
      expect(counter.fired).to.equal(1);
    });
  });

  describe('Shift+Arrow after a row control click', () => {
    async function afterCheckbox(row: number) {
      const grid = await mount(html`<apex-grid-enterprise
        .data=${makeData()}
        .columns=${columns}
        .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
      ></apex-grid-enterprise>`);
      await clickKeepsRange(grid, row, () => control(grid, row, 'selection-checkbox'));
      await waitFor(() => deepActive() === cellAt(grid, row, 'amount'));
      return grid;
    }

    it('starts from the cursor when the cursor is outside the range', async () => {
      const grid = await afterCheckbox(8);
      const counter = countRangeEvents(grid);
      press(cellAt(grid, 8, 'amount')!, 'ArrowDown', true);
      expect(grid.getSelectionRanges()).to.eql([{ top: 8, bottom: 9, left: 2, right: 2 }]);
      expect(counter.fired).to.equal(1);
      expect(activeOf(grid).row, 'the cursor stays').to.equal(8);
      await settle(grid);
      expect(rangeCells(grid)).to.eql(['8:amount', '9:amount']);

      // From there on it extends that range as usual.
      press(cellAt(grid, 8, 'amount')!, 'ArrowRight', true);
      expect(grid.getSelectionRanges()).to.eql([{ top: 8, bottom: 9, left: 2, right: 3 }]);
    });

    it('leaves the range alone on a Shift key that extends nothing', async () => {
      const grid = await afterCheckbox(8);
      const counter = countRangeEvents(grid);
      press(cellAt(grid, 8, 'amount')!, 'A', true);
      expect(grid.getSelectionRanges()).to.eql(dragged);
      expect(grid.getSelectionStats().count).to.equal(6);
      expect(counter.fired).to.equal(0);
      press(cellAt(grid, 8, 'amount')!, 'ArrowDown', true);
      expect(grid.getSelectionRanges()).to.eql([{ top: 8, bottom: 9, left: 2, right: 2 }]);
    });

    it('extends the range as before when the cursor is inside it', async () => {
      const grid = await afterCheckbox(2);
      press(cellAt(grid, 2, 'amount')!, 'ArrowDown', true);
      expect(grid.getSelectionRanges()).to.eql([{ top: 1, bottom: 4, left: 2, right: 3 }]);
    });

    it('replaces the range with the cursor against the edge', async () => {
      const grid = await afterCheckbox(0);
      const counter = countRangeEvents(grid);
      press(cellAt(grid, 0, 'amount')!, 'ArrowUp', true);
      expect(grid.getSelectionRanges()).to.eql([{ top: 0, bottom: 0, left: 2, right: 2 }]);
      expect(counter.fired).to.equal(1);
      await settle(grid);
      expect(rangeCells(grid)).to.eql(['0:amount']);
    });
  });

  for (const recycling of [true, false]) {
    describe(`an arrow collapse (rowRecycling ${recycling})`, () => {
      async function mountAt(row: number, key: string) {
        const grid = await mount(html`<apex-grid-enterprise
          .data=${makeData(400)}
          .columns=${columns}
          .rowRecycling=${recycling}
        ></apex-grid-enterprise>`);
        cellAt(grid, row, key)!.click();
        await settle(grid);
        return grid;
      }

      it('redraws only the cell it leaves and the cell it reaches, in one event', async () => {
        const grid = await mountAt(2, 'amount');
        expect(rangeCells(grid)).to.eql(['2:amount']);
        const range = internals(grid).stateController.module('range-selection');
        const decorate = range.decorateCell.bind(range);
        const asked = new Set<string>();
        range.decorateCell = (ctx) => {
          asked.add(`${ctx.rowIndex}:${String(ctx.column.key)}`);
          return decorate(ctx);
        };
        const counter = countRangeEvents(grid);

        press(cellAt(grid, 2, 'amount')!, 'ArrowDown');
        expect(counter.fired, 'one event, fired with the key').to.equal(1);
        expect(grid.getSelectionRanges()).to.eql([{ top: 3, bottom: 3, left: 2, right: 2 }]);
        await settle(grid);
        expect([...asked].sort()).to.eql(['2:amount', '3:amount']);
        expect(rangeCells(grid)).to.eql(['3:amount']);
        const reached = cellAt(grid, 3, 'amount')!;
        expect(reached.getAttribute('data-range')).to.equal('selected active');
        expect(reached.getAttribute('aria-selected')).to.equal('true');
        expect(reached.hasAttribute('data-range-handle')).to.equal(true);
        const left = cellAt(grid, 2, 'amount')!;
        expect(left.hasAttribute('aria-selected')).to.equal(false);
        expect(left.hasAttribute('data-range-handle')).to.equal(false);
      });

      it('a one-cell range away from the cursor loses its mark when the arrows move', async () => {
        const grid = await mountAt(2, 'amount');
        grid.selectRange({ row: 5, column: 'score' });
        await settle(grid);
        expect(rangeCells(grid)).to.eql(['5:score']);
        press(cellAt(grid, 2, 'amount')!, 'ArrowRight');
        await settle(grid);
        expect(grid.getSelectionRanges()).to.eql([{ top: 2, bottom: 2, left: 3, right: 3 }]);
        expect(rangeCells(grid)).to.eql(['2:score']);
      });

      it('a restored one-cell range past the last column collapses like any other', async () => {
        const grid = await mountAt(2, 'amount');
        grid.setState({
          modules: { enterprise: { ranges: [{ top: 0, bottom: 0, left: 50, right: 50 }] } },
        } as never);
        expect(grid.getSelectionRanges()).to.eql([{ top: 0, bottom: 0, left: 50, right: 50 }]);
        await settle(grid);
        press(cellAt(grid, 2, 'amount')!, 'ArrowDown');
        await settle(grid);
        expect(grid.getSelectionRanges()).to.eql([{ top: 3, bottom: 3, left: 2, right: 2 }]);
        expect(rangeCells(grid)).to.eql(['3:amount']);
      });

      it('leaves no stale mark behind while the arrows scroll the body', async () => {
        const grid = await mountAt(2, 'amount');
        const counter = countRangeEvents(grid);
        for (let i = 0; i < 40; i += 1) {
          press(deepActive()!, 'ArrowDown');
          if (i % 8 === 7) await settle(grid, 1);
        }
        await settle(grid);
        await waitFor(() => activeOf(grid).row === 42 && Boolean(cellAt(grid, 42, 'amount')));
        expect(counter.fired).to.equal(40);
        expect(grid.getSelectionRanges()).to.eql([{ top: 42, bottom: 42, left: 2, right: 2 }]);
        expect(rangeCells(grid)).to.eql(['42:amount']);
      });

      it('does not run the template of the cell it leaves again', async () => {
        const runs = new Map<number, number>();
        const grid = await mount(html`<apex-grid-enterprise
          .data=${makeData(400)}
          .columns=${
            [
              ...columns.slice(0, 3),
              {
                key: 'score',
                type: 'number',
                // Hands over DOM, as a template may: a render would replace it.
                cellTemplate: (ctx: { row: { index: number }; value: unknown }) => {
                  runs.set(ctx.row.index, (runs.get(ctx.row.index) ?? 0) + 1);
                  const input = document.createElement('input');
                  input.value = String(ctx.value);
                  return input;
                },
              },
            ] as ColumnConfiguration<Row>[]
          }
          .rowRecycling=${recycling}
        ></apex-grid-enterprise>`);
        cellAt(grid, 2, 'amount')!.click();
        await settle(grid);
        // A one-cell range away from the cursor, on the templated column.
        grid.selectRange({ row: 8, column: 'score' });
        await settle(grid);
        const cell = cellAt(grid, 8, 'score')!;
        const input = () =>
          (cell.shadowRoot?.querySelector('input') ??
            cell.querySelector('input')) as HTMLInputElement;
        const typed = input();
        typed.value = 'typed';
        expect(cell.hasAttribute('data-range')).to.equal(true);
        runs.clear();

        press(cellAt(grid, 2, 'amount')!, 'ArrowDown');
        await settle(grid);
        expect(grid.getSelectionRanges()).to.eql([{ top: 3, bottom: 3, left: 2, right: 2 }]);
        expect(cell.hasAttribute('data-range'), 'its mark is gone').to.equal(false);
        expect(runs.get(8) ?? 0, 'its template did not run').to.equal(0);
        expect(input(), 'the DOM its template handed over stays').to.equal(typed);
        expect(typed.value).to.equal('typed');
      });

      it('a multi-cell range still redraws every cell it covered', async () => {
        const grid = await mountAt(2, 'amount');
        grid.selectRange({ row: 1, column: 'id' }, { row: 4, column: 'score' });
        await settle(grid);
        expect(rangeCells(grid).length).to.equal(16);
        press(cellAt(grid, 2, 'amount')!, 'ArrowUp');
        await settle(grid);
        expect(rangeCells(grid)).to.eql(['1:amount']);
      });
    });
  }
});
