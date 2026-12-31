import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { setViewport } from '@web/test-runner-commands';
import { ApexGrid } from '../src/components/grid.js';
import type { ColumnConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';

// The select listbox flips and caps against the viewport. On a quirks-mode page (the test runner's
// page has no doctype) the root element reports its own box, which is the whole page when the page
// scrolls and can be a few pixels in Firefox: the listbox must read the viewport from <body> there.
// A grid cannot render in a quirks-mode iframe (its constructed stylesheets belong to this
// document), so these run on the runner's own page.

interface Ticket {
  id: number;
  priority: string;
}

const columns: ColumnConfiguration<Ticket>[] = [
  { key: 'id', type: 'number' },
  {
    key: 'priority',
    type: 'select',
    editable: true,
    options: ['Low', 'Medium', 'High', 'Critical'],
  },
];

const data: Ticket[] = Array.from({ length: 80 }, (_, i) => ({ id: i + 1, priority: 'Low' }));

async function mount(height: string, after = '0px') {
  ApexGrid.register();
  const parentNode = document.createElement('div');
  parentNode.style.paddingBlockEnd = after;
  const grid = await fixture<ApexGrid<Ticket>>(
    html`<apex-grid
      style=${`height: ${height}`}
      .data=${data.map((row) => ({ ...row }))}
      .columns=${columns}
      .editing=${{ enabled: true, mode: 'cell', trigger: 'doubleClick' }}
    ></apex-grid>`,
    { parentNode }
  );
  await settle(grid);
  return grid;
}

function cell(grid: ApexGrid<Ticket>, index: number) {
  return grid.rows
    .find((row) => row.index === index)!
    .cells.find((c) => c.column.key === 'priority')!;
}

async function open(grid: ApexGrid<Ticket>, index: number): Promise<HTMLElement> {
  await grid.editCell(index, 'priority');
  await grid.updateComplete;
  await nextFrame();
  return cell(grid, index).shadowRoot!.querySelector<HTMLElement>('[part~="select-popover"]')!;
}

describe('Select listbox on a quirks-mode page', () => {
  before(() => {
    // The point of this file; a doctype on the runner page would make it test standards mode.
    expect(document.compatMode, 'the runner page is in quirks mode').to.equal('BackCompat');
  });

  afterEach(async () => {
    fixtureCleanup();
    window.scrollTo(0, 0);
    await setViewport({ width: 800, height: 600 });
  });

  it('flips above a row near the bottom of the viewport on a page that scrolls', async () => {
    await setViewport({ width: 800, height: 600 });
    const grid = await mount('1400px', '600px');
    expect(document.documentElement.clientHeight, 'the root reports the page').to.be.greaterThan(
      innerHeight
    );
    // The last row that ends at least 10px above the bottom of the viewport.
    const index = grid.rows
      .filter((row) => row.getBoundingClientRect().bottom < innerHeight - 10)
      .reduce((a, b) => (a.index > b.index ? a : b)).index;
    const popover = await open(grid, index);
    expect(popover.getAttribute('data-placement')).to.equal('top');
    const box = popover.getBoundingClientRect();
    expect(box.bottom).to.be.at.most(cell(grid, index).getBoundingClientRect().top + 0.5);
    expect(box.top).to.be.at.least(0);
  });

  it('opens below the first row when the root reports less than the viewport', async () => {
    const grid = await mount('400px');
    // Firefox in quirks mode, with the page's content out of flow (a fixed app shell).
    Object.defineProperty(document.documentElement, 'clientHeight', {
      configurable: true,
      get: () => 8,
    });
    try {
      const popover = await open(grid, 0);
      expect(popover.hasAttribute('data-placement')).to.equal(false);
      expect(popover.style.maxBlockSize, 'room for all of it').to.equal('');
      expect(popover.getBoundingClientRect().top).to.be.at.least(
        cell(grid, 0).getBoundingClientRect().bottom - 0.5
      );
    } finally {
      delete (document.documentElement as unknown as Record<string, unknown>).clientHeight;
    }
  });
});
