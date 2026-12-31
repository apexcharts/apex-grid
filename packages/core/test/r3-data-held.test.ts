import { expect, fixture, fixtureCleanup, html } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import type { SelectionController } from '../src/controllers/selection.js';
import { carriedSet, HeldRecords, sameRows } from '../src/internal/held-records.js';
import type { ColumnConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';

function selectionOf<T extends object>(grid: ApexGrid<T>): SelectionController<T> {
  return (grid as unknown as { stateController: { selection: SelectionController<T> } })
    .stateController.selection;
}

interface Row {
  id: number;
  name: string;
}

const rows = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: i, name: `R${i}` }));

/** Held records over `data` that count how many records were read. */
function counted(data: Row[], rowId?: (row: Row) => number) {
  const reads = { records: 0 };
  const held = new HeldRecords<Row>(
    function* () {
      for (const row of data) {
        reads.records++;
        yield row;
      }
    },
    () => data,
    () => rowId
  );
  return { held, reads };
}

/** A grid that counts the records it reads, to see how often a call walks them. */
class CountingGrid<T extends object> extends ApexGrid<T> {
  public reads = 0;

  public static override get tagName() {
    return 'apex-grid-r3-data-counting';
  }

  public static override register() {
    ApexGrid.register();
    if (!customElements.get(CountingGrid.tagName)) {
      customElements.define(CountingGrid.tagName, CountingGrid);
    }
  }

  protected override *historyRecords(): Iterable<T> {
    for (const row of this.data) {
      this.reads++;
      yield row;
    }
  }
}

const columns: ColumnConfiguration<Row>[] = [{ key: 'name' }];

async function mount(data: Row[], rowId?: (row: Row) => number): Promise<CountingGrid<Row>> {
  CountingGrid.register();
  const parent = await fixture<HTMLDivElement>(html`<div style="height: 400px"></div>`);
  const grid = document.createElement(CountingGrid.tagName) as CountingGrid<Row>;
  grid.columns = columns;
  grid.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
  grid.expansion = { enabled: true, detailTemplate: ({ data }) => html`<div>${data.name}</div>` };
  grid.rowId = rowId;
  grid.data = data;
  parent.append(grid);
  await settle(grid);
  return grid;
}

const byId = (row: Row) => row.id;

