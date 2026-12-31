import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration } from 'apex-grid';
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
} from '../src/index.js';

// A saved `selectedRows` or `expandedRows` value assigned before a server row
// model loads its first block (rows restored from storage at startup) waits
// for the blocks, as the rows a reset keeps do: the loading placeholders are
// no records, so nothing can leave them, and the first block keeps every
// named row it does not bring until a later block does.

function sizedParent() {
  const node = document.createElement('div');
  node.style.height = '600px';
  return node;
}

/** Block fetches (microtasks), the pipeline and a few frames. */
async function flush(grid: { updateComplete: Promise<unknown> }): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await grid.updateComplete;
    await Promise.resolve();
    await nextFrame();
  }
}

/** A promise the datasources wait on until the test opens it. */
function gate() {
  let open = () => {};
  const shut = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { shut, open };
}

/**
 * Listeners for the template that record every removal reported through
 * `rowSelected` and `rowExpanded` (`sel -name` / `exp -name`), from before
 * the grid's first update.
 */
function removals<R extends { name: string }>() {
  const removed: string[] = [];
  const record = (tag: string) => (event: Event) => {
    for (const row of (event as CustomEvent<{ removed: R[] }>).detail.removed) {
      removed.push(`${tag} -${row.name}`);
    }
  };
  return { removed, selected: record('sel'), expanded: record('exp') };
}

