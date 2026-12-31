import {
  aTimeout,
  elementUpdated,
  expect,
  fixture,
  fixtureCleanup,
  html,
  nextFrame,
} from '@open-wc/testing';
import { sendKeys } from '@web/test-runner-commands';
import type { ReactiveController } from 'lit';
import type ApexGridCell from '../src/components/cell.js';
import { ApexGrid } from '../src/components/grid.js';
import type ApexGridRow from '../src/components/row.js';
import type ApexVirtualizer from '../src/components/virtualizer.js';
import { StateController } from '../src/controllers/state.js';
import { isApexGrid, isGridBody, isGridCell, isGridRow } from '../src/internal/brand.js';
import { PIPELINE } from '../src/internal/constants.js';
import type {
  GridFeatureModule,
  PresentedRow,
  RowAria,
  RowAriaProvider,
  RowPresenter,
  RowTransformer,
} from '../src/internal/feature-module.js';
import type { ColumnConfiguration, GridHost } from '../src/internal/types.js';
import { settle as settleLayout } from './utils/settle.js';

/**
 * The body stays a single tab stop with per-row controls (the selection
 * checkbox, the expansion and tree chevrons, a module's group chevron): the
 * controls leave the tab order, and the keyboard reaches what they do from
 * the active cell instead. Also the cross-copy element brands the body's
 * event handlers recognize elements by.
 */

type Row = { id: number; name: string; age: number; path?: string[] };
const makeRows = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: i, name: `n${i}`, age: 20 + i }));
const COLUMNS: ColumnConfiguration<Row>[] = [{ key: 'id' }, { key: 'name' }, { key: 'age' }];

type Internals<T extends object> = {
  scrollContainer: ApexVirtualizer;
  stateController: StateController<T>;
};
const internals = <T extends object>(grid: ApexGrid<T>) => grid as unknown as Internals<T>;
const activeOf = <T extends object>(grid: ApexGrid<T>) => ({
  ...internals(grid).stateController.active,
});
const body = <T extends object>(grid: ApexGrid<T>) => internals(grid).scrollContainer;

async function settle(grid: HTMLElement, frames = 3) {
  await elementUpdated(grid);
  for (let i = 0; i < frames; i++) await nextFrame();
}

const waitFor = async (check: () => boolean, ms = 1000) => {
  const end = performance.now() + ms;
  while (!check() && performance.now() < end) await aTimeout(16);
  return check();
};

/** A grid between two buttons, so Tab and Shift+Tab have somewhere to go. */
async function mount<T extends object>(grid: ReturnType<typeof html>, tag = 'apex-grid') {
  ApexGrid.register();
  const wrap = await fixture<HTMLDivElement>(html`<div>
    <button id="before">before</button>
    <div style="height:400px;width:600px">${grid}</div>
    <button id="after">after</button>
  </div>`);
  const el = wrap.querySelector(tag) as unknown as ApexGrid<T>;
  await settleLayout(el);
  await settle(el);
  await waitFor(() => renderedRows(el).length > 0);
  return { grid: el, after: wrap.querySelector('#after') as HTMLButtonElement };
}

function renderedRows<T extends object>(grid: ApexGrid<T>): ApexGridRow<T>[] {
  return Array.from(body(grid).querySelectorAll('apex-grid-row')) as unknown as ApexGridRow<T>[];
}

function rowAt<T extends object>(grid: ApexGrid<T>, index: number) {
  return renderedRows(grid).find((r) => r.index === index);
}

function cellAt<T extends object>(grid: ApexGrid<T>, row: number, key: string) {
  return rowAt(grid, row)?.cells.find((c) => c.column.key === key) as ApexGridCell<T> | undefined;
}

