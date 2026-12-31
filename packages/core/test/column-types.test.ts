import { expect, html, nextFrame } from '@open-wc/testing';
import type { ApexGrid } from '../src/components/grid.js';
import { buildCSV, defaultExportFormat, resolveExportValue } from '../src/internal/export.js';
import type { ColumnConfiguration, GridEditingConfiguration } from '../src/internal/types.js';
import GridTestFixture from './utils/grid-fixture.js';
import { settle } from './utils/settle.js';
import data, { type TestData } from './utils/test-data.js';

class SelectFixture<T extends TestData> extends GridTestFixture<T> {
  public editing: GridEditingConfiguration = {
    enabled: true,
    mode: 'cell',
    trigger: 'doubleClick',
  };

  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'number' },
      { key: 'name' },
      {
        key: 'importance',
        type: 'select',
        editable: true,
        options: [
          { value: 'low', label: 'Low' },
          { value: 'medium', label: 'Medium' },
          { value: 'high', label: 'High' },
        ],
      },
    ] as ColumnConfiguration<T>[];
  }

  public records!: T[];

  public override async setUp() {
    this.records = JSON.parse(JSON.stringify(data)) as T[];
    this.data = this.records;
    await super.setUp();
  }

  public override setupTemplate() {
    return html`<apex-grid
      .data=${this.data}
      .columns=${this.columnConfig}
      .editing=${this.editing}
    ></apex-grid>`;
  }

  public cellText(rowIndex: number, columnKey: string): string {
    const row = this.rows.get(rowIndex);
    const cell = row.cells.get(columnKey as never).element;
    return (cell.shadowRoot!.textContent ?? '').trim();
  }

  public popover(rowIndex: number, columnKey: string): HTMLElement | null {
    const row = this.rows.get(rowIndex);
    const cell = row.cells.get(columnKey as never).element;
    return cell.shadowRoot!.querySelector<HTMLElement>('[part~="select-popover"]');
  }

  public options(rowIndex: number, columnKey: string): HTMLElement[] {
    const pop = this.popover(rowIndex, columnKey);
    return pop ? Array.from(pop.querySelectorAll<HTMLElement>('[part~="select-option"]')) : [];
  }
}

const TDD = new SelectFixture(data);

describe('Column type: select', () => {
  beforeEach(async () => await TDD.setUp());
  afterEach(() => TDD.tearDown());

  describe('display', () => {
    it('renders the matching option label rather than the raw value', () => {
      // data[0].importance === 'medium' → label 'Medium'
      expect(TDD.cellText(0, 'importance')).to.equal('Medium');
    });

    it('falls back to the raw value when no option matches', async () => {
      // Mutate a row to a value not in the options list and ensure we don't blow up.
      await TDD.updateProperty('data', [
        { ...TDD.records[0], importance: 'unknown' as never },
        ...TDD.records.slice(1),
      ]);
      expect(TDD.cellText(0, 'importance')).to.equal('unknown');
    });

    it('accepts plain string options (no label needed)', async () => {
      await TDD.updateColumns({
        key: 'importance',
        type: 'select',
        editable: true,
        options: ['low', 'medium', 'high'] as never,
      });
      expect(TDD.cellText(0, 'importance')).to.equal('medium');
    });

    it('does not render the listbox popover until edit mode is entered', () => {
      expect(TDD.popover(0, 'importance')).to.be.null;
    });
  });

  describe('editor', () => {
    it('renders a listbox popover with all options on edit-mode entry', async () => {
      await TDD.grid.editCell(0, 'importance');
      await TDD.waitForUpdate();
      const popover = TDD.popover(0, 'importance');
      expect(popover).to.exist;
      expect(popover!.getAttribute('role')).to.equal('listbox');
      const options = TDD.options(0, 'importance');
      expect(options).to.have.length(3);
      expect(options[1].textContent?.trim()).to.equal('Medium');
    });

    it('marks the current value as aria-selected', async () => {
      await TDD.grid.editCell(0, 'importance');
      await TDD.waitForUpdate();
      const options = TDD.options(0, 'importance');
      expect(options[1].getAttribute('aria-selected')).to.equal('true');
      expect(options[0].getAttribute('aria-selected')).to.equal('false');
      expect(options[2].getAttribute('aria-selected')).to.equal('false');
    });

    it('commits the clicked option value', async () => {
      await TDD.grid.editCell(0, 'importance');
      await TDD.waitForUpdate();

      const options = TDD.options(0, 'importance');
      options[2].click(); // 'high'
      await TDD.waitForUpdate();

      expect(TDD.grid.editingCell).to.be.null;
      expect(TDD.records[0].importance).to.equal('high');
      expect(TDD.cellText(0, 'importance')).to.equal('High');
    });

    it('commits the focused option on Enter', async () => {
      await TDD.grid.editCell(0, 'importance');
      await TDD.waitForUpdate();

      const options = TDD.options(0, 'importance');
      // Simulate keyboard nav landing on the third option then pressing Enter.
      options[2].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true })
      );
      await TDD.waitForUpdate();

      expect(TDD.records[0].importance).to.equal('high');
      expect(TDD.grid.editingCell).to.be.null;
    });

    it('cancels on Escape without mutating the value', async () => {
      const before = TDD.records[0].importance;
      await TDD.grid.editCell(0, 'importance');
      await TDD.waitForUpdate();

      const popover = TDD.popover(0, 'importance')!;
      popover.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true })
      );
      await TDD.waitForUpdate();

      expect(TDD.grid.editingCell).to.be.null;
      expect(TDD.records[0].importance).to.equal(before);
    });

    it('emits cellValueChanging + cellValueChanged for select commits', async () => {
      const seen: string[] = [];
      TDD.grid.addEventListener('cellValueChanging', (event) => {
        seen.push(`changing:${event.detail.oldValue}->${event.detail.newValue}`);
      });
      TDD.grid.addEventListener('cellValueChanged', (event) => {
        seen.push(`changed:${event.detail.value}`);
      });

      await TDD.grid.editCell(0, 'importance');
      await TDD.waitForUpdate();
      TDD.options(0, 'importance')[2].click();
      await TDD.waitForUpdate();

      expect(seen).to.deep.equal(['changing:medium->high', 'changed:high']);
    });
  });

  describe('integration with cellTemplate / editorTemplate', () => {
    it('cellTemplate takes precedence over the type renderer for display', async () => {
      await TDD.updateColumns({
        key: 'importance',
        type: 'select',
        editable: true,
        options: [{ value: 'medium', label: 'Medium' }] as never,
        cellTemplate: (ctx) => html`<span data-custom>${ctx.value}-custom</span>`,
      });
      const row = TDD.rows.get(0);
      const cell = row.cells.get('importance' as never).element;
      expect(cell.shadowRoot!.querySelector('[data-custom]')).to.exist;
      expect(TDD.cellText(0, 'importance')).to.equal('medium-custom');
    });

    it('editorTemplate takes precedence over the type editor', async () => {
      await TDD.updateColumns({
        key: 'importance',
        type: 'select',
        editable: true,
        options: [{ value: 'medium', label: 'Medium' }] as never,
        editorTemplate: () => html`<textarea data-apex-editor></textarea>`,
      });

      await TDD.grid.editCell(0, 'importance');
      await TDD.waitForUpdate();

      const row = TDD.rows.get(0);
      const cell = row.cells.get('importance' as never).element;
      expect(cell.shadowRoot!.querySelector('textarea')).to.exist;
      expect(cell.shadowRoot!.querySelector('[part~="select-popover"]')).to.be.null;
    });
  });

  describe('cell-level editing flow', () => {
    it('Tab key while editing exits the editor (cell-level handler)', async () => {
      await TDD.grid.editCell(0, 'importance');
      await TDD.waitForUpdate();

      const popover = TDD.popover(0, 'importance')!;
      popover.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true })
      );
      await TDD.waitForUpdate();

      expect(TDD.grid.editingCell).to.be.null;
    });

    it('focus-out to outside the cell exits the editor', async () => {
      await TDD.grid.editCell(0, 'importance');
      await TDD.waitForUpdate();

      const cell = TDD.rows.get(0).cells.get('importance' as never).element;
      cell.dispatchEvent(
        new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: null })
      );
      await TDD.waitForUpdate();

      expect(TDD.grid.editingCell).to.be.null;
    });

    it('focus-out within the same cell does NOT exit the editor', async () => {
      await TDD.grid.editCell(0, 'importance');
      await TDD.waitForUpdate();

      const cell = TDD.rows.get(0).cells.get('importance' as never).element;
      const option = TDD.options(0, 'importance')[1];
      cell.dispatchEvent(
        new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: option })
      );
      await TDD.waitForUpdate();

      expect(TDD.grid.editingCell).to.not.be.null;
    });
  });
});