describe('Held records cost (round 3)', () => {
  afterEach(() => fixtureCleanup());

  describe('matchSet when every row is held', () => {
    /** Held records over whatever `source.data` is at the time of each call. */
    function over(source: { data: Row[] }) {
      const reads = { records: 0 };
      const held = new HeldRecords<Row>(
        function* () {
          for (const row of source.data) {
            reads.records++;
            yield row;
          }
        },
        () => source.data,
        () => undefined
      );
      return { held, reads };
    }

    it('stops once every row is counted, and reads no id', () => {
      const data = rows(50);
      let ids = 0;
      const { held, reads } = counted(data, (row) => {
        ids++;
        return row.id;
      });
      expect(held.matchSet(new Set([data[3], data[1]]))).to.be.null;
      expect(reads.records).to.equal(4);
      expect(held.matchSet(new Set())).to.be.null;
      expect(ids).to.equal(0);
    });

    it('compares the arrays, not the records, for a copy of data it checked the same set against', () => {
      // The records are the data array itself, as in a grid with no row
      // model: a proxy counts each search or walk of it (indexOf or an
      // iterator), not the index reads of comparing two arrays.
      const walks = { count: 0 };
      const watched = (data: Row[]): Row[] =>
        new Proxy(data, {
          get(target, key, receiver) {
            if (key === 'indexOf' || key === Symbol.iterator) walks.count++;
            return Reflect.get(target, key, receiver);
          },
        });
      const source = { data: watched(rows(50)) };
      const held = new HeldRecords<Row>(
        () => source.data,
        () => source.data,
        () => undefined
      );
      const set = new Set([source.data[49], source.data[0]]);
      expect(held.matchSet(set)).to.be.null;
      const first = walks.count;
      expect(first).to.be.above(0);

      source.data = watched(source.data.slice());
      expect(held.matchSet(set), 'a copy with the same records').to.be.null;
      expect(walks.count).to.equal(first);

      source.data = watched([...source.data.slice(1), source.data[0]]);
      expect(held.matchSet(set), 'reordered').to.be.null;
      expect(walks.count).to.be.above(first);

      source.data = watched(source.data.slice(0, -1));
      expect(held.matchSet(set), 'a row left').to.not.be.null;
      expect(held.matchSet(new Set([source.data[3]])), 'another set').to.be.null;
    });

    it('walks the records again for a copy of data when a row model holds rows outside it', () => {
      // The kept rows of a server row model can go (the model stopped) while
      // the data looks the same, so the records are walked on every change.
      const source = { data: rows(50) };
      const { held, reads } = over(source);
      const set = new Set([source.data[49], source.data[0]]);
      expect(held.matchSet(set)).to.be.null;
      expect(reads.records).to.equal(50);

      source.data = source.data.slice();
      expect(held.matchSet(set), 'a copy with the same records').to.be.null;
      expect(reads.records).to.equal(100);

      let kept: Row[] = [{ id: 99, name: 'kept' }];
      const withKept = new HeldRecords<Row>(
        function* () {
          yield* source.data;
          yield* kept;
        },
        () => source.data,
        () => undefined
      );
      const keptSet = new Set([kept[0]]);
      expect(withKept.matchSet(keptSet), 'held by the kept row').to.be.null;
      kept = [];
      source.data = source.data.slice();
      expect(withKept.matchSet(keptSet)?.matched, 'the kept row went').to.deep.equal([undefined]);
    });

    it('checks again after the array it checked is changed in place and a copy assigned', () => {
      const own = rows(10);
      const source = { data: own };
      const { held } = over(source);
      const r5 = own[5];
      const set = new Set([r5]);
      expect(held.matchSet(set)).to.be.null;

      own.splice(5, 1);
      source.data = own.slice();
      expect(held.matchSet(set)?.matched, 'a splice').to.deep.equal([undefined]);

      const edited = rows(10);
      const kept = new Set([edited[2]]);
      source.data = edited;
      expect(held.matchSet(kept)).to.be.null;
      edited[2] = { ...edited[2] };
      source.data = edited.slice();
      expect(held.matchSet(kept)?.matched, 'an edit in place').to.deep.equal([undefined]);
    });

    it('is not null when a row left, or is only a copy', () => {
      const data = rows(5);
      const { held } = counted(data, byId);
      expect(held.matchSet(new Set([data[1], { ...data[2] }]))).to.not.be.null;
      expect(held.matchSet(new Set([data[4], { id: 9, name: 'gone' }]))).to.not.be.null;
    });
  });

  describe('matchSet', () => {
    it('settles a row that left in the same pass, reading no id without rowId', () => {
      const data = rows(40);
      const { held, reads } = counted(data);
      const set = new Set(data);
      data[7] = { ...data[7] };
      const result = held.matchSet(set);
      expect(reads.records, 'one pass').to.equal(40);
      expect(result).to.not.be.null;
      expect(result!.rows).to.deep.equal([...set]);
      expect(result!.matched.filter((row) => row === undefined)).to.have.length(1);
      expect(result!.matched[7]).to.be.undefined;
      expect(result!.matched[8]).to.equal(result!.rows[8]);
    });

    it('is null when every row is held, without a second pass', () => {
      const data = rows(40);
      const { held, reads } = counted(data);
      expect(held.matchSet(new Set([data[39], data[2]]))).to.be.null;
      expect(reads.records).to.equal(40);
    });

    it('matches a set in any order, and with rowId moves only the rows that left', () => {
      const data = rows(30);
      let ids = 0;
      const { held, reads } = counted(data, (row) => {
        ids++;
        return row.id;
      });
      const [r0, r3, r11, r20] = [data[0], data[3], data[11], data[20]];
      // Not in record order, so the merge cannot settle it.
      const set = new Set([r20, r3, r11, r0]);
      const copy = { ...r11 };
      data[11] = copy;
      data.splice(3, 1);
      const result = held.matchSet(set)!;
      expect(result.rows).to.deep.equal([r20, r3, r11, r0]);
      expect(result.matched[0]).to.equal(r20);
      expect(result.matched[1]).to.be.undefined;
      expect(result.matched[2]).to.equal(copy);
      expect(result.matched[3]).to.equal(r0);
      expect(reads.records, 'one pass').to.equal(data.length);
      // The ids of the two rows that left and of the records outside the set;
      // id 3 has no record, so every one of them is read.
      expect(ids).to.equal(2 + (data.length - 2));
    });

    it('with rowId and every row in the set, an edit reads two ids', () => {
      const data = rows(500);
      let ids = 0;
      const { held, reads } = counted(data, (row) => {
        ids++;
        return row.id;
      });
      const set = new Set(data);
      const copy = { ...data[250] };
      data[250] = copy;
      const result = held.matchSet(set)!;
      expect(result.matched[250]).to.equal(copy);
      expect(result.matched.filter((row, i) => row !== result.rows[i])).to.have.length(1);
      expect(reads.records, 'one pass').to.equal(500);
      expect(ids, 'the row that left and its copy').to.equal(2);
    });

    it('with rowId and a few rows refetched as copies, stops at the last copy', () => {
      const data = rows(600);
      let ids = 0;
      const held = new HeldRecords<Row>(
        () => data,
        () => data,
        () => (row) => {
          ids++;
          return row.id;
        }
      );
      const set = new Set([data[2], data[40]]);
      data.splice(0, data.length, ...data.map((row) => ({ ...row })));
      const result = held.matchSet(set)!;
      expect(result.matched).to.deep.equal([data[2], data[40]]);
      expect(result.matched[0]).to.equal(data[2]);
      // The two rows, then the records up to the copy of the second.
      expect(ids).to.equal(2 + 41);
    });

    it('looks a few rows up in the data one by one when the data is all it holds', () => {
      const data = rows(1000);
      const held = new HeldRecords<Row>(
        () => data,
        () => data,
        () => undefined
      );
      let searches = 0;
      Object.defineProperty(data, 'indexOf', {
        value(this: Row[], row: Row) {
          searches++;
          return Array.prototype.indexOf.call(this, row);
        },
      });
      const gone = { id: -1, name: 'gone' };
      const set = new Set([data[900], gone, data[3]]);
      const result = held.matchSet(set)!;
      expect(searches).to.equal(3);
      expect(result.matched).to.deep.equal([data[900], undefined, data[3]]);
      expect(held.matchSet(new Set([data[999], data[0]]))).to.be.null;
    });

    it('carriedSet copies the set without the rows that left, or rebuilds it around a move', () => {
      const [a, b, c, d] = rows(4);
      const current = new Set([c, a, b]);
      expect(carriedSet(current, [c, a, b], [c, a, b])).to.be.null;
      const dropped = carriedSet(current, [c, a, b], [c, undefined, b])!;
      expect([...dropped]).to.deep.equal([c, b]);
      expect(dropped).to.not.equal(current);
      expect([...current], 'the set itself is untouched').to.deep.equal([c, a, b]);
      expect([...carriedSet(current, [c, a, b], [c, d, undefined])!]).to.deep.equal([c, d]);
    });

    it('never lets a copy take a record the set itself holds', () => {
      const data = rows(5);
      const { held } = counted(data, byId);
      const copy = { ...data[2] };
      const result = held.matchSet(new Set([data[2], copy, { id: 9, name: 'gone' }]))!;
      expect(result.matched).to.deep.equal([data[2], undefined, undefined]);
    });
  });

  describe('resolve', () => {
    /** `data` with its own `indexOf` that counts the searches. */
    function searched(data: Row[]) {
      const searches = { count: 0 };
      Object.defineProperty(data, 'indexOf', {
        value(this: Row[], row: Row) {
          searches.count++;
          return Array.prototype.indexOf.call(this, row);
        },
      });
      return searches;
    }

    it('settles rows in the data without reading a record or an id', () => {
      const data = rows(100);
      let ids = 0;
      const { held, reads } = counted(data, (row) => {
        ids++;
        return row.id;
      });
      const given = [data[60], data[10]];
      expect(held.resolve(given)).to.equal(given);
      expect(reads.records).to.equal(0);
      expect(ids).to.equal(0);
    });

    it('searches the data once per row and data array', () => {
      let data = rows(100);
      const held = new HeldRecords<Row>(
        () => data,
        () => data,
        () => byId
      );
      let searches = searched(data);
      held.resolve([data[60]]);
      expect(searches.count).to.equal(1);
      // The same row again, and a Shift range from it to another row.
      held.resolve([data[60]]);
      held.resolve([data[60], data[10]]);
      expect(searches.count, 'one search for the new row').to.equal(2);

      data = data.slice();
      searches = searched(data);
      held.resolve([data[60]]);
      expect(searches.count, 'a new data array searches again').to.equal(1);
    });

    it('settles many rows in one pass over the records, searching the data for none', () => {
      const data = rows(5000);
      const { held, reads } = counted(data, byId);
      const searches = searched(data);
      const given = data.filter((_, i) => i % 10 === 0);
      expect(held.resolve(given)).to.equal(given);
      expect(searches.count).to.equal(0);
      expect(reads.records, 'one pass, up to the last row').to.equal(4991);

      const all = data.slice();
      expect(held.resolve(all)).to.equal(all);
      expect(searches.count).to.equal(0);
    });

    it('still takes a copy as its record after a search', () => {
      const data = rows(10);
      const { held } = counted(data, byId);
      held.resolve([data[9]]);
      expect(held.resolve([{ ...data[4] }])).to.deep.equal([data[4]]);
      expect(held.resolve([{ id: 42, name: 'gone' }])).to.deep.equal([{ id: 42, name: 'gone' }]);
    });

    it('keeps a record held outside the data, such as a cached row, as itself', () => {
      const data = rows(5);
      const cached: Row = { id: 7, name: 'cached' };
      const held = new HeldRecords<Row>(
        () => [...data, cached],
        () => data,
        () => byId
      );
      const given = [cached, data[2]];
      expect(held.resolve(given)).to.deep.equal(given);
      expect(held.resolve([{ ...cached }])).to.deep.equal([cached]);
    });

    it('proves rows held only when it found every one held itself', () => {
      const data = rows(100);
      const { held } = counted(data, byId);
      const many = data.slice(10, 60);
      const few = [data[3], data[7]];
      held.resolve(many);
      held.resolve(few);
      expect(held.provenHeld(many), 'many, in one pass').to.be.true;
      expect(held.provenHeld(few), 'a few, searched').to.be.true;

      const withCopy = [...data.slice(0, 40), { ...data[50] }];
      held.resolve(withCopy);
      expect(held.provenHeld(withCopy), 'a copy').to.be.false;

      const stale: Row = { id: 500, name: 'stale' };
      const viaCurrent = [...data.slice(0, 40), stale];
      expect(held.resolve(viaCurrent, new Set([stale]))).to.equal(viaCurrent);
      expect(held.provenHeld(viaCurrent), 'let through for being in current').to.be.false;
    });

    it('drops the proof when the same array resolves again with a copy in it', () => {
      const data = rows(100);
      const { held } = counted(data, byId);
      const given = data.slice(0, 50);
      held.resolve(given);
      expect(held.provenHeld(given)).to.be.true;
      given.push({ ...data[80] });
      held.resolve(given);
      expect(held.provenHeld(given)).to.be.false;
    });

    it('proves rows held through the id index too, reading no id of a row in current', () => {
      const data = rows(100);
      let ids = 0;
      const { held } = counted(data, (row) => {
        ids++;
        return row.id;
      });
      // A copy builds the id index.
      held.resolve([{ ...data[5] }]);
      // Out of record order, so the merge with the records meets only the
      // first row and the index answers the rest.
      const given = data.slice(0, 50).reverse();
      held.resolve(given);
      expect(held.provenHeld(given)).to.be.true;

      ids = 0;
      held.resolve(given, new Set(given.slice(0, 10)));
      expect(held.provenHeld(given)).to.be.false;
      expect(ids, 'only the rows outside current').to.equal(40);
    });
  });

  describe('assigning many rows with rowId', () => {
    it('reads no id when every row is a held record', async () => {
      const data = rows(5000);
      let ids = 0;
      const grid = await mount(data, (row) => {
        ids++;
        return row.id;
      });
      ids = 0;
      grid.selectedRows = data.slice();
      expect(ids, 'selectedRows').to.equal(0);
      grid.expandedRows = data.slice(0, 2000);
      expect(ids, 'expandedRows').to.equal(0);
      await settle(grid);
      expect(grid.selectedRows.length).to.equal(5000);
      expect(grid.expandedRows.length).to.equal(2000);
    });

    it('still drops a copy listed next to the record it copies', async () => {
      const data = rows(100);
      const grid = await mount(data, byId);
      grid.selectedRows = [...data.slice(0, 40), { ...data[3] }];
      grid.expandedRows = [...data.slice(0, 40), { ...data[5] }];
      await settle(grid);
      expect(grid.selectedRows).to.deep.equal(data.slice(0, 40));
      expect(grid.selectedRows.every((row, i) => row === data[i])).to.be.true;
      expect(grid.expandedRows.length).to.equal(40);
      expect(grid.expandedRows.every((row) => data.includes(row))).to.be.true;
    });
  });

  it('sameRows compares by identity and order', () => {
    const [a, b] = rows(2);
    const list = [a, b];
    expect(sameRows(list, list)).to.be.true;
    expect(sameRows(list, [a, b])).to.be.true;
    expect(sameRows(list, [b, a])).to.be.false;
    expect(sameRows(list, [a])).to.be.false;
    expect(sameRows(list, [a, { ...b }])).to.be.false;
  });

  describe('a Shift anchor outside the selection across a data change', () => {
    async function anchoredOutside() {
      const data = rows(10);
      const grid = await mount(data);
      const sel = selectionOf(grid);
      await sel.toggleRow(data[1]);
      await sel.additiveToggle(data[4]);
      await sel.additiveToggle(data[4]);
      expect(grid.selectedRows).to.deep.equal([data[1]]);
      expect(sel.anchor).to.equal(data[4]);
      return { data, grid, sel };
    }

    it('stays while its row is still in the data', async () => {
      const { data, grid, sel } = await anchoredOutside();
      grid.data = [...data, { id: 99, name: 'new' }];
      await settle(grid);
      expect(sel.anchor).to.equal(data[4]);
    });

    it('is cleared once its row leaves', async () => {
      const { data, grid, sel } = await anchoredOutside();
      grid.data = data.filter((row) => row !== data[4]);
      await settle(grid);
      expect(grid.selectedRows).to.deep.equal([data[1]]);
      expect(sel.anchor).to.be.null;
    });
  });

  describe('in a grid with rowId', () => {
    it('toggling rows in the data reads no record', async () => {
      const data = rows(300);
      const grid = await mount(data, byId);
      grid.reads = 0;

      await grid.toggleRowSelection(data[291]);
      await grid.toggleRowSelection(data[290]);
      await grid.toggleRowSelection(data[290]);
      await grid.toggleRowSelection(data[5]);
      await grid.toggleRowExpansion(data[280]);
      await grid.toggleRowExpansion(data[280]);

      expect(grid.reads).to.equal(0);
      expect(grid.selectedRows).to.deep.equal([data[291], data[5]]);
    });

    it('a data change that keeps every selected object keeps the selection', async () => {
      const data = rows(300);
      const grid = await mount(data);
      await grid.selectAllRows();
      await settle(grid);
      let changes = 0;
      grid.addEventListener('rowSelected', () => changes++);
      grid.reads = 0;

      grid.data = grid.data.slice();
      await settle(grid);

      expect(grid.selectedRows).to.have.length(300);
      expect(changes).to.equal(0);
      expect(grid.reads, 'one pass').to.be.at.most(data.length);
    });
  });

  describe('a data change that a selected or expanded row leaves', () => {
    it('walks the records once and keeps the selection order', async () => {
      const data = rows(200);
      const grid = await mount(data);
      grid.selectedRows = [data[150], data[4], data[90], data[20]];
      grid.expandedRows = [data[120], data[7]];
      await settle(grid);
      const removed: Row[][] = [];
      grid.addEventListener('rowSelected', (event) => removed.push(event.detail.removed));
      grid.reads = 0;

      // An immutable edit of one selected row and a delete of an expanded one.
      const next = data.filter((row) => row !== data[7]);
      next[next.indexOf(data[90])] = { ...data[90] };
      grid.data = next;
      await settle(grid);

      expect(grid.reads, 'one pass per set').to.be.at.most(2 * next.length);
      expect(grid.selectedRows).to.deep.equal([data[150], data[4], data[20]]);
      expect(grid.selectedRows[0]).to.equal(data[150]);
      expect(removed).to.deep.equal([[data[90]]]);
      expect(grid.expandedRows).to.deep.equal([data[120]]);
    });

    it('with rowId moves the copy of a selected row in place of it', async () => {
      const data = rows(50);
      const grid = await mount(data, byId);
      grid.selectedRows = [data[40], data[9], data[30]];
      await settle(grid);
      let events = 0;
      grid.addEventListener('rowSelected', () => events++);

      const next = data.slice();
      next[9] = { ...data[9] };
      next.splice(30, 1);
      grid.data = next;
      await settle(grid);

      expect(grid.selectedRows).to.have.length(2);
      expect(grid.selectedRows[0]).to.equal(data[40]);
      expect(grid.selectedRows[1]).to.equal(next[9]);
      expect(events, 'the row that left is reported').to.equal(1);
    });
  });
});
