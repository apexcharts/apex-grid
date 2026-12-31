import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration, GridState } from 'apex-grid';
import {
  ApexGridEnterprise,
  enterpriseModules,
  type ServerSideDataSource,
  type ServerSideGetRowsParams,
  type ServerSideGetRowsResult,
} from '../src/index.js';

async function settle(grid: ApexGridEnterprise<object>) {
  for (let i = 0; i < 4; i++) {
    await grid.updateComplete;
    await nextFrame();
  }
}

/** A row that may not be saved yet, so it may have no id. */
interface Line {
  id: number | null;
  name: string;
  qty: number; // C
  total: number; // D
}

const lineColumns: ColumnConfiguration<Line>[] = [
  { key: 'id' },
  { key: 'name' },
  { key: 'qty', type: 'number' },
  { key: 'total', type: 'number', allowFormula: true },
];

const lines = (): Line[] => [
  { id: 1, name: 'saved1', qty: 1, total: 0 },
  { id: null, name: 'draftA', qty: 2, total: 0 },
  { id: null, name: 'draftB', qty: 3, total: 0 },
  { id: 2, name: 'saved2', qty: 4, total: 0 },
];

/** Throws for a row with no id, as a resolver that reads a missing field might. */
const throwing = (row: Line): number => {
  if (row.id == null) throw new Error('no id');
  return row.id;
};

type FormulaSlice = {
  enterprise?: { formulas?: Array<{ row: Record<string, unknown>; column: string; src: string }> };
};
const formulasOf = (state: GridState) => (state.modules as FormulaSlice).enterprise?.formulas;

interface Leaf {
  region: string;
  name: string;
}

const LEAVES: Leaf[] = [
  { region: 'EMEA', name: 'Ava' },
  { region: 'EMEA', name: 'Noah' },
  { region: 'AMER', name: 'Liam' },
];

/** Groups by region in memory, standing in for a server; leaves come back as the same objects. */
class MockServer implements ServerSideDataSource<Leaf> {
  getRows({ groupKeys }: ServerSideGetRowsParams<Leaf>): ServerSideGetRowsResult<Leaf> {
    if (groupKeys.length === 0) {
      const regions = [...new Set(LEAVES.map((row) => row.region))];
      return { rows: regions.map((region) => ({ region })) as unknown as Leaf[] };
    }
    return { rows: LEAVES.filter((row) => row.region === groupKeys[0]) };
  }
}

