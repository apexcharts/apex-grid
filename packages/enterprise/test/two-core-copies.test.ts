import { aTimeout, expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration } from 'apex-grid';
import { ApexGridEnterprise, rangeSelectionModule } from '../src/index.js';
import { settle as settleLayout } from './settle.js';

// A second copy of the core: its source, next to the built copy the
// enterprise package imports. A page gets two copies the same way when it
// loads the community bundle (or a CDN's per-entry build) before the
// enterprise one. The test server serves files above this package under
// its outside-root prefix.
const OTHER_COPY = '/__wds-outside-root__/1/core/src/components/grid.ts';
const { ApexGrid: OtherCopyGrid } = (await import(OTHER_COPY)) as {
  ApexGrid: CustomElementConstructor & { register(): void };
};

// The other copy registers first, so it owns the shared tags: the enterprise
// grid renders that copy's rows and cells, and must still recognize them.
OtherCopyGrid.register();
ApexGridEnterprise.use(rangeSelectionModule);
ApexGridEnterprise.register();

interface Row {
  id: number;
  name: string;
  region: string;
  score: number;
}

const columns: ColumnConfiguration<Row>[] = [
  { key: 'id', type: 'number' },
  { key: 'name' },
  { key: 'region' },
  { key: 'score', type: 'number' },
];

const data: Row[] = Array.from({ length: 30 }, (_, i) => ({
  id: i,
  name: `N${i}`,
  region: `R${i % 4}`,
  score: i * 3,
}));

type Grid = ApexGridEnterprise<Row>;
type CellEl = HTMLElement & { column: { key: string } };
type RowEl = HTMLElement & { index: number; cells: CellEl[] };

const bodyOf = (grid: HTMLElement) =>
  (grid as unknown as { scrollContainer: HTMLElement }).scrollContainer;
const activeOf = (grid: HTMLElement) => ({
  ...(grid as unknown as { stateController: { active: object } }).stateController.active,
});
const rowsOf = (grid: HTMLElement) =>
  Array.from(bodyOf(grid).querySelectorAll('apex-grid-row')) as unknown as RowEl[];
const cellAt = (grid: HTMLElement, index: number, key: string) =>
  rowsOf(grid)
    .find((row) => row.index === index)
    ?.cells.find((cell) => String(cell.column.key) === key);

const waitFor = async (check: () => boolean, ms = 1500) => {
  const end = performance.now() + ms;
  while (!check() && performance.now() < end) await aTimeout(16);
  return check();
};

async function settle(grid: Grid, frames = 3) {
  await grid.updateComplete;
  for (let i = 0; i < frames; i += 1) await nextFrame();
}

function pointer(type: string, target: Element) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      composed: true,
      cancelable: true,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      pointerId: 1,
    })
  );
}

async function mount(extra: Partial<Grid> = {}) {
  const parentNode = document.createElement('div');
  parentNode.style.height = '420px';
  const grid = await fixture<Grid>(
    html`<apex-grid-enterprise
      style="height:100%"
      .data=${data}
      .columns=${columns}
      .masterDetail=${extra.masterDetail ?? null}
    ></apex-grid-enterprise>`,
    { parentNode }
  );
  await settleLayout(grid);
  await settle(grid);
  await waitFor(() => rowsOf(grid).length > 0);
  return grid;
}

describe('An enterprise grid with another core copy registered first', () => {
  afterEach(() => fixtureCleanup());

  it('renders rows and cells of the other copy (the setup holds)', async () => {
    const grid = await mount();
    expect(customElements.get('apex-grid')).to.equal(OtherCopyGrid);
    expect(grid instanceof OtherCopyGrid, 'the enterprise grid is the built copy').to.be.false;
    const row = rowsOf(grid)[0];
    expect(row.constructor).to.equal(customElements.get('apex-grid-row'));
  });

  it('a click activates the cell and the arrows move from it', async () => {
    const grid = await mount();
    const cell = cellAt(grid, 1, 'name')!;
    cell.click();
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 1 });
    cell.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, composed: true })
    );
    await settle(grid);
    expect(activeOf(grid)).to.deep.equal({ column: 'name', row: 2 });
  });

  it('a pointer drag selects a range', async () => {
    const grid = await mount();
    pointer('pointerdown', cellAt(grid, 1, 'name')!);
    pointer('pointermove', cellAt(grid, 3, 'region')!);
    pointer('pointerup', cellAt(grid, 3, 'region')!);
    await settle(grid);
    expect(grid.getSelectionRanges()).to.deep.equal([{ top: 1, bottom: 3, left: 1, right: 2 }]);
  });

  it('a detail grid of the other copy keeps its own clicks', async () => {
    const grid = await mount({
      masterDetail: { columns: [{ key: 'sku' }], getDetailData: () => [{ sku: 'a' }] },
    } as Partial<Grid>);
    cellAt(grid, 0, 'score')!.click();
    await settle(grid);
    await grid.expandRow(data[2]);
    await settle(grid);
    const row = rowsOf(grid).find((r) => r.index === 2)!;
    let detail: HTMLElement | null = null;
    await waitFor(() => {
      detail = row.shadowRoot!.querySelector<HTMLElement>('apex-grid');
      return Boolean(detail && cellAt(detail, 0, 'sku'));
    });
    expect(detail, 'the detail grid is the other copy').to.be.instanceOf(OtherCopyGrid);
    cellAt(detail!, 0, 'sku')!.click();
    await settle(grid);
    expect(activeOf(grid), 'the master keeps its cell').to.deep.equal({ column: 'score', row: 0 });
    expect(activeOf(detail!)).to.deep.equal({ column: 'sku', row: 0 });
  });
});
