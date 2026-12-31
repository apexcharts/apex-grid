import { expect, fixture, fixtureCleanup, html } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import type { SelectionController } from '../src/controllers/selection.js';
import { HeldRecords, readRowId } from '../src/internal/held-records.js';
import type {
  ColumnConfiguration,
  GridExpansionConfiguration,
  GridTreeConfiguration,
} from '../src/internal/types.js';
import { settle } from './utils/settle.js';

interface Row {
  id?: number;
  name: string;
  path?: string[];
}

const columns: ColumnConfiguration<Row>[] = [{ key: 'name' }];
const expansion: GridExpansionConfiguration<Row> = {
  enabled: true,
  detailTemplate: ({ data }) => html`<div class="detail">${data.name}</div>`,
};

/** A grid with checkbox selection and master-detail expansion over `rows`. */
async function mount(
  rows: Row[],
  rowId?: (row: Row) => string | number,
  tree?: GridTreeConfiguration<Row>
): Promise<ApexGrid<Row>> {
  ApexGrid.register();
  const parent = await fixture<HTMLDivElement>(html`<div style="height: 600px"></div>`);
  const grid = document.createElement(ApexGrid.tagName) as ApexGrid<Row>;
  grid.columns = columns;
  grid.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
  if (tree) grid.tree = tree;
  else grid.expansion = expansion;
  grid.rowId = rowId;
  grid.data = rows;
  parent.append(grid);
  await settle(grid);
  return grid;
}

/** The selection, expansion and their events as names, for compact assertions. */
function watch(grid: ApexGrid<Row>) {
  const events: string[] = [];
  const names = (rows: Row[]) => rows.map((row) => row.name).join(',');
  for (const type of ['rowSelecting', 'rowSelected', 'rowExpanding', 'rowExpanded'] as const) {
    grid.addEventListener(type, (event) => {
      const { added, removed } = (event as CustomEvent<{ added: Row[]; removed: Row[] }>).detail;
      events.push(`${type} +${names(added)} -${names(removed)}`);
    });
  }
  return {
    events,
    selected: () => grid.selectedRows.map((row) => row.name),
    expanded: () => grid.expandedRows.map((row) => row.name),
    /** How many selected rows are records in `data`. */
    selectedInData: () => grid.selectedRows.filter((row) => grid.data.includes(row)).length,
  };
}

function rowElement(grid: ApexGrid<Row>, name: string) {
  const rows = [...grid.renderRoot.querySelectorAll('apex-grid-row')] as Array<
    HTMLElement & { data?: Row }
  >;
  return rows.find((row) => row.data?.name === name)!;
}

function rowBox(grid: ApexGrid<Row>, name: string): HTMLInputElement {
  return rowElement(grid, name).shadowRoot!.querySelector<HTMLInputElement>(
    '[part="selection-cell"] input[type="checkbox"]'
  )!;
}

function headerBox(grid: ApexGrid<Row>): HTMLInputElement {
  return grid.renderRoot
    .querySelector('apex-grid-header-row')!
    .shadowRoot!.querySelector<HTMLInputElement>(
      '[part="selection-header"] input[type="checkbox"]'
    )!;
}

function headerState(grid: ApexGrid<Row>): 'checked' | 'mixed' | 'off' {
  const box = headerBox(grid);
  return box.checked ? 'checked' : box.indeterminate ? 'mixed' : 'off';
}

async function click(grid: ApexGrid<Row>, box: HTMLInputElement) {
  box.click();
  await settle(grid);
}

function liveRegion(grid: ApexGrid<Row>): string {
  return grid.renderRoot.querySelector('[part="live-region"]')?.textContent?.trim() ?? '';
}

function selectionOf(grid: ApexGrid<Row>): SelectionController<Row> {
  return (grid as unknown as { stateController: { selection: SelectionController<Row> } })
    .stateController.selection;
}

const byId = (row: Row) => row.id as number;