// The listbox sits inside the grid's scrollport, which cannot scroll past its
// last row, so it has to open where it can be seen.
interface Ticket {
  id: number;
  priority: string;
}

const TICKETS: Ticket[] = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, priority: 'Low' }));

class TicketFixture extends GridTestFixture<Ticket> {
  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'number' },
      {
        key: 'priority',
        type: 'select',
        editable: true,
        options: ['Low', 'Medium', 'High', 'Critical'],
      },
    ] as ColumnConfiguration<Ticket>[];
  }

  public override async setUp() {
    this.data = TICKETS.map((row) => ({ ...row }));
    await super.setUp();
  }

  public override setupTemplate() {
    return html`<apex-grid
      style="height: 240px"
      .data=${this.data}
      .columns=${this.columnConfig}
      .editing=${{ enabled: true, mode: 'cell', trigger: 'doubleClick' }}
    ></apex-grid>`;
  }

  public cell(index: number) {
    return this.grid.rows
      .find((row) => row.index === index)!
      .cells.find((cell) => cell.column.key === 'priority')!;
  }

  public popover(index: number): HTMLElement {
    return this.cell(index).shadowRoot!.querySelector<HTMLElement>('[part~="select-popover"]')!;
  }

  /** The part of the grid's scrollport no sticky chrome covers. */
  public visible(): { top: number; bottom: number } {
    const box = this.grid.getBoundingClientRect();
    const header = this.headerRow.getBoundingClientRect();
    return { top: header.bottom, bottom: box.top + this.grid.clientTop + this.grid.clientHeight };
  }

  public async scrollToEnd() {
    this.grid.scrollTop = this.grid.scrollHeight;
    await settle(this.grid);
  }

  public async open(index: number) {
    await this.grid.editCell(index, 'priority');
    await this.waitForUpdate();
    return this.popover(index);
  }
}

const tickets = new TicketFixture(TICKETS);

