import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import { HeldRecords } from '../src/internal/held-records.js';
import type { ColumnConfiguration } from '../src/internal/types.js';

interface Row {
  id: number;
  name: string;
}

const rows = (count: number, tag = ''): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: i, name: `R${i}${tag}` }));

/** Held records over `data` that count the records walked, the ids read and the data searches. */
function counted(data: Row[], extra: Row[] = []) {
  const reads = { records: 0, ids: 0, searches: 0 };
  // One resolver for every call, so an index built under it stays cached.
  const rowId = (row: Row) => {
    reads.ids++;
    return row.id;
  };
  const held = new HeldRecords<Row>(
    function* () {
      for (const row of data) {
        reads.records++;
        yield row;
      }
      for (const row of extra) {
        reads.records++;
        yield row;
      }
    },
    () => data,
    () => rowId
  );
  const indexOf = data.indexOf;
  Object.defineProperty(data, 'indexOf', {
    value(this: Row[], ...args: Parameters<Row[]['indexOf']>) {
      reads.searches++;
      return indexOf.apply(this, args);
    },
  });
  const reset = () => {
    reads.records = 0;
    reads.ids = 0;
    reads.searches = 0;
  };
  return { held, reads, reset };
}

async function settle(grid: ApexGrid<Row>) {
  for (let i = 0; i < 3; i += 1) {
    await grid.updateComplete;
    await nextFrame();
  }
}

const columns: ColumnConfiguration<Row>[] = [{ key: 'id' }, { key: 'name' }];

async function mount(data: Row[], rowId: (row: Row) => number): Promise<ApexGrid<Row>> {
  ApexGrid.register();
  const parent = await fixture<HTMLDivElement>(html`<div style="height: 300px"></div>`);
  const grid = document.createElement(ApexGrid.tagName) as ApexGrid<Row>;
  grid.columns = columns;
  grid.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
  grid.expansion = { enabled: true, detailTemplate: ({ data }) => html`<div>${data.name}</div>` };
  grid.rowPinning = { enabled: true };
  grid.rowId = rowId;
  grid.data = data;
  parent.append(grid);
  await settle(grid);
  return grid;
}

