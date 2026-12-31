import { expect, fixture, html } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import type { StateController } from '../src/controllers/state.js';
import type { ColumnConfiguration, GridSelectionConfiguration } from '../src/internal/types.js';
import GridTestFixture from './utils/grid-fixture.js';
import data, { type TestData } from './utils/test-data.js';

class SelectionFixture<T extends TestData> extends GridTestFixture<T> {
  public selection: GridSelectionConfiguration = {
    enabled: true,
    mode: 'multiple',
    showCheckboxColumn: true,
  };
  public records!: T[];

  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'number' },
      { key: 'name' },
      { key: 'active', type: 'boolean' },
      { key: 'importance' },
    ] as ColumnConfiguration<T>[];
  }

  public override async setUp() {
    this.records = JSON.parse(JSON.stringify(data)) as T[];
    this.data = this.records;
    await super.setUp();
  }

  public override setupTemplate() {
    return html`<apex-grid
      .data=${this.data}
      .columns=${this.columnConfig}
      .selection=${this.selection}
    ></apex-grid>`;
  }

  public headerCheckbox(): HTMLInputElement | null {
    return this.headerRow.renderRoot.querySelector<HTMLInputElement>(
      '[part="selection-header"] input[type="checkbox"]'
    );
  }

  public rowCheckbox(rowIndex: number): HTMLInputElement | null {
    return this.rows
      .get(rowIndex)
      .element.renderRoot.querySelector<HTMLInputElement>(
        '[part="selection-cell"] input[type="checkbox"]'
      );
  }

  public rowSelectedAttr(rowIndex: number): boolean {
    return this.rows.get(rowIndex).element.hasAttribute('selected');
  }
}

const TDD = new SelectionFixture(data);

describe('Row selection — public API', () => {
  beforeEach(async () => {
    TDD.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
    await TDD.setUp();
  });
  afterEach(() => TDD.tearDown());

  it('selectedRows is empty by default', () => {
    expect(TDD.grid.selectedRows).to.deep.equal([]);
  });

  it('selectRow adds a single row', async () => {
    const ok = await TDD.grid.selectRow(TDD.records[2]);
    expect(ok).to.be.true;
    expect(TDD.grid.selectedRows).to.deep.equal([TDD.records[2]]);
  });

  it('selectRow on a second row leaves both selected in multi mode', async () => {
    await TDD.grid.selectRow(TDD.records[0]);
    await TDD.grid.selectRow(TDD.records[3]);
    expect(TDD.grid.selectedRows).to.have.length(2);
  });

  it('deselectRow removes a row from the set', async () => {
    await TDD.grid.selectRow(TDD.records[0]);
    await TDD.grid.selectRow(TDD.records[1]);
    await TDD.grid.deselectRow(TDD.records[0]);
    expect(TDD.grid.selectedRows).to.deep.equal([TDD.records[1]]);
  });

  it('toggleRowSelection flips selection', async () => {
    await TDD.grid.toggleRowSelection(TDD.records[2]);
    expect(TDD.grid.isRowSelected(TDD.records[2])).to.be.true;
    await TDD.grid.toggleRowSelection(TDD.records[2]);
    expect(TDD.grid.isRowSelected(TDD.records[2])).to.be.false;
  });

  it('selectAllRows selects every row in dataView', async () => {
    await TDD.grid.selectAllRows();
    expect(TDD.grid.selectedRows).to.have.length(TDD.records.length);
  });

  it('clearSelection empties the set', async () => {
    await TDD.grid.selectAllRows();
    await TDD.grid.clearSelection();
    expect(TDD.grid.selectedRows).to.deep.equal([]);
  });

  it('selectedRows setter replaces selection', async () => {
    TDD.grid.selectedRows = [TDD.records[1], TDD.records[3]];
    await TDD.waitForUpdate();
    expect(TDD.grid.selectedRows).to.have.length(2);
    expect(TDD.grid.isRowSelected(TDD.records[1])).to.be.true;
    expect(TDD.grid.isRowSelected(TDD.records[3])).to.be.true;
    expect(TDD.grid.isRowSelected(TDD.records[0])).to.be.false;
  });
});