describe('Enterprise records and rowId with no id (round 3)', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
  });
  afterEach(() => fixtureCleanup());

  describe('formulas on rows rowId gives no id for', () => {
    async function mount(rowId: (row: Line) => number | null) {
      const data = lines();
      const grid = await fixture<ApexGridEnterprise<Line>>(
        html`<apex-grid-enterprise
          .data=${data}
          .columns=${lineColumns}
          .rowId=${rowId}
        ></apex-grid-enterprise>`
      );
      await settle(grid as ApexGridEnterprise<object>);
      grid.setFormula(data[1], 'total', '=C2*10');
      grid.setFormula(data[2], 'total', '=C3*100');
      return grid;
    }

    const formulas = (grid: ApexGridEnterprise<Line>) =>
      grid.data.map((row) => `${row.name}:${grid.getFormula(row, 'total') ?? '-'}`).join(' ');

    it('each draft keeps its own formula across a refresh with copies', async () => {
      const grid = await mount((row) => row.id);
      expect(formulas(grid)).to.equal('saved1:- draftA:=C2*10 draftB:=C3*100 saved2:-');

      grid.data = grid.data.map((row) => ({ ...row }));
      await settle(grid as ApexGridEnterprise<object>);
      expect(formulas(grid)).to.equal('saved1:- draftA:=C2*10 draftB:=C3*100 saved2:-');
    });

    it('a draft formula never moves onto a row with an id', async () => {
      const grid = await mount((row) => row.id);
      // The drafts were saved under new ids, and the server sent copies back.
      grid.data = grid.data.map((row, i) => ({ ...row, id: row.id ?? 10 + i }));
      await settle(grid as ApexGridEnterprise<object>);
      expect(formulas(grid)).to.equal('saved1:- draftA:- draftB:- saved2:-');
    });

    it('getState and setState with a throwing rowId write and read drafts by index', async () => {
      const grid = await mount(throwing);
      const saved = grid.getState({ rowId: throwing });
      expect(formulasOf(saved)).to.deep.equal([
        { row: { index: 1 }, column: 'total', src: '=C2*10' },
        { row: { index: 2 }, column: 'total', src: '=C3*100' },
      ]);

      grid.clearFormula(grid.data[1], 'total');
      grid.clearFormula(grid.data[2], 'total');
      const result = grid.setState(saved, { rowId: throwing });
      await settle(grid as ApexGridEnterprise<object>);
      expect(result.warnings).to.be.empty;
      expect(formulas(grid)).to.equal('saved1:- draftA:=C2*10 draftB:=C3*100 saved2:-');
    });

    it('a formula on a saved row restores by id while drafts give no id', async () => {
      const grid = await mount((row) => row.id ?? null);
      grid.setFormula(grid.data[3], 'total', '=C4*2');
      const saved = grid.getState();
      grid.clearFormula(grid.data[3], 'total');

      const result = grid.setState(saved, { rowId: throwing });
      await settle(grid as ApexGridEnterprise<object>);
      expect(result.warnings).to.be.empty;
      expect(grid.getFormula(grid.data[3], 'total')).to.equal('=C4*2');
    });
  });

  describe('server-side row model', () => {
    it('a selected row in no record leaves at the next rebuild', async () => {
      const grid = await fixture<ApexGridEnterprise<Leaf>>(html`<apex-grid-enterprise
        .columns=${[{ key: 'region' }, { key: 'name' }] as ColumnConfiguration<Leaf>[]}
        .selection=${{ enabled: true, mode: 'multiple' }}
        .serverSideRowModel=${{ datasource: new MockServer(), rowGroupCols: ['region'] }}
      ></apex-grid-enterprise>`);
      await settle(grid as ApexGridEnterprise<object>);
      grid.expandServerGroup(['EMEA']);
      await settle(grid as ApexGridEnterprise<object>);
      const [ava, noah] = LEAVES;
      expect(grid.data).to.include(ava);
      const foreign: Leaf = { region: 'EMEA', name: 'Foreign' };
      grid.selectedRows = [ava, noah, foreign];
      await settle(grid as ApexGridEnterprise<object>);
      expect(grid.selectedRows).to.have.length(3);

      // A rebuild that keeps both leaves on screen.
      grid.expandServerGroup(['AMER']);
      await settle(grid as ApexGridEnterprise<object>);

      expect(grid.selectedRows).to.deep.equal([ava, noah]);
    });

    it('a selected leaf of a collapsed group stays selected', async () => {
      const grid = await fixture<ApexGridEnterprise<Leaf>>(html`<apex-grid-enterprise
        .columns=${[{ key: 'region' }, { key: 'name' }] as ColumnConfiguration<Leaf>[]}
        .selection=${{ enabled: true, mode: 'multiple' }}
        .serverSideRowModel=${{ datasource: new MockServer(), rowGroupCols: ['region'] }}
      ></apex-grid-enterprise>`);
      await settle(grid as ApexGridEnterprise<object>);
      grid.expandServerGroup(['EMEA']);
      await settle(grid as ApexGridEnterprise<object>);
      const [ava] = LEAVES;
      grid.selectedRows = [ava];
      await settle(grid as ApexGridEnterprise<object>);

      grid.collapseServerGroup(['EMEA']);
      await settle(grid as ApexGridEnterprise<object>);

      expect(grid.data).to.not.include(ava);
      expect(grid.selectedRows).to.deep.equal([ava]);
    });
  });
});