describe('Column type: select listbox placement', () => {
  beforeEach(async () => await tickets.setUp());
  afterEach(() => tickets.tearDown());

  /** Asserts every option of `popover` is inside the visible scrollport. */
  function expectAllVisible(popover: HTMLElement) {
    const { top, bottom } = tickets.visible();
    const options = Array.from(popover.querySelectorAll<HTMLElement>('[part~="select-option"]'));
    expect(options).to.have.length(4);
    const box = popover.getBoundingClientRect();
    expect(box.top, 'listbox top').to.be.at.least(top - 0.5);
    expect(box.bottom, 'listbox bottom').to.be.at.most(bottom + 0.5);
    for (const option of options) {
      const rect = option.getBoundingClientRect();
      const shown = Math.min(rect.bottom, bottom, box.bottom) - Math.max(rect.top, top, box.top);
      expect(shown, option.textContent!.trim()).to.be.greaterThan(0);
    }
  }

  it('opens below a row with room under it', async () => {
    const popover = await tickets.open(0);
    expect(popover.hasAttribute('data-placement')).to.be.false;
    expect(popover.getBoundingClientRect().top).to.be.at.least(
      tickets.cell(0).getBoundingClientRect().bottom
    );
    expectAllVisible(popover);
  });

  it('opens above the last row of a grid scrolled to the end', async () => {
    await tickets.scrollToEnd();
    const last = TICKETS.length - 1;
    const popover = await tickets.open(last);
    expect(popover.getAttribute('data-placement')).to.equal('top');
    expect(popover.getBoundingClientRect().bottom).to.be.at.most(
      tickets.cell(last).getBoundingClientRect().top
    );
    expectAllVisible(popover);
    expect(popover.style.maxBlockSize, 'it fits, so no cap').to.equal('');
  });

  it('the option clicked on the last row commits', async () => {
    await tickets.scrollToEnd();
    const last = TICKETS.length - 1;
    const popover = await tickets.open(last);
    const critical = popover.querySelectorAll<HTMLElement>('[part~="select-option"]')[3];
    const rect = critical.getBoundingClientRect();
    const hit = tickets
      .cell(last)
      .shadowRoot!.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    expect(hit, 'the option is on top').to.equal(critical);
    critical.click();
    await tickets.waitForUpdate();
    expect(tickets.grid.data[last].priority).to.equal('Critical');
  });

  it('caps its height to the room it has, scrolling its options', async () => {
    tickets.grid.style.height = '150px';
    await settle(tickets.grid);
    const popover = await tickets.open(0);
    const { top, bottom } = tickets.visible();
    const box = popover.getBoundingClientRect();
    expect(popover.style.maxBlockSize).to.not.equal('');
    expect(box.top).to.be.at.least(top - 0.5);
    expect(box.bottom).to.be.at.most(bottom + 0.5);
    expect(popover.scrollHeight, 'its options scroll').to.be.greaterThan(popover.clientHeight);
  });

  it('is never capped below one option in a cramped grid', async () => {
    tickets.grid.style.height = `${tickets.headerRow.getBoundingClientRect().height + 10}px`;
    await settle(tickets.grid);
    const popover = await tickets.open(0);
    const option = popover.querySelector<HTMLElement>('[part~="select-option"]')!;
    expect(Number.parseFloat(popover.style.maxBlockSize)).to.equal(option.offsetHeight);
  });

  it('a cramped listbox with no options caps to nothing', async () => {
    tickets.grid.style.height = `${tickets.headerRow.getBoundingClientRect().height + 10}px`;
    await tickets.updateColumns({ key: 'priority', type: 'select', editable: true, options: [] });
    const popover = await tickets.open(0);
    expect(popover.style.maxBlockSize).to.equal('0px');
  });

  it('moves above once the grid scrolls its row to the bottom', async () => {
    // Row 10 at the top of the view, then scrolled down to its bottom edge.
    const cellTop = () => tickets.cell(10).getBoundingClientRect().top;
    tickets.grid.scrollTop = cellTop() - tickets.visible().top;
    await settle(tickets.grid);
    const popover = await tickets.open(10);
    expect(popover.hasAttribute('data-placement')).to.be.false;
    // A re-render of the editing cell keeps it tracked.
    tickets.cell(10).requestUpdate();
    await tickets.waitForUpdate();
    const cell = tickets.cell(10);
    tickets.grid.scrollTop -= tickets.visible().bottom - cell.getBoundingClientRect().bottom;
    await nextFrame();
    await nextFrame();
    expect(tickets.popover(10), 'the same listbox').to.equal(popover);
    expect(popover.getAttribute('data-placement')).to.equal('top');
    expectAllVisible(popover);
  });

  it('stops following scrolls once the editor closes', async () => {
    const popover = await tickets.open(1);
    tickets.grid.cancelEdit();
    await tickets.waitForUpdate();
    expect(popover.isConnected).to.be.false;
    const placement = popover.getAttribute('data-placement');
    tickets.grid.scrollTop += 60;
    window.dispatchEvent(new Event('resize'));
    await nextFrame();
    await nextFrame();
    expect(popover.getAttribute('data-placement')).to.equal(placement);
  });
});

class RatingFixture<T extends TestData> extends GridTestFixture<T> {
  public editing: GridEditingConfiguration = {
    enabled: true,
    mode: 'cell',
    trigger: 'doubleClick',
  };

