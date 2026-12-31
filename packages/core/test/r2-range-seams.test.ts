import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ReactiveController } from 'lit';
import { ApexGrid } from '../src/components/grid.js';
import type { ActiveChangeSource } from '../src/controllers/navigation.js';
import { StateController } from '../src/controllers/state.js';
import type {
  CellDecoration,
  CellDecorator,
  CellDecoratorContext,
  GridFeatureModule,
} from '../src/internal/feature-module.js';
import type { ActiveNode, GridHost } from '../src/internal/types.js';
import data, { type TestData } from './utils/test-data.js';

// The two seams a feature that follows the cursor builds on: each write of
// the active cell is reported with what made it, and decoration can be redone
// on a few known cells instead of on every rendered one.

/** Marks the cells named in `marked`, and records every cell it is asked about. */
class MarkStub implements ReactiveController, CellDecorator<TestData> {
  public marked = new Set<string>();
  public asked: string[] = [];

  constructor(host: GridHost<TestData>) {
    host.addController(this);
  }

  hostConnected() {}

  decorateCell(ctx: CellDecoratorContext<TestData>): CellDecoration | null {
    const at = `${ctx.rowIndex}:${String(ctx.column.key)}`;
    this.asked.push(at);
    return this.marked.has(at) ? { attributes: { 'data-mark': '' } } : null;
  }
}

let stub: MarkStub;
const markModule: GridFeatureModule<TestData> = {
  id: 'mark-stub',
  create: (host) => {
    stub = new MarkStub(host);
    return stub;
  },
};

class SeamGrid<T extends object> extends ApexGrid<T> {
  public static override get tagName() {
    return 'apex-grid-r2-range-seams';
  }
  public static override register() {
    if (!customElements.get(SeamGrid.tagName)) customElements.define(SeamGrid.tagName, SeamGrid);
  }
  protected override createStateController(): StateController<T> {
    return new StateController<T>(this, [markModule as unknown as GridFeatureModule<T>]);
  }
}

type Grid = SeamGrid<TestData>;

const columns = [
  { key: 'id' },
  { key: 'name' },
  { key: 'active' },
  { key: 'importance' },
] as ApexGrid<TestData>['columns'];

const stateOf = (grid: Grid) =>
  (grid as unknown as { stateController: StateController<TestData> }).stateController;

type RowEl = HTMLElement & {
  index: number;
  cells: Array<HTMLElement & { column: { key: string } }>;
};

const rowAt = (grid: Grid, index: number) =>
  Array.from(stateOf(grid).scrollContainer.querySelectorAll('apex-grid-row')).find(
    (row) => (row as unknown as RowEl).index === index
  ) as unknown as RowEl | undefined;

const cellAt = (grid: Grid, index: number, key: string) =>
  rowAt(grid, index)?.cells.find((cell) => String(cell.column.key) === key);

async function settle(grid: Grid, frames = 2) {
  await grid.updateComplete;
  for (let i = 0; i < frames; i += 1) await nextFrame();
}

async function mount(withColumns = columns): Promise<Grid> {
  // The grid's own parts (rows, cells, header) register with the stock grid.
  ApexGrid.register();
  SeamGrid.register();
  const grid = await fixture<Grid>(html`<apex-grid-r2-range-seams
    .data=${data.map((row) => ({ ...row }))}
    .columns=${withColumns}
    .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
    .expansion=${{ enabled: true, detailTemplate: () => html`<p>detail</p>` }}
  ></apex-grid-r2-range-seams>`);
  for (let i = 0; i < 30 && !rowAt(grid, 5); i += 1) await nextFrame();
  await settle(grid);
  return grid;
}

