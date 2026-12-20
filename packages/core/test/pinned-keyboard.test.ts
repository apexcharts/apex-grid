import { aTimeout, expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { sendKeys } from '@web/test-runner-commands';
import type ApexGridCell from '../src/components/cell.js';
import { ApexGrid } from '../src/components/grid.js';
import type ApexGridRow from '../src/components/row.js';
import type ApexVirtualizer from '../src/components/virtualizer.js';
import type { StateController } from '../src/controllers/state.js';
import type {
  ColumnConfiguration,
  GridExpansionConfiguration,
  PaginationConfiguration,
} from '../src/internal/types.js';
import { settle as settleLayout } from './utils/settle.js';

/**
 * Keyboard navigation through pinned rows and detail panels: the top band,
 * the body and the bottom band are one row order (the `aria-rowindex`
 * order), and an expanded row's detail panel is a stop between its row and
 * the next one.
 */

type Row = { id: number; name: string; age: number };
const makeRows = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: i, name: `n${i}`, age: 20 + (i % 50) }));
const COLUMNS: ColumnConfiguration<Row>[] = [
  { key: 'id', type: 'number' },
  { key: 'name', editable: true },
  { key: 'age', type: 'number' },
];

type Internals = { scrollContainer: ApexVirtualizer; stateController: StateController<Row> };
const internals = (grid: ApexGrid<Row>) => grid as unknown as Internals;
const activeOf = (grid: ApexGrid<Row>) => ({ ...internals(grid).stateController.active });
const body = (grid: ApexGrid<Row>) => internals(grid).scrollContainer;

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

async function settle(grid: ApexGrid<Row>) {
  await settleLayout(grid);
  await nextFrame();
}

type Options = {
  rows?: number;
  top?: number[];
  bottom?: number[];
  expansion?: GridExpansionConfiguration<Row>;
  pagination?: PaginationConfiguration;
  selection?: boolean;
  editing?: boolean;
};

async function mount(options: Options = {}) {
  ApexGrid.register();
  const data = makeRows(options.rows ?? 40);
  const parentNode = document.createElement('div');
  Object.assign(parentNode.style, { height: '400px', width: '600px' });
  const grid = await fixture<ApexGrid<Row>>(
    html`<apex-grid
      .data=${data}
      .columns=${COLUMNS}
      .rowPinning=${{ enabled: true }}
      .expansion=${options.expansion}
      .pagination=${options.pagination}
      .selection=${options.selection ? { enabled: true, mode: 'multiple' } : undefined}
      .editing=${options.editing ? { enabled: true } : undefined}
    ></apex-grid>`,
    { parentNode }
  );
  for (const i of options.top ?? []) grid.pinRow(data[i], 'top');
  for (const i of options.bottom ?? []) grid.pinRow(data[i], 'bottom');
  await settle(grid);
  return { grid, data };
}

function bandRows(grid: ApexGrid<Row>, band: 'top' | 'bottom'): ApexGridRow<Row>[] {
  const container = grid.renderRoot.querySelector(`[part~="pinned-${band}"]`);
  return Array.from(
    container?.querySelectorAll('apex-grid-row') ?? []
  ) as unknown as ApexGridRow<Row>[];
}

function bodyRow(grid: ApexGrid<Row>, index: number): ApexGridRow<Row> | undefined {
  return (
    Array.from(body(grid).querySelectorAll('apex-grid-row')) as unknown as ApexGridRow<Row>[]
  ).find((row) => row.index === index);
}

function cellOf(row: ApexGridRow<Row> | undefined, key: keyof Row) {
  return row?.cells.find((cell) => cell.column.key === key) as ApexGridCell<Row> | undefined;
}

/** Real key presses from the focused element. */
async function keys(grid: ApexGrid<Row>, ...presses: string[]) {
  for (const press of presses) {
    await sendKeys({ press });
    await settle(grid);
  }
}

/** Tabs into the body (it is the entry tab stop while no cell is active). */
async function enter(grid: ApexGrid<Row>) {
  body(grid).focus();
  await settle(grid);
}

afterEach(() => fixtureCleanup());

