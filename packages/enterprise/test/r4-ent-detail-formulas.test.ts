import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration, GridState } from 'apex-grid';
import { ApexGridEnterprise, enterpriseModules } from '../src/index.js';

function sizedParent() {
  const node = document.createElement('div');
  node.style.height = '600px';
  return node;
}

async function flush(grid: { updateComplete: Promise<unknown> }): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await grid.updateComplete;
    await Promise.resolve();
    await nextFrame();
  }
}

async function waitFor(predicate: () => boolean, tries = 30): Promise<void> {
  for (let i = 0; i < tries && !predicate(); i += 1) await nextFrame();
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

describe('Master-detail retry and formula restore under rowId (round 4)', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
  });
  afterEach(() => fixtureCleanup());

  describe('a failed detail handed to the copy of its row', () => {
    type Item = { sku: string };
    interface Order {
      id: number;
      name: string;
    }
    const orders = (tag: string): Order[] => [
      { id: 1, name: `M1 ${tag}` },
      { id: 2, name: `M2 ${tag}` },
    ];
    const details = (grid: ApexGridEnterprise<Order>) =>
      deepQueryAll(grid.shadowRoot!, 'apex-grid') as Array<HTMLElement & { data?: Item[] }>;

    for (const async of [false, true]) {
      it(`asks again for the copy when the first load ${async ? 'rejected' : 'threw'}`, async () => {
        const fetches: string[] = [];
        const first = orders('v1');
        first[1].name = 'M2 fail v1';
        const grid = await fixture<ApexGridEnterprise<Order>>(
          html`<apex-grid-enterprise
            .data=${first}
            .rowId=${(row: Order) => row.id}
            .columns=${[{ key: 'id', type: 'number' }, { key: 'name' }]}
            .masterDetail=${{
              columns: [{ key: 'sku' }],
              getDetailData: (order: Order) => {
                fetches.push(order.name);
                const rows = [{ sku: `${order.name}-a` }, { sku: `${order.name}-b` }];
                if (!order.name.includes('fail')) return async ? Promise.resolve(rows) : rows;
                if (async) return Promise.reject(new Error('down'));
                throw new Error('down');
              },
            }}
          ></apex-grid-enterprise>`,
          { parentNode: sizedParent() }
        );
        await flush(grid);
        await grid.expandRow(grid.data[1]);
        await flush(grid);
        const failed = details(grid)[0];
        expect(failed.data ?? []).to.have.length(0);

        grid.data = orders('v2');
        await flush(grid);
        await waitFor(() => details(grid)[0]?.data?.length === 2);

        expect(grid.expandedRows).to.deep.equal([grid.data[1]]);
        expect(details(grid)[0], 'the same detail grid').to.equal(failed);
        expect(details(grid)[0].data?.map((item) => item.sku)).to.deep.equal([
          'M2 v2-a',
          'M2 v2-b',
        ]);
        expect(fetches).to.deep.equal(['M2 fail v1', 'M2 v2']);
      });
    }

    it('a detail that loaded is not fetched again by the handover', async () => {
      const fetches: string[] = [];
      const grid = await fixture<ApexGridEnterprise<Order>>(
        html`<apex-grid-enterprise
          .data=${orders('v1')}
          .rowId=${(row: Order) => row.id}
          .columns=${[{ key: 'id', type: 'number' }, { key: 'name' }]}
          .masterDetail=${{
            columns: [{ key: 'sku' }],
            getDetailData: (order: Order) => {
              fetches.push(order.name);
              return [{ sku: order.name }];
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

      expect(fetches).to.deep.equal(['M2 v1']);
    });
  });

  describe('formula index refs on setState', () => {
    interface Line {
      id: number | string | null;
      name: string;
      qty: number; // C
      total?: number; // D
    }
    const columns: ColumnConfiguration<Line>[] = [
      { key: 'id' },
      { key: 'name' },
      { key: 'qty', type: 'number' },
      { key: 'total', type: 'number', allowFormula: true },
    ];
    const base = (): Line[] => [
      { id: 1, name: 'saved1', qty: 1 },
      { id: null, name: 'draftA', qty: 2 },
      { id: 'boom', name: 'thrower', qty: 3 },
      { id: 2, name: 'saved2', qty: 4 },
    ];
    /** No id for a draft, and a throw for a row that lacks what it reads. */
    const rowId = (row: Line) => {
      if (row.id === 'boom') throw new Error('no id');
      return row.id ?? null;
    };
    const formulas = (grid: ApexGridEnterprise<Line>) =>
      grid.data.map((row) => `${row.name}:${grid.getFormula(row, 'total') ?? '-'}`).join(' ');

    async function mount(id: typeof rowId | undefined) {
      const grid = await fixture<ApexGridEnterprise<Line>>(
        html`<apex-grid-enterprise
          .data=${base()}
          .columns=${columns}
          .rowId=${id}
        ></apex-grid-enterprise>`
      );
      await flush(grid);
      grid.setFormula(grid.data[0], 'total', '=C1*1');
      grid.setFormula(grid.data[1], 'total', '=C2*10');
      grid.setFormula(grid.data[2], 'total', '=C3*100');
      grid.setFormula(grid.data[3], 'total', '=C4*1000');
      await flush(grid);
      return grid;
    }

    /** Clears every formula, then puts a new saved row at the top. */
    async function insertAtTop(grid: ApexGridEnterprise<Line>) {
      for (const row of grid.data) grid.clearFormula(row, 'total');
      grid.data = [{ id: 3, name: 'saved3', qty: 5 }, ...grid.data.map((row) => ({ ...row }))];
      await flush(grid);
    }

    it('a draft formula never lands on a row with an id, nor over its own formula', async () => {
      const grid = await mount(rowId);
      const state: GridState = grid.getState();
      await insertAtTop(grid);

      const result = grid.setState(state);
      await flush(grid);

      // saved1 keeps its own formula, shifted with its row; the draft's index
      // now names saved1, so it is dropped; the thrower's index names draftA.
      expect(formulas(grid)).to.equal(
        'saved3:- saved1:=C2*1 draftA:=C3*100 thrower:- saved2:=C5*1000'
      );
      expect(result.warnings).to.deep.equal(['formulas: 1 of 4 row(s) could not be resolved']);
    });

    it('formulas saved without a rowId still restore by position under one', async () => {
      const grid = await mount(undefined);
      const state: GridState = grid.getState();
      await insertAtTop(grid);

      grid.rowId = rowId;
      const result = grid.setState(state);
      await flush(grid);

      expect(formulas(grid)).to.equal(
        'saved3:=C1*1 saved1:=C2*10 draftA:=C3*100 thrower:=C4*1000 saved2:-'
      );
      expect(result.warnings).to.deep.equal([]);
    });
  });
});
