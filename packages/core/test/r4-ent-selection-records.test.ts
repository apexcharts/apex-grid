import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import type { ColumnConfiguration } from '../src/internal/types.js';

interface Row {
  id: number;
  name: string;
}

/**
 * A grid that holds some rows for the selection and the expanded rows alone,
 * as a server row model holds the rows a reset kept.
 */
class KeepingGrid<T extends object> extends ApexGrid<T> {
  public kept: T[] = [];

  public static override get tagName() {
    return 'apex-grid-r4-keeping';
  }

  public static override register() {
    ApexGrid.register();
    if (!customElements.get(KeepingGrid.tagName)) {
      customElements.define(KeepingGrid.tagName, KeepingGrid);
    }
  }

  protected override *selectionRecords(): Iterable<T> {
    yield* this.historyRecords();
    yield* this.kept;
  }
}

async function settle(grid: ApexGrid<Row>) {
  for (let i = 0; i < 3; i += 1) {
    await grid.updateComplete;
    await nextFrame();
  }
}

const columns: ColumnConfiguration<Row>[] = [{ key: 'id' }, { key: 'name', editable: true }];
const rows = (tag: string): Row[] =>
  Array.from({ length: 4 }, (_, id) => ({ id, name: `R${id}${tag}` }));

async function mount(data: Row[], rowId?: (row: Row) => number): Promise<KeepingGrid<Row>> {
  KeepingGrid.register();
  const parent = await fixture<HTMLDivElement>(html`<div style="height: 400px"></div>`);
  const grid = document.createElement(KeepingGrid.tagName) as KeepingGrid<Row>;
  grid.columns = columns;
  grid.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
  grid.expansion = { enabled: true, detailTemplate: ({ data }) => html`<div>${data.name}</div>` };
  grid.rowPinning = { enabled: true };
  grid.editing = { enabled: true, history: { enabled: true } };
  grid.rowId = rowId;
  grid.data = data;
  parent.append(grid);
  await settle(grid);
  return grid;
}

describe('selectionRecords holds rows for the selection and the expansion alone (round 4)', () => {
  afterEach(() => fixtureCleanup());

  for (const withRowId of [false, true]) {
    it(`the selection and the expanded rows keep a held row; the pins and undo do not, ${withRowId ? 'with' : 'without'} rowId`, async () => {
      const grid = await mount(rows(''), withRowId ? (row) => row.id : undefined);
      const r1 = grid.data[1];
      await grid.selectRow(r1);
      await grid.expandRow(r1);
      grid.pinRow(r1);
      grid.applyEdits([{ row: r1, column: 'name', value: 'EDITED' }]);
      expect(grid.canUndo).to.be.true;

      // The row leaves the data, with no copy, while the subclass holds it.
      grid.kept = [r1];
      grid.data = grid.data.filter((row) => row !== r1);
      await settle(grid);

      expect(grid.selectedRows).to.deep.equal([r1]);
      expect(grid.expandedRows).to.deep.equal([r1]);
      expect(grid.pinnedRows.top).to.deep.equal([]);
      expect(grid.canUndo).to.be.false;
    });
  }

  it('with rowId the selection moves onto a copy once the held row is let go', async () => {
    const grid = await mount(rows(''), (row) => row.id);
    const r1 = grid.data[1];
    await grid.selectRow(r1);
    grid.kept = [r1];
    grid.data = [];
    await settle(grid);
    expect(grid.selectedRows).to.deep.equal([r1]);

    grid.kept = [];
    grid.data = rows('.v1');
    await settle(grid);
    expect(grid.selectedRows).to.deep.equal([grid.data[1]]);
  });

  it('a grid that does not override it matches every reference in one place', async () => {
    const grid = await mount(rows(''), (row) => row.id);
    const r1 = grid.data[1];
    await grid.selectRow(r1);
    grid.pinRow(r1);
    grid.data = rows('.v1');
    await settle(grid);

    expect(grid.selectedRows).to.deep.equal([grid.data[1]]);
    expect(grid.pinnedRows.top).to.deep.equal([grid.data[1]]);
  });
});