  public records!: T[];

  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'rating', editable: true, max: 5 },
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
      .editing=${this.editing}
    ></apex-grid>`;
  }

  public ratingHost(rowIndex: number): HTMLElement | null {
    const row = this.rows.get(rowIndex);
    const cell = row.cells.get('id' as never).element;
    return cell.shadowRoot!.querySelector<HTMLElement>('[part~="rating"]');
  }

  public ratingEditor(rowIndex: number): HTMLElement | null {
    const row = this.rows.get(rowIndex);
    const cell = row.cells.get('id' as never).element;
    return cell.shadowRoot!.querySelector<HTMLElement>('[part="rating-editor"]');
  }

  public stars(rowIndex: number): HTMLElement[] {
    const host = this.ratingHost(rowIndex) ?? this.ratingEditor(rowIndex);
    return host ? Array.from(host.querySelectorAll<HTMLElement>('[part~="rating-star"]')) : [];
  }
}

const RTDD = new RatingFixture(data);

describe('Column type: rating', () => {
  beforeEach(async () => await RTDD.setUp());
  afterEach(() => RTDD.tearDown());

  describe('display', () => {
    it('renders `max` stars with `value` filled', () => {
      // data[2].id === 3 → 3 filled, 2 empty
      const stars = RTDD.stars(2);
      expect(stars).to.have.length(5);
      expect(stars.filter((s) => s.getAttribute('part')?.includes('filled'))).to.have.length(3);
    });

    it('clamps values outside [0, max]', async () => {
      await RTDD.updateProperty('data', [
        { ...RTDD.records[0], id: 99 as never },
        { ...RTDD.records[1], id: -3 as never },
        ...RTDD.records.slice(2),
      ]);
      const overflow = RTDD.stars(0).filter((s) => s.getAttribute('part')?.includes('filled'));
      const underflow = RTDD.stars(1).filter((s) => s.getAttribute('part')?.includes('filled'));
      expect(overflow).to.have.length(5);
      expect(underflow).to.have.length(0);
    });

    it('honors a custom `max`', async () => {
      await RTDD.updateColumns({ key: 'id', type: 'rating', editable: true, max: 10 });
      expect(RTDD.stars(0)).to.have.length(10);
    });

    it('falls back to max=5 when max is missing or invalid', async () => {
      await RTDD.updateColumns({ key: 'id', type: 'rating', editable: true });
      expect(RTDD.stars(0)).to.have.length(5);
    });
  });

  describe('editor', () => {
    it('renders an interactive radiogroup of star buttons on edit-mode entry', async () => {
      await RTDD.grid.editCell(0, 'id');
      await RTDD.waitForUpdate();

      const editor = RTDD.ratingEditor(0);
      expect(editor).to.exist;
      expect(editor!.getAttribute('role')).to.equal('radiogroup');
      const buttons = RTDD.stars(0);
      expect(buttons.every((b) => b.tagName === 'BUTTON')).to.be.true;
    });

    it('commits the clicked star value', async () => {
      await RTDD.grid.editCell(2, 'id');
      await RTDD.waitForUpdate();

      const stars = RTDD.stars(2);
      stars[3].click(); // 4th star → value 4
      await RTDD.waitForUpdate();

      expect(RTDD.grid.editingCell).to.be.null;
      expect(RTDD.records[2].id).to.equal(4);
    });

    it('clicking the currently-rated star clears the rating to 0', async () => {
      // data[2].id === 3 → clicking the third star clears to 0.
      await RTDD.grid.editCell(2, 'id');
      await RTDD.waitForUpdate();

      const stars = RTDD.stars(2);
      stars[2].click(); // rank 3 === current → clear
      await RTDD.waitForUpdate();

      expect(RTDD.records[2].id).to.equal(0);
    });

    it('cancels on Escape without mutating the value', async () => {
      const before = RTDD.records[2].id;
      await RTDD.grid.editCell(2, 'id');
      await RTDD.waitForUpdate();

      const editor = RTDD.ratingEditor(2)!;
      editor.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true })
      );
      await RTDD.waitForUpdate();

      expect(RTDD.grid.editingCell).to.be.null;
      expect(RTDD.records[2].id).to.equal(before);
    });

    it('emits cellValueChanging + cellValueChanged for rating commits', async () => {
      const seen: string[] = [];
      RTDD.grid.addEventListener('cellValueChanging', (event) => {
        seen.push(`changing:${event.detail.oldValue}->${event.detail.newValue}`);
      });
      RTDD.grid.addEventListener('cellValueChanged', (event) => {
        seen.push(`changed:${event.detail.value}`);
      });

      await RTDD.grid.editCell(2, 'id'); // current = 3
      await RTDD.waitForUpdate();
      RTDD.stars(2)[0].click(); // → 1
      await RTDD.waitForUpdate();

      expect(seen).to.deep.equal(['changing:3->1', 'changed:1']);
    });
  });
});

interface DateData extends TestData {
  joinedAt: string;
}

const dateData: DateData[] = data.map((row, idx) => ({
  ...row,
  joinedAt: `2025-0${idx + 1}-15`, // 2025-01-15 .. 2025-08-15
}));

class DateFixture<T extends DateData> extends GridTestFixture<T> {
  public editing: GridEditingConfiguration = {
    enabled: true,
    mode: 'cell',
    trigger: 'doubleClick',
  };

  public records!: T[];

  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'number' },
      { key: 'joinedAt', type: 'date', editable: true, format: 'short' },
    ] as ColumnConfiguration<T>[];
  }

  public override async setUp() {
    this.records = JSON.parse(JSON.stringify(dateData)) as T[];
    this.data = this.records;
    await super.setUp();
  }

  public override setupTemplate() {
    return html`<apex-grid
      .data=${this.data}
      .columns=${this.columnConfig}
      .editing=${this.editing}
    ></apex-grid>`;
  }

  public cellText(rowIndex: number): string {
    const row = this.rows.get(rowIndex);
    const cell = row.cells.get('joinedAt' as never).element;
    return (cell.shadowRoot!.textContent ?? '').trim();
  }

  public dateInput(rowIndex: number): HTMLInputElement | null {
    const row = this.rows.get(rowIndex);
    const cell = row.cells.get('joinedAt' as never).element;
    return cell.shadowRoot!.querySelector<HTMLInputElement>('input[type="date"][data-apex-editor]');
  }
}

const DTDD = new DateFixture(dateData);

describe('Column type: date', () => {
  beforeEach(async () => await DTDD.setUp());
  afterEach(() => DTDD.tearDown());

  describe('display', () => {
    it('formats stored ISO YYYY-MM-DD strings via Intl.DateTimeFormat', () => {
      // Don't assert exact locale text (runner-dependent); just ensure we
      // produced something non-empty that doesn't look like raw ISO.
      const text = DTDD.cellText(0);
      expect(text).to.not.equal('2025-01-15');
      expect(text.length).to.be.greaterThan(0);
    });

    it('renders empty for null / invalid values without throwing', async () => {
      await DTDD.updateProperty('data', [
        { ...DTDD.records[0], joinedAt: null as never },
        { ...DTDD.records[1], joinedAt: 'not a date' as never },
        ...DTDD.records.slice(2),
      ]);
      expect(DTDD.cellText(0)).to.equal('');
      expect(DTDD.cellText(1)).to.equal('');
    });

    it('changes format presets at runtime', async () => {
      const short = DTDD.cellText(0);
      await DTDD.updateColumns({ key: 'joinedAt', type: 'date', editable: true, format: 'long' });
      const long = DTDD.cellText(0);
      // 'long' is verbose-er than 'short'; assert they differ.
      expect(long).to.not.equal(short);
      expect(long.length).to.be.greaterThan(short.length);
    });
  });

  describe('editor', () => {
    it('renders a native <input type="date"> preset to the current value', async () => {
      await DTDD.grid.editCell(0, 'joinedAt');
      await DTDD.waitForUpdate();
      const input = DTDD.dateInput(0)!;
      expect(input).to.exist;
      expect(input.value).to.equal('2025-01-15');
    });

    it('commits the chosen date in the same string shape as the source', async () => {
      await DTDD.grid.editCell(0, 'joinedAt');
      await DTDD.waitForUpdate();

      const input = DTDD.dateInput(0)!;
      input.value = '2025-12-25';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await DTDD.waitForUpdate();

      expect(DTDD.grid.editingCell).to.be.null;
      expect(DTDD.records[0].joinedAt).to.equal('2025-12-25');
    });

    it('cancels on Escape without mutating the value', async () => {
      const before = DTDD.records[0].joinedAt;
      await DTDD.grid.editCell(0, 'joinedAt');
      await DTDD.waitForUpdate();

      const input = DTDD.dateInput(0)!;
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true })
      );
      await DTDD.waitForUpdate();

      expect(DTDD.grid.editingCell).to.be.null;
      expect(DTDD.records[0].joinedAt).to.equal(before);
    });

    it('emits cellValueChanging + cellValueChanged for date commits', async () => {
      const seen: string[] = [];
      DTDD.grid.addEventListener('cellValueChanging', (event) => {
        seen.push(`changing:${event.detail.oldValue}->${event.detail.newValue}`);
      });
      DTDD.grid.addEventListener('cellValueChanged', (event) => {
        seen.push(`changed:${event.detail.value}`);
      });

      await DTDD.grid.editCell(0, 'joinedAt');
      await DTDD.waitForUpdate();
      const input = DTDD.dateInput(0)!;
      input.value = '2026-06-01';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await DTDD.waitForUpdate();

      expect(seen).to.deep.equal(['changing:2025-01-15->2026-06-01', 'changed:2026-06-01']);
    });

    it('commits null when the input is cleared', async () => {
      await DTDD.grid.editCell(0, 'joinedAt');
      await DTDD.waitForUpdate();

      const input = DTDD.dateInput(0)!;
      input.value = '';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await DTDD.waitForUpdate();

      expect(DTDD.records[0].joinedAt).to.equal(null);
    });
  });
});

class BooleanFixture<T extends TestData> extends GridTestFixture<T> {
  public editing: GridEditingConfiguration = {
    enabled: true,
    mode: 'cell',
    trigger: 'doubleClick',
  };

  public records!: T[];
  public editable = false;

  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'number' },
      { key: 'active', type: 'boolean', editable: this.editable },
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
      .editing=${this.editing}
    ></apex-grid>`;
  }

  public mark(rowIndex: number): HTMLInputElement | null {
    const row = this.rows.get(rowIndex);
    const cell = row.cells.get('active' as never).element;
    return cell.shadowRoot!.querySelector<HTMLInputElement>('input[part~="boolean-mark"]');
  }
}

