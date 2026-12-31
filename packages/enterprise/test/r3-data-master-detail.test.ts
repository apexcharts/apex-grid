import { expect, fixture, fixtureCleanup, html } from '@open-wc/testing';
import type { ReactiveController } from 'lit';
import {
  ApexGridEnterprise,
  enterpriseModules,
  type MasterDetailConfig,
  type MasterDetailContext,
} from '../src/index.js';
import { settle } from './settle.js';

// Master-detail under the master's rowId (round 3): a refresh that hands back
// copies of the master rows hands an open detail grid to the copy its
// expansion moved to, and only that. A collapsed row, or an id that left and
// came back, gets a fresh grid and fetch; an open detail out of view moves
// without depending on garbage collection; and the context configureDetail
// got follows the row on screen.

interface Order {
  id: number;
  customer: string;
  total?: number;
}

type Line = { sku: string };

type DetailGrid = HTMLElement & { data?: Line[]; updateComplete: Promise<unknown> };

type Row = HTMLElement & { data: Order; index: number };

type Body = HTMLElement & { element(index: number): Element | undefined };

const orders = (count: number, tag = 'v1'): Order[] =>
  Array.from({ length: count }, (_, i) => ({ id: i + 1, customer: `C${i + 1} ${tag}` }));

const byId = (row: Order) => row.id;

/** A master grid with rowId and a recording `getDetailData`. */
async function mount(
  data: Order[],
  overrides: Partial<MasterDetailConfig<Order>> = {}
): Promise<{ grid: ApexGridEnterprise<Order>; loads: string[] }> {
  const loads: string[] = [];
  const host = document.createElement('div');
  host.style.height = '600px';
  const masterDetail: MasterDetailConfig<Order> = {
    columns: [{ key: 'sku' }],
    detailHeight: 120,
    getDetailData: (order) => {
      loads.push(order.customer);
      return Promise.resolve([{ sku: `${order.customer} a` }, { sku: `${order.customer} b` }]);
    },
    ...overrides,
  };
  const grid = await fixture<ApexGridEnterprise<Order>>(
    html`<apex-grid-enterprise
      .rowId=${byId}
      .data=${data}
      .columns=${[{ key: 'id', type: 'number' }, { key: 'customer' }]}
      .masterDetail=${masterDetail}
    ></apex-grid-enterprise>`,
    { parentNode: host }
  );
  await settle(grid);
  return { grid, loads };
}

function bodyOf(grid: ApexGridEnterprise<Order>): Body {
  return grid.shadowRoot!.querySelector<Body>('apex-virtualizer')!;
}

/** The detail grid shown under the row with `id`, or `null` when none renders. */
function detailOf(grid: ApexGridEnterprise<Order>, id: number): DetailGrid | null {
  const row = Array.from(bodyOf(grid).querySelectorAll<Row>(':scope > apex-grid-row')).find(
    (each) => each.data?.id === id
  );
  return row?.shadowRoot?.querySelector<DetailGrid>('[part="detail-grid"]') ?? null;
}

/** Settles the master and the async detail loads it started. */
async function flush(grid: ApexGridEnterprise<Order>): Promise<void> {
  await settle(grid);
  await Promise.resolve();
  await settle(grid);
}

const skus = (detail: DetailGrid | null) => (detail?.data ?? []).map((line) => line.sku);