describe('Row selection — events', () => {
  beforeEach(async () => {
    TDD.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
    await TDD.setUp();
  });
  afterEach(() => TDD.tearDown());

  it('emits cancellable rowSelecting then rowSelected on selectRow', async () => {
    const seen: string[] = [];
    TDD.grid.addEventListener('rowSelecting', (event) => {
      seen.push(
        `selecting:added=${event.detail.added.length}/removed=${event.detail.removed.length}`
      );
    });
    TDD.grid.addEventListener('rowSelected', (event) => {
      seen.push(`selected:total=${event.detail.selected.length}`);
    });
    await TDD.grid.selectRow(TDD.records[2]);
    expect(seen).to.deep.equal(['selecting:added=1/removed=0', 'selected:total=1']);
  });

  it('rowSelecting.preventDefault() aborts the change', async () => {
    TDD.grid.addEventListener('rowSelecting', (event) => event.preventDefault());
    const ok = await TDD.grid.selectRow(TDD.records[0]);
    expect(ok).to.be.false;
    expect(TDD.grid.selectedRows).to.deep.equal([]);
  });

  it('does not emit when nothing actually changes', async () => {
    await TDD.grid.selectRow(TDD.records[0]);
    let count = 0;
    TDD.grid.addEventListener('rowSelecting', () => count++);
    await TDD.grid.selectRow(TDD.records[0]); // already selected
    expect(count).to.equal(0);
  });
});

describe('Row selection — single mode', () => {
  beforeEach(async () => {
    TDD.selection = { enabled: true, mode: 'single', showCheckboxColumn: true };
    await TDD.setUp();
  });
  afterEach(() => TDD.tearDown());

  it('keeps at most one row selected', async () => {
    await TDD.grid.selectRow(TDD.records[0]);
    await TDD.grid.selectRow(TDD.records[3]);
    expect(TDD.grid.selectedRows).to.deep.equal([TDD.records[3]]);
  });

  it('selectAllRows is a no-op in single mode', async () => {
    const ok = await TDD.grid.selectAllRows();
    expect(ok).to.be.false;
    expect(TDD.grid.selectedRows).to.deep.equal([]);
  });

  it('setting selectedRows to an array keeps only the first entry', async () => {
    TDD.grid.selectedRows = [TDD.records[0], TDD.records[1], TDD.records[2]];
    await TDD.waitForUpdate();
    expect(TDD.grid.selectedRows).to.deep.equal([TDD.records[0]]);
  });
});

describe('Row selection — UI', () => {
  beforeEach(async () => {
    TDD.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
    await TDD.setUp();
  });
  afterEach(() => TDD.tearDown());

  it('renders a checkbox cell at the start of each row when enabled', () => {
    expect(TDD.rowCheckbox(0)).to.exist;
    expect(TDD.rowCheckbox(0)!.type).to.equal('checkbox');
  });

  it('row checkbox reflects selection state', async () => {
    expect(TDD.rowCheckbox(2)!.checked).to.be.false;
    await TDD.grid.selectRow(TDD.records[2]);
    await TDD.waitForUpdate();
    expect(TDD.rowCheckbox(2)!.checked).to.be.true;
  });

  it('reflects [selected] attribute on the row element', async () => {
    expect(TDD.rowSelectedAttr(0)).to.be.false;
    await TDD.grid.selectRow(TDD.records[0]);
    await TDD.waitForUpdate();
    expect(TDD.rowSelectedAttr(0)).to.be.true;
  });

  it('toggling the row checkbox commits selection', async () => {
    const checkbox = TDD.rowCheckbox(1)!;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    await TDD.waitForUpdate();
    expect(TDD.grid.isRowSelected(TDD.records[1])).to.be.true;
  });

  it('header select-all checkbox toggles every row in view', async () => {
    const header = TDD.headerCheckbox()!;
    header.checked = true;
    header.dispatchEvent(new Event('change', { bubbles: true }));
    await TDD.waitForUpdate();
    expect(TDD.grid.selectedRows).to.have.length(TDD.records.length);
  });

  it('header checkbox unchecks to clear the selection', async () => {
    await TDD.grid.selectAllRows();
    await TDD.waitForUpdate();
    const header = TDD.headerCheckbox()!;
    expect(header.checked).to.be.true;
    header.checked = false;
    header.dispatchEvent(new Event('change', { bubbles: true }));
    await TDD.waitForUpdate();
    expect(TDD.grid.selectedRows).to.deep.equal([]);
  });

  it('header checkbox reads indeterminate when some — but not all — rows are selected', async () => {
    await TDD.grid.selectRow(TDD.records[0]);
    await TDD.waitForUpdate();
    expect(TDD.headerCheckbox()!.indeterminate).to.be.true;
  });
});

