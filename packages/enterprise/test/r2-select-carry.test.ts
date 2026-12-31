import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ApexDetailContext, ApexGrid, ColumnConfiguration } from 'apex-grid';
import type { TemplateResult } from 'lit';
import { MasterDetailManager } from '../src/features/master-detail.js';
import {
  ApexGridEnterprise,
  enterpriseModules,
  getServerRowMeta,
  type InfiniteGetRowsParams,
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

function deepQueryAll(root: ShadowRoot | Element, selector: string): Element[] {
  const out: Element[] = [];
  const visit = (node: ShadowRoot | Element) => {
    for (const el of node.querySelectorAll(selector)) out.push(el);
    for (const el of node.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot);
  };
  visit(root);
  return out;
}

async function waitFor(predicate: () => boolean, tries = 30): Promise<void> {
  for (let i = 0; i < tries && !predicate(); i += 1) await nextFrame();
}

describe('Selection carry across row models (round 2)', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
  });
  afterEach(() => fixtureCleanup());

  describe('a rowId that reads a field placeholders lack', () => {
    interface Row {
      id: number;
      name: string;
    }
    const ALL: Row[] = Array.from({ length: 250 }, (_, id) => ({ id, name: `Row ${id}` }));
    const columns: ColumnConfiguration<Row>[] = [{ key: 'id', type: 'number' }, { key: 'name' }];
    const datasource = {
      getRows(params: InfiniteGetRowsParams<Row>) {
        return Promise.resolve({
          rows: ALL.slice(params.startRow, params.endRow),
          rowCount: ALL.length,
        });
      },
    };

    function dispatchRange(grid: ApexGridEnterprise<Row>, first: number, last: number) {
      const vz = grid.shadowRoot!.querySelector('apex-virtualizer')!;
      const event = new Event('rangeChanged') as Event & { first: number; last: number };
      event.first = first;
      event.last = last;
      vz.dispatchEvent(event);
    }

    it('an infinite grid with a selected row shows the rows each block load brings', async () => {
      const grid = await fixture<ApexGridEnterprise<Row>>(
        html`<apex-grid-enterprise
          .columns=${columns}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowId=${(row: Row) => row.id.toString()}
          .infiniteRowModel=${{ datasource, blockSize: 50 }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      const first = (grid.data as Row[])[1];
      await grid.selectRow(first);

      dispatchRange(grid, 110, 135);
      await flush(grid);

      const view = grid.dataView as Row[];
      expect(grid.isRowLoading(view[120]), 'the loaded block reaches the view').to.be.false;
      expect(view[120].id).to.equal(120);
      expect(grid.selectedRows).to.deep.equal([first]);
    });
  });

  describe('server-side grouping', () => {
    interface Row {
      region: string;
      name: string;
      salary: number;
    }
    const LEAVES: Row[] = [
      { region: 'EMEA', name: 'Ava', salary: 100 },
      { region: 'EMEA', name: 'Noah', salary: 90 },
      { region: 'AMER', name: 'Liam', salary: 110 },
      { region: 'AMER', name: 'Emma', salary: 80 },
    ];
    const server = {
      getRows(params: ServerSideGetRowsParams<Row>) {
        const [region] = params.groupKeys;
        if (region === undefined) {
          return {
            rows: ['EMEA', 'AMER'].map((value) => ({ region: value }) as unknown as Row),
          };
        }
        return { rows: LEAVES.filter((row) => row.region === region) };
      },
    };

    it('a selected leaf does not stop another group from expanding', async () => {
      const grid = await fixture<ApexGridEnterprise<Row>>(
        html`<apex-grid-enterprise
          .columns=${[{ key: 'region' }, { key: 'name' }, { key: 'salary', type: 'number' }]}
          .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
          .rowId=${(row: Row) => row.name.toString()}
          .serverSideRowModel=${{ datasource: server, rowGroupCols: ['region'] }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      grid.expandServerGroup(['EMEA']);
      await flush(grid);
      const ava = (grid.data as Row[]).find((row) => row.name === 'Ava')!;
      await grid.selectRow(ava);

      grid.expandServerGroup(['AMER']);
      await flush(grid);

      const leaves = (grid.dataView as Row[])
        .filter((row) => getServerRowMeta(row)?.group === false)
        .map((row) => row.name);
      expect(leaves).to.include.members(['Liam', 'Emma']);
      expect(grid.selectedRows).to.deep.equal([ava]);
    });
  });

  describe('master-detail under rowId', () => {
    type Item = { sku: string };
    interface Order {
      id: number;
      customer: string;
    }
    const orders = (tag = ''): Order[] => [
      { id: 1, customer: `Acme${tag}` },
      { id: 2, customer: `Globex${tag}` },
    ];

    const byId = (row: Order) => row.id;

    async function mount(rows: Order[], loads: Order[], rowId: typeof byId | undefined = byId) {
      const grid = await fixture<ApexGridEnterprise<Order>>(
        html`<apex-grid-enterprise
          .data=${rows}
          .rowId=${rowId}
          .columns=${[{ key: 'id', type: 'number' }, { key: 'customer' }]}
          .masterDetail=${{
            columns: [{ key: 'sku' }],
            getDetailData: (order: Order) => {
              loads.push(order);
              return Promise.resolve<Item[]>([{ sku: `${order.id}-a` }, { sku: `${order.id}-b` }]);
            },
          }}
        ></apex-grid-enterprise>`,
        { parentNode: sizedParent() }
      );
      await flush(grid);
      return grid;
    }

    const details = (grid: ApexGridEnterprise<Order>) =>
      deepQueryAll(grid.shadowRoot!, 'apex-grid') as Array<HTMLElement & { data?: Item[] }>;

    it('a refresh with copies keeps the open detail grid without fetching again', async () => {
      const loads: Order[] = [];
      const grid = await mount(orders(), loads);
      await grid.expandRow(grid.data[0]);
      await waitFor(() => details(grid)[0]?.data?.length === 2);
      const before = details(grid)[0];

      grid.data = orders(' v2');
      await flush(grid);
      await waitFor(() => details(grid).length > 0);

      expect(grid.expandedRows).to.deep.equal([grid.data[0]]);
      expect(details(grid)[0], 'the same detail grid').to.equal(before);
      expect(details(grid)[0].data).to.have.length(2);
      expect(loads.map((order) => order.customer)).to.deep.equal(['Acme']);
    });

    it('a rowId set together with the refresh still keeps the detail grid', async () => {
      const loads: Order[] = [];
      const grid = await mount(orders(), loads, undefined);
      await grid.expandRow(grid.data[0]);
      await waitFor(() => details(grid)[0]?.data?.length === 2);
      const before = details(grid)[0];

      grid.rowId = byId;
      grid.data = orders(' v2');
      await flush(grid);
      await waitFor(() => details(grid).length > 0);

      expect(details(grid)[0], 'the same detail grid').to.equal(before);
      expect(loads).to.have.length(1);
    });

    it('refreshDetail with a copy from before the refresh still drops the detail', async () => {
      const loads: Order[] = [];
      const first = orders();
      const grid = await mount(first, loads);
      await grid.expandRow(grid.data[0]);
      await waitFor(() => details(grid)[0]?.data?.length === 2);
      grid.data = orders(' v2');
      await flush(grid);

      grid.refreshDetail(first[0]);
      await flush(grid);
      await waitFor(() => loads.length === 2);

      expect(loads.map((order) => order.customer)).to.deep.equal(['Acme', 'Acme v2']);
    });

    it('keeps caching per row as more rows render', () => {
      const manager = new MasterDetailManager<Order>(
        { columns: [{ key: 'sku' }], getDetailData: () => [] },
        () => {}
      );
      const template = manager.buildExpansion().detailTemplate!;
      const master = {
        rowId: undefined,
        rowRecycling: true,
        data: [],
        expansion: { detailTemplate: template },
        addController() {},
        removeController() {},
        isRowExpanded: () => true,
      } as unknown as ApexGrid<Order>;
      const render = (data: Order) =>
        (
          template({
            data,
            rowIndex: 0,
            parent: master,
          } as ApexDetailContext<Order>) as TemplateResult
        ).values[0];
      const rows = Array.from({ length: 40 }, (_, id) => ({ id, customer: `C${id}` }));
      const first = render(rows[0]);
      for (const row of rows.slice(1)) render(row);

      expect(render(rows[0]), 'the first row keeps its grid').to.equal(first);
      expect(render(rows[39])).to.not.equal(first);
    });

    it('two rows sharing an id each get their own detail grid', async () => {
      const loads: Order[] = [];
      const twins: Order[] = [
        { id: 1, customer: 'Acme' },
        { id: 1, customer: 'Acme East' },
      ];
      const grid = await mount(twins, loads);
      await grid.expandRow(twins[0]);
      await grid.expandRow(twins[1]);
      await flush(grid);
      await waitFor(() => details(grid).length === 2);

      expect(details(grid)).to.have.length(2);
      expect(loads).to.have.length(2);
    });
  });
});
