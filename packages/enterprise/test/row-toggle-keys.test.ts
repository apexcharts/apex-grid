import { aTimeout, expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { sendKeys } from '@web/test-runner-commands';
import type { ColumnConfiguration } from 'apex-grid';
import type { TemplateResult } from 'lit';
import { getPivotMeta } from '../src/features/pivot.js';
import {
  ApexGridEnterprise,
  enterpriseModules,
  type ServerSideDataSource,
  type ServerSideGetRowsParams,
  type ServerSideGetRowsResult,
} from '../src/index.js';
import { settle as settleLayout } from './settle.js';

// The body stays one tab stop with per-row chevrons and checkboxes: the
// group, master-detail, pivot and server-side chevrons leave the tab order,
// and keys on the active row expand and collapse it instead.

interface Row {
  id: number;
  region: string;
  product: string;
  amount: number;
}

const columns: ColumnConfiguration<Row>[] = [
  { key: 'id', type: 'number' },
  { key: 'region' },
  { key: 'product' },
  { key: 'amount', type: 'number' },
];

const makeData = (count = 24): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    id: i,
    region: ['EMEA', 'AMER', 'APAC'][i % 3],
    product: ['A', 'B'][i % 2],
    amount: (i + 1) * 10,
  }));

type Grid = ApexGridEnterprise<Row>;

interface Body extends HTMLElement {
  querySelectorAll(selector: string): NodeListOf<HTMLElement>;
}

const bodyOf = (grid: Grid) => (grid as unknown as { scrollContainer: Body }).scrollContainer;
const activeOf = (grid: Grid) => ({
  ...(grid as unknown as { stateController: { active: object } }).stateController.active,
});

type RowEl = HTMLElement & {
  index: number;
  cells: Array<HTMLElement & { column: { key: string } }>;
  presentedCell: HTMLElement | null;
};

const rowsOf = (grid: Grid) =>
  Array.from(bodyOf(grid).querySelectorAll('apex-grid-row')) as RowEl[];
const rowAt = (grid: Grid, index: number) => rowsOf(grid).find((row) => row.index === index);
const cellAt = (grid: Grid, index: number, key: string) =>
  rowAt(grid, index)?.cells.find((cell) => String(cell.column.key) === key);

function deepActive(): Element | null {
  let el: Element | null = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

const waitFor = async (check: () => boolean, ms = 1500) => {
  const end = performance.now() + ms;
  while (!check() && performance.now() < end) await aTimeout(16);
  return check();
};

async function settle(grid: Grid, frames = 3) {
  await grid.updateComplete;
  for (let i = 0; i < frames; i += 1) await nextFrame();
}

/** Tabbable elements in the body: the body, and anything tabbable in its rows, cells included. */
function bodyTabStops(grid: Grid): number {
  let stops = bodyOf(grid).tabIndex === 0 ? 1 : 0;
  const visit = (root: ParentNode) => {
    for (const el of root.querySelectorAll<HTMLElement>('*')) {
      const panel = el.closest('[part~="detail-panel"]');
      if (panel && panel !== el) continue;
      const disabled = (el as HTMLElement & { disabled?: boolean }).disabled === true;
      if (el.tabIndex >= 0 && !disabled) stops++;
      if (el.shadowRoot) visit(el.shadowRoot);
    }
  };
  for (const row of rowsOf(grid)) visit(row.shadowRoot!);
  return stops;
}

function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...init })
  );
}

/** The grid between two buttons, so Tab and Shift+Tab have somewhere to go. */
async function mount(grid: TemplateResult) {
  const wrap = await fixture<HTMLDivElement>(html`<div>
    <button id="before">before</button>
    <div style="height:420px;width:700px">${grid}</div>
    <button id="after">after</button>
  </div>`);
  const el = wrap.querySelector('apex-grid-enterprise') as Grid;
  await settleLayout(el);
  await settle(el);
  await waitFor(() => rowsOf(el).length > 0);
  return { grid: el, after: wrap.querySelector('#after') as HTMLButtonElement };
}

async function tabsOut(grid: Grid, after: HTMLElement, focused: Element) {
  expect(bodyTabStops(grid), 'one tab stop in the body').to.equal(1);
  await sendKeys({ press: 'Tab' });
  expect(deepActive(), 'one Tab leaves the grid').to.equal(after);
  await sendKeys({ press: 'Shift+Tab' });
  await waitFor(() => deepActive() === focused);
  expect(deepActive(), 'Shift+Tab comes back to the active cell').to.equal(focused);
}