describe('Row selection: data replace', () => {
  let events: string[];

  const copies = () => TDD.records.map((row) => ({ ...row }));
  const selectedCsv = () =>
    TDD.grid
      .exportToCSV({ filename: '', bom: false, source: 'selected' })
      .split('\r\n')
      .slice(1)
      .map((line) => line.split(',')[0]);
  const liveRegion = () =>
    TDD.grid.renderRoot.querySelector('[part="live-region"]')?.textContent?.trim() ?? '';
  const replaceData = async (next: TestData[]) => {
    TDD.grid.data = next;
    await TDD.waitForUpdate();
  };
  const controller = () =>
    (TDD.grid as unknown as { stateController: StateController<TestData> }).stateController
      .selection;

  beforeEach(async () => {
    TDD.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
    await TDD.setUp();
    events = [];
    TDD.grid.addEventListener('rowSelecting', () => events.push('selecting'));
    TDD.grid.addEventListener('rowSelected', (event) => {
      const { added, removed, selected } = event.detail;
      const ids = (rows: TestData[]) => rows.map((row) => row.id).join(' ');
      events.push(`selected:+[${ids(added)}] -[${ids(removed)}] =[${ids(selected)}]`);
    });
  });
  afterEach(() => TDD.tearDown());

  it('a subset drops the selected rows that left, once, without rowSelecting', async () => {
    await TDD.grid.selectRow(TDD.records[0]);
    await TDD.grid.selectRow(TDD.records[1]);
    events = [];

    await replaceData(TDD.records.filter((row) => row !== TDD.records[1]));

    expect(TDD.grid.selectedRows).to.deep.equal([TDD.records[0]]);
    expect(events).to.deep.equal(['selected:+[] -[2] =[1]']);
    expect(TDD.grid.getState().selection).to.deep.equal([{ index: 0 }]);
    expect(selectedCsv()).to.deep.equal(['1']);
    expect(TDD.headerCheckbox()!.indeterminate).to.be.true;
  });

  it('a subset without any selected row clears the header checkbox', async () => {
    await TDD.grid.selectRow(TDD.records[0]);
    await TDD.grid.selectRow(TDD.records[1]);

    await replaceData(TDD.records.slice(2));

    expect(TDD.grid.selectedRows).to.deep.equal([]);
    expect(TDD.headerCheckbox()!.checked).to.be.false;
    expect(TDD.headerCheckbox()!.indeterminate).to.be.false;
    expect(TDD.grid.getState().selection).to.deep.equal([]);
    expect(selectedCsv()).to.deep.equal([]);
  });

  it('a superset keeps the selection and the set, silently', async () => {
    await TDD.grid.selectRow(TDD.records[2]);
    const before = controller().selected;
    events = [];

    await replaceData([...TDD.records, { id: 99, name: 'Z', active: true, importance: 'low' }]);

    expect(TDD.grid.selectedRows).to.deep.equal([TDD.records[2]]);
    expect(controller().selected).to.equal(before);
    expect(events).to.deep.equal([]);
  });

  it('the live region counts only the rows still selected', async () => {
    await TDD.grid.selectRow(TDD.records[0]);
    await TDD.grid.selectRow(TDD.records[1]);
    await replaceData(TDD.records.slice(1));

    await TDD.grid.selectRow(TDD.records[3]);
    await TDD.waitForUpdate();

    expect(liveRegion()).to.match(/^2 rows selected/);
  });

  it('a listener that writes a grid property during the drop takes effect', async () => {
    await TDD.grid.selectRow(TDD.records[0]);
    TDD.grid.addEventListener('rowSelected', () => {
      TDD.grid.sortExpressions = [{ key: 'id', direction: 'descending' }];
    });

    await replaceData(TDD.records.slice(1));
    await TDD.waitForUpdate();

    expect(TDD.grid.selectedRows).to.deep.equal([]);
    expect((TDD.grid.dataView[0] as TestData).id, 'sorted descending').to.equal(8);
  });

  describe('a refresh with copies of the records', () => {
    it('with rowId carries the selection onto the copies, silently', async () => {
      TDD.grid.rowId = (row) => row.id;
      await TDD.grid.selectRow(TDD.records[0]);
      await TDD.grid.selectRow(TDD.records[2]);
      events = [];
      const next = copies();

      await replaceData(next);

      expect(TDD.grid.selectedRows).to.have.length(2);
      expect(TDD.grid.selectedRows[0]).to.equal(next[0]);
      expect(TDD.grid.selectedRows[1]).to.equal(next[2]);
      expect(events).to.deep.equal([]);
      expect(TDD.rowCheckbox(0)!.checked).to.be.true;
      expect(TDD.rows.get(2).element.getAttribute('aria-selected')).to.equal('true');
      expect(TDD.headerCheckbox()!.indeterminate).to.be.true;
      expect(TDD.grid.getState().selection).to.deep.equal([{ id: 1 }, { id: 3 }]);
      expect(selectedCsv()).to.deep.equal(['1', '3']);
    });

    it('with rowId re-selecting a carried row lists it once', async () => {
      TDD.grid.rowId = (row) => row.id;
      await TDD.grid.selectRow(TDD.records[0]);
      const next = copies();
      await replaceData(next);

      await TDD.grid.selectRow(next[0]);
      await TDD.grid.selectRow(next[4]);
      await TDD.waitForUpdate();

      expect(TDD.grid.selectedRows).to.deep.equal([next[0], next[4]]);
      expect(TDD.grid.getState().selection).to.deep.equal([{ id: 1 }, { id: 5 }]);
      expect(selectedCsv()).to.deep.equal(['1', '5']);
      expect(liveRegion()).to.match(/^2 rows selected/);
    });

    it('with rowId drops the selected rows whose id left', async () => {
      TDD.grid.rowId = (row) => row.id;
      await TDD.grid.selectRow(TDD.records[0]);
      await TDD.grid.selectRow(TDD.records[1]);
      events = [];
      const next = copies().slice(1);

      await replaceData(next);

      expect(TDD.grid.selectedRows).to.deep.equal([next[0]]);
      expect(events).to.deep.equal(['selected:+[] -[1] =[2]']);
    });

    it('without rowId deselects them: the copies are new rows', async () => {
      await TDD.grid.selectRow(TDD.records[0]);
      events = [];

      await replaceData(copies());

      expect(TDD.grid.selectedRows).to.deep.equal([]);
      expect(events).to.deep.equal(['selected:+[] -[1] =[]']);
      expect(TDD.rowCheckbox(0)!.checked).to.be.false;
      expect(TDD.headerCheckbox()!.checked).to.be.false;
      expect(TDD.headerCheckbox()!.indeterminate).to.be.false;
      expect(TDD.grid.getState().selection).to.deep.equal([]);
      expect(selectedCsv()).to.deep.equal([]);
    });

    it('with rowId the Shift range anchor follows its row', async () => {
      TDD.grid.rowId = (row) => row.id;
      const selection = controller();
      await TDD.grid.toggleRowSelection(TDD.records[1]);
      const next = copies();
      await replaceData(next);

      expect(selection.anchor).to.equal(next[1]);
      await selection.rangeToggle(next[3]);
      expect(TDD.grid.selectedRows).to.have.members([next[1], next[2], next[3]]);
    });

    it('without rowId the anchor is cleared with its row', async () => {
      const selection = controller();
      await TDD.grid.toggleRowSelection(TDD.records[1]);

      await replaceData(copies());

      expect(selection.anchor).to.be.null;
    });
  });

  it('with rowId selecting a stale copy of a selected record keeps the record', async () => {
    TDD.grid.rowId = (row) => row.id;
    const stale = { ...TDD.records[0] };
    await TDD.grid.selectRow(TDD.records[0]);
    await TDD.grid.selectRow(TDD.records[1]);
    events = [];

    await TDD.grid.selectRow(stale);

    expect(TDD.grid.selectedRows).to.deep.equal([TDD.records[0], TDD.records[1]]);
    expect(TDD.grid.selectedRows[0]).to.equal(TDD.records[0]);
    expect(events).to.deep.equal([]);
  });

  it('setting selectedRows with a stale copy next to its record keeps the record', async () => {
    TDD.grid.rowId = (row) => row.id;
    const stale = { ...TDD.records[0] };

    TDD.grid.selectedRows = [stale, TDD.records[0]];
    await TDD.waitForUpdate();

    expect(TDD.grid.selectedRows).to.have.length(1);
    expect(TDD.grid.selectedRows[0]).to.equal(TDD.records[0]);
  });

  it('a row model keeps selected records it caches outside data', async () => {
    // Stands in for a server-side row model: collapsing a group drops its
    // rows from `data`, but the model keeps them and re-expands the same
    // objects, so they stay selected until the model discards them.
    const tag = 'selection-window-grid';
    if (!customElements.get(tag)) {
      customElements.define(
        tag,
        class extends ApexGrid<TestData> {
          public cache: TestData[] = [];
          protected override historyRecords(): Iterable<TestData> {
            return [...this.data, ...this.cache];
          }
        }
      );
    }
    const parent = await fixture<HTMLDivElement>(html`<div style="height: 500px"></div>`);
    const grid = document.createElement(tag) as ApexGrid<TestData> & { cache: TestData[] };
    const all = JSON.parse(JSON.stringify(data)) as TestData[];
    grid.cache = all;
    grid.selection = { enabled: true, mode: 'multiple' };
    grid.data = all;
    parent.append(grid);
    await grid.updateComplete;
    await grid.selectRow(all[1]);

    grid.data = all.slice(2);
    await grid.updateComplete;
    expect(grid.selectedRows, 'cached record stays selected').to.deep.equal([all[1]]);

    grid.cache = [];
    grid.data = all.slice(3);
    await grid.updateComplete;
    expect(grid.selectedRows, 'discarded record leaves').to.deep.equal([]);
  });
});

class NoSelectionFixture<T extends TestData> extends GridTestFixture<T> {
  public records!: T[];

  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'number' },
      { key: 'name' },
    ] as ColumnConfiguration<T>[];
  }

  public override async setUp() {
    this.records = JSON.parse(JSON.stringify(data)) as T[];
    this.data = this.records;
    await super.setUp();
  }

  public override setupTemplate() {
    return html`<apex-grid
      .data=${this.data}
      .columns=${this.columnConfig}
    ></apex-grid>`;
  }
}

describe('Row selection — opt-out', () => {
  const offTDD = new NoSelectionFixture(data);
  beforeEach(async () => await offTDD.setUp());
  afterEach(() => offTDD.tearDown());

  it('selection API is no-op when not enabled', async () => {
    const ok = await offTDD.grid.selectRow(offTDD.records[0]);
    expect(ok).to.be.false;
    expect(offTDD.grid.selectedRows).to.deep.equal([]);
  });

  it('no checkbox column is rendered when selection is disabled', () => {
    const cell = offTDD.rows.get(0).element.renderRoot.querySelector('[part="selection-cell"]');
    expect(cell).to.be.null;
  });
});