const BTDD = new BooleanFixture(data);

describe('Column type: boolean (read-only)', () => {
  before(() => {
    BTDD.editable = false;
  });
  beforeEach(async () => await BTDD.setUp());
  afterEach(() => BTDD.tearDown());

  it('renders a checked checkbox for true values', () => {
    // data[2].active === true
    const mark = BTDD.mark(2)!;
    expect(mark).to.exist;
    expect(mark.type).to.equal('checkbox');
    expect(mark.checked).to.be.true;
    expect(mark.getAttribute('part')).to.contain('checked');
    expect(mark.getAttribute('aria-label')).to.equal('true');
  });

  it('renders an unchecked checkbox for false values', () => {
    // data[0].active === false
    const mark = BTDD.mark(0)!;
    expect(mark).to.exist;
    expect(mark.checked).to.be.false;
    expect(mark.getAttribute('part')).to.not.contain('checked');
    expect(mark.getAttribute('aria-label')).to.equal('false');
  });

  it('marks the checkbox as non-interactive (tabindex=-1, aria-readonly)', () => {
    const mark = BTDD.mark(0)!;
    expect(mark.getAttribute('tabindex')).to.equal('-1');
    expect(mark.getAttribute('aria-readonly')).to.equal('true');
  });
});

describe('Column type: boolean (editable)', () => {
  before(() => {
    BTDD.editable = true;
  });
  beforeEach(async () => await BTDD.setUp());
  afterEach(() => BTDD.tearDown());
  after(() => {
    BTDD.editable = false;
  });

  it('marks the checkbox as interactive (tabindex=0, aria-readonly=false)', () => {
    const mark = BTDD.mark(0)!;
    expect(mark.getAttribute('tabindex')).to.equal('0');
    expect(mark.getAttribute('aria-readonly')).to.equal('false');
  });

  it('toggles the underlying value when the checkbox is clicked', async () => {
    // data[0].active === false → click → true
    const mark = BTDD.mark(0)!;
    mark.click();
    await BTDD.waitForUpdate();
    expect(BTDD.records[0].active).to.equal(true);
  });

  it('does not enter edit mode when toggling (no editor reflow)', async () => {
    const mark = BTDD.mark(0)!;
    mark.click();
    await BTDD.waitForUpdate();
    expect(BTDD.grid.editingCell).to.be.null;
  });

  it('emits cellValueChanging + cellValueChanged on toggle', async () => {
    const seen: string[] = [];
    BTDD.grid.addEventListener('cellValueChanging', (event) => {
      seen.push(`changing:${event.detail.oldValue}->${event.detail.newValue}`);
    });
    BTDD.grid.addEventListener('cellValueChanged', (event) => {
      seen.push(`changed:${event.detail.value}`);
    });

    BTDD.mark(0)!.click();
    await BTDD.waitForUpdate();

    expect(seen).to.deep.equal(['changing:false->true', 'changed:true']);
  });
});

interface ImageData extends TestData {
  avatar: string;
}

const imageData: ImageData[] = data.map((row, idx) => ({
  ...row,
  avatar: `https://example.test/avatar-${idx + 1}.png`,
}));

class ImageFixture<T extends ImageData> extends GridTestFixture<T> {
  public records!: T[];

  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'number' },
      { key: 'avatar', type: 'image', shape: 'circle', alt: 'User avatar' },
    ] as ColumnConfiguration<T>[];
  }

  public override async setUp() {
    this.records = JSON.parse(JSON.stringify(imageData)) as T[];
    this.data = this.records;
    await super.setUp();
  }

  public img(rowIndex: number): HTMLImageElement | null {
    const row = this.rows.get(rowIndex);
    const cell = row.cells.get('avatar' as never).element;
    return cell.shadowRoot!.querySelector<HTMLImageElement>('img[part~="image"]');
  }
}

const ITDD = new ImageFixture(imageData);

describe('Column type: image', () => {
  beforeEach(async () => await ITDD.setUp());
  afterEach(() => ITDD.tearDown());

  it('renders an <img> with the value as src', () => {
    const img = ITDD.img(0)!;
    expect(img).to.exist;
    expect(img.getAttribute('src')).to.equal('https://example.test/avatar-1.png');
  });

  it('applies the circle shape via the part attribute', () => {
    const img = ITDD.img(0)!;
    expect(img.getAttribute('part')).to.contain('circle');
  });

  it('falls back to square shape (no circle part) when shape is unset', async () => {
    await ITDD.updateColumns({ key: 'avatar', type: 'image', shape: undefined as never });
    const img = ITDD.img(0)!;
    expect(img.getAttribute('part')).to.contain('image');
    expect(img.getAttribute('part')).to.not.contain('circle');
  });

  it('renders nothing for null / empty values', async () => {
    await ITDD.updateProperty('data', [
      { ...ITDD.records[0], avatar: '' as never },
      { ...ITDD.records[1], avatar: null as never },
      ...ITDD.records.slice(2),
    ]);
    expect(ITDD.img(0)).to.be.null;
    expect(ITDD.img(1)).to.be.null;
  });

  it('uses the configured `alt` text', () => {
    expect(ITDD.img(0)!.alt).to.equal('User avatar');
  });
});

// ── Export and formatting (audit batch B12) ────────────────────────────────

type ExportRow = {
  id: number;
  when: unknown;
  ok: unknown;
  price: unknown;
  pct: unknown;
  spark: unknown;
  status: string;
  tier: string;
};

