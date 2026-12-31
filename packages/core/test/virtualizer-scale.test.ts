import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { sendKeys } from '@web/test-runner-commands';
import { ApexGrid } from '../src/components/grid.js';
import type ApexGridRow from '../src/components/row.js';
import type ApexVirtualizer from '../src/components/virtualizer.js';
import { MAX_BODY_HEIGHT } from '../src/components/virtualizer-scale.js';
import { deepActiveElement } from '../src/controllers/navigation.js';
import type { GridExpansionConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';

// The upstream virtualizer clamps its host to 8,200,000px. A body taller than
// that keeps the host at the clamp and draws its rows `shift` px above their
// place (src/components/virtualizer-scale.ts), so every row stays reachable.
// The body element reports that shift as its `scrollTop`.

interface Row {
  id: number;
}

/** 250,000 rows at the default row height make a 9,000,000px body. */
const TALL = 250_000;

const records = (count: number): Row[] => Array.from({ length: count }, (_, id) => ({ id }));

async function mount(
  data: Row[],
  expansion?: GridExpansionConfiguration<Row>
): Promise<ApexGrid<Row>> {
  ApexGrid.register();
  const host = document.createElement('div');
  host.style.height = '600px';
  const grid = await fixture<ApexGrid<Row>>(
    html`<apex-grid .data=${data} .columns=${[{ key: 'id' }]} .expansion=${expansion}></apex-grid>`,
    { parentNode: host }
  );
  await settle(grid);
  return grid;
}

function bodyOf(grid: ApexGrid<Row>): ApexVirtualizer {
  return grid.renderRoot.querySelector('apex-virtualizer') as ApexVirtualizer;
}

/** The body rows at least partly in view below the header, top to bottom. */
function shown(grid: ApexGrid<Row>): ApexGridRow<Row>[] {
  const top = grid.renderRoot.querySelector('apex-grid-header-row')!.getBoundingClientRect().bottom;
  const bottom = grid.getBoundingClientRect().bottom;
  return Array.from(bodyOf(grid).querySelectorAll<ApexGridRow<Row>>(':scope > apex-grid-row'))
    .filter((row) => {
      const box = row.getBoundingClientRect();
      return box.height > 0 && box.bottom > top + 1 && box.top < bottom - 1;
    })
    .sort((a, b) => a.index - b.index);
}

/** Where the view's top edge is among all rows, in px of row height. */
function viewOffset(grid: ApexGrid<Row>): number {
  const top = grid.renderRoot.querySelector('apex-grid-header-row')!.getBoundingClientRect().bottom;
  const first = shown(grid)[0];
  const box = first.getBoundingClientRect();
  return first.index * box.height + (top - box.top);
}

async function frames(count: number) {
  for (let i = 0; i < count; i++) await nextFrame();
}

/** Scrolls the grid to `top` and waits for the rows to follow. */
async function scrollTo(grid: ApexGrid<Row>, top: number) {
  grid.scrollTop = top;
  await frames(3);
}

/** The row holding focus, or undefined. */
function focusedRow(): ApexGridRow<Row> | undefined {
  let node: Node | null = deepActiveElement();
  while (node && (node as Element).localName !== 'apex-grid-row') {
    node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null);
  }
  return (node as ApexGridRow<Row> | null) ?? undefined;
}