function deepActive(): Element | null {
  let el: Element | null = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/**
 * Every element in the body that Tab can reach: the body itself, and
 * anything tabbable in the rendered rows, inside their cells too. A detail
 * panel counts like a cell, but not its content: Tab moves into the controls
 * of a panel by design.
 */
function bodyTabStops<T extends object>(grid: ApexGrid<T>): number {
  let stops = body(grid).tabIndex === 0 ? 1 : 0;
  const visit = (root: ParentNode) => {
    for (const el of root.querySelectorAll<HTMLElement>('*')) {
      const panel = el.closest('[part~="detail-panel"]');
      if (panel && panel !== el) continue;
      const disabled = (el as HTMLElement & { disabled?: boolean }).disabled === true;
      if (el.tabIndex >= 0 && !disabled) stops++;
      if (el.shadowRoot) visit(el.shadowRoot);
    }
  };
  for (const row of renderedRows(grid)) visit(row.shadowRoot!);
  return stops;
}

function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    composed: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => fixtureCleanup());

describe('Per-row controls are not tab stops', () => {
  async function tabsOut<T extends object>(grid: ApexGrid<T>, after: HTMLElement, cell: Element) {
    expect(bodyTabStops(grid), 'one tab stop in the body').to.equal(1);
    await sendKeys({ press: 'Tab' });
    expect(deepActive(), 'one Tab leaves the grid').to.equal(after);
    await sendKeys({ press: 'Shift+Tab' });
    await waitFor(() => deepActive() === cell);
    expect(deepActive(), 'Shift+Tab comes back to the active cell').to.equal(cell);
  }

  it('selection checkboxes', async () => {
    const { grid, after } = await mount<Row>(
      html`<apex-grid
        .data=${makeRows(40)}
        .columns=${COLUMNS}
        .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
      ></apex-grid>`
    );
    const checkbox = rowAt(grid, 0)!.shadowRoot!.querySelector('[part="selection-checkbox"]');
    expect((checkbox as HTMLInputElement).tabIndex).to.equal(-1);
    const cell = cellAt(grid, 1, 'name')!;
    cell.click();
    await settle(grid);
    await tabsOut(grid, after, cell);
  });

  it('expansion chevrons', async () => {
    const { grid, after } = await mount<Row>(
      html`<apex-grid
        .data=${makeRows(40)}
        .columns=${COLUMNS}
        .expansion=${{ enabled: true, detailTemplate: () => html`<span>detail</span>` }}
      ></apex-grid>`
    );
    const cell = cellAt(grid, 1, 'name')!;
    cell.click();
    await settle(grid);
    await tabsOut(grid, after, cell);
  });

  it('tree chevrons, with the active cell holding one', async () => {
    const data = makeRows(20).map((r) => ({
      ...r,
      path: r.id % 2 ? [`p${r.id - 1}`, `k${r.id}`] : [`p${r.id}`],
    }));
    const { grid, after } = await mount<Row>(
      html`<apex-grid
        .data=${data}
        .columns=${COLUMNS}
        .tree=${{ enabled: true, getDataPath: (r: Row) => r.path!, groupColumnKey: 'name' }}
      ></apex-grid>`
    );
    const cell = cellAt(grid, 0, 'name')!;
    expect(cell.shadowRoot!.querySelector('[part="tree-toggle"]'), 'the cell has a chevron').to
      .exist;
    cell.click();
    await settle(grid);
    await tabsOut(grid, after, cell);
  });
});