class ExportFixture extends GridTestFixture<ExportRow> {
  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'number' },
      { key: 'when', type: 'date' },
      { key: 'ok', type: 'boolean' },
      { key: 'price', type: 'currency', currency: 'EUR', locale: 'de-DE' },
      { key: 'pct', type: 'progress' },
      { key: 'spark', type: 'sparkline' },
      { key: 'status', type: 'status' },
      {
        key: 'tier',
        type: 'badge',
        badgeVariant: (value: unknown) => (value === 'gold' ? 'warning' : 'neutral'),
      },
    ] as ColumnConfiguration<ExportRow>[];
  }

  public cellRoot(rowIndex: number, key: keyof ExportRow): ShadowRoot {
    return this.rows.get(rowIndex).cells.get(key as never).element.shadowRoot!;
  }

  public cellText(rowIndex: number, key: keyof ExportRow): string {
    return (this.cellRoot(rowIndex, key).textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  public csvRows(options: Parameters<ApexGrid<ExportRow>['exportToCSV']>[0] = {}): string[][] {
    return this.grid
      .exportToCSV({ filename: '', bom: false, delimiter: '\t', ...options })
      .split('\r\n')
      .slice(1)
      .map((line) => line.split('\t'));
  }
}

const exportRows = (): ExportRow[] =>
  [0, 1, 2, 3, 4].map((id) => ({
    id,
    when: '2024-01-15',
    ok: id === 0 ? 'false' : id === 1 ? 1 : id === 2,
    price: id === 0 ? '12.5' : 1234.5,
    pct: id === 0 ? 150 : 70,
    spark: [
      [0, 5, 10],
      [1000, 999.6],
      [10, 20],
      [200, 195],
      [200, 205],
    ][id],
    status: id === 0 ? 'Cancelled' : 'Trialing',
    tier: id === 0 ? 'gold' : 'silver',
  }));

/** Counts constructions of an Intl formatter class while `run` executes. */
async function countConstructions(
  name: 'DateTimeFormat' | 'NumberFormat',
  run: () => unknown
): Promise<number> {
  const original = Intl[name];
  let count = 0;
  (Intl as unknown as Record<string, unknown>)[name] = new Proxy(original, {
    construct(target, args) {
      count++;
      return Reflect.construct(target, args);
    },
    apply(target, self, args) {
      count++;
      return Reflect.apply(target, self, args);
    },
  });
  try {
    await run();
  } finally {
    (Intl as unknown as Record<string, unknown>)[name] = original;
  }
  return count;
}

describe('Column types: export and formatting', () => {
  let fx: ExportFixture;
  beforeEach(async () => {
    fx = new ExportFixture(exportRows());
    await fx.setUp();
  });
  afterEach(() => fx.tearDown());

  describe('date export', () => {
    it('exports a YYYY-MM-DD string as the local date, not UTC midnight', () => {
      const value = defaultExportFormat({ key: 'when', type: 'date' }, '2024-01-15');
      expect(value).to.be.instanceOf(Date);
      expect((value as Date).getTime()).to.equal(new Date(2024, 0, 15).getTime());
    });

    it('writes the same calendar day to CSV that the cell shows', () => {
      expect(fx.csvRows()[0][1]).to.equal(fx.cellText(0, 'when'));
    });

    it('exports an invalid Date as an empty cell instead of throwing', async () => {
      await fx.updateProperty('data', [{ ...exportRows()[0], when: new Date(Number.NaN) }]);
      expect(fx.cellText(0, 'when')).to.equal('');
      expect(fx.csvRows()[0][1]).to.equal('');
      expect(defaultExportFormat({ key: 'when', type: 'date' }, new Date(Number.NaN))).to.equal('');
    });

    it('drops an invalid Date returned by a user formatter', () => {
      const formatter = () => new Date(Number.NaN);
      const row = exportRows()[0];
      expect(resolveExportValue({ key: 'when', type: 'date' }, row, { formatter })).to.equal('');
      expect(fx.csvRows({ formatter })[0][1]).to.equal('');
    });

    it('keeps an unparseable date string as text', () => {
      expect(defaultExportFormat({ key: 'when', type: 'date' }, 'TBD')).to.equal('TBD');
    });
  });

  describe('boolean and numeric export', () => {
    it('exports true only for a value the checkbox shows checked', () => {
      const ok = fx.csvRows().map((cells) => cells[2]);
      expect(ok).to.deep.equal(['false', 'false', 'true', 'false', 'false']);
    });

    it('exports currency and progress as numbers like number and rating', () => {
      for (const type of ['number', 'rating', 'currency', 'progress'] as const) {
        expect(defaultExportFormat({ key: 'price', type }, '12.5')).to.equal(12.5);
        expect(defaultExportFormat({ key: 'price', type }, 'n/a')).to.equal('');
      }
    });
  });

  describe('selected rows export', () => {
    it('writes selected rows in view order, not selection order', async () => {
      fx.grid.selection = { enabled: true, mode: 'multiple' };
      await fx.sort({ key: 'id', direction: 'descending' });
      await fx.grid.selectRow(fx.grid.data[1]);
      await fx.grid.selectRow(fx.grid.data[3]);
      const ids = fx.csvRows({ source: 'selected' }).map((cells) => cells[0]);
      expect(ids).to.deep.equal(['3', '1']);
    });

    it('still writes selected rows the filter hides', async () => {
      fx.grid.selection = { enabled: true, mode: 'multiple' };
      await fx.grid.selectRow(fx.grid.data[4]);
      await fx.grid.selectRow(fx.grid.data[0]);
      await fx.filter({ key: 'id', condition: 'greaterThan', searchTerm: 2 } as never);
      const ids = fx.csvRows({ source: 'selected' }).map((cells) => cells[0]);
      expect(ids).to.deep.equal(['4', '0']);
    });
  });

  describe('Intl formatter caching', () => {
    it('builds no date formatter per row when exporting 100k rows', async function () {
      this.timeout(30000);
      const rows = Array.from({ length: 100_000 }, (_, id) => ({
        id,
        when: new Date(2024, 0, (id % 28) + 1),
      }));
      const grid = {
        columns: [{ key: 'when', type: 'date' }],
        dataView: rows,
      } as unknown as ApexGrid<ExportRow>;
      let csv = '';
      const count = await countConstructions('DateTimeFormat', () => {
        csv = buildCSV(grid, { bom: false });
      });
      expect(csv.split('\r\n')).to.have.length(100_001);
      expect(count).to.be.lessThan(3);
    });

    it('builds no date or currency formatter when cells re-render', async () => {
      const rerender = async () => {
        await fx.updateProperty('data', exportRows());
      };
      expect(await countConstructions('DateTimeFormat', rerender)).to.equal(0);
      expect(await countConstructions('NumberFormat', rerender)).to.equal(0);
    });

    it('falls back to a default format for a malformed locale or style', async () => {
      await fx.updateColumns({ key: 'when', type: 'date', format: 'long' });
      await fx.updateColumns([
        { key: 'price', type: 'currency', locale: 'en_US', currency: 'JPY' },
        { key: 'when', type: 'date', format: 'bogus' as never },
      ]);
      const yen = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'JPY' });
      const medium = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
      expect(fx.cellText(1, 'price')).to.equal(yen.format(1234.5).replace(/\s+/g, ' '));
      expect(fx.cellText(0, 'when')).to.equal(medium.format(new Date(2024, 0, 15)));
    });

    it('keeps a valid locale when only the currency code is malformed', async () => {
      await fx.updateColumns({ key: 'price', type: 'currency', locale: 'de-DE', currency: 'EURO' });
      const usd = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD' });
      expect(fx.cellText(1, 'price')).to.equal(usd.format(1234.5).replace(/\s+/g, ' '));
    });
  });

  describe('presentation renderers', () => {
    it('formats currency with the column locale and currency', () => {
      const expected = new Intl.NumberFormat('de-DE', {
        style: 'currency',
        currency: 'EUR',
      }).format(1234.5);
      expect(fx.cellText(1, 'price')).to.equal(expected.replace(/\s+/g, ' '));
    });

    it('clamps progress to 100 and picks the tier from the percentage', () => {
      const fill = fx.cellRoot(0, 'pct').querySelector<HTMLElement>('[part~="progress-fill"]')!;
      expect(fill.style.width).to.equal('100%');
      expect(fill.getAttribute('part')).to.contain('progress-fill--good');
      expect(fx.cellText(0, 'pct')).to.equal('100');
      const watch = fx.cellRoot(1, 'pct').querySelector('[part~="progress-fill"]')!;
      expect(watch.getAttribute('part')).to.contain('progress-fill--watch');
    });

    it('omits the sparkline delta when the series starts at zero', () => {
      const root = fx.cellRoot(0, 'spark');
      expect(root.querySelector('[part~="sparkline--up"]')).to.exist;
      expect(root.querySelector('[part~="spark-delta"]')).to.be.null;
    });

    it('prints a rounded-away decline as 0%, never -0%', () => {
      expect(fx.cellText(1, 'spark')).to.equal('0%');
      expect(fx.cellText(2, 'spark')).to.equal('+100%');
    });

    it('rounds an exact half away from zero in both directions', () => {
      expect(fx.cellText(3, 'spark')).to.equal('-3%');
      expect(fx.cellText(4, 'spark')).to.equal('+3%');
    });

    it('infers the status variant and calls the badge variant callback', () => {
      expect(fx.cellRoot(0, 'status').querySelector('[part~="status--churn"]')).to.exist;
      expect(fx.cellRoot(1, 'status').querySelector('[part~="status--trial"]')).to.exist;
      expect(fx.cellRoot(0, 'tier').querySelector('[part~="pill--warning"]')).to.exist;
      expect(fx.cellRoot(1, 'tier').querySelector('[part~="pill--neutral"]')).to.exist;
    });
  });
});