describe('Held records: rows in record order and rows kept from current (round 5)', () => {
  afterEach(() => fixtureCleanup());

  describe('resolve', () => {
    it('proves rows listed in record order held in one merge, reading no id', () => {
      const data = rows(5000);
      const { held, reads, reset } = counted(data);
      for (const given of [
        data,
        data.slice(),
        data.filter((_, i) => i % 10 === 0),
        data.slice(-500),
        data.slice(100, 900),
      ]) {
        reset();
        expect(held.resolve(given)).to.equal(given);
        expect(held.provenHeld(given)).to.be.true;
        expect(reads.ids).to.equal(0);
        expect(reads.searches).to.equal(0);
        // One merge that stops at the last row it lists.
        expect(reads.records).to.equal(data.indexOf(given[given.length - 1]) + 1);
      }
    });

    it('still proves rows in record order once the id index is built, reading no id', () => {
      const data = rows(2000);
      const { held, reads, reset } = counted(data);
      // A copy builds the id index.
      expect(held.resolve([{ ...data[7] }])).to.deep.equal([data[7]]);
      reset();
      const given = data.filter((_, i) => i % 3 === 0);
      expect(held.resolve(given)).to.equal(given);
      expect(held.provenHeld(given)).to.be.true;
      expect(reads.ids).to.equal(0);
    });

    it('proves rows of current held too when there are many of them', () => {
      const data = rows(4000);
      const { held, reads, reset } = counted(data);
      const current = new Set(data.slice(0, 2000));

      // In record order: the merge alone.
      const superset = data.slice();
      expect(held.resolve(superset, current)).to.equal(superset);
      expect(held.provenHeld(superset), 'a superset in record order').to.be.true;
      expect(reads.ids).to.equal(0);

      // Out of record order: the rows of current are searched for as well.
      reset();
      const shuffled = [...data.slice(0, 2000)].reverse().concat(data[3999]);
      expect(held.resolve(shuffled, current)).to.equal(shuffled);
      expect(held.provenHeld(shuffled), 'current reversed plus one row').to.be.true;
      expect(reads.ids).to.equal(0);

      // The selection plus a row before its last one, as `[...selectedRows, row]`.
      reset();
      const later = new Set(data.slice(1000, 2000));
      const appended = [...later, data[10]];
      expect(held.resolve(appended, later)).to.equal(appended);
      expect(held.provenHeld(appended), 'current plus one earlier row').to.be.true;
      expect(reads.ids).to.equal(0);

      // Rows all in current need no proof: the commit adds none of them.
      reset();
      const kept = [...data.slice(1000, 2000), data[10]];
      expect(held.resolve(kept, current)).to.equal(kept);
      expect(held.provenHeld(kept)).to.be.false;
      expect(reads.records).to.equal(0);
      expect(reads.ids).to.equal(0);
    });

    it('does not prove a row of current the grid no longer holds', () => {
      const data = rows(200);
      const { held } = counted(data);
      const stale: Row = { id: 999, name: 'stale' };
      const many = [...data.slice(0, 100), stale];
      expect(held.resolve(many, new Set([stale, ...data.slice(0, 50)]))).to.equal(many);
      expect(held.provenHeld(many)).to.be.false;

      const shuffled = [stale, ...data.slice(0, 100).reverse()];
      expect(held.resolve(shuffled, new Set([stale, ...data.slice(0, 100)]))).to.equal(shuffled);
      expect(held.provenHeld(shuffled)).to.be.false;
    });

    it('walks no record and reads no id for rows all in current', () => {
      const data = rows(4000);
      const { held, reads, reset } = counted(data);
      // A controlled binding assigning the selection back after a click.
      const current = new Set([...data.slice(3960)].reverse());
      const given = [...current];
      reset();
      expect(held.resolve(given, current)).to.equal(given);
      expect(reads.records).to.equal(0);
      expect(reads.ids).to.equal(0);
      expect(reads.searches).to.equal(0);
      expect(held.provenHeld(given)).to.be.false;
    });

    it('walks the data once for a few new rows listed with the current ones', () => {
      const data = rows(4000);
      const { held, reads, reset } = counted(data);
      const current = new Set(data.slice(3967));
      const given = [...data.slice(0, 33)].reverse().concat(data.slice(3967));
      reset();
      expect(held.resolve(given, current)).to.equal(given);
      expect(held.provenHeld(given)).to.be.false;
      expect(reads.records, 'the merge, not a second walk for the current rows').to.be.below(
        data.length + 100
      );
      expect(reads.ids).to.equal(0);
    });

    it('does not search the data for a row of current among a few rows', () => {
      const data = rows(200);
      const { held, reads, reset } = counted(data);
      const given = [data[150], data[4]];
      reset();
      expect(held.resolve(given, new Set([data[150]]))).to.equal(given);
      expect(reads.searches, 'only the row outside current').to.equal(1);
      expect(held.provenHeld(given)).to.be.false;
    });

    it('swaps a copy anywhere in a list otherwise in record order', () => {
      const data = rows(300);
      const { held } = counted(data);
      for (const at of [0, 20, 39]) {
        const given = data.slice(0, 40);
        const copy = { ...data[at] };
        given[at] = copy;
        const out = held.resolve(given);
        expect(out).to.not.equal(given);
        expect(out[at]).to.equal(data[at]);
        expect(out.every((row, i) => row === data[i])).to.be.true;
        expect(held.provenHeld(given)).to.be.false;
      }

      // A copy of a row also listed itself stays as given for dedupe to drop.
      const twin = [...data.slice(0, 40), { ...data[5] }];
      const out = held.resolve(twin);
      expect(out.slice(0, 40).every((row, i) => row === data[i])).to.be.true;
      expect(held.provenHeld(twin)).to.be.false;
    });

    it('proves a row listed twice, and a record held outside the data', () => {
      const data = rows(100);
      const cached: Row = { id: 500, name: 'cached' };
      const { held, reads } = counted(data, [cached]);
      const doubled = [...data.slice(0, 40), ...data.slice(0, 40)];
      expect(held.resolve(doubled)).to.equal(doubled);
      expect(held.provenHeld(doubled)).to.be.true;

      const withCached = [...data.slice(0, 40), cached];
      expect(held.resolve(withCached)).to.equal(withCached);
      expect(held.provenHeld(withCached)).to.be.true;
      expect(reads.ids).to.equal(0);
    });
  });

  describe('assigning many rows that keep the current ones', () => {
    it('reads no id for a superset or an appended row, and still adds the rows', async () => {
      const data = rows(4000);
      let ids = 0;
      const grid = await mount(data, (row) => {
        ids++;
        return row.id;
      });
      grid.selectedRows = data.slice(0, 2000);
      grid.expandedRows = data.slice(0, 100);
      await settle(grid);
      const added: number[] = [];
      grid.addEventListener('rowSelected', (event) => added.push(event.detail.added.length));

      ids = 0;
      grid.selectedRows = [...grid.selectedRows, data[3999]];
      expect(ids, 'appended in order').to.equal(0);
      grid.selectedRows = [...grid.selectedRows, data[3000]];
      expect(ids, 'appended before the last row').to.equal(0);
      grid.selectedRows = data.slice();
      expect(ids, 'every row').to.equal(0);
      // Out of order and a small share of the data: no walk, the copy check
      // reads the ids of the rows given.
      grid.expandedRows = [...grid.expandedRows].reverse().concat(data.slice(200, 300));
      expect(ids, 'expanded rows out of order').to.equal(200);
      ids = 0;
      grid.expandedRows = [...grid.expandedRows].reverse().concat(data.slice(300, 1100));
      expect(ids, 'expanded rows out of order, a quarter of the data').to.equal(0);
      await settle(grid);

      expect(added).to.deep.equal([1, 1, 1998]);
      expect(grid.selectedRows.length).to.equal(4000);
      expect(grid.expandedRows.length).to.equal(1000);
    });

    it('still drops a copy listed with the current rows', async () => {
      const data = rows(300);
      const grid = await mount(data, (row) => row.id);
      grid.selectedRows = data.slice(0, 100);
      await settle(grid);
      grid.selectedRows = [...grid.selectedRows, { ...data[200] }, { ...data[5] }];
      await settle(grid);
      expect(grid.selectedRows.length).to.equal(101);
      expect(grid.selectedRows.every((row) => data.includes(row))).to.be.true;
      expect(grid.selectedRows.includes(data[200])).to.be.true;
    });
  });

  describe('a subclass that yields the same records for the selection', () => {
    class SameRecordsGrid<T extends object> extends ApexGrid<T> {
      public static override get tagName() {
        return 'apex-grid-r5-same-records';
      }

      public static override register() {
        ApexGrid.register();
        if (!customElements.get(SameRecordsGrid.tagName)) {
          customElements.define(SameRecordsGrid.tagName, SameRecordsGrid);
        }
      }

      protected override selectionRecords(): Iterable<T> {
        return this.historyRecords();
      }
    }

    it('carries the pins, the selection and the expanded rows reading each id once', async () => {
      SameRecordsGrid.register();
      const parent = await fixture<HTMLDivElement>(html`<div style="height: 300px"></div>`);
      const grid = document.createElement(SameRecordsGrid.tagName) as SameRecordsGrid<Row>;
      let ids = 0;
      grid.columns = columns;
      grid.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
      grid.expansion = {
        enabled: true,
        detailTemplate: ({ data }) => html`<div>${data.name}</div>`,
      };
      grid.rowPinning = { enabled: true };
      grid.rowId = (row) => {
        ids++;
        return row.id;
      };
      grid.data = rows(1000);
      parent.append(grid);
      await settle(grid);
      const before = grid.data;
      grid.pinRow(before[1]);
      grid.pinRow(before[2], 'bottom');
      // Near the end, so a carry that walks the records for their ids reads nearly all.
      await grid.selectRow(before[997]);
      await grid.selectRow(before[998]);
      await grid.expandRow(before[999]);
      await settle(grid);

      ids = 0;
      const next = rows(1000, '.v1');
      grid.data = next;
      await settle(grid);

      expect(grid.pinnedRows.top).to.deep.equal([next[1]]);
      expect(grid.pinnedRows.bottom).to.deep.equal([next[2]]);
      expect(grid.selectedRows).to.deep.equal([next[997], next[998]]);
      expect(grid.expandedRows).to.deep.equal([next[999]]);
      // One id index for every carry: each record's id once, plus the rows that left.
      expect(ids).to.be.below(1100);
    });
  });
});