describe('Selection identity under rowId (round 2)', () => {
  afterEach(() => fixtureCleanup());

  describe('rows without an id (unsaved drafts)', () => {
    const drafts = (): Row[] => [
      { id: 1, name: 'S1' },
      { id: 2, name: 'S2' },
      { name: 'DA' },
      { name: 'DB' },
    ];

    it('ticking a second draft keeps the first selected', async () => {
      const grid = await mount(drafts(), byId);
      const state = watch(grid);

      await click(grid, rowBox(grid, 'DA'));
      await click(grid, rowBox(grid, 'DB'));

      expect(state.selected()).to.deep.equal(['DA', 'DB']);
      expect(state.events.filter((e) => e.startsWith('rowSelected'))).to.deep.equal([
        'rowSelected +DA -',
        'rowSelected +DB -',
      ]);
    });

    it('Select all reaches all, and a second click clears', async () => {
      const grid = await mount(drafts(), byId);
      const state = watch(grid);

      await click(grid, headerBox(grid));
      expect(state.selected()).to.deep.equal(['S1', 'S2', 'DA', 'DB']);
      expect(headerState(grid)).to.equal('checked');

      await click(grid, headerBox(grid));
      expect(state.selected()).to.deep.equal([]);
      expect(headerState(grid)).to.equal('off');
    });

    it('an append keeps the selection and the open panel on the same draft', async () => {
      const rows = drafts();
      const grid = await mount(rows, byId);
      const state = watch(grid);
      await grid.selectRow(rows[2]);
      await grid.expandRow(rows[2]);
      state.events.length = 0;

      grid.data = [...rows, { name: 'DC' }];
      await settle(grid);

      expect(state.selected()).to.deep.equal(['DA']);
      expect(grid.selectedRows[0]).to.equal(rows[2]);
      expect(state.expanded()).to.deep.equal(['DA']);
      expect(state.events).to.deep.equal([]);
    });

    it('a draft that leaves the data is reported, not moved to another draft', async () => {
      const rows = drafts();
      const grid = await mount(rows, byId);
      const state = watch(grid);
      await grid.selectRow(rows[2]);
      state.events.length = 0;

      grid.data = [rows[0], rows[1], rows[3], { name: 'DC' }];
      await settle(grid);

      expect(state.selected()).to.deep.equal([]);
      expect(state.events).to.deep.equal(['rowSelected + -DA']);
    });
  });

  describe('rows that share an id', () => {
    const twins = (): Row[] => [
      { id: 1, name: 'A' },
      { id: 1, name: 'B' },
      { id: 2, name: 'C' },
    ];

    it('both can be selected, and Select all toggles all and none', async () => {
      const grid = await mount(twins(), byId);
      const state = watch(grid);

      await click(grid, rowBox(grid, 'A'));
      await click(grid, rowBox(grid, 'B'));
      expect(state.selected()).to.deep.equal(['A', 'B']);

      await grid.clearSelection();
      await click(grid, headerBox(grid));
      expect(state.selected()).to.deep.equal(['A', 'B', 'C']);
      expect(headerState(grid)).to.equal('checked');
      await click(grid, headerBox(grid));
      expect(state.selected()).to.deep.equal([]);
    });

    it('an append with the same objects keeps the selection on its row', async () => {
      const rows = twins();
      const grid = await mount(rows, byId);
      const state = watch(grid);
      await grid.selectRow(rows[0]);
      await grid.expandRow(rows[0]);
      state.events.length = 0;

      grid.data = [...rows, { id: 99, name: 'D' }];
      await settle(grid);

      expect(grid.selectedRows).to.deep.equal([rows[0]]);
      expect(grid.selectedRows[0]).to.equal(rows[0]);
      expect(grid.expandedRows[0]).to.equal(rows[0]);
      expect(state.events).to.deep.equal([]);
    });

    it('copies carry each selected twin onto its own copy', async () => {
      const rows = twins();
      const grid = await mount(rows, byId);
      await grid.selectRow(rows[0]);
      await grid.selectRow(rows[1]);
      const next = rows.map((row) => ({ ...row }));

      grid.data = next;
      await settle(grid);

      expect(grid.selectedRows).to.have.length(2);
      expect(grid.selectedRows[0]).to.equal(next[0]);
      expect(grid.selectedRows[1]).to.equal(next[1]);
    });

    it('a twin that leaves is reported even though the other keeps its id', async () => {
      const rows = twins();
      const grid = await mount(rows, byId);
      const state = watch(grid);
      await grid.selectRow(rows[0]);
      await grid.selectRow(rows[1]);
      state.events.length = 0;

      grid.data = [rows[0], rows[2]];
      await settle(grid);

      expect(grid.selectedRows).to.deep.equal([rows[0]]);
      expect(state.events).to.deep.equal(['rowSelected + -B']);
    });
  });

  describe('a rowId that throws on some rows', () => {
    const throwing = (row: Row) => (row.id as number).toString();

    it('a data change with a selected row still renders the new rows', async () => {
      const rows: Row[] = [1, 2, 3].map((id) => ({ id, name: `R${id}` }));
      const grid = await mount(rows, throwing);
      await grid.selectRow(rows[0]);
      await grid.expandRow(rows[1]);

      grid.data = [...rows, { name: 'no-id' }];
      await settle(grid);

      expect(rowElement(grid, 'no-id'), 'the new row renders').to.exist;
      expect(grid.selectedRows).to.deep.equal([rows[0]]);
      expect(grid.expandedRows).to.deep.equal([rows[1]]);
    });

    it('a selected row the id cannot be read for matches by identity only', async () => {
      const rows: Row[] = [{ id: 1, name: 'R1' }, { name: 'no-id' }];
      const grid = await mount(rows, throwing);
      await grid.selectRow(rows[1]);
      await grid.selectRow(rows[0]);

      grid.data = [{ ...rows[0] }, rows[1]];
      await settle(grid);

      expect(grid.selectedRows.map((row) => row.name)).to.deep.equal(['no-id', 'R1']);
      expect(grid.selectedRows.every((row) => grid.data.includes(row))).to.be.true;
    });
  });

  describe('stale copies at the entry points', () => {
    const items = (tag = ''): Row[] =>
      Array.from({ length: 6 }, (_, i) => ({ id: i + 1, name: `R${i + 1}${tag}` }));

    it('selectedRows = the array saved before a refresh is no change', async () => {
      const rows = items();
      const grid = await mount(rows, byId);
      const state = watch(grid);
      grid.selectedRows = [rows[1], rows[3]];
      await settle(grid);
      const saved = grid.selectedRows;
      grid.data = items(' v2');
      await settle(grid);
      state.events.length = 0;

      grid.selectedRows = saved;
      await settle(grid);

      expect(state.events).to.deep.equal([]);
      expect(state.selected()).to.deep.equal(['R2 v2', 'R4 v2']);
      expect(state.selectedInData()).to.equal(2);
      expect(rowElement(grid, 'R2 v2').getAttribute('aria-selected')).to.equal('true');
      const csv = grid.exportToCSV({ filename: '', bom: false, source: 'selected' });
      expect(csv.split('\r\n').slice(1)).to.deep.equal(['R2 v2', 'R4 v2']);
    });

    it('a controlled selectedRows fed from rowSelected stays in sync across a refresh', async () => {
      const rows = items();
      const grid = await mount(rows, byId);
      const state = watch(grid);
      // The usual controlled pattern: the app keeps what rowSelected reports
      // and assigns it back on every render, whether it changed or not.
      let controlled: Row[] = [];
      grid.addEventListener('rowSelected', (event) => {
        controlled = event.detail.selected;
      });
      const render = async () => {
        grid.selectedRows = controlled;
        await settle(grid);
      };

      await click(grid, rowBox(grid, 'R2'));
      await render();
      state.events.length = 0;
      grid.data = items(' v2');
      await render();
      await render();
      expect(state.events, 'the stale controlled value is no change').to.deep.equal([]);
      expect(state.selected()).to.deep.equal(['R2 v2']);
      expect(state.selectedInData()).to.equal(1);
      expect(rowElement(grid, 'R2 v2').getAttribute('aria-selected')).to.equal('true');

      // A framework assigns the new rows and the controlled value in one
      // commit, before the grid updates: still no change.
      grid.data = items(' v3');
      await render();
      expect(state.events, 'data and selectedRows set together').to.deep.equal([]);
      expect(state.selected()).to.deep.equal(['R2 v3']);

      await click(grid, rowBox(grid, 'R5 v3'));
      await render();
      expect(controlled.map((row) => row.name)).to.deep.equal(['R2 v3', 'R5 v3']);
      expect(state.selected()).to.deep.equal(['R2 v3', 'R5 v3']);
    });

    it('selectRow, deselectRow and toggleRowSelection take a stale copy as its record', async () => {
      const old = items();
      const grid = await mount(old, byId);
      const state = watch(grid);
      await grid.selectRow(old[0]);
      const next = items(' v2');
      grid.data = next;
      await settle(grid);
      state.events.length = 0;

      await grid.selectRow(old[0]);
      expect(state.events, 'selecting the carried row again').to.deep.equal([]);

      await grid.selectRow(old[2]);
      expect(grid.selectedRows).to.deep.equal([next[0], next[2]]);
      expect(grid.selectedRows[1]).to.equal(next[2]);

      await grid.deselectRow(old[0]);
      expect(grid.selectedRows).to.deep.equal([next[2]]);

      await grid.toggleRowSelection(old[2]);
      expect(grid.selectedRows).to.deep.equal([]);
      await grid.toggleRowSelection(old[4]);
      expect(grid.selectedRows[0]).to.equal(next[4]);
    });

    it('a Shift range from an anchor kept while nothing was selected uses its record', async () => {
      const old = items();
      const grid = await mount(old, byId);
      const selection = selectionOf(grid);
      await grid.toggleRowSelection(old[1]);
      await grid.clearSelection();
      const next = items(' v2');
      grid.data = next;
      await settle(grid);

      await selection.rangeToggle(old[3]);

      expect(grid.selectedRows.map((row) => row.name)).to.have.members(['R2 v2', 'R3 v2', 'R4 v2']);
    });

    it('a copy selected before rowId was set gives way to its record', async () => {
      const rows = items();
      const grid = await mount(rows, undefined);
      const stale = { ...rows[0] };
      await grid.selectRow(stale);
      grid.rowId = byId;
      await settle(grid);
      const state = watch(grid);

      await grid.selectRow(rows[0]);

      expect(grid.selectedRows).to.deep.equal([rows[0]]);
      expect(grid.selectedRows[0]).to.equal(rows[0]);
      expect(state.events).to.deep.equal(['rowSelecting +R1 -R1', 'rowSelected +R1 -R1']);
    });

    it('expandedRows, expandRow, collapseRow and toggleRowExpansion resolve stale copies', async () => {
      const old = items();
      const grid = await mount(old, byId);
      const state = watch(grid);
      grid.expandedRows = [old[0], old[2]];
      await settle(grid);
      const saved = grid.expandedRows;
      const next = items(' v2');
      grid.data = next;
      await settle(grid);
      state.events.length = 0;

      grid.expandedRows = saved;
      await settle(grid);
      await grid.expandRow(old[0]);
      expect(state.events).to.deep.equal([]);
      expect(grid.expandedRows).to.deep.equal([next[0], next[2]]);

      // New rows and the saved value assigned together, before an update.
      const third = items(' v3');
      grid.data = third;
      grid.expandedRows = saved;
      await settle(grid);
      expect(state.events, 'data and expandedRows set together').to.deep.equal([]);
      expect(grid.expandedRows).to.deep.equal([third[0], third[2]]);
      grid.data = next;
      await settle(grid);
      state.events.length = 0;

      await grid.collapseRow(old[0]);
      expect(grid.expandedRows).to.deep.equal([next[2]]);
      await grid.toggleRowExpansion(old[2]);
      expect(grid.expandedRows).to.deep.equal([]);
      await grid.toggleRowExpansion(old[4]);
      expect(grid.expandedRows[0]).to.equal(next[4]);
    });
  });

  describe('a stale value assigned in the same tick as a refresh', () => {
    const items = (tag = ''): Row[] =>
      Array.from({ length: 5 }, (_, i) => ({ id: i + 1, name: `R${i + 1}${tag}` }));

    it('without rowId reports the replaced rows once and adds nothing', async () => {
      const rows = items();
      const grid = await mount(rows);
      const state = watch(grid);
      await grid.selectRow(rows[1]);
      await grid.selectRow(rows[3]);
      await grid.expandRow(rows[1]);
      const sel = grid.selectedRows;
      const exp = grid.expandedRows;
      await settle(grid);
      state.events.length = 0;

      // What a framework does on a refetch: the new rows and the
      // controlled values, before the grid updates.
      grid.data = items(' v2');
      grid.selectedRows = sel;
      grid.expandedRows = exp;
      await settle(grid);

      // Each controller reports the rows that left once, the expansion with no
      // rowExpanding before it.
      expect(state.events).to.deep.equal(['rowSelected + -R2,R4', 'rowExpanded + -R2']);
      expect(state.selected()).to.deep.equal([]);
      expect(state.expanded()).to.deep.equal([]);
      expect(liveRegion(grid)).to.match(/^Selection cleared/);
    });

    it('with rowId reports a removed row once and never adds its old copy', async () => {
      const rows = items();
      const grid = await mount(rows, byId);
      const state = watch(grid);
      await grid.selectRow(rows[1]);
      await grid.selectRow(rows[3]);
      await grid.expandRow(rows[1]);
      const sel = grid.selectedRows;
      const exp = grid.expandedRows;
      grid.data = items(' v2');
      grid.selectedRows = sel;
      grid.expandedRows = exp;
      await settle(grid);
      expect(state.selected()).to.deep.equal(['R2 v2', 'R4 v2']);
      state.events.length = 0;

      grid.data = items(' v3').filter((row) => row.id !== 2);
      grid.selectedRows = sel;
      grid.expandedRows = exp;
      await settle(grid);

      expect(state.events).to.deep.equal(['rowSelected + -R2 v2', 'rowExpanded + -R2 v2']);
      expect(state.selected()).to.deep.equal(['R4 v3']);
      expect(state.selectedInData()).to.equal(1);
      expect(state.expanded()).to.deep.equal([]);
    });

    it('a controlled selection follows a refresh that removes a selected row', async () => {
      const rows = items();
      const grid = await mount(rows, byId);
      const state = watch(grid);
      let controlled: Row[] = [];
      grid.addEventListener('rowSelected', (event) => {
        controlled = event.detail.selected;
      });
      const render = async (data?: Row[]) => {
        if (data) grid.data = data;
        grid.selectedRows = controlled;
        await settle(grid);
      };
      await click(grid, rowBox(grid, 'R2'));
      await click(grid, rowBox(grid, 'R4'));
      await render();
      await render(items(' v2'));
      state.events.length = 0;

      await render(items(' v3').filter((row) => row.id !== 2));
      expect(state.events).to.deep.equal(['rowSelected + -R2 v2']);
      expect(controlled.map((row) => row.name)).to.deep.equal(['R4 v3']);

      await render();
      await render();
      expect(state.events, 'later renders are no change').to.have.length(1);
      expect(state.selected()).to.deep.equal(['R4 v3']);
      expect(state.selectedInData()).to.equal(1);
    });

    it('a value assigned between two data assignments keeps a row the last one holds', async () => {
      const rows = items();
      const grid = await mount(rows, byId);
      const state = watch(grid);
      await grid.selectRow(rows[1]);
      await grid.expandRow(rows[1]);
      await settle(grid);
      state.events.length = 0;

      grid.data = [];
      grid.selectedRows = [rows[1]];
      grid.expandedRows = [rows[1]];
      grid.data = [...rows];
      await settle(grid);

      expect(state.events).to.deep.equal([]);
      expect(grid.selectedRows).to.deep.equal([rows[1]]);
      expect(grid.expandedRows).to.deep.equal([rows[1]]);
    });

    it('the value assigned before the new rows is no change either', async () => {
      const rows = items();
      const grid = await mount(rows, byId);
      const state = watch(grid);
      await grid.selectRow(rows[1]);
      const sel = grid.selectedRows;
      grid.data = items(' v2');
      await settle(grid);
      state.events.length = 0;

      grid.selectedRows = sel;
      grid.data = items(' v3');
      await settle(grid);

      expect(state.events).to.deep.equal([]);
      expect(state.selected()).to.deep.equal(['R2 v3']);
    });
  });

  describe('cost', () => {
    it('a controlled value assigned again with a new rowId each render reads no row', async () => {
      const rows = Array.from({ length: 200 }, (_, i) => ({ id: i, name: `R${i}` }));
      let calls = 0;
      const inline = () => (row: Row) => {
        calls++;
        return row.id as number;
      };
      const grid = await mount(rows, inline());
      grid.selectedRows = [rows[1], rows[2]];
      grid.expandedRows = [rows[1]];
      await settle(grid);
      const sel = grid.selectedRows;
      const exp = grid.expandedRows;
      // A refetch: the framework hands over new rows, a new rowId and the
      // stale controlled values in one commit.
      grid.data = rows.map((row) => ({ ...row }));
      grid.rowId = inline();
      grid.selectedRows = sel;
      grid.expandedRows = exp;
      await settle(grid);

      calls = 0;
      for (let i = 0; i < 5; i++) {
        grid.rowId = inline();
        grid.selectedRows = sel;
        grid.expandedRows = exp;
        await grid.updateComplete;
      }

      expect(calls).to.equal(0);
      expect(grid.selectedRows.map((row) => row.name)).to.deep.equal(['R1', 'R2']);
      expect(grid.selectedRows.every((row) => grid.data.includes(row))).to.be.true;
    });

    it('the same array is checked again when a listener changed what it gave', async () => {
      const rows = Array.from({ length: 5 }, (_, i) => ({ id: i, name: `R${i}` }));
      const grid = await mount(rows, byId);
      let selecting = 0;
      grid.addEventListener('rowSelecting', () => selecting++);
      // A listener that keeps at most one row selected.
      grid.addEventListener('rowSelected', (event) => {
        if (event.detail.selected.length > 1) grid.selectedRows = event.detail.selected.slice(0, 1);
      });
      const pair = [rows[1], rows[2]];

      grid.selectedRows = pair;
      await settle(grid);
      expect(grid.selectedRows).to.deep.equal([rows[1]]);
      const first = selecting;

      grid.selectedRows = pair;
      await settle(grid);
      expect(selecting, 'the second assignment is not skipped').to.be.above(first);
      expect(grid.selectedRows).to.deep.equal([rows[1]]);
    });

    it('Select all reads no id', async () => {
      const rows = Array.from({ length: 200 }, (_, i) => ({ id: i, name: `R${i}` }));
      let calls = 0;
      const grid = await mount(rows, (row) => {
        calls++;
        return row.id as number;
      });
      grid.data = rows.map((row) => ({ ...row }));
      await settle(grid);

      calls = 0;
      await grid.selectAllRows();
      expect(calls).to.equal(0);
      expect(grid.selectedRows).to.have.length(200);
    });

    it('reads each record once per data array, not on every entry point call', async () => {
      const rows = Array.from({ length: 200 }, (_, i) => ({ id: i, name: `R${i}` }));
      let calls = 0;
      const grid = await mount(rows, (row) => {
        calls++;
        return row.id as number;
      });
      grid.selectedRows = [rows[1], rows[2]];
      await settle(grid);
      const saved = grid.selectedRows;
      grid.data = rows.map((row) => ({ ...row }));
      await settle(grid);

      calls = 0;
      for (let i = 0; i < 5; i++) {
        grid.selectedRows = saved;
        await grid.updateComplete;
      }
      // The carry read only the ids it needed, so the first stale value
      // builds the index; every later call is a map hit per row.
      expect(calls, 'the index is built once for this data').to.be.below(2 * rows.length);
    });

    it('a data change with nothing selected reads no record, even with a Shift anchor left', async () => {
      const rows = Array.from({ length: 50 }, (_, i) => ({ id: i, name: `R${i}` }));
      let calls = 0;
      const grid = await mount(rows, (row) => {
        calls++;
        return row.id as number;
      });
      await grid.toggleRowSelection(rows[3]);
      await grid.clearSelection();
      await settle(grid);

      calls = 0;
      grid.data = [...rows, { id: 99, name: 'new' }];
      await settle(grid);

      expect(calls).to.equal(0);
    });

    it('an append that keeps every selected object builds no id index', async () => {
      const rows = Array.from({ length: 50 }, (_, i) => ({ id: i, name: `R${i}` }));
      let calls = 0;
      const grid = await mount(rows, (row) => {
        calls++;
        return row.id as number;
      });
      await grid.selectRow(rows[3]);
      await grid.expandRow(rows[4]);
      await settle(grid);

      calls = 0;
      grid.data = [...rows, { id: 99, name: 'new' }];
      await settle(grid);

      expect(calls).to.equal(0);
      expect(grid.selectedRows).to.deep.equal([rows[3]]);
    });
  });

  describe('the live region after a replace drops selected rows', () => {
    it('says the selection was cleared when none stay', async () => {
      const rows: Row[] = [1, 2, 3, 4].map((id) => ({ id, name: `R${id}` }));
      const grid = await mount(rows);
      await grid.selectRow(rows[0]);
      await grid.selectRow(rows[1]);
      await settle(grid);
      expect(liveRegion(grid)).to.match(/^2 rows selected/);

      grid.data = rows.slice(2);
      await settle(grid);

      expect(liveRegion(grid)).to.match(/^Selection cleared/);
    });

    it('counts the rows that stay', async () => {
      const rows: Row[] = [1, 2, 3, 4].map((id) => ({ id, name: `R${id}` }));
      const grid = await mount(rows);
      for (const row of rows.slice(0, 3)) await grid.selectRow(row);
      await settle(grid);

      grid.data = rows.slice(1);
      await settle(grid);

      expect(liveRegion(grid)).to.match(/^2 rows selected/);
    });
  });

  describe('tree data', () => {
    const tree: GridTreeConfiguration<Row> = {
      enabled: true,
      getDataPath: (row) => row.path ?? [],
    };
    const org = (tag = ''): Row[] => [
      { id: 1, name: `Ann${tag}`, path: ['Org', 'Ann'] },
      { id: 2, name: `Ben${tag}`, path: ['Org', 'Ben'] },
      { id: 3, name: `Cy${tag}`, path: ['Cy'] },
      { id: 4, name: `Dee${tag}`, path: ['Cy', 'Dee'] },
    ];
    const synthesized = (grid: ApexGrid<Row>) =>
      (grid.pageItems as Row[]).find((row) => row.name === undefined)!;

    it('a selected synthesized parent stays selected across an append', async () => {
      const rows = org();
      const grid = await mount(rows, byId, tree);
      const parent = synthesized(grid);
      await grid.selectRow(parent);
      await grid.selectRow(rows[2]);

      grid.data = [...rows, { id: 5, name: 'Eve', path: ['Org', 'Eve'] }];
      await settle(grid);

      expect(grid.selectedRows).to.have.length(2);
      expect(grid.selectedRows[0]).to.equal(parent);
      expect(synthesized(grid)).to.equal(parent);
    });

    it('a selected synthesized parent leaves with its path', async () => {
      const rows = org();
      const grid = await mount(rows, byId, tree);
      await grid.selectRow(synthesized(grid));

      grid.data = rows.slice(2);
      await settle(grid);

      expect(grid.selectedRows).to.deep.equal([]);
    });

    it('a rowId refresh keeps an expanded parent open', async () => {
      const grid = await mount(org(), byId, tree);
      await grid.expandTreeRow(grid.data[2]);
      await settle(grid);
      expect((grid.pageItems as Row[]).map((row) => row.name)).to.include('Dee');

      grid.data = org(' v2');
      await settle(grid);

      expect(grid.isTreeRowExpanded(grid.data[2])).to.be.true;
      expect((grid.pageItems as Row[]).map((row) => row.name)).to.include('Dee v2');
    });

    it('without rowId a refresh with copies collapses the parent', async () => {
      const grid = await mount(org(), undefined, tree);
      await grid.expandTreeRow(grid.data[2]);
      await settle(grid);

      grid.data = org(' v2');
      await settle(grid);

      expect(grid.isTreeRowExpanded(grid.data[2])).to.be.false;
    });
  });
});