describe('Master-detail handover under rowId (round 3)', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
  });
  afterEach(() => fixtureCleanup());

  it('a row collapsed before a refresh with copies fetches again on expand', async () => {
    const { grid, loads } = await mount(orders(4));
    await grid.expandRow(grid.data[1]);
    await flush(grid);
    const first = detailOf(grid, 2);
    expect(skus(first)).to.deep.equal(['C2 v1 a', 'C2 v1 b']);
    await grid.collapseRow(grid.data[1]);
    await flush(grid);

    grid.data = orders(4, 'v2');
    await flush(grid);
    await grid.expandRow(grid.data[1]);
    await flush(grid);

    expect(loads).to.deep.equal(['C2 v1', 'C2 v2']);
    expect(detailOf(grid, 2), 'a fresh detail grid').to.not.equal(first);
    expect(skus(detailOf(grid, 2))).to.deep.equal(['C2 v2 a', 'C2 v2 b']);
  });

  it('collapsed, then refreshed twice, still fetches again', async () => {
    const { grid, loads } = await mount(orders(4));
    await grid.expandRow(grid.data[1]);
    await flush(grid);
    await grid.collapseRow(grid.data[1]);
    await flush(grid);

    grid.data = orders(4, 'v2');
    await flush(grid);
    grid.data = orders(4, 'v3');
    await flush(grid);
    await grid.expandRow(grid.data[1]);
    await flush(grid);

    expect(loads).to.deep.equal(['C2 v1', 'C2 v3']);
    expect(skus(detailOf(grid, 2))).to.deep.equal(['C2 v3 a', 'C2 v3 b']);
  });

  for (const open of [false, true]) {
    it(`an id that leaves the data and comes back fetches again (${open ? 'open' : 'collapsed'} when it left)`, async () => {
      const { grid, loads } = await mount(orders(4));
      await grid.expandRow(grid.data[1]);
      await flush(grid);
      if (!open) {
        await grid.collapseRow(grid.data[1]);
        await flush(grid);
      }

      grid.data = orders(4, 'v2').filter((order) => order.id !== 2);
      await flush(grid);
      expect(grid.expandedRows).to.be.empty;
      grid.data = orders(4, 'v3');
      await flush(grid);
      await grid.expandRow(grid.data[1]);
      await flush(grid);

      expect(loads).to.deep.equal(['C2 v1', 'C2 v3']);
      expect(skus(detailOf(grid, 2))).to.deep.equal(['C2 v3 a', 'C2 v3 b']);
    });
  }

  it('an open detail scrolled out of view moves to its copy without reading a weak reference', async () => {
    const { grid, loads } = await mount(orders(200));
    await grid.expandRow(grid.data[149]);
    bodyOf(grid).element(149)?.scrollIntoView({ block: 'start' });
    await flush(grid);
    const before = detailOf(grid, 150);
    expect(before, 'the detail renders').to.exist;
    bodyOf(grid).element(0)?.scrollIntoView({ block: 'start' });
    await flush(grid);
    expect(detailOf(grid, 150), 'scrolled out of view').to.be.null;

    // Every weak reference, also one made before, reads as collected from
    // here on, as after a garbage collection between the refresh and the
    // scroll back.
    const { deref } = WeakRef.prototype;
    WeakRef.prototype.deref = () => undefined;
    try {
      grid.data = grid.data.map((order) => ({ ...order, customer: `${order.customer}*` }));
      await flush(grid);
      bodyOf(grid).element(149)?.scrollIntoView({ block: 'start' });
      await flush(grid);
    } finally {
      WeakRef.prototype.deref = deref;
    }

    expect(grid.expandedRows).to.deep.equal([grid.data[149]]);
    expect(detailOf(grid, 150), 'the same detail grid').to.equal(before);
    expect(loads).to.deep.equal(['C150 v1']);
  });

  it('configureDetail context follows the row across a refresh, for reads and writes', async () => {
    const contexts: MasterDetailContext<Order>[] = [];
    const { grid } = await mount(orders(3), {
      configureDetail: (_detail, context) => contexts.push(context),
    });
    await grid.expandRow(grid.data[0]);
    await flush(grid);
    expect(contexts).to.have.length(1);
    const [context] = contexts;
    expect(context.data).to.equal(grid.data[0]);

    grid.data = orders(3, 'v2');
    await flush(grid);

    expect(contexts, 'the detail was not configured again').to.have.length(1);
    expect(context.data, 'the row on screen').to.equal(grid.data[0]);
    expect(context.data.customer).to.equal('C1 v2');
    // A detail-to-master rollup writes through the context.
    (context.data as Order).total = 7;
    expect(grid.data[0].total).to.equal(7);

    grid.sort({ key: 'id', direction: 'descending' });
    await flush(grid);
    expect(context.rowIndex, 'the index is current after a sort').to.equal(2);
  });

  it('a row collapsed at a refresh gets a fresh context showing the refreshed row', async () => {
    const contexts: MasterDetailContext<Order>[] = [];
    const { grid } = await mount(orders(3), {
      configureDetail: (_detail, context) => contexts.push(context),
    });
    await grid.expandRow(grid.data[1]);
    await flush(grid);
    await grid.collapseRow(grid.data[1]);
    await flush(grid);

    grid.data = orders(3, 'shipped');
    await flush(grid);
    await grid.expandRow(grid.data[1]);
    await flush(grid);

    expect(contexts).to.have.length(2);
    expect(contexts[1].data).to.equal(grid.data[1]);
    expect(contexts[1].data.customer).to.equal('C2 shipped');
  });

  it('a collapse and re-expand without a refresh keeps the grid', async () => {
    const { grid, loads } = await mount(orders(3));
    await grid.expandRow(grid.data[0]);
    await flush(grid);
    const first = detailOf(grid, 1);
    await grid.collapseRow(grid.data[0]);
    await flush(grid);
    grid.data = [...grid.data, { id: 9, customer: 'C9 v1' }];
    await flush(grid);
    await grid.expandRow(grid.data[0]);
    await flush(grid);

    expect(detailOf(grid, 1)).to.equal(first);
    expect(loads).to.deep.equal(['C1 v1']);
  });

  it('refreshDetail with an old copy drops a moved detail that is now collapsed', async () => {
    const { grid, loads } = await mount(orders(3));
    const old = grid.data[0];
    await grid.expandRow(old);
    await flush(grid);
    grid.data = orders(3, 'v2');
    await flush(grid);
    await grid.collapseRow(grid.data[0]);
    await flush(grid);

    grid.refreshDetail(old);
    await grid.expandRow(grid.data[0]);
    await flush(grid);

    expect(loads).to.deep.equal(['C1 v1', 'C1 v2']);
  });

  it('refreshDetail with a row that never had a detail changes nothing', async () => {
    const { grid, loads } = await mount(orders(3));
    await grid.expandRow(grid.data[0]);
    await flush(grid);
    const first = detailOf(grid, 1);

    grid.refreshDetail({ id: 3, customer: 'stray' });
    grid.refreshDetail({ id: 42, customer: 'unknown' });
    await flush(grid);

    expect(detailOf(grid, 1)).to.equal(first);
    expect(loads).to.deep.equal(['C1 v1']);
  });

  it('stops watching the master once master-detail is switched off', async () => {
    const { grid } = await mount(orders(3));
    await grid.expandRow(grid.data[0]);
    await flush(grid);
    const removed: ReactiveController[] = [];
    const remove = grid.removeController.bind(grid);
    grid.removeController = (controller) => {
      removed.push(controller);
      remove(controller);
    };

    grid.masterDetail = null;
    await flush(grid);
    grid.data = orders(3, 'v2');
    await flush(grid);

    expect(removed).to.have.length(1);
  });
});
