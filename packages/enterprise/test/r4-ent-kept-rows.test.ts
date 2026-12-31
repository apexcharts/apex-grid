import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration } from 'apex-grid';
import { InfiniteRowModelManager } from '../src/features/infinite-row-model.js';
import { KeptRows } from '../src/features/kept-rows.js';
import {
  ApexGridEnterprise,
  enterpriseModules,
  getServerRowMeta,
  type InfiniteDataSource,
  type InfiniteGetRowsParams,
  type MasterDetailConfig,
  type ServerSideDataSource,
  type ServerSideGetRowsParams,
  ServerSideRowModelManager,
} from '../src/index.js';

function sizedParent() {
  const node = document.createElement('div');
  node.style.height = '600px';
  return node;
}

/** Block fetches (microtasks), the pipeline and a few frames. */
async function flush(grid: { updateComplete: Promise<unknown> }): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await grid.updateComplete;
    await Promise.resolve();
    await nextFrame();
  }
}

/** The names of the rows the grid shows ticked. */
function ticked<R extends { name: string }>(grid: ApexGridEnterprise<R>): string[] {
  return [...grid.shadowRoot!.querySelectorAll<HTMLElement>('apex-grid-row')]
    .filter((row) => row.getAttribute('aria-selected') === 'true')
    .map((row) => (row as HTMLElement & { data: R }).data.name)
    .sort();
}

/** Every `rowSelected` removal the grid reports. */
function removals<R extends { name: string }>(grid: ApexGridEnterprise<R>): string[] {
  const removed: string[] = [];
  grid.addEventListener('rowSelected', (event) => {
    const detail = (event as CustomEvent<{ removed: R[] }>).detail;
    for (const row of detail.removed) removed.push(row.name);
  });
  return removed;
}