describe('a body taller than the virtualizer height clamp', () => {
  afterEach(() => fixtureCleanup());

  it('keeps a body that fits at its own height with nothing moved', async () => {
    const grid = await mount(records(100_000));
    const body = bodyOf(grid);
    const height = shown(grid)[0].getBoundingClientRect().height;
    expect(Number.parseFloat(body.style.minHeight)).to.equal(100_000 * height);
    expect(body.scrollTop).to.equal(0);

    await scrollTo(grid, grid.scrollHeight);
    expect(shown(grid).at(-1)!.index).to.equal(99_999);
    expect(body.scrollTop).to.equal(0);
  });

  it('scrolls to the last row', async () => {
    const grid = await mount(records(TALL));
    expect(Number.parseFloat(bodyOf(grid).style.minHeight)).to.equal(MAX_BODY_HEIGHT);

    await scrollTo(grid, grid.scrollHeight);
    await settle(grid);
    const last = shown(grid).at(-1)!;
    expect(last.index).to.equal(TALL - 1);
    expect(last.getBoundingClientRect().bottom).to.be.closeTo(
      grid.getBoundingClientRect().bottom,
      2
    );
  });

  it('reads a scrollbar position as the same fraction of the rows, and its ends exactly', async () => {
    const grid = await mount(records(TALL));
    const total = TALL * shown(grid)[0].getBoundingClientRect().height;
    const range = grid.scrollHeight - grid.clientHeight;

    let previous = -1;
    for (let step = 1; step < 40; step++) {
      await scrollTo(grid, (range * step) / 40);
      const offset = viewOffset(grid);
      expect(offset / total, `at ${step}/40`).to.be.closeTo(step / 40, 0.01);
      expect(offset, `at ${step}/40`).to.be.greaterThan(previous);
      previous = offset;
    }

    await scrollTo(grid, 0);
    expect(shown(grid)[0].index).to.equal(0);
    expect(bodyOf(grid).scrollTop).to.equal(0);
  });

  it('moves the rows one for one across a page change', async () => {
    const grid = await mount(records(TALL));
    const body = bodyOf(grid);
    await scrollTo(grid, (grid.scrollHeight - grid.clientHeight) * 0.4);
    const start = body.scrollTop;

    let offset = viewOffset(grid);
    const errors: number[] = [];
    for (let i = 0; i < 60 && body.scrollTop === start; i++) {
      await scrollTo(grid, grid.scrollTop + 2500);
      const next = viewOffset(grid);
      if (Math.abs(next - offset - 2500) > 1) errors.push(next - offset);
      offset = next;
    }
    expect(body.scrollTop, 'shift after the page change').to.be.greaterThan(start);
    expect(errors, 'steps that moved the rows by other than 2500px').to.eql([]);

    // And back up across it, in steps the rendered rows above still cover
    // (upstream corrects a longer step up the same way with or without a
    // shift).
    for (let i = 0; i < 5; i++) {
      await scrollTo(grid, grid.scrollTop - 900);
      const next = viewOffset(grid);
      if (Math.abs(offset - next - 900) > 1) errors.push(next - offset);
      offset = next;
    }
    expect(body.scrollTop, 'shift back on the page it started on').to.equal(start);
    expect(errors).to.eql([]);
  });

  it('focuses the last row on Ctrl+End and the first again on Ctrl+Home', async () => {
    const grid = await mount(records(TALL));
    shown(grid)[0].cells[0].click();
    await settle(grid);

    await sendKeys({ press: 'Control+End' });
    for (let i = 0; i < 60 && focusedRow()?.index !== TALL - 1; i++) await nextFrame();
    expect(focusedRow()?.index, 'focused row').to.equal(TALL - 1);
    expect(deepActiveElement()?.localName).to.equal('apex-grid-cell');

    await sendKeys({ press: 'Control+Home' });
    for (let i = 0; i < 60 && focusedRow()?.index !== 0; i++) await nextFrame();
    expect(focusedRow()?.index, 'focused row').to.equal(0);
    expect(bodyOf(grid).scrollTop).to.equal(0);
  });

  it('pages down with the keyboard through a page change', async () => {
    const grid = await mount(records(TALL));
    const body = bodyOf(grid);
    // The first page (no shift) covers about the first 100,000px. Approach
    // its end in small scrolls, which keep it.
    await scrollTo(grid, 85_000);
    while (grid.scrollTop < 96_000) await scrollTo(grid, grid.scrollTop + 2500);
    expect(body.scrollTop, 'shift before').to.equal(0);
    shown(grid)[2].cells[0].click();
    await settle(grid);

    let previous = focusedRow()!.index;
    for (let i = 0; i < 12; i++) {
      await sendKeys({ press: 'PageDown' });
      await frames(3);
      const row = focusedRow()!;
      expect(row.index, `press ${i}`).to.be.greaterThan(previous);
      expect(shown(grid), `press ${i}`).to.include(row);
      previous = row.index;
    }
    expect(body.scrollTop, 'shift after').to.be.greaterThan(0);
  });

  it('drops the shift one for one when scrolling up into the first page', async () => {
    const grid = await mount(records(TALL));
    const body = bodyOf(grid);
    // A jump just past the first page lands on the second.
    await scrollTo(grid, 100_500);
    expect(body.scrollTop, 'shift on the second page').to.be.greaterThan(0);

    let offset = viewOffset(grid);
    const errors: number[] = [];
    for (let i = 0; i < 30 && body.scrollTop > 0; i++) {
      await scrollTo(grid, grid.scrollTop - 900);
      const next = viewOffset(grid);
      if (Math.abs(offset - next - 900) > 1) errors.push(next - offset);
      offset = next;
    }
    expect(body.scrollTop, 'shift on the first page').to.equal(0);
    expect(errors, 'steps that moved the rows by other than 900px').to.eql([]);
  });

  it('keeps the view when the rows shrink back under the clamp', async () => {
    const data = records(TALL);
    const grid = await mount(data);
    await scrollTo(grid, (grid.scrollHeight - grid.clientHeight) / 2);
    const first = shown(grid)[0].index;
    expect(bodyOf(grid).scrollTop).to.be.greaterThan(0);

    grid.data = data.slice(0, 200_000);
    await settle(grid);
    await frames(3);
    const height = shown(grid)[0].getBoundingClientRect().height;
    expect(bodyOf(grid).scrollTop).to.equal(0);
    expect(Number.parseFloat(bodyOf(grid).style.minHeight)).to.equal(200_000 * height);
    expect(shown(grid)[0].index).to.be.closeTo(first, 1);
  });

  it('settles on the real heights of the last rows', async () => {
    const data = records(TALL);
    const grid = await mount(data, {
      enabled: true,
      detailTemplate: ({ data }) => html`<div style="height: 200px">detail ${data.id}</div>`,
    });
    grid.expandedRows = data.slice(-30);
    await settle(grid);

    // Estimated at the average row height, the expanded rows at the end are
    // taller once measured: the layout corrects the scroll as it reaches them.
    for (let i = 0; i < 4; i++) {
      await scrollTo(grid, grid.scrollHeight);
      await settle(grid);
    }
    const last = shown(grid).at(-1)!;
    expect(last.index).to.equal(TALL - 1);
    expect(last.getBoundingClientRect().bottom).to.be.closeTo(
      grid.getBoundingClientRect().bottom,
      2
    );
    expect(last.getBoundingClientRect().height).to.be.greaterThan(200);
  });
});