describe('HeldRecords', () => {
  const rows: Row[] = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { name: 'C' }];

  it('reads a missing, null or throwing id as no id', () => {
    expect(readRowId(undefined, rows[0])).to.be.undefined;
    expect(readRowId((row: Row) => row.id as number, rows[2])).to.be.undefined;
    expect(readRowId(() => null as unknown as number, rows[0])).to.be.undefined;
    expect(
      readRowId(() => {
        throw new Error('no id');
      }, rows[0])
    ).to.be.undefined;
    expect(readRowId((row: Row) => row.id as number, rows[1])).to.equal(2);
  });

  it('without rowId carries by identity and resolves nothing', () => {
    const data = [...rows];
    const held = new HeldRecords<Row>(
      () => data,
      () => data,
      () => undefined
    );
    const copy = { ...rows[0] };
    expect(held.carry([rows[1], copy, rows[2]])).to.deep.equal([rows[1], rows[2]]);
    const given = [copy];
    expect(held.resolve(given)).to.equal(given);
    const set = new Set([copy, rows[0]]);
    expect(held.dedupe(set)).to.equal(set);
  });

  it('indexes each record that shares an id once, in order', () => {
    const a: Row = { id: 1, name: 'A' };
    const b: Row = { id: 1, name: 'B' };
    const c: Row = { id: 1, name: 'C' };
    const data = [a, b, b, c, a];
    const held = new HeldRecords<Row>(
      () => data,
      () => data,
      () => (row: Row) => row.id as number
    );
    const copies = [{ ...a }, { ...b }, { ...c }, { id: 1, name: 'D' }];
    expect(held.match(copies)).to.deep.equal([a, b, c, undefined]);
    // The index is kept for the same data array: a held row matches itself.
    expect(held.match([c, { ...a }])).to.deep.equal([c, a]);
  });

  it('keeps a row that no copy can claim and drops a copy whose record is taken', () => {
    const data = [{ id: 1, name: 'A2' }];
    const held = new HeldRecords<Row>(
      () => data,
      () => data,
      () => (row: Row) => row.id as number
    );
    const a = { id: 1, name: 'A' };
    const b = { id: 1, name: 'B' };
    expect(held.match([a, b])).to.deep.equal([data[0], undefined]);
    expect(held.resolve([a, b])).to.deep.equal([data[0], b]);
    // A copy takes the row of `current` with its id before a held record.
    const carriedOnto = { id: 1, name: 'A pending' };
    expect(held.resolve([a], new Set([carriedOnto]))).to.deep.equal([carriedOnto]);
    // A held row stays itself even when a row of `current` shares its id.
    expect(held.resolve([data[0]], new Set([b]))).to.deep.equal([data[0]]);
    expect([...held.dedupe(new Set([data[0], b]))]).to.deep.equal([data[0]]);
    // Two copies of a record no longer held stay as they are.
    const gone = { id: 7, name: 'G' };
    const twin = { id: 7, name: 'G2' };
    const both = new Set([gone, twin]);
    expect(held.dedupe(both)).to.equal(both);
  });

  it('dedupe reads the held records only when two rows share an id', () => {
    const data = Array.from({ length: 50 }, (_, i) => ({ id: i, name: `R${i}` }));
    let reads = 0;
    const held = new HeldRecords<Row>(
      () => {
        reads++;
        return data;
      },
      () => data,
      () => (row: Row) => row.id as number
    );
    const unique = new Set([data[1], { id: 7, name: 'copy' }, data[3]]);
    expect(held.dedupe(unique)).to.equal(unique);
    expect(reads).to.equal(0);
    expect([...held.dedupe(new Set([data[1], { id: 1, name: 'stale' }]))]).to.deep.equal([data[1]]);
    expect(reads).to.equal(1);
  });
});
