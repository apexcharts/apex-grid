import { expect, fixture, fixtureCleanup, html } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import { resolveRowRefs, serializeRowRefs } from '../src/internal/state-snapshot.js';
import type { ColumnConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';

/** A row that may not be saved yet, so it may have no id. */
interface Draft {
  id?: number;
  name: string;
}

const columns: ColumnConfiguration<Draft>[] = [{ key: 'name' }];

async function mount(data: Draft[]): Promise<ApexGrid<Draft>> {
  ApexGrid.register();
  const parent = await fixture<HTMLDivElement>(html`<div style="height: 400px"></div>`);
  const grid = document.createElement(ApexGrid.tagName) as ApexGrid<Draft>;
  grid.columns = columns;
  grid.selection = { enabled: true, mode: 'multiple' };
  // The resolver may give no id: `undefined` here (the field is optional).
  grid.rowId = (row) => row.id;
  grid.data = data;
  parent.append(grid);
  await settle(grid);
  return grid;
}

describe('rowId that gives no id for some rows (round 3)', () => {
  afterEach(() => fixtureCleanup());

  it('getState leaves rows without an id out of the id refs', async () => {
    const data: Draft[] = [{ id: 1, name: 'saved' }, { name: 'draft' }, { id: 3, name: 'other' }];
    const grid = await mount(data);
    grid.selectedRows = [data[0], data[1], data[2]];
    await settle(grid);

    expect(grid.getState().selection).to.deep.equal([{ id: 1 }, { id: 3 }]);
    expect(grid.getState({ rowId: (row) => row.id ?? null }).selection).to.deep.equal([
      { id: 1 },
      { id: 3 },
    ]);
  });

  it('setState resolves ids without reading a row that has none as a match', async () => {
    const data: Draft[] = [{ name: 'draft' }, { id: 1, name: 'saved' }];
    const grid = await mount(data);
    const throwing = (row: Draft): number => {
      if (row.id === undefined) throw new Error('no id yet');
      return row.id;
    };

    const result = grid.setState({ selection: [{ id: 1 }] }, { rowId: throwing });
    await settle(grid);

    expect(result.warnings).to.be.empty;
    expect(grid.selectedRows).to.deep.equal([data[1]]);
  });

  it('the row ref helpers read a null, undefined or throwing id as no id', () => {
    const rows: Draft[] = [{ id: 1, name: 'a' }, { name: 'b' }, { id: 2, name: 'c' }];
    const nullable = (row: Draft) => (row.name === 'c' ? null : row.id);
    expect(serializeRowRefs(rows, rows, nullable)).to.deep.equal([{ id: 1 }]);
    const refs = [{ id: 1 }, { id: 2 }];
    expect(resolveRowRefs(refs, rows, nullable)).to.deep.equal([rows[0]]);
    expect(
      resolveRowRefs(refs, rows, (row) => {
        if (row.id === undefined) throw new Error('no id');
        return row.id;
      })
    ).to.deep.equal([rows[0], rows[2]]);
  });
});