describe('Pinned rows: keyboard order', () => {
  it('the first key after tabbing in lands on the first top-pinned row', async () => {
    const { grid, data } = await mount({ top: [3] });
    await enter(grid);
    await keys(grid, 'ArrowDown');

    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'top' });
    const cell = cellOf(bandRows(grid, 'top')[0], 'id')!;
    await waitFor(() => deepActive() === cell);
    expect(deepActive(), 'real focus on the pinned cell').to.equal(cell);
    expect(cell.row.data).to.equal(data[3]);
    expect(cell.active).to.be.true;
    expect(cell.tabIndex).to.equal(0);
    expect(cell.getAttribute('aria-current')).to.equal('true');
    expect(body(grid).tabIndex, 'the body leaves the tab order').to.equal(-1);
  });

  it('ArrowUp from the first body row enters the top band, ArrowDown comes back', async () => {
    const { grid, data } = await mount({ top: [3, 7] });
    await enter(grid);
    await keys(grid, 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowRight');
    expect(activeOf(grid), 'body row 0').to.deep.equal({ column: 'name', row: 0 });

    await keys(grid, 'ArrowUp');
    expect(activeOf(grid), 'the bottom-most top-pinned row').to.deep.equal({
      column: 'name',
      row: 1,
      band: 'top',
    });
    const pinned = cellOf(bandRows(grid, 'top')[1], 'name')!;
    await waitFor(() => deepActive() === pinned);
    expect(deepActive()).to.equal(pinned);
    expect(pinned.row.data, 'band order follows pinnedRows.top').to.equal(data[7]);

    await keys(grid, 'ArrowUp', 'ArrowUp');
    expect(activeOf(grid), 'stops at the first row').to.deep.equal({
      column: 'name',
      row: 0,
      band: 'top',
    });

    await keys(grid, 'ArrowDown', 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0 });
    await waitFor(() => deepActive() === cellOf(bodyRow(grid, 0), 'name'));
    expect(deepActive()).to.equal(cellOf(bodyRow(grid, 0), 'name'));
  });

  it('the last body row leads into the bottom band and back', async () => {
    const { grid } = await mount({ rows: 8, bottom: [2] });
    await enter(grid);
    await keys(grid, 'ArrowDown');
    for (let i = 0; i < 6; i++) await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 6 });

    await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'bottom' });
    const pinned = cellOf(bandRows(grid, 'bottom')[0], 'id')!;
    await waitFor(() => deepActive() === pinned);
    expect(deepActive()).to.equal(pinned);

    await keys(grid, 'ArrowDown');
    expect(activeOf(grid), 'stops at the last row').to.deep.equal({
      column: 'id',
      row: 0,
      band: 'bottom',
    });
    await keys(grid, 'ArrowUp');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 6 });
  });

  it('Ctrl+Home and Ctrl+End reach the bands; Home and End stay in the row', async () => {
    const { grid } = await mount({ top: [0], bottom: [39] });
    await enter(grid);
    await keys(grid, 'ArrowDown', 'ArrowDown', 'ArrowDown');

    await keys(grid, 'Control+End');
    expect(activeOf(grid)).to.deep.equal({ column: 'age', row: 0, band: 'bottom' });
    await waitFor(() => deepActive() === cellOf(bandRows(grid, 'bottom')[0], 'age'));
    expect(deepActive()).to.equal(cellOf(bandRows(grid, 'bottom')[0], 'age'));

    await keys(grid, 'Home');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'bottom' });
    await keys(grid, 'End');
    expect(activeOf(grid)).to.deep.equal({ column: 'age', row: 0, band: 'bottom' });

    await keys(grid, 'Control+Home');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'top' });
    expect(body(grid).scrollTop, 'the body shows its first rows').to.equal(0);
  });

  it('Page Up and Page Down run through the bands and stop at the ends', async () => {
    const { grid } = await mount({ top: [0], bottom: [39] });
    await enter(grid);
    await keys(grid, 'ArrowDown', 'ArrowDown', 'ArrowDown');
    await keys(grid, 'PageUp');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'top' });
    for (let i = 0; i < 8; i++) await keys(grid, 'PageDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'bottom' });
  });

  it('Shift+Tab from a pinned cell leaves the grid, Tab comes back to it', async () => {
    const { grid } = await mount({ top: [3] });
    await enter(grid);
    await keys(grid, 'ArrowDown');
    const cell = cellOf(bandRows(grid, 'top')[0], 'id')!;
    await waitFor(() => deepActive() === cell);

    await keys(grid, 'Shift+Tab');
    const outside = deepActive();
    expect(outside?.tagName).to.not.equal('APEX-GRID-CELL');
    expect(outside).to.not.equal(body(grid));

    await keys(grid, 'Tab');
    expect(deepActive()).to.equal(cell);
  });

  it('a click on a pinned cell makes it active and the arrows go on from it', async () => {
    const { grid } = await mount({ top: [3] });
    const cell = cellOf(bandRows(grid, 'top')[0], 'name')!;
    cell.click();
    cell.focus();
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0, band: 'top' });
    expect(cell.active).to.be.true;

    await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0 });
    await keys(grid, 'ArrowRight');
    expect(activeOf(grid)).to.deep.equal({ column: 'age', row: 0 });
  });

  it('the cursor and focus follow their record when it is unpinned or pinned', async () => {
    const { grid, data } = await mount({ top: [3] });
    await enter(grid);
    await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'top' });

    grid.unpinRow(data[3]);
    await settle(grid);
    expect(activeOf(grid), 'back in the body at its view index').to.deep.equal({
      column: 'id',
      row: 3,
    });
    const inBody = cellOf(bodyRow(grid, 3), 'id')!;
    await waitFor(() => deepActive() === inBody);
    expect(deepActive(), 'focus came along, the band it was in is gone').to.equal(inBody);
    expect(inBody.row.data).to.equal(data[3]);

    await keys(grid, 'ArrowDown');
    expect(activeOf(grid), 'the keys carry on from it').to.deep.equal({ column: 'id', row: 4 });

    await keys(grid, 'ArrowUp');
    grid.pinRow(data[3], 'bottom');
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'bottom' });
    const inBand = cellOf(bandRows(grid, 'bottom')[0], 'id')!;
    await waitFor(() => deepActive() === inBand);
    expect(deepActive()).to.equal(inBand);
  });

  it('focus stays on its record when a row above it in the band is unpinned', async () => {
    const { grid, data } = await mount({ top: [3, 7] });
    const cell = cellOf(bandRows(grid, 'top')[1], 'name')!;
    cell.click();
    await settle(grid);
    expect(deepActive()).to.equal(cell);
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 1, band: 'top' });

    grid.unpinRow(data[3]);
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0, band: 'top' });
    const now = cellOf(bandRows(grid, 'top')[0], 'name')!;
    await waitFor(() => deepActive() === now);
    expect(deepActive(), 'focus on the active cell').to.equal(now);
    expect(now.row.data, 'which still shows the same record').to.equal(data[7]);

    await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0 });
    await waitFor(() => deepActive() === cellOf(bodyRow(grid, 0), 'name'));
    expect(deepActive()).to.equal(cellOf(bodyRow(grid, 0), 'name'));
  });

  it('unpinning the focused row of a two-row band moves focus off the band', async () => {
    const { grid, data } = await mount({ top: [3, 7] });
    await enter(grid);
    await keys(grid, 'ArrowDown');
    expect(deepActive()).to.equal(cellOf(bandRows(grid, 'top')[0], 'id'));

    grid.unpinRow(data[3]);
    await settle(grid);
    // Row 3 returns to the body after row 2 (row 7 is still pinned).
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 3 });
    const inBody = cellOf(bodyRow(grid, 3), 'id')!;
    await waitFor(() => deepActive() === inBody);
    expect(deepActive(), 'not the band cell now showing another record').to.equal(inBody);
    expect(inBody.row.data).to.equal(data[3]);

    await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 4 });
  });

  it('hiding the active column of a band row moves focus to the nearest cell', async () => {
    const { grid } = await mount({ top: [3] });
    await enter(grid);
    await keys(grid, 'ArrowDown', 'ArrowRight');
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0, band: 'top' });

    grid.updateColumns({ key: 'name', hidden: true });
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'age', row: 0, band: 'top' });
    const cell = cellOf(bandRows(grid, 'top')[0], 'age')!;
    await waitFor(() => deepActive() === cell);
    expect(deepActive()).to.equal(cell);
  });

  it('a grid whose rows are all pinned is still navigable', async () => {
    const { grid } = await mount({ rows: 2, top: [0], bottom: [1] });
    expect(grid.pageItems).to.have.lengthOf(0);
    await enter(grid);
    await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'top' });
    await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'bottom' });
  });

  it('Space selects the pinned record and Enter edits it', async () => {
    const { grid, data } = await mount({ top: [3], selection: true, editing: true });
    await enter(grid);
    await keys(grid, 'ArrowDown');
    await keys(grid, ' ');
    expect(grid.selectedRows).to.deep.equal([data[3]]);

    await keys(grid, 'ArrowRight', 'Enter');
    expect(grid.editingCell?.columnKey).to.equal('name');
    const cell = cellOf(bandRows(grid, 'top')[0], 'name')!;
    expect(cell.editing, 'the pinned row edits its own record').to.be.true;
    await keys(grid, 'Escape');
    expect(cell.editing).to.be.false;
  });

  it('with pagination the bands are reached from the page, not the next page', async () => {
    const { grid } = await mount({
      rows: 30,
      top: [0],
      bottom: [29],
      pagination: { enabled: true, pageSize: 5 },
    });
    await enter(grid);
    await keys(grid, 'ArrowDown');
    for (let i = 0; i < 5; i++) await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 4 });
    await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'bottom' });

    grid.page = 2;
    await settle(grid);
    expect(activeOf(grid), 'a page change keeps the cursor in the band').to.deep.equal({
      column: 'id',
      row: 0,
      band: 'bottom',
    });
  });

  it('the active cell ring is 2px', async () => {
    const { grid } = await mount({ top: [3] });
    await enter(grid);
    await keys(grid, 'ArrowDown');
    const cell = cellOf(bandRows(grid, 'top')[0], 'id')!;
    expect(getComputedStyle(cell).boxShadow).to.contain('0px 0px 0px 2px inset');
  });
});