describe('Enterprise row chevrons and the keyboard', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
  });
  afterEach(() => fixtureCleanup());

  describe('row grouping', () => {
    const grouped = () =>
      mount(html`<apex-grid-enterprise
        .data=${makeData()}
        .columns=${columns}
        .groupBy=${['region']}
        .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
      ></apex-grid-enterprise>`);

    const header = (grid: Grid, index = 0) => rowAt(grid, index)!.presentedCell!;

    it('group chevrons and checkboxes are not tab stops', async () => {
      const { grid, after } = await grouped();
      const chevron = header(grid).querySelector<HTMLButtonElement>('[part="group-toggle"]')!;
      expect(chevron.tabIndex).to.equal(-1);
      const cell = cellAt(grid, 1, 'region')!;
      cell.click();
      await settle(grid);
      await tabsOut(grid, after, cell);

      press(cell, 'ArrowUp');
      await waitFor(() => deepActive() === header(grid));
      await tabsOut(grid, after, header(grid));
    });

    it('Enter, Space and the arrows expand and collapse a focused header', async () => {
      const { grid } = await grouped();
      const events: boolean[] = [];
      grid.addEventListener('groupExpanded', (event) =>
        events.push((event as CustomEvent<{ expanded: boolean }>).detail.expanded)
      );
      const cell = cellAt(grid, 1, 'region')!;
      cell.click();
      await settle(grid);
      press(cell, 'ArrowUp');
      await waitFor(() => deepActive() === header(grid));
      const total = grid.pageItems.length;
      const expanded = () => rowAt(grid, 0)!.getAttribute('aria-expanded');

      press(header(grid), 'ArrowLeft');
      await settle(grid);
      expect(expanded()).to.equal('false');
      expect(grid.pageItems.length).to.be.lessThan(total);

      press(header(grid), 'ArrowRight');
      await settle(grid);
      expect(expanded()).to.equal('true');

      press(header(grid), 'Enter');
      await settle(grid);
      expect(expanded()).to.equal('false');

      press(header(grid), ' ');
      await settle(grid);
      expect(expanded()).to.equal('true');
      expect(grid.selectedRows, 'Space on a header selects nothing').to.deep.equal([]);

      press(header(grid), 'ArrowUp', { altKey: true });
      await settle(grid);
      expect(expanded()).to.equal('false');
      press(header(grid), 'ArrowDown', { altKey: true });
      await settle(grid);
      expect(expanded()).to.equal('true');

      expect(events).to.deep.equal([false, true, false, true, false, true]);
      await waitFor(() => deepActive() === header(grid));
      expect(deepActive(), 'focus stays on the header').to.equal(header(grid));
    });

    it('a chevron click leaves focus on the header, so the arrows carry on', async () => {
      const { grid } = await grouped();
      cellAt(grid, 1, 'product')!.click();
      await settle(grid);
      const chevron = header(grid).querySelector<HTMLButtonElement>('[part="group-toggle"]')!;
      chevron.focus();
      chevron.click();
      await settle(grid);
      expect(rowAt(grid, 0)!.getAttribute('aria-expanded')).to.equal('false');
      await waitFor(() => deepActive() === header(grid));
      expect(deepActive()).to.equal(header(grid));

      await sendKeys({ press: 'ArrowDown' });
      await settle(grid);
      expect(activeOf(grid)).to.deep.equal({ column: 'product', row: 1 });
    });
  });

  describe('master-detail', () => {
    const masterDetail = () =>
      mount(html`<apex-grid-enterprise
        .data=${makeData()}
        .columns=${columns}
        .masterDetail=${{ columns: [{ key: 'sku' }], getDetailData: () => [{ sku: 'a' }] }}
      ></apex-grid-enterprise>`);

    it('the expansion chevrons are not tab stops', async () => {
      const { grid, after } = await masterDetail();
      const cell = cellAt(grid, 2, 'product')!;
      cell.click();
      await settle(grid);
      await tabsOut(grid, after, cell);
    });

    it('Alt+ArrowDown opens a detail and Alt+ArrowUp closes it', async () => {
      const { grid } = await masterDetail();
      const cell = cellAt(grid, 2, 'product')!;
      cell.click();
      await settle(grid);
      press(cell, 'ArrowDown', { altKey: true });
      await settle(grid);
      expect(grid.expandedRows.map((row) => row.id)).to.deep.equal([2]);
      expect(activeOf(grid)).to.deep.equal({ column: 'product', row: 2 });
      press(cell, 'ArrowUp', { altKey: true });
      await settle(grid);
      expect(grid.expandedRows).to.deep.equal([]);
    });

    it('a chevron click gives focus back to the row', async () => {
      const { grid } = await masterDetail();
      const toggle = rowAt(grid, 1)!.shadowRoot!.querySelector<HTMLButtonElement>(
        '[part="expansion-toggle"]'
      )!;
      toggle.focus();
      toggle.click();
      await settle(grid);
      expect(grid.expandedRows.map((row) => row.id)).to.deep.equal([1]);
      await waitFor(() => deepActive() === cellAt(grid, 1, 'id'));
      expect(deepActive()).to.equal(cellAt(grid, 1, 'id'));
      await sendKeys({ press: 'ArrowDown' });
      await settle(grid);
      expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 1, detail: true });
    });
  });

  describe('expandable pivot', () => {
    it('Alt+ArrowUp / Alt+ArrowDown collapse and expand a parent row', async () => {
      const { grid, after } = await mount(html`<apex-grid-enterprise
        .data=${makeData(8)}
        .columns=${columns}
        .pivotOn=${'product'}
        .pivotRows=${['region', 'id']}
        .pivotValues=${{ amount: ['sum'] }}
        .pivotOptions=${{ expandable: true, defaultExpanded: true }}
      ></apex-grid-enterprise>`);
      const items = () => grid.pageItems as unknown as object[];
      expect(getPivotMeta(items()[0])?.expandable).to.be.true;
      const total = items().length;
      const key = String(grid.columns[0].key);
      const cell = cellAt(grid, 0, key)!;
      const chevron = cell.shadowRoot!.querySelector<HTMLButtonElement>(
        '[part="pivot-group-toggle"]'
      )!;
      expect(chevron.tabIndex).to.equal(-1);
      cell.click();
      await settle(grid);
      await tabsOut(grid, after, cell);

      press(cell, 'ArrowUp', { altKey: true });
      await settle(grid);
      expect(items().length).to.be.lessThan(total);
      expect(rowAt(grid, 0)!.getAttribute('aria-expanded')).to.equal('false');
      press(cellAt(grid, 0, key)!, 'ArrowDown', { altKey: true });
      await settle(grid);
      expect(items().length).to.equal(total);
    });
  });

  describe('server-side groups', () => {
    type Leaf = { region: string; name: string; salary: number };
    const LEAVES: Leaf[] = [
      { region: 'EMEA', name: 'Ava', salary: 100 },
      { region: 'EMEA', name: 'Noah', salary: 90 },
      { region: 'AMER', name: 'Liam', salary: 110 },
    ];
    class Server implements ServerSideDataSource<Leaf> {
      getRows({ groupKeys }: ServerSideGetRowsParams<Leaf>): ServerSideGetRowsResult<Leaf> {
        if (groupKeys.length === 0) {
          return {
            rows: ['EMEA', 'AMER'].map((region) => ({ region })) as unknown as Leaf[],
          };
        }
        return { rows: LEAVES.filter((row) => row.region === groupKeys[0]) };
      }
    }

    it('Alt+ArrowDown / Alt+ArrowUp expand and collapse the active group row', async () => {
      const wrap = await fixture<HTMLDivElement>(html`<div>
        <div style="height:420px;width:700px">
          <apex-grid-enterprise
            .columns=${[{ key: 'name' }, { key: 'salary', type: 'number' }]}
            .serverSideRowModel=${{ datasource: new Server(), rowGroupCols: ['region'] }}
          ></apex-grid-enterprise>
        </div>
        <button id="after">after</button>
      </div>`);
      const grid = wrap.querySelector('apex-grid-enterprise') as unknown as Grid;
      await settleLayout(grid);
      await waitFor(() => rowsOf(grid).length === 2);
      const key = String(grid.columns[0].key);
      const cell = cellAt(grid, 0, key)!;
      expect(
        cell.shadowRoot!.querySelector<HTMLButtonElement>('[part="ssrm-toggle"]')!.tabIndex
      ).to.equal(-1);
      cell.click();
      await settle(grid);
      await tabsOut(grid, wrap.querySelector('#after')!, cell);

      press(cell, 'ArrowDown', { altKey: true });
      await waitFor(() => grid.pageItems.length === 4);
      expect(grid.pageItems.length).to.equal(4);
      expect(rowAt(grid, 0)!.getAttribute('aria-expanded')).to.equal('true');
      press(cellAt(grid, 0, key)!, 'ArrowUp', { altKey: true });
      await waitFor(() => grid.pageItems.length === 2);
      expect(grid.pageItems.length).to.equal(2);
    });
  });
});