describe('A server row model reset keeps the selection and the expanded rows (round 4)', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
  });
  afterEach(() => fixtureCleanup());

  describe('infinite row model', () => {
    interface Row {
      id: number;
      name: string;
    }
    const columns: ColumnConfiguration<Row>[] = [{ key: 'id', type: 'number' }, { key: 'name' }];
    const SERVER: Row[] = Array.from({ length: 250 }, (_, id) => ({ id, name: `R${id}` }));

    /** An in-memory store that hands back its own objects, ordered by the sort model. */
    const sameObjects = (): InfiniteDataSource<Row> => ({
      getRows(params: InfiniteGetRowsParams<Row>) {
        const rows =
          params.sortModel[0]?.direction === 'descending' ? [...SERVER].reverse() : SERVER;
        return Promise.resolve({
          rows: rows.slice(params.startRow, params.endRow),
          rowCount: SERVER.length,
        });
      },
    });

    /** A server that sends new objects on every fetch, tagged with `version.value`. */
    const copies = (version: { value: number }): InfiniteDataSource<Row> => ({
      getRows(params: InfiniteGetRowsParams<Row>) {
        const rows = SERVER.slice(params.startRow, params.endRow).map((row) => ({
          id: row.id,
          name: `${row.name}.v${version.value}`,
        }));
        return Promise.resolve({ rows, rowCount: SERVER.length });
      },
    });

    const masterDetail: MasterDetailConfig<Row> = {
      columns: [{ key: 'sku' }],
      detailHeight: 60,
      getDetailData: (row) => [{ sku: `${row.name}-a` }],
    };

    async function mount(
      datasource: InfiniteDataSource<Row>,
      rowId?: (row: Row) => number,
      detail?: MasterDetailConfig<Row>
    ) {
      const grid = await fixture<ApexGridEnterprise<Row>>(
        html`<apex-grid-enterprise
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowId=${rowId}
          .masterDetail=${detail}
          .infiniteRowModel=${{ datasource, blockSize: 50 }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      return grid;
    }

    for (const withRowId of [true, false]) {
      const label = withRowId ? 'with rowId' : 'without rowId';

      it(`same objects keep their ticks through refreshRows and a sort, ${label}`, async () => {
        const grid = await mount(sameObjects(), withRowId ? (row) => row.id : undefined);
        const removed = removals(grid);
        const [r2, r4] = [grid.data[2], grid.data[4]];
        await grid.selectRow(r2);
        await grid.selectRow(r4);

        grid.refreshRows();
        await flush(grid);
        expect(grid.selectedRows).to.deep.equal([r2, r4]);
        expect(grid.selectedRows[0]).to.equal(SERVER[2]);
        expect(ticked(grid)).to.deep.equal(['R2', 'R4']);

        // Descending: the first blocks hold neither row, so both stay kept.
        grid.sort({ key: 'id', direction: 'descending' });
        await flush(grid);
        expect(grid.data[0].id).to.equal(249);
        expect(grid.selectedRows).to.deep.equal([r2, r4]);
        expect(ticked(grid)).to.deep.equal([]);

        grid.clearSort();
        await flush(grid);
        expect(grid.data[2]).to.equal(r2);
        expect(grid.selectedRows).to.deep.equal([r2, r4]);
        expect(ticked(grid)).to.deep.equal(['R2', 'R4']);
        expect(removed).to.deep.equal([]);
      });
    }

    it('with rowId the selection moves onto the copy its block loads', async () => {
      const version = { value: 0 };
      const grid = await mount(copies(version), (row) => row.id);
      const removed = removals(grid);
      await grid.selectRow(grid.data[1]);

      version.value = 1;
      grid.refreshRows();
      await flush(grid);

      expect(grid.data[1].name).to.equal('R1.v1');
      expect(grid.selectedRows).to.have.length(1);
      expect(grid.selectedRows[0]).to.equal(grid.data[1]);
      expect(ticked(grid)).to.deep.equal(['R1.v1']);
      expect(removed).to.deep.equal([]);
    });

    it('the expanded rows stay through a sort and move onto a copy with rowId', async () => {
      const same = await mount(sameObjects(), undefined, masterDetail);
      const r3 = same.data[3];
      await same.expandRow(r3);
      same.sort({ key: 'id', direction: 'descending' });
      await flush(same);
      expect(same.expandedRows).to.deep.equal([r3]);
      same.clearSort();
      await flush(same);
      expect(same.expandedRows).to.deep.equal([r3]);
      expect(same.data[3]).to.equal(r3);
      fixtureCleanup();

      const version = { value: 0 };
      const grid = await mount(copies(version), (row) => row.id, masterDetail);
      await grid.expandRow(grid.data[3]);
      await flush(grid);
      version.value = 1;
      grid.refreshRows();
      await flush(grid);

      expect(grid.expandedRows).to.have.length(1);
      expect(grid.expandedRows[0]).to.equal(grid.data[3]);
      expect(grid.data[3].name).to.equal('R3.v1');
    });

    it('a row deselected before the reset is not brought back', async () => {
      const grid = await mount(sameObjects(), (row) => row.id);
      const [r2, r4] = [grid.data[2], grid.data[4]];
      await grid.selectRow(r2);
      await grid.selectRow(r4);
      await grid.deselectRow(r2);

      grid.refreshRows();
      await flush(grid);

      expect(grid.selectedRows).to.deep.equal([r4]);
      expect(ticked(grid)).to.deep.equal(['R4']);
    });

    it('a new model keeps nothing from the one before', async () => {
      const grid = await mount(sameObjects(), (row) => row.id);
      const removed = removals(grid);
      await grid.selectRow(grid.data[2]);

      grid.infiniteRowModel = { datasource: sameObjects(), blockSize: 50 };
      await flush(grid);

      expect(grid.selectedRows).to.deep.equal([]);
      expect(removed).to.deep.equal(['R2']);
    });

    it('the manager keeps the loaded rows named at a reset, not at start, and lets go on stop', async () => {
      const rows: Row[] = SERVER.slice(0, 3);
      const foreign: Row = { id: 9999, name: 'Foreign' };
      const host = {
        data: [] as Row[],
        shadowRoot: null,
        sortExpressions: [],
        filterExpressions: [],
        selectedRows: [rows[0]],
        expandedRows: [rows[1], rows[0]],
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent: () => true,
      };
      const manager = new InfiniteRowModelManager<Row>({ datasource: sameObjects() }, host);
      manager.start();
      expect([...manager.keptRecords()]).to.deep.equal([]);
      await new Promise((resolve) => setTimeout(resolve));
      expect(host.data[0]).to.equal(rows[0]);
      // The rows named before the first block waited for it, and it brought
      // both back.
      expect([...manager.keptRecords()]).to.deep.equal([]);

      // Named once rows had loaded, the foreign row never came from the
      // model, so the reset lets it go.
      host.selectedRows = [rows[0], foreign];
      manager.reset();
      expect([...manager.keptRecords()]).to.deep.equal([rows[0], rows[1]]);
      // Reset again before the block loads: the kept rows are still named.
      manager.reset();
      expect([...manager.keptRecords()]).to.deep.equal([rows[0], rows[1]]);
      manager.stop();
      expect([...manager.keptRecords()]).to.deep.equal([]);
    });
  });

  describe('server-side row model', () => {
    interface Leaf {
      region: string;
      name: string;
    }
    const LEAVES: Leaf[] = [
      { region: 'EMEA', name: 'Ava' },
      { region: 'EMEA', name: 'Noah' },
      { region: 'AMER', name: 'Liam' },
    ];
    const columns: ColumnConfiguration<Leaf>[] = [{ key: 'region' }, { key: 'name' }];

    /** Groups by region in memory; leaves come back as copies once `version.value` is set. */
    const server = (version?: { value: number }): ServerSideDataSource<Leaf> => ({
      getRows({ groupKeys }: ServerSideGetRowsParams<Leaf>) {
        if (groupKeys.length === 0) {
          return { rows: ['EMEA', 'AMER'].map((region) => ({ region }) as Leaf) };
        }
        const rows = LEAVES.filter((row) => row.region === groupKeys[0]);
        return {
          rows: version
            ? rows.map((row) => ({ ...row, name: `${row.name}.v${version.value}` }))
            : rows,
        };
      },
    });

    async function mount(datasource: ServerSideDataSource<Leaf>, rowId?: (row: Leaf) => string) {
      const grid = await fixture<ApexGridEnterprise<Leaf>>(
        html`<apex-grid-enterprise
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowId=${rowId}
          .masterDetail=${{
            columns: [{ key: 'sku' }],
            detailHeight: 60,
            isExpandable: (row: Leaf) => getServerRowMeta(row)?.group === false,
            getDetailData: (row: Leaf) => [{ sku: row.name }],
          }}
          .serverSideRowModel=${{ datasource, rowGroupCols: ['region'] }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      grid.expandServerGroup(['EMEA']);
      await flush(grid);
      return grid;
    }

    const leaf = (grid: ApexGridEnterprise<Leaf>, name: string) =>
      grid.data.find((row) => row.name === name)!;

    for (const withRowId of [true, false]) {
      const label = withRowId ? 'with rowId' : 'without rowId';

      it(`same objects stay selected and expanded through a refresh and a sort, ${label}`, async () => {
        // Group rows have no name: a rowId that reads a missing field throws.
        const grid = await mount(server(), withRowId ? (row) => row.name.toString() : undefined);
        const removed = removals(grid);
        const [ava, noah] = [leaf(grid, 'Ava'), leaf(grid, 'Noah')];
        await grid.selectRow(ava);
        await grid.expandRow(noah);

        grid.refreshServerSide();
        await flush(grid);
        expect(grid.data).to.not.include(ava);
        expect(grid.selectedRows).to.deep.equal([ava]);
        expect(grid.expandedRows).to.deep.equal([noah]);

        grid.expandServerGroup(['EMEA']);
        await flush(grid);
        expect(leaf(grid, 'Ava')).to.equal(ava);
        expect(ticked(grid)).to.deep.equal(['Ava']);
        expect(grid.expandedRows).to.deep.equal([noah]);

        grid.sort({ key: 'name', direction: 'ascending' });
        await flush(grid);
        expect(grid.selectedRows).to.deep.equal([ava]);
        expect(grid.expandedRows).to.deep.equal([noah]);
        expect(removed).to.deep.equal([]);
      });
    }

    it('with rowId the selection and expansion move onto the copies the group loads', async () => {
      const version = { value: 0 };
      const byName = (row: Leaf) => row.name.split('.')[0];
      const grid = await mount(server(version), byName);
      const removed = removals(grid);
      await grid.selectRow(leaf(grid, 'Ava.v0'));
      await grid.expandRow(leaf(grid, 'Noah.v0'));

      version.value = 1;
      grid.refreshServerSide();
      await flush(grid);
      grid.expandServerGroup(['EMEA']);
      await flush(grid);

      expect(grid.selectedRows).to.have.length(1);
      expect(grid.selectedRows[0]).to.equal(leaf(grid, 'Ava.v1'));
      expect(grid.expandedRows[0]).to.equal(leaf(grid, 'Noah.v1'));
      expect(ticked(grid)).to.deep.equal(['Ava.v1']);
      expect(removed).to.deep.equal([]);
    });

    it('a row deselected before the reset is not brought back', async () => {
      const grid = await mount(server());
      const [ava, noah] = [leaf(grid, 'Ava'), leaf(grid, 'Noah')];
      await grid.selectRow(ava);
      await grid.selectRow(noah);
      await grid.deselectRow(noah);

      grid.refreshServerSide();
      await flush(grid);
      grid.expandServerGroup(['EMEA']);
      await flush(grid);

      expect(grid.selectedRows).to.deep.equal([ava]);
      expect(ticked(grid)).to.deep.equal(['Ava']);
    });

    it('switching the model off lets the kept rows go', async () => {
      const grid = await mount(server());
      const removed = removals(grid);
      await grid.selectRow(leaf(grid, 'Ava'));
      grid.refreshServerSide();
      await flush(grid);
      expect(grid.selectedRows).to.have.length(1);

      grid.serverSideRowModel = null;
      grid.data = [{ region: 'APAC', name: 'Mia' }];
      await flush(grid);

      expect(grid.selectedRows).to.deep.equal([]);
      expect(removed).to.deep.equal(['Ava']);
    });

    it('the manager keeps the cached rows named at a reset, not at start, and lets go on stop', async () => {
      const foreign: Leaf = { region: 'X', name: 'Foreign' };
      const host = {
        data: [] as Leaf[],
        pageItems: [] as Leaf[],
        updateComplete: Promise.resolve(true),
        columns: [] as ColumnConfiguration<Leaf>[],
        shadowRoot: null,
        sortExpressions: [],
        filterExpressions: [],
        selectedRows: [LEAVES[0]],
        localize: () => '',
        dispatchEvent: () => true,
      };
      const flat: ServerSideDataSource<Leaf> = { getRows: () => ({ rows: LEAVES }) };
      const manager = new ServerSideRowModelManager<Leaf>(
        { datasource: flat, rowGroupCols: [] },
        host
      );
      manager.start();
      expect([...manager.keptRecords()]).to.deep.equal([]);
      await new Promise((resolve) => setTimeout(resolve));
      expect([...manager.cachedRecords()]).to.deep.equal(LEAVES);
      // Named before the first block, the row waited for it and came back.
      expect([...manager.keptRecords()]).to.deep.equal([]);

      // Named once rows had loaded, the foreign row leaves at the reset.
      host.selectedRows = [LEAVES[0], foreign];
      manager.reset();
      expect([...manager.keptRecords()]).to.deep.equal([LEAVES[0]]);
      manager.stop();
      expect([...manager.keptRecords()]).to.deep.equal([]);
    });
  });

  describe('KeptRows', () => {
    interface Item {
      id: number | null;
      tag: string;
    }
    const byId = (item: Item) => item.id;

    it('releases a row by identity, and by id one kept row per loaded copy', () => {
      const a: Item = { id: 1, tag: 'a' };
      const twin: Item = { id: 1, tag: 'twin' };
      const b: Item = { id: 2, tag: 'b' };
      const kept = new KeptRows<Item>();
      kept.keep([a, twin, b]);

      kept.loaded([b], byId);
      expect([...kept]).to.deep.equal([a, twin]);

      kept.loaded([{ id: 1, tag: 'copy' }], byId);
      expect([...kept]).to.deep.equal([twin]);

      kept.loaded(
        [
          { id: 1, tag: 'copy 2' },
          { id: 1, tag: 'copy 3' },
        ],
        byId
      );
      expect(kept.size).to.equal(0);
      // Nothing kept: a block costs nothing.
      kept.loaded([{ id: 3, tag: 'other' }], byId);
      expect(kept.size).to.equal(0);
    });

    it('matches a row without an id, or with no rowId, by identity only', () => {
      const draft: Item = { id: null, tag: 'draft' };
      const saved: Item = { id: 5, tag: 'saved' };
      const kept = new KeptRows<Item>();
      kept.keep([draft, saved]);

      kept.loaded([{ id: null, tag: 'draft copy' }], byId);
      kept.loaded([{ id: 5, tag: 'saved copy' }], undefined);
      expect([...kept]).to.deep.equal([draft, saved]);

      kept.loaded([draft], byId);
      expect([...kept]).to.deep.equal([saved]);
    });

    it('skips a row released by identity after its id was indexed', () => {
      const a: Item = { id: 1, tag: 'a' };
      const b: Item = { id: 1, tag: 'b' };
      const c: Item = { id: 2, tag: 'c' };
      const kept = new KeptRows<Item>();
      kept.keep([a, b, c]);
      // Builds the index, then releases `a` by identity.
      kept.loaded([{ id: 9, tag: 'x' }], byId);
      kept.loaded([a], byId);

      kept.loaded([{ id: 1, tag: 'copy' }], byId);
      expect([...kept]).to.deep.equal([c]);
    });

    it('re-reads ids under a new rowId and forgets everything on clear', () => {
      const a: Item = { id: 1, tag: 'a' };
      const kept = new KeptRows<Item>();
      kept.keep([a]);
      kept.loaded([{ id: 7, tag: 'x' }], byId);
      expect(kept.size).to.equal(1);

      kept.loaded([{ id: 7, tag: 'a' }], (item) => item.tag);
      expect(kept.size).to.equal(0);

      kept.keep([a]);
      kept.clear();
      expect([...kept]).to.deep.equal([]);
    });
  });
});
