import { expect, html, nextFrame } from '@open-wc/testing';
import type ApexFilterRow from '../src/components/filter-row.js';
import type { ColumnConfiguration } from '../src/internal/types.js';
import GridTestFixture from './utils/grid-fixture.js';
import { settle } from './utils/settle.js';

// Where the select editor's listbox and the filter panel go while the grid
// or the page moves: a capped listbox keeps how far its options are scrolled
// when it is placed again, a listbox in a scaled grid measures the room it
// has in drawn px, and the filter panel stays clear of a page scrollbar.

interface Ticket {
  id: number;
  priority: string;
}

const OPTIONS = ['Low', 'Medium', 'High', 'Critical', 'Blocker', 'Trivial', 'Minor', 'Major'];
const TICKETS: Ticket[] = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, priority: 'Low' }));

class TicketFixture extends GridTestFixture<Ticket> {
  public options = OPTIONS;

  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'number', filter: true },
      { key: 'priority', type: 'select', editable: true, options: this.options, filter: true },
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

  public async open(index: number) {
    await this.grid.editCell(index, 'priority');
    await this.waitForUpdate();
    return this.popover(index);
  }
}

const tickets = new TicketFixture(TICKETS);

async function frames(count = 2) {
  for (let i = 0; i < count; i++) await nextFrame();
}

describe('a capped select listbox placed again', () => {
  beforeEach(async () => await tickets.setUp());
  afterEach(() => tickets.tearDown());

  /** Opens row 1's listbox, capped to the room under it, scrolled to its last option. */
  async function openScrolledToEnd() {
    const popover = await tickets.open(1);
    expect(popover.style.maxBlockSize, 'capped').to.not.equal('');
    popover.scrollTop = popover.scrollHeight;
    const end = popover.scrollTop;
    expect(end, 'its options scroll').to.be.greaterThan(0);
    return popover;
  }

  const atEnd = (popover: HTMLElement) => popover.scrollHeight - popover.clientHeight;

  it('keeps its options scrolled when the grid scrolls', async () => {
    const popover = await openScrolledToEnd();
    tickets.grid.scrollTop += 1;
    await frames();
    expect(popover.scrollTop, 'still at its last option').to.be.at.least(atEnd(popover) - 1);
  });

  it('keeps its options scrolled when the page scrolls or the window resizes', async () => {
    const spacer = document.createElement('div');
    spacer.style.height = '3000px';
    document.body.append(spacer);
    try {
      const popover = await openScrolledToEnd();
      window.scrollBy(0, 1);
      await frames();
      expect(popover.scrollTop, 'after a page scroll').to.be.at.least(atEnd(popover) - 1);
      window.dispatchEvent(new Event('resize'));
      await frames();
      expect(popover.scrollTop, 'after a resize').to.be.at.least(atEnd(popover) - 1);
    } finally {
      window.scrollTo(0, 0);
      spacer.remove();
    }
  });

  it('writes nothing when a placement changes nothing', async () => {
    const popover = await openScrolledToEnd();
    const writes: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) writes.push(record.attributeName ?? '');
    });
    observer.observe(popover, { attributes: true });
    window.dispatchEvent(new Event('resize'));
    await frames();
    observer.disconnect();
    expect(writes).to.eql([]);
  });

  it('lifts the cap once there is room for every option', async () => {
    const popover = await openScrolledToEnd();
    tickets.grid.style.height = '600px';
    window.dispatchEvent(new Event('resize'));
    await frames();
    expect(popover.style.maxBlockSize).to.equal('');
  });
});

describe('a select listbox in a grid drawn scaled', () => {
  beforeEach(async () => {
    tickets.options = OPTIONS.slice(0, 4);
    await tickets.setUp();
  });
  afterEach(() => {
    tickets.tearDown();
    tickets.options = OPTIONS;
  });

  it('opens above the last row, inside the drawn scrollport', async () => {
    const wrapper = tickets.grid.parentElement!;
    Object.assign(wrapper.style, { transform: 'scale(0.6)', transformOrigin: '0 0' });
    tickets.grid.scrollTop = tickets.grid.scrollHeight;
    await settle(tickets.grid);
    const last = TICKETS.length - 1;
    const popover = await tickets.open(last);
    await frames();
    expect(popover.getAttribute('data-placement')).to.equal('top');
    const box = popover.getBoundingClientRect();
    const grid = tickets.grid.getBoundingClientRect();
    const header = tickets.headerRow.getBoundingClientRect();
    expect(box.top, 'below the header').to.be.at.least(header.bottom - 0.5);
    expect(box.bottom, 'above the grid bottom').to.be.at.most(grid.bottom + 0.5);
  });
});

describe('the filter panel next to a page scrollbar', () => {
  beforeEach(async () => await tickets.setUp());
  afterEach(() => tickets.tearDown());

  it('clamps to the viewport less the scrollbar', async () => {
    // A classic 15px scrollbar: the viewport's client box (the root's, or the
    // body's on a quirks-mode page such as this runner's) is that much
    // narrower than the window. A headless test browser draws none.
    const root = document.compatMode === 'BackCompat' ? document.body : document.documentElement;
    const width = window.innerWidth - 15;
    Object.defineProperty(root, 'clientWidth', { configurable: true, get: () => width });
    try {
      Object.assign(tickets.grid.style, {
        position: 'fixed',
        top: '0',
        left: `${width - 300}px`,
        width: '300px',
      });
      await tickets.waitForUpdate();
      tickets.filterRow.open('priority');
      await tickets.waitForUpdate();
      const panel = tickets.filterRow.element as ApexFilterRow<Ticket>;
      const right = panel.getBoundingClientRect().right;
      expect(right, 'clear of the scrollbar').to.be.at.most(width - 8 + 0.5);
    } finally {
      delete (root as unknown as Record<string, unknown>).clientWidth;
    }
  });
});