describe('Active-cell change and redecorate seams', () => {
  afterEach(() => fixtureCleanup());

  it('reports each active-cell write with the node it replaced and what made it', async () => {
    const grid = await mount();
    const state = stateOf(grid);
    const seen: Array<[ActiveNode<TestData>, ActiveNode<TestData>, ActiveChangeSource]> = [];
    const stop = state.navigation.onActiveChange((to, from, source) =>
      seen.push([{ ...to }, { ...from }, source])
    );
    const last = () => seen.at(-1)!;

    state.active = { column: 'name', row: 1 };
    expect(last()[0]).to.eql({ column: 'name', row: 1 });
    expect(last()[1].row, 'nothing was active before').to.equal(-1);
    expect(last()[2]).to.equal('api');
    await settle(grid);

    cellAt(grid, 1, 'name')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true })
    );
    expect(last()).to.eql([{ column: 'name', row: 2 }, { column: 'name', row: 1 }, 'keyboard']);

    // A click on a row's checkbox or chevron makes it the active row.
    rowAt(grid, 4)!
      .shadowRoot!.querySelector<HTMLInputElement>('[part~="selection-checkbox"]')!
      .click();
    expect(last()).to.eql([{ column: 'name', row: 4 }, { column: 'name', row: 2 }, 'row']);
    rowAt(grid, 5)!
      .shadowRoot!.querySelector<HTMLButtonElement>('[part~="expansion-toggle"]')!
      .click();
    expect(last()).to.eql([{ column: 'name', row: 5 }, { column: 'name', row: 4 }, 'row']);
    await settle(grid);

    // What a key or a row click wrote is theirs alone: the next write is not.
    cellAt(grid, 0, 'importance')!.click();
    expect(last()).to.eql([{ column: 'importance', row: 0 }, { column: 'name', row: 5 }, 'api']);

    const count = seen.length;
    stop();
    state.active = { column: 'id', row: 3 };
    expect(seen.length, 'nothing heard once unsubscribed').to.equal(count);
  });

  it('a value the controller keeps in step on its own before a render is no write', async () => {
    const grid = await mount();
    const state = stateOf(grid);
    state.active = { column: 'name', row: 7 };
    const sources: ActiveChangeSource[] = [];
    state.navigation.onActiveChange((_to, _from, source) => sources.push(source));
    grid.data = data.slice(0, 3).map((row) => ({ ...row }));
    await settle(grid);
    expect(state.active.row, 'clamped to the last row').to.equal(2);
    expect(sources).to.eql([]);
  });

  it('redecorate redoes only the rendered cells it names', async () => {
    const grid = await mount();
    const state = stateOf(grid);
    stub.marked = new Set(['1:name']);
    state.bumpDecoration();
    await settle(grid);
    expect(cellAt(grid, 1, 'name')!.hasAttribute('data-mark')).to.equal(true);

    stub.marked = new Set(['2:id']);
    stub.asked = [];
    const version = state.decorationVersion;
    state.redecorate([
      { row: 1, column: 'name' },
      { row: 2, column: 'id' },
      // Not rendered: decorated when it is, nothing to do now.
      { row: 9999, column: 'id' },
    ]);
    await settle(grid);
    expect(new Set(stub.asked)).to.eql(new Set(['1:name', '2:id']));
    expect(state.decorationVersion, 'no global re-decoration').to.equal(version);
    expect(cellAt(grid, 1, 'name')!.hasAttribute('data-mark')).to.equal(false);
    expect(cellAt(grid, 2, 'id')!.hasAttribute('data-mark')).to.equal(true);

    stub.asked = [];
    state.redecorate([]);
    await settle(grid);
    expect(stub.asked).to.eql([]);
  });

  it('redecorate re-applies decoration without running a cell template again', async () => {
    const runs = new Map<number, number>();
    const grid = await mount([
      { key: 'id' },
      {
        key: 'name',
        // Hands over DOM, as a template may: a render would replace it.
        cellTemplate: (ctx: { row: { index: number }; value: unknown }) => {
          runs.set(ctx.row.index, (runs.get(ctx.row.index) ?? 0) + 1);
          const input = document.createElement('input');
          input.value = String(ctx.value);
          return input;
        },
      },
    ] as unknown as ApexGrid<TestData>['columns']);
    const state = stateOf(grid);
    const cell = cellAt(grid, 1, 'name')!;
    const input = () =>
      (cell.shadowRoot?.querySelector('input') ?? cell.querySelector('input')) as HTMLInputElement;
    const typed = input();
    typed.value = 'typed';
    runs.clear();

    stub.marked = new Set(['1:name']);
    state.redecorate([{ row: 1, column: 'name' }]);
    await settle(grid);
    expect(cell.hasAttribute('data-mark')).to.equal(true);
    stub.marked = new Set();
    state.redecorate([{ row: 1, column: 'name' }]);
    await settle(grid);
    expect(cell.hasAttribute('data-mark')).to.equal(false);
    expect(runs.get(1) ?? 0, 'the template did not run').to.equal(0);
    expect(input(), 'the DOM it handed over stays').to.equal(typed);
    expect(typed.value).to.equal('typed');
  });

  it('marks the focus focusRow hands to the row, and no other', async () => {
    const grid = await mount();
    const state = stateOf(grid);
    const seen: string[] = [];
    const watch = (index: number) =>
      cellAt(grid, index, 'id')!.addEventListener('focus', () =>
        seen.push(`${index}:${state.navigation.focusingRow}`)
      );
    watch(3);
    watch(4);
    (document.activeElement as HTMLElement | null)?.blur();

    // A click on the row's checkbox, with focus outside the grid.
    rowAt(grid, 3)!
      .shadowRoot!.querySelector<HTMLInputElement>('[part~="selection-checkbox"]')!
      .click();
    expect(state.navigation.focusingRow, 'only while the focus call runs').to.equal(false);
    for (let i = 0; i < 30 && !seen.length; i += 1) await nextFrame();
    expect(seen).to.eql(['3:true']);
    expect(state.navigation.focusingRow).to.equal(false);

    // The arrow key that follows moves focus too, but is no row click.
    cellAt(grid, 3, 'id')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true })
    );
    for (let i = 0; i < 30 && seen.length < 2; i += 1) await nextFrame();
    expect(seen).to.eql(['3:true', '4:false']);
  });
});