describe('Alt+ArrowDown / Alt+ArrowUp expand and collapse a row', () => {
  async function detailGrid() {
    return mount<Row>(
      html`<apex-grid
        .data=${makeRows(20)}
        .columns=${COLUMNS}
        .expansion=${{
          enabled: true,
          detailTemplate: () => html`<span>detail</span>`,
          isExpandable: (r: Row) => r.id !== 4,
        }}
      ></apex-grid>`
    );
  }

  it('opens and closes a detail row, from the row and from its panel', async () => {
    const { grid } = await detailGrid();
    const cell = cellAt(grid, 1, 'name')!;
    cell.click();
    await settle(grid);

    expect(press(cell, 'ArrowDown', { altKey: true }).defaultPrevented).to.be.true;
    await settle(grid);
    expect(grid.expandedRows.map((r) => r.id)).to.deep.equal([1]);
    expect(activeOf(grid), 'the active cell stays').to.deep.equal({ column: 'name', row: 1 });

    // The plain arrows still move: ArrowDown lands on the panel.
    press(cell, 'ArrowDown');
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 1, detail: true });
    const panel = rowAt(grid, 1)!.detailPanel!;
    await waitFor(() => deepActive() === panel);

    press(panel, 'ArrowDown', { altKey: true });
    await settle(grid);
    expect(grid.expandedRows.length, 'Alt+ArrowDown on an open panel changes nothing').to.equal(1);

    press(panel, 'ArrowUp', { altKey: true });
    await settle(grid);
    expect(grid.expandedRows).to.deep.equal([]);
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 1 });
    await waitFor(() => deepActive() === cellAt(grid, 1, 'name'));
    expect(deepActive(), 'focus is back on the row').to.equal(cellAt(grid, 1, 'name'));
  });

  it('does nothing, and does not move, on a row that cannot expand', async () => {
    const { grid } = await detailGrid();
    const cell = cellAt(grid, 4, 'age')!;
    cell.click();
    await settle(grid);
    press(cell, 'ArrowDown', { altKey: true });
    press(cell, 'ArrowUp', { altKey: true });
    await settle(grid);
    expect(grid.expandedRows).to.deep.equal([]);
    expect(activeOf(grid)).to.deep.equal({ column: 'age', row: 4 });
  });

  it('leaves Shift, Ctrl and other Alt keys to navigation', async () => {
    const { grid } = await detailGrid();
    const cell = cellAt(grid, 1, 'name')!;
    cell.click();
    await settle(grid);
    press(cell, 'ArrowDown', { altKey: true, shiftKey: true });
    await settle(grid);
    expect(grid.expandedRows).to.deep.equal([]);
    press(deepActive()!, 'ArrowRight', { altKey: true });
    await settle(grid);
    expect(grid.expandedRows).to.deep.equal([]);
  });

  it('expands and collapses a tree parent, while the arrows keep moving', async () => {
    const data = makeRows(10).map((r) => ({
      ...r,
      path: r.id % 2 ? [`p${r.id - 1}`, `k${r.id}`] : [`p${r.id}`],
    }));
    const { grid } = await mount<Row>(
      html`<apex-grid
        .data=${data}
        .columns=${COLUMNS}
        .tree=${{ enabled: true, getDataPath: (r: Row) => r.path!, defaultExpanded: false }}
      ></apex-grid>`
    );
    expect(grid.pageItems.length).to.equal(5);
    const cell = cellAt(grid, 0, 'name')!;
    cell.click();
    await settle(grid);

    press(cell, 'ArrowDown', { altKey: true });
    await settle(grid);
    expect(grid.pageItems.length).to.equal(6);
    expect(rowAt(grid, 0)!.getAttribute('aria-expanded')).to.equal('true');

    press(cell, 'ArrowUp', { altKey: true });
    await settle(grid);
    expect(grid.pageItems.length).to.equal(5);

    press(cell, 'ArrowRight');
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'age', row: 0 });
  });
});