describe('A saved value assigned before a server row model loads (round 7)', () => {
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
    const SERVER: Row[] = Array.from({ length: 300 }, (_, id) => ({ id, name: `R${id}` }));
    /**
     * A server that sends new objects on every fetch, as JSON from a server
     * does, and answers once `wait` resolves.
     */
    const copies = (wait: Promise<void> = Promise.resolve()): InfiniteDataSource<Row> => ({
      async getRows(params: InfiniteGetRowsParams<Row>) {
        await wait;
        const rows = SERVER.slice(params.startRow, params.endRow).map((row) => ({ ...row }));
        return { rows, rowCount: SERVER.length };
      },
    });
    const masterDetail: MasterDetailConfig<Row> = {
      columns: [{ key: 'sku' }],
      detailHeight: 60,
      getDetailData: (row) => [{ sku: `${row.name}-a` }],
    };
    const saved = (...ids: number[]) => ids.map((id) => ({ id, name: `saved ${id}` }));
    const byId = (row: Row) => row.id;

    /**
     * The selection is bound before the first update. The grid turns
     * master-detail expansion on in that update, so the expanded rows are
     * assigned right after it; both before the first block answers.
     */
    async function mount(selected: Row[], expanded: Row[]) {
      const track = removals<Row>();
      const first = gate();
      const grid = await fixture<ApexGridEnterprise<Row>>(
        html`<apex-grid-enterprise
          @rowSelected=${track.selected}
          @rowExpanded=${track.expanded}
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .masterDetail=${masterDetail}
          .rowId=${byId}
          .selectedRows=${selected}
          .infiniteRowModel=${{ datasource: copies(first.shut), blockSize: 5 }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      grid.expandedRows = expanded;
      await grid.updateComplete;
      expect(
        grid.data.some((row) => !grid.isRowLoading(row)),
        'no block yet'
      ).to.equal(false);
      first.open();
      return { grid, removed: track.removed };
    }

    it('restores rows of the first block and of later blocks, and keeps one not loaded yet', async () => {
      // Block 0 holds id 3; id 12 is in block 2, loaded for the visible
      // range after the first; id 250 is far below and never loads here.
      const { grid, removed } = await mount(saved(3, 12, 250), saved(12));
      await flush(grid);

      expect(removed, 'nothing reported removed').to.deep.equal([]);
      expect(grid.selectedRows.map((row) => row.name)).to.have.members(['R3', 'R12', 'saved 250']);
      expect(grid.selectedRows.find((row) => row.id === 3)).to.equal(grid.data[3]);
      expect(grid.selectedRows.find((row) => row.id === 12)).to.equal(grid.data[12]);
      expect(grid.expandedRows).to.deep.equal([grid.data[12]]);
    });

    it('a controlled value kept in step through the events is not cleared before the rows load', async () => {
      let selected: Row[] = saved(3, 12);
      let expanded: Row[] = saved(3);
      const { grid, removed } = await mount(selected, expanded);
      grid.addEventListener('rowSelected', (event) => {
        selected = event.detail.selected;
      });
      grid.addEventListener('rowExpanded', (event) => {
        expanded = event.detail.expanded;
      });
      await flush(grid);
      grid.selectedRows = selected;
      grid.expandedRows = expanded;
      await flush(grid);

      expect(removed).to.deep.equal([]);
      expect(grid.selectedRows.map((row) => row.name)).to.have.members(['R3', 'R12']);
      expect(grid.expandedRows).to.deep.equal([grid.data[3]]);
    });

    it('rows selected over client data still leave when the model starts', async () => {
      const track = removals<Row>();
      const grid = await fixture<ApexGridEnterprise<Row>>(
        html`<apex-grid-enterprise
          @rowSelected=${track.selected}
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowId=${byId}
          .data=${SERVER.slice(0, 10)}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      await grid.selectRow(grid.data[2]);

      grid.infiniteRowModel = { datasource: copies(), blockSize: 5 };
      await flush(grid);

      expect(grid.selectedRows).to.deep.equal([]);
      expect(track.removed).to.deep.equal(['sel -R2']);
    });

    it('a row named while a reset reloads is not waited for, and leaves at that reload', async () => {
      let wait: Promise<void> = Promise.resolve();
      const datasource: InfiniteDataSource<Row> = {
        async getRows(params: InfiniteGetRowsParams<Row>) {
          await wait;
          const rows = SERVER.slice(params.startRow, params.endRow).map((row) => ({ ...row }));
          return { rows, rowCount: SERVER.length };
        },
      };
      const track = removals<Row>();
      const grid = await fixture<ApexGridEnterprise<Row>>(
        html`<apex-grid-enterprise
          @rowSelected=${track.selected}
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowId=${byId}
          .infiniteRowModel=${{ datasource, blockSize: 5 }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      await grid.selectRow(grid.data[3]);
      const reload = gate();
      wait = reload.shut;
      grid.refreshRows();
      await grid.updateComplete;
      grid.selectedRows = [...grid.selectedRows, { id: 999, name: 'foreign' }];
      await grid.updateComplete;

      reload.open();
      await flush(grid);
      expect(grid.selectedRows.map((row) => row.name)).to.deep.equal(['R3']);
      expect(grid.selectedRows[0]).to.equal(grid.data[3]);
      expect(track.removed).to.deep.equal(['sel -foreign']);
    });

    it('a saved view applied by the README recipe lands the rows the reload loads', async () => {
      // The listener runs for the reload's start too, while only placeholders
      // show; it waits for loaded rows, then assigns the saved value.
      const track = removals<Row>();
      const grid = await fixture<ApexGridEnterprise<Row>>(
        html`<apex-grid-enterprise
          @rowSelected=${track.selected}
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowId=${byId}
          .infiniteRowModel=${{ datasource: copies(), blockSize: 5 }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      await grid.selectRow(grid.data[1]);
      let starts = 0;
      grid.addEventListener('apex-rows-loaded', function apply() {
        if (!grid.data.some((row) => !grid.isRowLoading(row))) {
          starts++;
          return;
        }
        grid.removeEventListener('apex-rows-loaded', apply);
        grid.selectedRows = [...grid.selectedRows, ...saved(2, 250)];
      });
      grid.sortExpressions = [{ key: 'name', direction: 'descending' }];
      await flush(grid);

      expect(starts, 'the reload start was skipped').to.be.above(0);
      expect(grid.selectedRows.map((row) => row.name)).to.deep.equal(['R1', 'R2']);
      expect(grid.selectedRows[1]).to.equal(grid.data[2]);
      expect(track.removed).to.deep.equal(['sel -saved 250']);
    });

    it('a saved value assigned with the switch from an emptied grid waits for its blocks', async () => {
      const track = removals<Row>();
      const grid = await fixture<ApexGridEnterprise<Row>>(
        html`<apex-grid-enterprise
          @rowSelected=${track.selected}
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowId=${byId}
          .data=${SERVER.slice(0, 10)}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      await grid.selectRow(grid.data[4]);

      // The README recipe: empty the grid, then assign and switch together.
      grid.data = [];
      await grid.updateComplete;
      grid.selectedRows = saved(3, 250);
      grid.infiniteRowModel = { datasource: copies(), blockSize: 5 };
      await flush(grid);

      expect(grid.selectedRows.map((row) => row.name)).to.deep.equal(['R3', 'saved 250']);
      expect(grid.selectedRows[0]).to.equal(grid.data[3]);
      expect(track.removed, 'only the row of the emptied data').to.deep.equal(['sel -R4']);
    });

    it('rows restored over an empty first answer leave the header clear, and Select all keeps them', async () => {
      const empty: InfiniteDataSource<Row> = {
        getRows: async () => ({ rows: [], rowCount: 0 }),
      };
      const track = removals<Row>();
      const grid = await fixture<ApexGridEnterprise<Row>>(
        html`<apex-grid-enterprise
          @rowSelected=${track.selected}
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowId=${byId}
          .selectedRows=${saved(3)}
          .infiniteRowModel=${{ datasource: empty, blockSize: 5 }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      expect(grid.data.length).to.equal(0);
      const box = grid.renderRoot
        .querySelector('apex-grid-header-row')!
        .shadowRoot!.querySelector<HTMLInputElement>(
          '[part="selection-header"] input[type="checkbox"]'
        )!;
      expect(box.checked || box.indeterminate, 'no partial mark over an empty grid').to.equal(
        false
      );

      box.click();
      await flush(grid);
      expect(grid.selectedRows.map((row) => row.name)).to.deep.equal(['saved 3']);
      expect(track.removed).to.deep.equal([]);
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
    /** Groups by region; leaves come back as new objects; answers once `wait` resolves. */
    const server = (wait: Promise<void>): ServerSideDataSource<Leaf> => ({
      async getRows({ groupKeys }: ServerSideGetRowsParams<Leaf>) {
        await wait;
        if (groupKeys.length === 0) {
          return { rows: ['EMEA', 'AMER'].map((region) => ({ region }) as Leaf) };
        }
        return {
          rows: LEAVES.filter((row) => row.region === groupKeys[0]).map((row) => ({ ...row })),
        };
      },
    });
    // Group rows have no name: a rowId that reads a missing field throws.
    const byName = (row: Leaf) => row.name.toString();

    it('a restored leaf waits until its group is expanded and its block loads', async () => {
      const track = removals<Leaf>();
      const first = gate();
      const grid = await fixture<ApexGridEnterprise<Leaf>>(
        html`<apex-grid-enterprise
          @rowSelected=${track.selected}
          @rowExpanded=${track.expanded}
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .masterDetail=${{
            columns: [{ key: 'sku' }],
            detailHeight: 60,
            // Not `group === false`: a saved copy has no server meta yet.
            isExpandable: (row: Leaf) => getServerRowMeta(row)?.group !== true,
            getDetailData: (row: Leaf) => [{ sku: row.name }],
          }}
          .rowId=${byName}
          .selectedRows=${[{ region: 'EMEA', name: 'Ava' }]}
          .serverSideRowModel=${{ datasource: server(first.shut), rowGroupCols: ['region'] }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      grid.expandedRows = [{ region: 'EMEA', name: 'Noah' }];
      await grid.updateComplete;
      first.open();
      await flush(grid);
      expect(
        grid.selectedRows.map((row) => row.name),
        'waiting under the collapsed group'
      ).to.deep.equal(['Ava']);

      grid.expandServerGroup(['EMEA']);
      await flush(grid);

      const ava = grid.data.find((row) => row.name === 'Ava')!;
      const noah = grid.data.find((row) => row.name === 'Noah')!;
      expect(grid.selectedRows).to.deep.equal([ava]);
      expect(grid.expandedRows).to.deep.equal([noah]);
      expect(track.removed).to.deep.equal([]);
    });

    it('a paginated flat model restores a row past the first block', async () => {
      const flat: ServerSideDataSource<Leaf> = {
        getRows: ({ startRow, endRow }: ServerSideGetRowsParams<Leaf>) => ({
          rows: LEAVES.slice(startRow ?? 0, endRow ?? LEAVES.length).map((row) => ({ ...row })),
          rowCount: LEAVES.length,
        }),
      };
      const track = removals<Leaf>();
      const grid = await fixture<ApexGridEnterprise<Leaf>>(
        html`<apex-grid-enterprise
          @rowSelected=${track.selected}
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowId=${byName}
          .selectedRows=${[{ region: 'AMER', name: 'Liam' }]}
          .serverSideRowModel=${{ datasource: flat, rowGroupCols: [], blockSize: 2 }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);

      const liam = grid.data.find((row) => row.name === 'Liam');
      expect(liam, 'the second block loaded').to.exist;
      expect(grid.selectedRows).to.deep.equal([liam]);
      expect(track.removed).to.deep.equal([]);
    });

    for (const change of ['switched off', 'replaced'] as const) {
      it(`rows kept through a refresh leave when the model is ${change} before it answers`, async () => {
        // A flat model with no paging shows no row while it reloads, so the
        // data before and after the change looks the same; the kept rows go.
        let wait: Promise<void> = Promise.resolve();
        const flat: ServerSideDataSource<Leaf> = {
          async getRows() {
            await wait;
            return { rows: LEAVES.map((row) => ({ ...row })) };
          },
        };
        const track = removals<Leaf>();
        const grid = await fixture<ApexGridEnterprise<Leaf>>(
          html`<apex-grid-enterprise
            @rowSelected=${track.selected}
            .columns=${columns}
            .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
            .rowId=${byName}
            .selectedRows=${[{ region: 'AMER', name: 'Liam' }, { region: 'APAC', name: 'Gone' }]}
            .serverSideRowModel=${{ datasource: flat, rowGroupCols: [] }}
          ></apex-grid-enterprise>`,
          { parentNode: sizedParent() }
        );
        await flush(grid);
        expect(grid.selectedRows.map((row) => row.name)).to.deep.equal(['Liam', 'Gone']);
        const reload = gate();
        wait = reload.shut;
        grid.refreshServerSide();
        await flush(grid);
        expect(grid.data.length, 'no row while it reloads').to.equal(0);

        if (change === 'switched off') {
          grid.serverSideRowModel = null;
          await flush(grid);
          grid.data = [];
        } else {
          grid.serverSideRowModel = { datasource: flat, rowGroupCols: [] };
        }
        await flush(grid);
        reload.open();
        await flush(grid);

        expect(grid.selectedRows).to.deep.equal([]);
        expect(track.removed).to.have.members(['sel -Liam', 'sel -Gone']);
      });
    }
  });
  describe('KeptRows', () => {
    interface Item {
      id: number;
      name: string;
    }
    const byId = (row: Item) => row.id;

    it('releases every copy named before the first block, and one twin per loaded copy', () => {
      const kept = new KeptRows<Item>();
      // Two records that share an id, kept at a reset: they came from the model.
      const [twinA, twinB] = [
        { id: 1, name: 'A' },
        { id: 1, name: 'B' },
      ];
      kept.keep([twinA, twinB]);
      // Saved copies of one record, one in the selection and one in the expansion.
      const [selected, expanded] = [
        { id: 2, name: 'selected copy' },
        { id: 2, name: 'expanded copy' },
      ];
      kept.wait([twinA, twinB, selected, expanded]);
      expect(kept.size).to.equal(4);

      kept.loaded(
        [
          { id: 2, name: 'R2' },
          { id: 1, name: 'R1' },
        ],
        byId
      );

      expect([...kept]).to.deep.equal([twinB]);
    });

    it('a reset keeps a waiting copy as one named before the first block', () => {
      const kept = new KeptRows<Item>();
      const [first, second] = [
        { id: 5, name: 'first copy' },
        { id: 5, name: 'second copy' },
      ];
      kept.wait([first, second]);
      kept.keep([first, second]);
      kept.loaded([{ id: 5, name: 'R5' }], byId);
      expect([...kept]).to.deep.equal([]);
    });
  });
});