describe('Detail panels: keyboard stops', () => {
  const expansion: GridExpansionConfiguration<Row> = {
    enabled: true,
    showToggleColumn: false,
    detailTemplate: ({ data }) =>
      html`<p>Note for ${data.name}</p>${
        data.id === 1 ? html`<a class="more" href="#more">More</a>` : ''
      }`,
  };

  it('ArrowDown from an expanded row lands on its panel, then the next row', async () => {
    const { grid, data } = await mount({ expansion });
    await grid.expandRow(data[0]);
    await settle(grid);
    await enter(grid);
    await keys(grid, 'ArrowDown', 'ArrowRight');
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0 });

    await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0, detail: true });
    const panel = bodyRow(grid, 0)!.detailPanel!;
    await waitFor(() => deepActive() === panel);
    expect(deepActive(), 'real focus on the panel').to.equal(panel);
    expect(panel.tabIndex).to.equal(0);
    expect(panel.hasAttribute('data-active')).to.be.true;
    expect(getComputedStyle(panel).boxShadow).to.contain('0px 0px 0px 2px inset');
    expect(cellOf(bodyRow(grid, 0), 'name')!.active, 'no cell is active').to.be.false;

    await keys(grid, 'ArrowLeft', 'Home');
    expect(activeOf(grid), 'Left and Home do nothing on a panel').to.deep.equal({
      column: 'name',
      row: 0,
      detail: true,
    });

    await keys(grid, 'ArrowDown');
    expect(activeOf(grid), 'the next row, same column').to.deep.equal({ column: 'name', row: 1 });
    await keys(grid, 'ArrowUp');
    expect(activeOf(grid), 'back up into the panel').to.deep.equal({
      column: 'name',
      row: 0,
      detail: true,
    });
    await keys(grid, 'ArrowUp');
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0 });
  });

  it("a pinned row's panel is a stop between the band and the body", async () => {
    const { grid, data } = await mount({ expansion, top: [3] });
    await grid.expandRow(data[3]);
    await settle(grid);
    await enter(grid);
    await keys(grid, 'ArrowDown', 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'top', detail: true });
    const panel = bandRows(grid, 'top')[0].detailPanel!;
    await waitFor(() => deepActive() === panel);
    expect(deepActive()).to.equal(panel);

    await keys(grid, 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0 });
    await keys(grid, 'ArrowUp');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'top', detail: true });
  });

  it('Enter moves into a control in the panel, Shift+Tab returns to the panel', async () => {
    const { grid, data } = await mount({ expansion });
    await grid.expandRow(data[1]);
    await settle(grid);
    await enter(grid);
    await keys(grid, 'ArrowDown', 'ArrowDown', 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 1, detail: true });

    await keys(grid, 'Enter');
    expect((deepActive() as HTMLElement | null)?.className).to.equal('more');
    await keys(grid, 'Shift+Tab');
    expect(deepActive()).to.equal(bodyRow(grid, 1)!.detailPanel);
  });

  it('a panel that closes leaves the cursor and focus on its row', async () => {
    const { grid, data } = await mount({ expansion, top: [3] });
    await grid.expandRow(data[0]);
    await grid.expandRow(data[3]);
    await settle(grid);
    await enter(grid);
    await keys(grid, 'ArrowDown', 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'top', detail: true });
    await grid.collapseRow(data[3]);
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, band: 'top' });
    const pinned = cellOf(bandRows(grid, 'top')[0], 'id')!;
    await waitFor(() => deepActive() === pinned);
    expect(deepActive(), 'focus did not fall out of the grid').to.equal(pinned);

    await keys(grid, 'ArrowDown', 'ArrowDown');
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, detail: true });
    await grid.collapseRow(data[0]);
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0 });
    const cell = cellOf(bodyRow(grid, 0), 'id')!;
    await waitFor(() => deepActive() === cell);
    expect(deepActive()).to.equal(cell);
  });

  it('Enter moves into a grid nested in the panel', async () => {
    const nested: GridExpansionConfiguration<Row> = {
      enabled: true,
      showToggleColumn: false,
      detailTemplate: () =>
        html`<apex-grid
          style="height: 120px"
          .data=${makeRows(3)}
          .columns=${[{ key: 'id' }, { key: 'name' }]}
        ></apex-grid>`,
    };
    const { grid, data } = await mount({ expansion: nested });
    await grid.expandRow(data[0]);
    await settle(grid);
    await enter(grid);
    await keys(grid, 'ArrowDown', 'ArrowDown');
    const panel = bodyRow(grid, 0)!.detailPanel!;
    await waitFor(() => deepActive() === panel);
    expect(activeOf(grid)).to.deep.equal({ column: 'id', row: 0, detail: true });

    await keys(grid, 'Enter');
    const child = panel.querySelector('apex-grid') as ApexGrid<Row>;
    const focused = deepActive();
    expect(focused, 'focus left the panel').to.not.equal(panel);
    const inChild = child.contains(focused) || child.shadowRoot!.contains(focused);
    expect(inChild, 'into the child grid').to.be.true;
    expect(activeOf(grid), 'the outer cursor stays on the panel').to.deep.equal({
      column: 'id',
      row: 0,
      detail: true,
    });
  });

  it('a click in a panel built from DOM nodes keeps its controls', async () => {
    // A template may return DOM nodes rather than a Lit template; it hands
    // over new ones whenever the row renders.
    const domNodes: GridExpansionConfiguration<Row> = {
      enabled: true,
      showToggleColumn: false,
      detailTemplate: ({ data }) => {
        const box = document.createElement('div');
        const note = document.createElement('p');
        note.textContent = `Note for ${data.name}`;
        const input = document.createElement('input');
        input.className = 'field';
        const button = document.createElement('button');
        button.className = 'go';
        button.textContent = 'Go';
        box.append(note, input, button);
        return box;
      },
    };
    for (const top of [[], [3]]) {
      const { grid, data } = await mount({ expansion: domNodes, top });
      const record = data[3];
      await grid.expandRow(record);
      await settle(grid);
      const row = top.length ? bandRows(grid, 'top')[0] : bodyRow(grid, 3)!;
      expect(row.data).to.equal(record);
      const panel = row.detailPanel!;
      const before = { ...activeOf(grid) };

      const input = panel.querySelector<HTMLInputElement>('input.field')!;
      input.focus();
      input.click();
      await settle(grid);
      await sendKeys({ type: 'hello' });
      await settle(grid);
      expect(input.isConnected, 'the clicked control stays').to.be.true;
      expect(deepActive()).to.equal(input);
      expect(input.value).to.equal('hello');
      expect(activeOf(grid), 'the cursor stays where it was').to.deep.equal(before);

      const button = panel.querySelector<HTMLButtonElement>('button.go')!;
      button.focus();
      await keys(grid, 'Enter');
      expect(button.isConnected).to.be.true;
      expect(deepActive(), 'Enter on a button in the panel keeps it focused').to.equal(button);

      const note = panel.querySelector('p')!;
      note.click();
      await settle(grid);
      expect(note.isConnected, 'a click on the text keeps it').to.be.true;

      // Focus on the panel itself (where a click on its text puts it): a key
      // moves the cursor there first, then on.
      panel.focus();
      await settle(grid);
      await keys(grid, 'ArrowUp');
      expect(activeOf(grid)).to.deep.include({ row: top.length ? 0 : 3 });
      expect(activeOf(grid).detail).to.be.undefined;
      fixtureCleanup();
    }
  });

  it('a focused text-only panel is named by its text', async () => {
    const { grid, data } = await mount({ expansion });
    await grid.expandRow(data[0]);
    await settle(grid);
    const panel = bodyRow(grid, 0)!.detailPanel!;
    const root = panel.getRootNode() as ShadowRoot;
    const byId = (ids: string | null) =>
      (ids ?? '').split(/\s+/).map((id) => root.getElementById(id));

    // The panel takes its name from the region, which carries no aria-label
    // (that would be the name instead of its content)...
    const [region] = byId(panel.getAttribute('aria-labelledby'));
    expect(region?.getAttribute('role')).to.equal('region');
    expect(region?.hasAttribute('aria-label')).to.be.false;
    expect(region?.textContent?.trim()).to.equal('Note for n0');
    // ...and the region keeps its landmark name from a hidden label, which is
    // not part of the panel's content.
    const [label] = byId(region!.getAttribute('aria-labelledby'));
    expect(label?.textContent).to.equal('Row detail');
    expect(label?.hidden).to.be.true;
  });
});