describe('A click on a row control gives focus back to the row', () => {
  it('the expansion chevron', async () => {
    const { grid } = await mount<Row>(
      html`<apex-grid
        .data=${makeRows(20)}
        .columns=${COLUMNS}
        .expansion=${{ enabled: true, detailTemplate: () => html`<span>detail</span>` }}
      ></apex-grid>`
    );
    cellAt(grid, 0, 'age')!.click();
    await settle(grid);
    const toggle = rowAt(grid, 3)!.shadowRoot!.querySelector<HTMLButtonElement>(
      '[part="expansion-toggle"]'
    )!;
    expect(toggle.tabIndex).to.equal(-1);
    toggle.focus();
    toggle.click();
    await settle(grid);
    expect(grid.expandedRows.map((r) => r.id)).to.deep.equal([3]);
    expect(activeOf(grid), 'the row is active, in the column it had').to.deep.equal({
      column: 'age',
      row: 3,
    });
    await waitFor(() => deepActive() === cellAt(grid, 3, 'age'));
    expect(deepActive()).to.equal(cellAt(grid, 3, 'age'));

    await sendKeys({ press: 'ArrowDown' });
    await settle(grid);
    expect(activeOf(grid), 'the arrows carry on').to.deep.equal({
      column: 'age',
      row: 3,
      detail: true,
    });
  });

  it('the selection checkbox and the cell around it', async () => {
    const { grid } = await mount<Row>(
      html`<apex-grid
        .data=${makeRows(20)}
        .columns=${COLUMNS}
        .selection=${{ enabled: true, mode: 'multiple', showCheckboxColumn: true }}
      ></apex-grid>`
    );
    const checkbox = rowAt(grid, 2)!.shadowRoot!.querySelector<HTMLInputElement>(
      '[part="selection-checkbox"]'
    )!;
    checkbox.focus();
    checkbox.click();
    await settle(grid);
    expect(grid.selectedRows.map((r) => r.id)).to.deep.equal([2]);
    expect(activeOf(grid), 'no active cell before: the first column').to.deep.equal({
      column: 'id',
      row: 2,
    });
    await waitFor(() => deepActive() === cellAt(grid, 2, 'id'));
    expect(deepActive()).to.equal(cellAt(grid, 2, 'id'));

    await sendKeys({ press: 'ArrowDown' });
    await settle(grid);
    await sendKeys({ press: ' ' });
    await settle(grid);
    expect(
      grid.selectedRows.map((r) => r.id),
      'Space selects the next row'
    ).to.deep.equal([2, 3]);

    // A click on the cell around the checkbox forwards to it.
    const selectionCell = rowAt(grid, 6)!.shadowRoot!.querySelector<HTMLElement>(
      '[part="selection-cell"]'
    )!;
    selectionCell.click();
    await settle(grid);
    expect(grid.selectedRows.map((r) => r.id)).to.deep.equal([2, 3, 6]);
    await waitFor(() => deepActive() === cellAt(grid, 6, 'id'));
    expect(deepActive()).to.equal(cellAt(grid, 6, 'id'));
  });

  it('a click inside a detail panel still leaves the cursor alone', async () => {
    const { grid } = await mount<Row>(
      html`<apex-grid
        .data=${makeRows(20)}
        .columns=${COLUMNS}
        .expansion=${{
          enabled: true,
          detailTemplate: () => html`<button part="inside">inside</button>`,
        }}
      ></apex-grid>`
    );
    await grid.expandRow(grid.data[2]);
    await settle(grid);
    cellAt(grid, 0, 'name')!.click();
    await settle(grid);
    rowAt(grid, 2)!.detailPanel!.querySelector('button')!.click();
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0 });
  });
});

