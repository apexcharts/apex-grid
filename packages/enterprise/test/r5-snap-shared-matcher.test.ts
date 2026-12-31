import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration } from 'apex-grid';
import { ApexGridEnterprise, enterpriseModules } from '../src/index.js';

interface Row {
  id: number;
  name: string;
}

const columns: ColumnConfiguration<Row>[] = [{ key: 'id', type: 'number' }, { key: 'name' }];
const rows = (count: number, tag = ''): Row[] =>
  Array.from({ length: count }, (_, id) => ({ id, name: `Row ${id}${tag}` }));

async function settle(grid: { updateComplete: Promise<unknown> }): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await grid.updateComplete;
    await nextFrame();
  }
}

describe('Enterprise grid with client data: one matcher for every row reference (round 5)', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
  });
  afterEach(() => fixtureCleanup());

  it('a refetch carries the pins, the selection and the expanded rows reading each id once', async () => {
    const parent = await fixture<HTMLDivElement>(html`<div style="height: 400px"></div>`);
    const grid = document.createElement(ApexGridEnterprise.tagName) as ApexGridEnterprise<Row>;
    let ids = 0;
    grid.columns = columns;
    grid.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
    grid.expansion = { enabled: true, detailTemplate: ({ data }) => html`<div>${data.name}</div>` };
    grid.rowPinning = { enabled: true };
    grid.rowId = (row) => {
      ids++;
      return row.id;
    };
    grid.data = rows(2000);
    parent.append(grid);
    await settle(grid);

    const before = grid.data;
    grid.pinRow(before[1]);
    grid.pinRow(before[2], 'bottom');
    // Near the end, so a carry that walks the records for their ids reads nearly all.
    await grid.selectRow(before[1996]);
    await grid.selectRow(before[1997]);
    await grid.expandRow(before[1998]);
    await grid.expandRow(before[1999]);
    await settle(grid);

    ids = 0;
    const next = rows(2000, '.v1');
    grid.data = next;
    await settle(grid);

    expect(grid.pinnedRows.top).to.deep.equal([next[1]]);
    expect(grid.pinnedRows.bottom).to.deep.equal([next[2]]);
    expect(grid.selectedRows).to.deep.equal([next[1996], next[1997]]);
    expect(grid.expandedRows).to.deep.equal([next[1998], next[1999]]);
    // One id index for the pins, the selection and the expanded rows, as in
    // the community grid: each record's id once, plus the rows that left.
    expect(ids).to.be.below(2200);
  });
});
