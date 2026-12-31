import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { sendKeys } from '@web/test-runner-commands';
import type ApexGridCell from '../src/components/cell.js';
import { ApexGrid } from '../src/components/grid.js';
import type { ColumnConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';

// Unreadable text in the number editor goes with the input that held it: a
// row scrolled away and back renders a new editor on the cell's value
// (r2-virt-draft.test.ts). That editor still resumes the edit already open,
// as one resuming a held draft does: it takes focus without a scroll, so a
// row that comes back in the rows rendered past the view does not pull the
// grid back to itself.

interface Row {
  id: number;
  qty: number;
}

const columns: ColumnConfiguration<Row>[] = [
  { key: 'id', type: 'number' },
  { key: 'qty', type: 'number', editable: true },
];

async function mount(recycling: boolean) {
  ApexGrid.register();
  const parent = document.createElement('div');
  Object.assign(parent.style, { height: '300px', width: '600px' });
  const data = Array.from({ length: 200 }, (_, id) => ({ id, qty: id + 10 }));
  const grid = await fixture<ApexGrid<Row>>(
    html`<apex-grid
      .rowRecycling=${recycling}
      .data=${data}
      .columns=${columns}
      .editing=${{ enabled: true, mode: 'cell', trigger: 'doubleClick' }}
    ></apex-grid>`,
    { parentNode: parent }
  );
  await settle(grid);
  return grid;
}

function editor(grid: ApexGrid<Row>): HTMLInputElement | null {
  const cell = grid.rows
    .find((row) => row.index === 0)
    ?.cells.find((c) => c.column.key === 'qty') as ApexGridCell<Row> | undefined;
  return cell?.shadowRoot?.querySelector<HTMLInputElement>('input[data-apex-editor]') ?? null;
}

/** Makes the input report unreadable text, as Firefox does for "1,200". */
function typeUnreadable(input: HTMLInputElement): void {
  input.value = '1';
  input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
  Object.defineProperty(input, 'validity', {
    configurable: true,
    get: () => ({ badInput: true, valid: false }),
  });
  input.value = '';
  input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
}

async function scrollTo(grid: ApexGrid<Row>, top: number) {
  grid.scrollTop = top;
  await settle(grid);
}

describe('an editor rendered again after unreadable number text', () => {
  afterEach(() => {
    fixtureCleanup();
    document.getElementById('r3-outside')?.remove();
  });

  for (const recycling of [false, true]) {
    it(`keeps the grid where it was scrolled (rowRecycling ${recycling})`, async () => {
      const grid = await mount(recycling);
      await grid.editCell(0, 'qty');
      await settle(grid);
      const first = editor(grid)!;
      first.focus();
      typeUnreadable(first);
      await sendKeys({ press: 'Enter' });
      await settle(grid);
      expect(grid.editingCell, 'the commit was refused').to.deep.equal({
        rowIndex: 0,
        columnKey: 'qty',
      });

      // Focus goes to the page, then the row leaves the rendered rows and
      // comes back in those rendered past the top of the view.
      const outside = document.createElement('input');
      outside.id = 'r3-outside';
      document.body.append(outside);
      outside.focus();
      await scrollTo(grid, 4000);
      for (const top of [3000, 2000, 1200, 600]) await scrollTo(grid, top);
      await nextFrame();

      const resumed = editor(grid);
      expect(resumed, 'a new editor').to.exist.and.not.equal(first);
      // The layout corrects its row estimate by up to a row on the way back.
      expect(grid.scrollTop, 'not scrolled back to the edited row').to.be.at.least(600 - 40);
      expect(resumed!.value, 'the cell value').to.equal('10');
      expect(await grid.commitEdit(), 'the commit is not held back').to.be.true;
      await settle(grid);
      expect(grid.data[0].qty).to.equal(10);
    });

    // With focus left in the editor, the grid keeps it while the row is away
    // and gives it back to the new editor. A recycled row re-bound to the
    // record still stands where it showed another one until the body places
    // it, and Chromium keeps a focused element in place on screen while its
    // scroller lays out: an editor focused before that move would scroll the
    // grid along with its row.
    it(`keeps the grid where it was scrolled with focus left in the editor (rowRecycling ${recycling})`, async () => {
      const grid = await mount(recycling);
      await grid.editCell(0, 'qty');
      await settle(grid);
      const first = editor(grid)!;
      first.focus();
      typeUnreadable(first);
      await scrollTo(grid, 4000);
      for (const top of [3000, 2000, 1200, 600]) await scrollTo(grid, top);
      await nextFrame();

      const resumed = editor(grid);
      expect(resumed, 'a new editor').to.exist.and.not.equal(first);
      expect(grid.scrollTop, 'not scrolled back to the edited row').to.be.at.least(600 - 40);
      expect(grid.editingCell, 'still editing').to.deep.equal({ rowIndex: 0, columnKey: 'qty' });
      if (recycling) {
        let active = document.activeElement;
        while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
        expect(active, 'focus back on the editor').to.equal(resumed);
      }
    });
  }
});
