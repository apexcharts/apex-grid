import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { sendKeys } from '@web/test-runner-commands';
import type ApexGridCell from '../src/components/cell.js';
import { ApexGrid } from '../src/components/grid.js';
import type ApexGridRow from '../src/components/row.js';
import type ApexVirtualizer from '../src/components/virtualizer.js';
import { MAX_BODY_HEIGHT } from '../src/components/virtualizer-scale.js';
import { deepActiveElement } from '../src/controllers/navigation.js';
import type { StateController } from '../src/controllers/state.js';
import type { ColumnConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';

// Scrolls in a body taller than the virtualizer's height clamp, where the rows
// sit `shift` px above their place (src/components/virtualizer-scale.ts):
// every scroll the grid makes itself must go through the scale, a long scroll
// the current page holds stays one pixel for one pixel, and the scale's own
// scrolls land at once under CSS `scroll-behavior: smooth`.

interface Rec {
  id: number;
  k: number;
  label: string;
}

/** 300,000 rows at the default 36px row height make a 10,800,000px body. */
const N = 300_000;

const COLUMNS: ColumnConfiguration<Rec>[] = [
  { key: 'id', type: 'number' },
  { key: 'k', type: 'number', editable: true, sort: true },
  { key: 'label', editable: true },
];

const records = (count: number): Rec[] =>
  Array.from({ length: count }, (_, id) => ({ id, k: id * 10, label: `L${id}` }));

async function mount(
  data: Rec[],
  { height = 480, style = '' }: { height?: number; style?: string } = {}
): Promise<ApexGrid<Rec>> {
  ApexGrid.register();
  const host = document.createElement('div');
  host.style.height = `${height}px`;
  const grid = await fixture<ApexGrid<Rec>>(
    html`<apex-grid
      style=${style}
      .data=${data}
      .columns=${COLUMNS}
      .editing=${{ enabled: true, mode: 'cell' }}
    ></apex-grid>`,
    { parentNode: host }
  );
  await settle(grid);
  return grid;
}

function bodyOf(grid: ApexGrid<Rec>): ApexVirtualizer {
  return grid.renderRoot.querySelector('apex-virtualizer') as ApexVirtualizer;
}

function stateOf(grid: ApexGrid<Rec>): StateController<Rec> {
  return (grid as unknown as { stateController: StateController<Rec> }).stateController;
}

function headerBottom(grid: ApexGrid<Rec>): number {
  return grid.renderRoot.querySelector('apex-grid-header-row')!.getBoundingClientRect().bottom;
}

/** The body rows at least partly in view below the header, top to bottom. */
function shown(grid: ApexGrid<Rec>): ApexGridRow<Rec>[] {
  const top = headerBottom(grid);
  const bottom = grid.getBoundingClientRect().bottom;
  return Array.from(bodyOf(grid).querySelectorAll<ApexGridRow<Rec>>(':scope > apex-grid-row'))
    .filter((row) => {
      const box = row.getBoundingClientRect();
      return box.height > 0 && box.bottom > top + 1 && box.top < bottom - 1;
    })
    .sort((a, b) => a.index - b.index);
}

/** Where the view's top edge is among all rows, in px of row height. */
function viewOffset(grid: ApexGrid<Rec>): number {
  const first = shown(grid)[0];
  const box = first.getBoundingClientRect();
  return first.index * box.height + (headerBottom(grid) - box.top);
}

async function frames(count: number) {
  for (let i = 0; i < count; i++) await nextFrame();
}

/** Scrolls the grid by `delta` at once, as a script or a wheel turn does. */
async function scrollBy(grid: ApexGrid<Rec>, delta: number) {
  grid.scrollTo({ top: grid.scrollTop + delta, behavior: 'instant' });
  await frames(3);
}

/** Reveals row `index` through the body's own reveal, centred. */
async function reveal(grid: ApexGrid<Rec>, index: number) {
  const body = bodyOf(grid);
  body.element(index)?.scrollIntoView({ block: 'center' });
  await body.revealed();
  await settle(grid);
}

function renderedCell(grid: ApexGrid<Rec>, row: number, key: keyof Rec) {
  return grid.rows.find((r) => r.index === row)?.cells.find((cell) => cell.column.key === key) as
    | ApexGridCell<Rec>
    | undefined;
}

/** Scrolls in small steps until the shift changes: the view then sits just inside a new page. */
async function enterNextPage(grid: ApexGrid<Rec>, step = 2000) {
  const body = bodyOf(grid);
  const start = body.scrollTop;
  for (let i = 0; i < 80 && body.scrollTop === start; i++) await scrollBy(grid, step);
  expect(body.scrollTop, 'a page change').to.not.equal(start);
}

describe('scrolls the grid makes in a scaled body', function () {
  this.timeout(20000);
  afterEach(() => fixtureCleanup());

  /**
   * Edits the sort key of the record at view row `from` so it sorts to view
   * row `to` (before the record leaves `from`), then Tabs out of the editor.
   */
  async function editAndTab(grid: ApexGrid<Rec>, from: number, to: number) {
    await grid.sort({ key: 'k', direction: 'ascending' });
    await settle(grid);
    await reveal(grid, from);
    const record = grid.pageItems[from];
    await grid.editCell(from, 'k');
    await settle(grid);
    const input = renderedCell(grid, from, 'k')!.shadowRoot!.querySelector('input')!;
    input.focus({ preventScroll: true });
    input.value = String(to * 10 - 5);
    input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
    await sendKeys({ press: 'Tab' });

    const target = () => grid.pageItems.indexOf(record);
    const landed = () => {
      const cell = deepActiveElement() as ApexGridCell<Rec> | null;
      return cell?.localName === 'apex-grid-cell' && cell.column.key === 'label' ? cell : undefined;
    };
    for (let i = 0; i < 150 && landed()?.row.index !== target(); i++) await nextFrame();
    return { record, target: target(), cell: landed() };
  }

  for (const [from, to] of [
    [150_000, 150_120],
    [150_120, 150_000],
    [60_000, 180_000],
    [180_000, 60_000],
  ]) {
    it(`Tab lands on the next cell of a record a commit sorts from row ${from} to ${to}`, async () => {
      const grid = await mount(records(N));
      expect(Number.parseFloat(bodyOf(grid).style.minHeight), 'scaled').to.equal(MAX_BODY_HEIGHT);
      const { record, target, cell } = await editAndTab(grid, from, to);
      expect(record.k).to.equal(to * 10 - 5);
      expect(Math.abs(target - to), 'the record moved').to.be.at.most(1);
      expect(stateOf(grid).active).to.deep.equal({ row: target, column: 'label' });
      expect(cell?.row.index, 'focus on the target cell').to.equal(target);
      expect(shown(grid), 'the target row in view').to.include(cell!.row);
    });
  }

  it('reveals a row 120 rows on across a page change exactly', async () => {
    const grid = await mount(records(N), { height: 600 });
    const body = bodyOf(grid);
    await reveal(grid, 150_000);
    const shift = body.scrollTop;
    await reveal(grid, 150_120);
    expect(body.scrollTop, 'a page change on the way').to.not.equal(shift);
    const row = shown(grid).find((r) => r.index === 150_120)!;
    const box = row.getBoundingClientRect();
    const view = grid.getBoundingClientRect();
    const centre = view.top + grid.clientTop + grid.clientHeight / 2;
    expect((box.top + box.bottom) / 2, 'the row centred').to.be.closeTo(centre, 1);
  });
});

describe('a scroll by the user or a script in a scaled body', function () {
  this.timeout(20000);
  afterEach(() => fixtureCleanup());

  // A scroll longer than the jump threshold (twice the view plus the rows
  // rendered past each end) leaves no rendered row in view, and the layout
  // places the rows it renders there from their estimated size, a row either
  // way with or without the scale. A misread long scroll moves them a page
  // step (about 680 rows here) instead.
  const ROW = 37;

  it('keeps a scroll longer than the jump threshold one for one while the page holds it', async () => {
    const grid = await mount(records(N), { height: 600 });
    const body = bodyOf(grid);
    const long = 2 * grid.clientHeight + 2000 + 500;
    await reveal(grid, 120_000);
    const errors: number[] = [];
    // Just inside each of a few pages, a long scroll down and back up again
    // stays on the page and moves the rows by the scroll.
    for (let page = 0; page < 4; page++) {
      await enterNextPage(grid);
      const shift = body.scrollTop;
      const before = viewOffset(grid);
      await scrollBy(grid, long);
      const down = viewOffset(grid);
      await scrollBy(grid, -long);
      const up = viewOffset(grid);
      expect(body.scrollTop, `page ${page} kept`).to.equal(shift);
      if (Math.abs(down - before - long) > ROW) errors.push(down - before);
      if (Math.abs(up - before) > ROW) errors.push(up - down);
    }
    expect(errors, 'long scrolls that moved the rows by other than the scroll').to.eql([]);
  });

  it('moves the rows the way a long scroll went when it leaves the page', async () => {
    const grid = await mount(records(N), { height: 600 });
    const body = bodyOf(grid);
    const long = 2 * grid.clientHeight + 2000 + 500;
    await reveal(grid, 90_000);
    for (let page = 0; page < 3; page++) {
      // Just inside a page, a long scroll up leaves it for the page before.
      await enterNextPage(grid);
      let shift = body.scrollTop;
      let before = viewOffset(grid);
      await scrollBy(grid, -long);
      expect(body.scrollTop, `page ${page}: onto the page before`).to.be.lessThan(shift);
      expect(viewOffset(grid) - before, `page ${page}: rows moved up`).to.be.at.most(-long + ROW);

      // Close to the end of the page before, a long scroll down leaves it
      // for the next one.
      await enterNextPage(grid);
      for (let i = 0; i < 3; i++) await scrollBy(grid, -900);
      shift = body.scrollTop;
      before = viewOffset(grid);
      await scrollBy(grid, long);
      expect(body.scrollTop, `page ${page}: into the next page`).to.be.greaterThan(shift);
      expect(viewOffset(grid) - before, `page ${page}: rows moved down`).to.be.at.least(long - ROW);
    }
  });

  // On a body this tall several neighbouring pages hold one scroll offset,
  // each showing other rows (about 8,600 rows apart here), so a jump must not
  // land by where it came from: a restored scrollTop or a thumb dragged to
  // the same spot from above and from below shows the same rows.
  it('lands a jump on the same rows from above and from below', async () => {
    const grid = await mount(records(1_000_000), { height: 600 });
    const range = () => grid.scrollHeight - grid.clientHeight;
    const jumpTo = async (top: number) => {
      grid.scrollTo({ top, behavior: 'instant' });
      await frames(3);
      await settle(grid);
    };
    const firstAt = async (fraction: number, from: number) => {
      await jumpTo(Math.round(range() * from));
      await jumpTo(Math.round(range() * fraction));
      return shown(grid)[0].index;
    };
    for (const fraction of [0.5, 0.8]) {
      const fromAbove = await firstAt(fraction, 0);
      const fromBelow = await firstAt(fraction, 1);
      const fromNear = await firstAt(fraction, fraction + 0.05);
      expect(Math.abs(fromAbove - fromBelow), `${fraction}: above vs below`).to.be.at.most(2);
      expect(Math.abs(fromAbove - fromNear), `${fraction}: above vs just below`).to.be.at.most(2);
      expect(fromAbove / 1_000_000, `${fraction}: in proportion`).to.be.closeTo(fraction, 0.01);
    }
  });
});

describe("the scale's own scrolls under CSS scroll-behavior: smooth", function () {
  this.timeout(20000);
  afterEach(() => fixtureCleanup());

  it('moves the rows one for one across a page change', async () => {
    const grid = await mount(records(N), { height: 600, style: 'scroll-behavior: smooth' });
    const body = bodyOf(grid);
    await reveal(grid, 100_000);
    const start = body.scrollTop;
    let offset = viewOffset(grid);
    const errors: number[] = [];
    // Steps the rendered rows still cover, which move them by exactly the step.
    for (let i = 0; i < 80 && body.scrollTop === start; i++) {
      await scrollBy(grid, 2000);
      await frames(10);
      const next = viewOffset(grid);
      if (Math.abs(next - offset - 2000) > 1) errors.push(next - offset);
      offset = next;
    }
    expect(body.scrollTop, 'shift after the page change').to.not.equal(start);
    // Let any animation the page change started run out.
    await frames(30);
    if (Math.abs(viewOffset(grid) - offset) > 1) errors.push(viewOffset(grid) - offset);
    expect(errors, 'steps that moved the rows by other than 2000px').to.eql([]);
  });

  it('focuses the last row on Ctrl+End and the first again on Ctrl+Home', async () => {
    const grid = await mount(records(N), { style: 'scroll-behavior: smooth' });
    shown(grid)[0].cells[0].click();
    await settle(grid);
    const focusedRow = () =>
      (deepActiveElement() as ApexGridCell<Rec> | null)?.localName === 'apex-grid-cell'
        ? (deepActiveElement() as ApexGridCell<Rec>).row.index
        : undefined;

    await sendKeys({ press: 'Control+End' });
    for (let i = 0; i < 120 && focusedRow() !== N - 1; i++) await nextFrame();
    expect(focusedRow(), 'focused row').to.equal(N - 1);
    expect(shown(grid).at(-1)!.index).to.equal(N - 1);

    await sendKeys({ press: 'Control+Home' });
    for (let i = 0; i < 120 && focusedRow() !== 0; i++) await nextFrame();
    expect(focusedRow(), 'focused row').to.equal(0);
    expect(bodyOf(grid).scrollTop).to.equal(0);
  });
});