// ── Progress columns: label, tiers and fill tokens (5.3.0) ─────────────────

describe('Column types: progress options', () => {
  let fx: ExportFixture;
  beforeEach(async () => {
    fx = new ExportFixture(exportRows());
    await fx.setUp();
  });
  afterEach(() => fx.tearDown());

  const fill = (row: number) =>
    fx.cellRoot(row, 'pct').querySelector<HTMLElement>('[part~="progress-fill"]')!;
  const label = (row: number) =>
    fx.cellRoot(row, 'pct').querySelector('[part~="progress-label"]')!.textContent!.trim();
  const background = (el: Element) => getComputedStyle(el).backgroundImage;
  const backgroundColor = (el: Element) => getComputedStyle(el).backgroundColor;

  /** The computed form of a background written as 5.2.0 wrote it. */
  function computed(value: string): string {
    const probe = document.createElement('div');
    probe.style.background = value;
    document.body.append(probe);
    const out = getComputedStyle(probe).backgroundImage;
    probe.remove();
    return out;
  }

  it('default: the 5.2.0 tiers, label and gradients', async () => {
    // Row 0 is 150 of 100 (100%), row 1 is 70 (watch).
    expect(fill(0).getAttribute('part')).to.equal('progress-fill progress-fill--good');
    expect(fill(1).getAttribute('part')).to.equal('progress-fill progress-fill--watch');
    expect([label(0), label(1)]).to.eql(['100', '70']);
    expect(background(fill(0))).to.equal(
      computed('linear-gradient(90deg, #10b981 0%, #34d399 100%)')
    );
    expect(background(fill(1))).to.equal(
      computed('linear-gradient(90deg, #f59e0b 0%, #fbbf24 100%)')
    );
    await fx.updateProperty(
      'data',
      exportRows().map((row) => ({ ...row, pct: 10 }))
    );
    expect(fill(0).getAttribute('part')).to.equal('progress-fill progress-fill--risk');
    expect(background(fill(0))).to.equal(
      computed('linear-gradient(90deg, #ef4444 0%, #f87171 100%)')
    );
  });

  it('label formats the text from the value, record and percent', async () => {
    const calls: unknown[][] = [];
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      max: 200,
      progress: {
        label: (value, row, percent) => {
          calls.push([value, (row as ExportRow).id, percent]);
          return `${value} pts`;
        },
      },
    } as ColumnConfiguration<ExportRow>);
    expect([label(0), label(1)]).to.eql(['150 pts', '70 pts']);
    expect(calls).to.deep.include([150, 0, 75]);
    expect(calls).to.deep.include([70, 1, 35]);
    // The tiers still read the percent: 75 is watch, 35 is risk.
    expect(fill(0).getAttribute('part')).to.contain('progress-fill--watch');
    expect(fill(1).getAttribute('part')).to.contain('progress-fill--risk');
  });

  it('an empty label falls back to the rounded percent', async () => {
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      max: 300,
      progress: { label: () => '' },
    } as ColumnConfiguration<ExportRow>);
    expect([label(0), label(1)]).to.eql(['50', '23']);
  });

  it('tiers: false paints every bar with the untiered fill, the brand by default', async () => {
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      progress: { tiers: false },
    } as ColumnConfiguration<ExportRow>);
    for (const row of [0, 1]) {
      expect(fill(row).getAttribute('part')).to.equal('progress-fill');
      expect(backgroundColor(fill(row))).to.equal('rgb(13, 111, 211)');
      expect(background(fill(row))).to.equal('none');
    }
    fx.grid.style.setProperty('--ag-progress-fill', 'rgb(47, 93, 58)');
    expect(backgroundColor(fill(1))).to.equal('rgb(47, 93, 58)');
    fx.grid.style.removeProperty('--ag-progress-fill');
    fx.grid.style.setProperty('--ag-brand', 'rgb(1, 2, 3)');
    expect(backgroundColor(fill(1)), 'follows the brand').to.equal('rgb(1, 2, 3)');
  });

  it('tiers: true keeps the default tiers', async () => {
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      progress: { tiers: true },
    } as ColumnConfiguration<ExportRow>);
    expect(fill(1).getAttribute('part')).to.contain('progress-fill--watch');
  });

  it('tiers thresholds move the bands; a bound left out keeps its default', async () => {
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      progress: { tiers: { good: 60 } },
    } as ColumnConfiguration<ExportRow>);
    expect(fill(1).getAttribute('part')).to.contain('progress-fill--good');
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      progress: { tiers: { watch: 75 } },
    } as ColumnConfiguration<ExportRow>);
    expect(fill(0).getAttribute('part')).to.contain('progress-fill--good');
    expect(fill(1).getAttribute('part')).to.contain('progress-fill--risk');
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      progress: { tiers: { good: Number.NaN, watch: 'x' as never } },
    } as ColumnConfiguration<ExportRow>);
    expect(fill(1).getAttribute('part'), 'invalid bounds keep the defaults').to.contain(
      'progress-fill--watch'
    );
  });

  it('a tiers function picks the tier per row; null or an unknown name is untiered', async () => {
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      progress: {
        tiers: (_value, row, percent) =>
          (row as ExportRow).id === 2
            ? null
            : (row as ExportRow).id === 3
              ? ('bogus' as never)
              : percent >= 100
                ? 'risk'
                : 'good',
      },
    } as ColumnConfiguration<ExportRow>);
    expect(fill(0).getAttribute('part')).to.equal('progress-fill progress-fill--risk');
    expect(fill(1).getAttribute('part')).to.equal('progress-fill progress-fill--good');
    expect(fill(2).getAttribute('part')).to.equal('progress-fill');
    expect(fill(3).getAttribute('part')).to.equal('progress-fill');
  });

  it('label is skipped for an empty cell, which keeps the 5.2.0 bar and "0"', async () => {
    const calls: unknown[][] = [];
    const tierCalls: unknown[] = [];
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      progress: {
        label: (value, _row, percent) => {
          calls.push([value, percent]);
          return `L${value}`;
        },
        tiers: (value) => {
          tierCalls.push(value);
          return 'good';
        },
      },
    } as ColumnConfiguration<ExportRow>);
    const pcts = [null, '', 0, '42'];
    await fx.updateProperty(
      'data',
      exportRows().map((row, i) => ({ ...row, pct: (i < pcts.length ? pcts[i] : 50) as never }))
    );
    // null and '' draw an empty bar labelled "0", as before, without the formatter.
    expect([label(0), label(1)]).to.eql(['0', '0']);
    expect(fill(0).style.width).to.equal('0%');
    // 0 and a numeric string are values: the formatter gets the raw value.
    expect([label(2), label(3)]).to.eql(['L0', 'L42']);
    expect(calls).to.deep.include([0, 0]);
    expect(calls).to.deep.include(['42', 42]);
    expect(calls.some(([value]) => value === null || value === '')).to.be.false;
    // The tiers function still sees every drawn bar, empty ones included.
    expect(tierCalls).to.include(null);
  });

  it('a max that is not positive falls back to 100 for the percent', async () => {
    const percents: number[] = [];
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      max: 0,
      progress: {
        label: (_value, _row, percent) => {
          percents.push(percent);
          return `${percent}%`;
        },
      },
    } as ColumnConfiguration<ExportRow>);
    // Row 0 is 150 (clamped to 100), row 1 is 70.
    expect([label(0), label(1)]).to.eql(['100%', '70%']);
    expect(percents.every((p) => p >= 0 && p <= 100)).to.be.true;
  });

  it('the label follows --ag-progress-label-fs and --ag-progress-label-min-w', async () => {
    const labelEl = (row: number) =>
      fx.cellRoot(row, 'pct').querySelector<HTMLElement>('[part~="progress-label"]')!;
    const track = (row: number) =>
      fx.cellRoot(row, 'pct').querySelector<HTMLElement>('[part~="progress-track"]')!;
    // The 5.2.0 size and least width by default.
    expect(getComputedStyle(labelEl(0)).fontSize).to.equal('11px');
    expect(getComputedStyle(labelEl(0)).minWidth).to.equal('18px');

    fx.grid.style.setProperty('--ag-progress-label-fs', '13px');
    fx.grid.style.setProperty('--ag-progress-label-min-w', '6ch');
    await fx.updateColumns({
      key: 'pct',
      type: 'progress',
      max: 200,
      // Labels of different lengths.
      progress: { label: (value) => (Number(value) > 100 ? '11.5m' : '9k') },
    } as ColumnConfiguration<ExportRow>);
    expect(getComputedStyle(labelEl(0)).fontSize).to.equal('13px');
    // A least width wider than either label: every track is the same length.
    expect(labelEl(0).getBoundingClientRect().width).to.equal(
      labelEl(1).getBoundingClientRect().width
    );
    expect(track(0).getBoundingClientRect().width).to.equal(track(1).getBoundingClientRect().width);
  });

  it('the tier fills follow --ag-progress-good, -watch and -risk, colour or gradient', async () => {
    fx.grid.style.setProperty('--ag-progress-good', 'rgb(10, 20, 30)');
    fx.grid.style.setProperty('--ag-progress-watch', 'linear-gradient(90deg, red, blue)');
    expect(backgroundColor(fill(0))).to.equal('rgb(10, 20, 30)');
    expect(background(fill(1))).to.equal(computed('linear-gradient(90deg, red, blue)'));
  });
});
