import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration } from 'apex-grid';
import { ApexGridEnterprise, type InfiniteGetRowsParams } from '../src/index.js';

// A body of 10,000,000 rows from the infinite row model, far past the height
// the virtualizer can make its host, so core draws the rows `shift` px above
// their place and steps the shift through pages (one page of the shift moves
// on about 98,000px of rows). Many neighbouring pages hold any one scroll
// offset there, so a script's relative scroll of a few thousand px just after
// the view entered a new page must start from the page the view is on: it
// moves the rows by the scroll plus at most two page steps, never from the
// page the share of the range points at, which can be 45 pages away.

interface Row {
  id: number;
}

const TOTAL = 10_000_000;
const columns: ColumnConfiguration<Row>[] = [{ key: 'id', type: 'number' }];

const datasource = {
  getRows({ startRow, endRow }: InfiniteGetRowsParams<Row>) {
    const rows: Row[] = [];
    for (let id = startRow; id < Math.min(endRow, TOTAL); id++) rows.push({ id });
    return Promise.resolve({ rows, rowCount: TOTAL });
  },
};

/** The body element's wait for its layout to settle. */
interface Body {
  settled(): Promise<void>;
}

async function frames(count: number) {
  for (let i = 0; i < count; i++) await nextFrame();
}

async function mount() {
  const parent = document.createElement('div');
  parent.style.height = '600px';
  const grid = await fixture<ApexGridEnterprise<Row>>(
    html`<apex-grid-enterprise
      .columns=${columns}
      .infiniteRowModel=${{ datasource, blockSize: 100 }}
    ></apex-grid-enterprise>`,
    { parentNode: parent }
  );
  // The first block sizes the data to the row count, and the body is then
  // laid out at the height clamp.
  for (let i = 0; i < 120 && grid.scrollHeight < 8_000_000; i++) {
    await grid.updateComplete;
    await frames(1);
  }
  expect(grid.scrollHeight, 'the body at the height clamp').to.be.at.least(8_000_000);
  // The first rows measured: a scroll before that is undone by the layout's
  // correction for them, with record-keyed rows.
  await (grid.shadowRoot!.querySelector('apex-virtualizer') as unknown as Body).settled();
  await frames(2);
  return grid;
}

/** The shift: the body element reports it as its `scrollTop`. */
const shiftOf = (grid: ApexGridEnterprise<Row>) =>
  grid.shadowRoot!.querySelector('apex-virtualizer')!.scrollTop;

/** Where the view's top edge is among all rows, in px of row height. */
function viewOffset(grid: ApexGridEnterprise<Row>): number {
  const root = grid.shadowRoot!;
  const top = root.querySelector('apex-grid-header-row')!.getBoundingClientRect().bottom;
  let first: { index: number; box: DOMRect } | undefined;
  for (const row of root.querySelectorAll<HTMLElement & { index: number }>(
    'apex-virtualizer > apex-grid-row'
  )) {
    const box = row.getBoundingClientRect();
    if (box.height > 0 && box.bottom > top + 0.5 && (!first || box.top < first.box.top)) {
      first = { index: row.index, box };
    }
  }
  return first!.index * first!.box.height + (top - first!.box.top);
}

/** Scrolls the grid as a script or a wheel turn does, and lets the body read it. */
async function scrollTo(grid: ApexGridEnterprise<Row>, top: number) {
  grid.scrollTo({ top, behavior: 'instant' });
  await frames(3);
}

/** Wheel-sized steps of `notch` px until the shift changes. Returns how far it moved. */
async function crossPage(grid: ApexGridEnterprise<Row>, notch: number): Promise<number> {
  const start = shiftOf(grid);
  for (let i = 0; i < 120 && shiftOf(grid) === start; i++) {
    await scrollTo(grid, grid.scrollTop + notch);
  }
  expect(shiftOf(grid), 'a page change').to.not.equal(start);
  return Math.abs(shiftOf(grid) - start);
}

describe('a relative scroll after a page change in a 10,000,000-row infinite body', function () {
  this.timeout(60000);
  before(() => ApexGridEnterprise.register());
  afterEach(() => fixtureCleanup());

  it('moves the rows about as far as the scroll went, either way', async () => {
    const grid = await mount();
    const range = () => grid.scrollHeight - grid.clientHeight;
    const errors: string[] = [];
    for (const fraction of [0.6, 0.85]) {
      // A jump into the back half lands at the end of a page, so the first
      // wheel steps cross into the next one; scroll back up 4000px.
      await scrollTo(grid, Math.round(range() * fraction));
      let step = await crossPage(grid, 1200);
      let before = viewOffset(grid);
      await scrollTo(grid, grid.scrollTop - 4000);
      let moved = viewOffset(grid) - before;
      if (moved > -4000 + 40 || moved < -4000 - 2 * step - 40) {
        errors.push(`${fraction} up: ${Math.round(moved)} (page step ${step})`);
      }

      // Cross down and straight back up, which leaves the view at the end of
      // a page; scroll down 4000px.
      await scrollTo(grid, Math.round(range() * fraction));
      await crossPage(grid, 1200);
      step = await crossPage(grid, -1200);
      before = viewOffset(grid);
      await scrollTo(grid, grid.scrollTop + 4000);
      moved = viewOffset(grid) - before;
      if (moved < 4000 - 40 || moved > 4000 + 2 * step + 40) {
        errors.push(`${fraction} down: ${Math.round(moved)} (page step ${step})`);
      }
    }
    expect(errors, 'scrolls that moved the rows too far').to.eql([]);
  });
});
