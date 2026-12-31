import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { resetMouse, sendMouse } from '@web/test-runner-commands';
import type ApexFilterRow from '../src/components/filter-row.js';
import { ApexGrid } from '../src/components/grid.js';
import type ApexGridHeader from '../src/components/header.js';
import ApexGridHeaderRow from '../src/components/header-row.js';
import type { StateController } from '../src/controllers/state.js';
import { setInTopLayer, supportsPopover } from '../src/internal/top-layer.js';
import type { ColumnConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';
import data, { type TestData } from './utils/test-data.js';

/**
 * The filter panel and the drag ghosts are fixed-position overlays placed in
 * viewport coordinates. Under an ancestor with a transform (the usual
 * `translate(-50%, -50%)` modal centring), a filter or paint containment, a
 * fixed element takes that ancestor as its containing block, so they landed
 * offset by it. Shown in the top layer they stay where their coordinates say.
 */

type Grid = ApexGrid<TestData>;

const columns: ColumnConfiguration<TestData>[] = [
  { key: 'id', type: 'number', filter: true, width: '120px' },
  { key: 'name', filter: true, width: '160px' },
  { key: 'active', type: 'boolean', width: '120px' },
  { key: 'importance', filter: true, width: '140px' },
];

const WRAPPERS = {
  transform: 'transform: translate(60px, 40px)',
  filter: 'margin: 40px 0 0 60px; filter: drop-shadow(0 0 1px #000)',
  contain: 'margin: 40px 0 0 60px; contain: paint',
};

async function mount(wrapper: string) {
  ApexGrid.register();
  const host = await fixture<HTMLDivElement>(
    html`<div style="width: 700px; height: 420px; ${wrapper}">
      <apex-grid
        column-reordering
        .rowReordering=${{ enabled: true }}
        .data=${JSON.parse(JSON.stringify(data))}
        .columns=${columns}
      ></apex-grid>
    </div>`
  );
  const grid = host.querySelector('apex-grid') as Grid;
  await settle(grid);
  return grid;
}

const stateOf = (grid: Grid) =>
  (grid as unknown as { stateController: StateController<TestData> }).stateController;

function headers(grid: Grid) {
  const row = grid.renderRoot.querySelector(ApexGridHeaderRow.tagName) as unknown as {
    headers: ApexGridHeader<TestData>[];
  };
  return new Map(row.headers.map((h) => [String(h.column.key), h]));
}

const panelOf = (grid: Grid) =>
  grid.renderRoot.querySelector('apex-filter-row') as ApexFilterRow<TestData>;

const filterButton = (grid: Grid, key: string) =>
  headers(grid).get(key)!.renderRoot.querySelector<HTMLElement>('[part~="filter-btn"]')!;

describe('Top layer: filter panel', () => {
  afterEach(() => fixtureCleanup());

  for (const [name, wrapper] of Object.entries(WRAPPERS)) {
    it(`${name}: opens 4px under its trigger`, async () => {
      const grid = await mount(wrapper);
      const button = filterButton(grid, 'name');
      button.click();
      await grid.updateComplete;
      await nextFrame();
      const panel = panelOf(grid);
      const trigger = button.getBoundingClientRect();
      const rect = panel.getBoundingClientRect();
      expect(rect.left).to.be.closeTo(trigger.left, 0.5);
      expect(rect.top).to.be.closeTo(trigger.bottom + 4, 0.5);
      expect(panel.matches(':popover-open'), 'shown in the top layer').to.equal(true);
      // The UA popover box is dropped: no border, padding or margin of its own.
      const style = getComputedStyle(panel);
      expect(style.borderTopWidth).to.equal('0px');
      expect(style.paddingTop).to.equal('0px');
      expect(style.marginTop).to.equal('0px');
      expect(rect.width).to.equal(240);
    });
  }

  it('closing hides it, and Escape leaves focus where it always did', async () => {
    const grid = await mount(WRAPPERS.transform);
    filterButton(grid, 'name').click();
    await grid.updateComplete;
    const panel = panelOf(grid);
    await panel.updateComplete;
    const input = panel.renderRoot.querySelector<HTMLInputElement>('[part="filter-input"]')!;
    input.focus();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true })
    );
    await grid.updateComplete;
    await panel.updateComplete;
    expect(panel.active).to.equal(false);
    expect(panel.matches(':popover-open')).to.equal(false);
    // A manual popover restores no focus on hide: the removed input drops it
    // to the page, as the fixed panel did.
    expect(document.activeElement).to.equal(document.body);
  });

  it('an open panel moved with its grid is shown again', async () => {
    const grid = await mount(WRAPPERS.transform);
    filterButton(grid, 'name').click();
    await grid.updateComplete;
    const panel = panelOf(grid);
    expect(panel.matches(':popover-open')).to.equal(true);
    const parent = grid.parentElement!;
    grid.remove();
    expect(panel.matches(':popover-open'), 'leaving the document hides it').to.equal(false);
    parent.append(grid);
    expect(panel.matches(':popover-open'), 'shown again on return').to.equal(true);
  });
});