describe('Expand keys on rows a feature module owns', () => {
  type Item = Row & { header?: boolean };
  const HEADER: Item = { id: -1, name: 'HEADER', age: 0, header: true };

  /** A group header above the rows, collapsible through `setExpanded`. */
  class GroupStub implements ReactiveController, RowTransformer<Item>, RowPresenter<Item> {
    expanded = true;
    calls: boolean[] = [];
    constructor(private host: GridHost<Item>) {
      host.addController(this);
    }
    hostConnected() {}
    get hierarchical() {
      return true;
    }
    processRows(rows: ReadonlyArray<Item>): Item[] {
      return this.expanded ? [HEADER, ...rows] : [HEADER];
    }
    presentRow(row: Item): PresentedRow | null {
      if (row !== HEADER) return null;
      return {
        content: html`<button part="chevron" tabindex="-1">toggle</button><span>Group</span>`,
        level: 1,
        expanded: this.expanded,
        setExpanded: (value) => {
          this.calls.push(value);
          this.expanded = value;
          this.host.requestUpdate(PIPELINE);
        },
      };
    }
  }

  /** Module row semantics on cell-rendered rows: every even row expandable. */
  class AriaStub implements ReactiveController, RowAriaProvider<Item> {
    open = new Set<number>();
    calls: Array<[number, boolean]> = [];
    constructor(host: GridHost<Item>) {
      host.addController(this);
    }
    hostConnected() {}
    get hierarchical() {
      return true;
    }
    describeRow(row: Item): RowAria | null {
      if (row.id % 2) return { level: 2 };
      return {
        level: 1,
        expanded: this.open.has(row.id),
        setExpanded: (value) => {
          this.calls.push([row.id, value]);
          if (value) this.open.add(row.id);
          else this.open.delete(row.id);
        },
      };
    }
  }

  let groupStub: GroupStub | undefined;
  let ariaStub: AriaStub | undefined;

  class StubGrid<T extends object> extends ApexGrid<T> {
    public static kind: 'group' | 'aria' = 'group';
    public static override get tagName() {
      return 'apex-grid-toggle-keys-test';
    }
    public static override register() {
      ApexGrid.register();
      if (!customElements.get(StubGrid.tagName)) customElements.define(StubGrid.tagName, StubGrid);
    }
    protected override createStateController(): StateController<T> {
      const module: GridFeatureModule<Item> =
        StubGrid.kind === 'group'
          ? {
              id: 'group-stub',
              create: (h) => {
                groupStub = new GroupStub(h);
                return groupStub;
              },
            }
          : {
              id: 'aria-stub',
              create: (h) => {
                ariaStub = new AriaStub(h);
                return ariaStub;
              },
            };
      return new StateController<T>(this, [module as unknown as GridFeatureModule<T>]);
    }
  }

  async function stubGrid(kind: 'group' | 'aria', dir?: 'rtl') {
    StubGrid.kind = kind;
    StubGrid.register();
    return mount<Item>(
      html`<apex-grid-toggle-keys-test
        dir=${dir ?? 'ltr'}
        .data=${makeRows(6)}
        .columns=${COLUMNS}
      ></apex-grid-toggle-keys-test>`,
      'apex-grid-toggle-keys-test'
    );
  }

  async function onHeader(grid: ApexGrid<Item>) {
    const cell = cellAt(grid, 1, 'name')!;
    cell.click();
    await settle(grid);
    press(cell, 'ArrowUp');
    await settle(grid);
    const target = rowAt(grid, 0)!.presentedCell!;
    await waitFor(() => deepActive() === target);
    return target;
  }

  it('Enter and Space toggle a group header; arrows open and close it', async () => {
    const { grid } = await stubGrid('group');
    const target = await onHeader(grid);
    const header = () => rowAt(grid, 0)!.presentedCell!;

    expect(press(target, 'Enter').defaultPrevented).to.be.true;
    await settle(grid);
    expect(groupStub!.calls).to.deep.equal([false]);
    expect(rowAt(grid, 0)!.getAttribute('aria-expanded')).to.equal('false');

    press(header(), ' ');
    await settle(grid);
    expect(groupStub!.calls).to.deep.equal([false, true]);

    // ArrowRight on an expanded header moves the remembered column, as before.
    press(header(), 'ArrowRight');
    await settle(grid);
    expect(groupStub!.calls).to.deep.equal([false, true]);
    expect(activeOf(grid)).to.deep.equal({ column: 'age', row: 0 });

    press(header(), 'ArrowLeft');
    await settle(grid);
    expect(groupStub!.calls, 'ArrowLeft collapses').to.deep.equal([false, true, false]);
    expect(activeOf(grid), 'without moving').to.deep.equal({ column: 'age', row: 0 });

    press(header(), 'ArrowLeft');
    await settle(grid);
    expect(groupStub!.calls, 'ArrowLeft on a collapsed header moves').to.have.length(3);
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 0 });

    press(header(), 'ArrowRight');
    await settle(grid);
    expect(groupStub!.calls, 'ArrowRight expands').to.deep.equal([false, true, false, true]);

    press(header(), 'ArrowUp', { altKey: true });
    press(header(), 'ArrowDown', { altKey: true });
    await settle(grid);
    expect(groupStub!.calls.slice(4)).to.deep.equal([false, true]);
    await waitFor(() => deepActive() === header());
    expect(deepActive(), 'focus stays on the header').to.equal(header());

    // Other keys navigate as before.
    press(header(), 'ArrowDown');
    await settle(grid);
    expect(groupStub!.calls).to.have.length(6);
    expect(activeOf(grid).row).to.equal(1);
  });

  it('mirrors the arrows in a right-to-left grid', async () => {
    const { grid } = await stubGrid('group', 'rtl');
    const target = await onHeader(grid);
    press(target, 'ArrowRight');
    await settle(grid);
    expect(groupStub!.calls).to.deep.equal([false]);
    press(rowAt(grid, 0)!.presentedCell!, 'ArrowLeft');
    await settle(grid);
    expect(groupStub!.calls).to.deep.equal([false, true]);
  });

  it('a click on the header chevron leaves focus on the header', async () => {
    const { grid } = await stubGrid('group');
    cellAt(grid, 2, 'age')!.click();
    await settle(grid);
    const chevron = rowAt(grid, 0)!.presentedCell!.querySelector('button')!;
    chevron.focus();
    chevron.click();
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'age', row: 0 });
    const target = rowAt(grid, 0)!.presentedCell!;
    await waitFor(() => deepActive() === target);
    expect(deepActive()).to.equal(target);
  });

  it('Alt+ArrowDown / Alt+ArrowUp reach a module row on cell-rendered rows', async () => {
    const { grid } = await stubGrid('aria');
    const cell = cellAt(grid, 2, 'name')!;
    cell.click();
    await settle(grid);
    press(cell, 'ArrowDown', { altKey: true });
    press(cell, 'ArrowDown', { altKey: true });
    press(cell, 'ArrowUp', { altKey: true });
    expect(ariaStub!.calls, 'only real changes').to.deep.equal([
      [2, true],
      [2, false],
    ]);
    press(cell, 'Enter');
    press(cell, 'ArrowRight');
    await settle(grid);
    expect(ariaStub!.calls, 'plain keys are not expand keys here').to.have.length(2);
    expect(activeOf(grid)).to.deep.equal({ column: 'age', row: 2 });

    const leaf = cellAt(grid, 3, 'name')!;
    leaf.click();
    await settle(grid);
    press(leaf, 'ArrowDown', { altKey: true });
    expect(ariaStub!.calls, 'a row the module marks as a leaf').to.have.length(2);
  });
});

