import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration } from 'apex-grid';
import {
  ApexGridEnterprise,
  enterpriseModules,
  type InfiniteDataSource,
  type InfiniteGetRowsParams,
  type ServerSideDataSource,
  type ServerSideGetRowsParams,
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

/** Every `rowSelected` removal the grid reports. */
function removals<R extends { name: string }>(grid: ApexGridEnterprise<R>): string[] {
  const removed: string[] = [];
  grid.addEventListener('rowSelected', (event) => {
    const detail = (event as CustomEvent<{ removed: R[] }>).detail;
    for (const row of detail.removed) removed.push(row.name);
  });
  return removed;
}

function deepQueryAll(root: ShadowRoot | Element, selector: string): Element[] {
  const out: Element[] = [];
  const visit = (node: ShadowRoot | Element) => {
    for (const el of node.querySelectorAll(selector)) out.push(el);
    for (const el of node.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot);
  };
  visit(root);
  return out;
}

describe('What a server row model reset keeps, and for whom (round 4)', () => {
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
    const columns: ColumnConfiguration<Row>[] = [
      { key: 'id', type: 'number' },
      { key: 'name', editable: true },
    ];
    const SERVER: Row[] = Array.from({ length: 250 }, (_, id) => ({ id, name: `R${id}` }));

    /** Hands back its own objects, or new ones tagged with `version.value`. */
    const source = (version?: { value: number }): InfiniteDataSource<Row> => ({
      getRows(params: InfiniteGetRowsParams<Row>) {
        const ordered =
          params.sortModel[0]?.direction === 'descending' ? [...SERVER].reverse() : SERVER;
        const rows = ordered
          .slice(params.startRow, params.endRow)
          .map((row) => (version ? { id: row.id, name: `${row.name}.v${version.value}` } : row));
        return Promise.resolve({ rows, rowCount: SERVER.length });
      },
    });

    async function mount(datasource: InfiniteDataSource<Row>, rowId?: (row: Row) => number) {
      const grid = await fixture<ApexGridEnterprise<Row>>(
        html`<apex-grid-enterprise
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowPinning=${{ enabled: true }}
          .editing=${{ enabled: true, history: { enabled: true } }}
          .rowId=${rowId}
          .infiniteRowModel=${{ datasource, blockSize: 50 }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      return grid;
    }

    for (const withRowId of [true, false]) {
      it(`pins let go at a reset whether or not the row is selected, ${withRowId ? 'with' : 'without'} rowId`, async () => {
        const version = { value: 0 };
        const grid = await mount(source(version), withRowId ? (row) => row.id : undefined);
        const [r2, r4] = [grid.data[2], grid.data[4]];
        grid.pinRow(r2);
        grid.pinRow(r4);
        await grid.selectRow(r4);
        await flush(grid);
        expect(grid.pinnedRows.top).to.deep.equal([r2, r4]);

        version.value = 1;
        grid.refreshRows();
        await flush(grid);

        // The selection keeps R4 (moved onto its copy with rowId); the pins,
        // as before, do not survive the reset, so no stale record stays
        // pinned next to its copy.
        expect(grid.pinnedRows.top).to.deep.equal([]);
        expect(grid.selectedRows).to.have.length(1);
        if (withRowId) expect(grid.selectedRows[0]).to.equal(grid.data[4]);
        else expect(grid.selectedRows[0]).to.equal(r4);
      });
    }

    it('undo lets go of an edit at a reset even when its row is selected', async () => {
      const grid = await mount(source(), (row) => row.id);
      const r2 = grid.data[2];
      await grid.selectRow(r2);
      grid.applyEdits([{ row: r2, column: 'name', value: 'EDITED' }]);
      expect(grid.canUndo).to.be.true;

      grid.sort({ key: 'id', direction: 'descending' });
      await flush(grid);

      expect(grid.selectedRows).to.deep.equal([r2]);
      expect(grid.canUndo).to.be.false;
    });

    it('a row the app selected that never came from the model leaves at the reset', async () => {
      const grid = await mount(source(), (row) => row.id);
      const removed = removals(grid);
      const r1 = grid.data[1];
      grid.selectedRows = [r1, { id: 9999, name: 'Foreign' }];
      grid.refreshRows();
      await flush(grid);

      expect(grid.selectedRows).to.deep.equal([r1]);
      expect(removed).to.deep.equal(['Foreign']);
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
    ];
    const datasource: ServerSideDataSource<Leaf> = {
      getRows({ groupKeys }: ServerSideGetRowsParams<Leaf>) {
        if (groupKeys.length === 0) return { rows: [{ region: 'EMEA' } as Leaf] };
        return { rows: LEAVES };
      },
    };

    it('a row the app selected that never came from the model leaves at the reset', async () => {
      const grid = await fixture<ApexGridEnterprise<Leaf>>(
        html`<apex-grid-enterprise
          .columns=${[{ key: 'region' }, { key: 'name' }]}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .serverSideRowModel=${{ datasource, rowGroupCols: ['region'] }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      grid.expandServerGroup(['EMEA']);
      await flush(grid);
      const removed = removals(grid);
      const ava = grid.data.find((row) => row.name === 'Ava')!;
      grid.selectedRows = [ava, { region: 'X', name: 'Foreign' }];
      grid.refreshServerSide();
      await flush(grid);

      expect(grid.selectedRows).to.deep.equal([ava]);
      expect(removed).to.deep.equal(['Foreign']);
    });
  });

  describe('a failed detail handed to the copy of its row', () => {
    interface Order {
      id: number;
      name: string;
    }
    const orders = (tag: string): Order[] => [
      { id: 1, name: `M1 ${tag}` },
      { id: 2, name: `M2 ${tag}` },
    ];
    const details = (grid: ApexGridEnterprise<Order>) =>
      deepQueryAll(grid.shadowRoot!, 'apex-grid') as Array<
        HTMLElement & { data?: Array<{ sku: string }> }
      >;

    for (const rowRecycling of [true, false]) {
      it(`asks once per handover when every load throws, rowRecycling ${rowRecycling}`, async () => {
        const fetches: string[] = [];
        const grid = await fixture<ApexGridEnterprise<Order>>(
          html`<apex-grid-enterprise
            .data=${orders('v1')}
            .rowId=${(row: Order) => row.id}
            .rowRecycling=${rowRecycling}
            .columns=${[{ key: 'id', type: 'number' }, { key: 'name' }]}
            .masterDetail=${{
              columns: [{ key: 'sku' }],
              getDetailData: (order: Order) => {
                fetches.push(order.name);
                throw new Error('down');
              },
            }}
          ></apex-grid-enterprise>`,
          { parentNode: sizedParent() }
        );
        await flush(grid);
        await grid.expandRow(grid.data[1]);
        await flush(grid);
        grid.data = orders('v2');
        await flush(grid);
        grid.requestUpdate();
        await flush(grid);
        grid.data = orders('v3');
        await flush(grid);

        expect(fetches).to.deep.equal(['M2 v1', 'M2 v2', 'M2 v3']);
      });
    }

    it('asks again for the copy when a load in flight at the handover rejects', async () => {
      const fetches: string[] = [];
      const pending: Array<() => void> = [];
      const grid = await fixture<ApexGridEnterprise<Order>>(
        html`<apex-grid-enterprise
          .data=${orders('v1')}
          .rowId=${(row: Order) => row.id}
          .columns=${[{ key: 'id', type: 'number' }, { key: 'name' }]}
          .masterDetail=${{
            columns: [{ key: 'sku' }],
            getDetailData: (order: Order) => {
              fetches.push(order.name);
              if (order.name.endsWith('v2')) return [{ sku: order.name }];
              return new Promise((_, reject) => pending.push(() => reject(new Error('down'))));
            },
          }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      await grid.expandRow(grid.data[1]);
      await flush(grid);
      const detail = details(grid)[0];

      grid.data = orders('v2');
      await flush(grid);
      for (const reject of pending.splice(0)) reject();
      await flush(grid);

      expect(fetches).to.deep.equal(['M2 v1', 'M2 v2']);
      expect(details(grid)[0], 'the same detail grid').to.equal(detail);
      expect(detail.data?.map((item) => item.sku)).to.deep.equal(['M2 v2']);
    });
  });
});