describe('Top layer: drag ghosts', function () {
  this.timeout(10000);
  afterEach(async () => {
    await resetMouse();
    fixtureCleanup();
  });

  for (const [name, wrapper] of Object.entries(WRAPPERS)) {
    it(`${name}: the column ghost follows the pointer`, async () => {
      const grid = await mount(wrapper);
      const source = headers(grid).get('name')!;
      const r = source.getBoundingClientRect();
      const x = Math.round(r.left + 20);
      const y = Math.round(r.top + r.height / 2);
      await sendMouse({ type: 'move', position: [x, y] });
      await sendMouse({ type: 'down' });
      await sendMouse({ type: 'move', position: [x + 10, y + 3] });
      await sendMouse({ type: 'move', position: [x + 30, y + 6] });
      await grid.updateComplete;
      const ghost = grid.renderRoot.querySelector<HTMLElement>('[part~="drag-ghost"]')!;
      const g = ghost.getBoundingClientRect();
      // The ghost is tilted a degree, so compare its centre: the grab point
      // (20px in, mid-height) keeps its offset from the pointer.
      expect(g.left + g.width / 2).to.be.closeTo(r.left + r.width / 2 + 30, 2);
      expect(g.top + g.height / 2).to.be.closeTo(r.top + r.height / 2 + 6, 2);
      expect(ghost.matches(':popover-open'), 'shown in the top layer').to.equal(true);
      await sendMouse({ type: 'up' });
      await grid.updateComplete;
      expect(grid.renderRoot.querySelector('[part~="drag-ghost"]')).to.equal(null);
    });
  }

  it('transform: the row ghost follows the pointer', async () => {
    const grid = await mount(WRAPPERS.transform);
    const row = grid.rows[0] as unknown as HTMLElement;
    const grip = row.shadowRoot!.querySelector<HTMLElement>('[part="reorder-handle"]')!;
    const r = row.getBoundingClientRect();
    const g0 = grip.getBoundingClientRect();
    const x = g0.left + g0.width / 2;
    const y = g0.top + g0.height / 2;
    const pe = (type: string, dy: number) =>
      new PointerEvent(type, {
        bubbles: true,
        composed: true,
        pointerId: 1,
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: x,
        clientY: y + dy,
      });
    grip.dispatchEvent(pe('pointerdown', 0));
    row.dispatchEvent(pe('pointermove', 12));
    await grid.updateComplete;
    await nextFrame();
    const ghost = grid.renderRoot.querySelector<HTMLElement>('[part~="row-drag-ghost"]')!;
    const g = ghost.getBoundingClientRect();
    expect(g.left).to.be.closeTo(r.left, 1);
    expect(g.top).to.be.closeTo(r.top + 12, 1);
    expect(ghost.matches(':popover-open')).to.equal(true);
    // The UA popover box is dropped: the ghost keeps its own 0 padding.
    expect(getComputedStyle(ghost).paddingTop).to.equal('0px');
    document.body.dispatchEvent(pe('pointerup', 12));
    await grid.updateComplete;
    expect(stateOf(grid).rowReorder.ghost).to.equal(null);
  });
});

describe('Top layer: helper', () => {
  afterEach(() => fixtureCleanup());

  it('leaves an element without the popover attribute, or detached, alone', async () => {
    const el = document.createElement('div');
    expect(supportsPopover(el)).to.equal(true);
    // Detached: cannot be shown, and does not throw.
    el.setAttribute('popover', 'manual');
    setInTopLayer(el, true);
    expect(el.matches(':popover-open')).to.equal(false);

    const plain = await fixture<HTMLDivElement>(html`<div></div>`);
    setInTopLayer(plain, true);
    expect(plain.matches(':popover-open')).to.equal(false);

    const pop = await fixture<HTMLDivElement>(html`<div popover="manual"></div>`);
    setInTopLayer(pop, true);
    setInTopLayer(pop, true);
    expect(pop.matches(':popover-open')).to.equal(true);
    setInTopLayer(pop, false);
    setInTopLayer(pop, false);
    expect(pop.matches(':popover-open')).to.equal(false);
  });
});