describe('Element brands', () => {
  it('recognize the grid elements, whatever class registered them', async () => {
    const { grid } = await mount<Row>(
      html`<apex-grid .data=${makeRows(3)} .columns=${COLUMNS}></apex-grid>`
    );
    const row = rowAt(grid, 0)!;
    expect(isApexGrid(grid)).to.be.true;
    expect(isGridBody(body(grid))).to.be.true;
    expect(isGridRow(row)).to.be.true;
    expect(isGridCell(row.cells[0])).to.be.true;
    expect(isGridCell(row)).to.be.false;
    expect(isApexGrid(document.createElement('div'))).to.be.false;
    expect(isGridRow(null)).to.be.false;
    expect(isGridCell('apex-grid-cell')).to.be.false;
  });

  it('a grid of another copy nested in this one owns its own events', async () => {
    // Another copy's classes share the brand but not the class: a stand-in
    // carrying only the brand plays the nested grid.
    class OtherCopyGrid extends HTMLElement {}
    Object.defineProperty(OtherCopyGrid.prototype, Symbol.for('apex-grid.grid'), { value: true });
    if (!customElements.get('other-copy-grid')) {
      customElements.define('other-copy-grid', OtherCopyGrid);
    }
    const { grid } = await mount<Row>(
      html`<apex-grid
        .data=${makeRows(3)}
        .columns=${COLUMNS}
        .expansion=${{
          enabled: true,
          detailTemplate: () => html`<other-copy-grid><button>in</button></other-copy-grid>`,
        }}
      ></apex-grid>`
    );
    await grid.expandRow(grid.data[0]);
    await settle(grid);
    const inner = rowAt(grid, 0)!.detailPanel!.querySelector('other-copy-grid button')!;
    let owned: boolean | undefined;
    grid.addEventListener('click', (event) => {
      owned = grid.ownsEvent(event);
    });
    (inner as HTMLButtonElement).click();
    expect(owned).to.equal(false);
  });
});
