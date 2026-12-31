import { expect, fixture, fixtureCleanup, html } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import type { ColumnConfiguration, GridExpansionConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';

interface Row {
  id: number;
  name: string;
}

const columns: ColumnConfiguration<Row>[] = [{ key: 'name' }];
const expansion: GridExpansionConfiguration<Row> = {
  enabled: true,
  detailTemplate: ({ data }) => html`<div class="detail">${data.name}</div>`,
};

const byId = (row: Row) => row.id;

async function mount(rows: Row[], rowId?: (row: Row) => number): Promise<ApexGrid<Row>> {
  ApexGrid.register();
  const parent = await fixture<HTMLDivElement>(html`<div style="height: 600px"></div>`);
  const grid = document.createElement(ApexGrid.tagName) as ApexGrid<Row>;
  grid.columns = columns;
  grid.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
  grid.expansion = expansion;
  grid.rowId = rowId;
  grid.data = rows;
  parent.append(grid);
  await settle(grid);
  return grid;
}

/** Counts the `rowSelected` and `rowExpanded` events a grid fires. */
function count(grid: ApexGrid<Row>) {
  const events = { selected: 0, expanded: 0 };
  grid.addEventListener('rowSelected', () => events.selected++);
  grid.addEventListener('rowExpanded', () => events.expanded++);
  return events;
}

const names = (rows: Row[]) => rows.map((row) => row.name);

describe('Reassigning an array changed in place (round 3)', () => {
  afterEach(() => fixtureCleanup());

  for (const rowId of [undefined, byId]) {
    const label = rowId ? 'with rowId' : 'without rowId';
    const rows = () => Array.from({ length: 8 }, (_, i) => ({ id: i, name: `R${i}` }));

    describe(label, () => {
      it('selectedRows takes a push, a splice and a clear of the same array', async () => {
        const data = rows();
        const grid = await mount(data, rowId);
        const events = count(grid);
        const picked: Row[] = [data[1]];

        grid.selectedRows = picked;
        await settle(grid);
        expect(names(grid.selectedRows)).to.deep.equal(['R1']);
        expect(events.selected).to.equal(1);

        picked.push(data[3], data[4]);
        grid.selectedRows = picked;
        await settle(grid);
        expect(names(grid.selectedRows), 'after a push').to.deep.equal(['R1', 'R3', 'R4']);
        expect(events.selected).to.equal(2);

        picked.splice(0, 1);
        grid.selectedRows = picked;
        await settle(grid);
        expect(names(grid.selectedRows), 'after a splice').to.deep.equal(['R3', 'R4']);
        expect(events.selected).to.equal(3);

        picked.length = 0;
        grid.selectedRows = picked;
        await settle(grid);
        expect(grid.selectedRows, 'after a clear').to.be.empty;
        expect(events.selected).to.equal(4);
      });

      it('expandedRows takes a push, a splice and a clear of the same array', async () => {
        const data = rows();
        const grid = await mount(data, rowId);
        const events = count(grid);
        const open: Row[] = [data[2]];

        grid.expandedRows = open;
        await settle(grid);
        expect(names(grid.expandedRows)).to.deep.equal(['R2']);
        expect(events.expanded).to.equal(1);

        open.push(data[5]);
        grid.expandedRows = open;
        await settle(grid);
        expect(names(grid.expandedRows), 'after a push').to.deep.equal(['R2', 'R5']);
        expect(events.expanded).to.equal(2);

        open.splice(0, 1);
        grid.expandedRows = open;
        await settle(grid);
        expect(names(grid.expandedRows), 'after a splice').to.deep.equal(['R5']);
        expect(events.expanded).to.equal(3);

        open.length = 0;
        grid.expandedRows = open;
        await settle(grid);
        expect(grid.expandedRows, 'after a clear').to.be.empty;
        expect(events.expanded).to.equal(4);
      });

      it('an unchanged array, or a new one with the same rows, is still no change', async () => {
        const data = rows();
        const grid = await mount(data, rowId);
        const events = count(grid);
        const picked = [data[1], data[2]];
        const open = [data[3]];
        grid.selectedRows = picked;
        grid.expandedRows = open;
        await settle(grid);
        expect(events).to.deep.equal({ selected: 1, expanded: 1 });

        for (let i = 0; i < 3; i++) {
          grid.selectedRows = picked;
          grid.expandedRows = open;
          grid.selectedRows = [...picked];
          grid.expandedRows = [...open];
          await grid.updateComplete;
        }

        expect(events).to.deep.equal({ selected: 1, expanded: 1 });
        expect(names(grid.selectedRows)).to.deep.equal(['R1', 'R2']);
        expect(names(grid.expandedRows)).to.deep.equal(['R3']);
      });

      it('drops a row the app spliced from its own array before assigning a copy', async () => {
        let data = rows();
        const grid = await mount(data, rowId);
        grid.selectedRows = [data[1], data[5]];
        grid.expandedRows = [data[5]];
        await settle(grid);
        const events = count(grid);

        // An immutable add, then the mutate-then-spread idiom: each step
        // assigns the array the app goes on to change in place.
        data = [...data, { id: 99, name: 'R99' }];
        grid.data = data;
        await settle(grid);
        data.splice(7, 1);
        data = [...data];
        grid.data = data;
        await settle(grid);
        expect(names(grid.selectedRows), 'an unrelated row left').to.deep.equal(['R1', 'R5']);
        expect(names(grid.expandedRows)).to.deep.equal(['R5']);
        expect(events.selected).to.equal(0);

        data.splice(5, 1);
        data = [...data];
        grid.data = data;
        await settle(grid);
        expect(names(grid.selectedRows), 'the selected row left').to.deep.equal(['R1']);
        expect(grid.expandedRows, 'the expanded row left').to.be.empty;
        expect(events.selected).to.equal(1);
      });

      if (rowId) {
        it('moves the selection onto a copy the app put in place of a row before assigning a copy', async () => {
          let data = rows();
          const grid = await mount(data, rowId);
          grid.selectedRows = [data[5]];
          await settle(grid);
          data = [...data, { id: 99, name: 'R99' }];
          grid.data = data;
          await settle(grid);

          data[5] = { ...data[5], name: 'R5 edited' };
          data = [...data];
          grid.data = data;
          await settle(grid);
          expect(names(grid.selectedRows)).to.deep.equal(['R5 edited']);
          expect(grid.selectedRows[0]).to.equal(data[5]);
        });
      }
    });
  }

  it('an unchanged array reads no id, even with a new rowId each time', async () => {
    const data = Array.from({ length: 50 }, (_, i) => ({ id: i, name: `R${i}` }));
    let calls = 0;
    const inline = () => (row: Row) => {
      calls++;
      return row.id;
    };
    const grid = await mount(data, inline());
    const picked = [data[1], data[2]];
    grid.selectedRows = picked;
    grid.expandedRows = picked;
    await settle(grid);

    calls = 0;
    for (let i = 0; i < 3; i++) {
      grid.rowId = inline();
      grid.selectedRows = picked;
      grid.expandedRows = picked;
      await grid.updateComplete;
    }
    expect(calls).to.equal(0);
  });
});
