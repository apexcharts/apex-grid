import { expect, html, nextFrame } from '@open-wc/testing';
import { sendKeys } from '@web/test-runner-commands';
import type ApexGridCell from '../src/components/cell.js';
import type { ColumnConfiguration } from '../src/internal/types.js';
import GridTestFixture from './utils/grid-fixture.js';
import { settle } from './utils/settle.js';

// Unreadable text in the number editor (Firefox reports "1,200" as '' with
// validity.badInput) holds every commit back, but only while the input that
// holds it is there. A row scrolled away and back renders a new editor: the
// text goes with the old input, and so does the draft held from before it
// (the readable start of the text, `1` of `1,200`), so the new editor shows
// the cell's value and a bare commit leaves the cell as it was. (A readable
// draft is resumed as typed: focus-recycle.test.ts covers that.)

interface Row {
  id: number;
  qty: number;
}

const DATA: Row[] = Array.from({ length: 200 }, (_, id) => ({ id, qty: id + 10 }));

class Fixture extends GridTestFixture<Row> {
  public override updateConfig() {
    this.columnConfig = [
      { key: 'id', type: 'number' },
      { key: 'qty', type: 'number', editable: true },
    ] as ColumnConfiguration<Row>[];
  }

  public override async setUp() {
    this.data = DATA.map((row) => ({ ...row }));
    await super.setUp();
  }

  public override setupParentNode() {
    const parent = document.createElement('div');
    Object.assign(parent.style, { height: '400px', width: '600px' });
    return parent;
  }

  public override setupTemplate() {
    return html`<apex-grid
      .data=${this.data}
      .columns=${this.columnConfig}
      .editing=${{ enabled: true, mode: 'cell', trigger: 'doubleClick' }}
    ></apex-grid>`;
  }

  public cell(rowIndex: number): ApexGridCell<Row> | undefined {
    return this.grid.rows
      .find((row) => row.index === rowIndex)
      ?.cells.find((cell) => cell.column.key === 'qty') as ApexGridCell<Row> | undefined;
  }

  public input(rowIndex: number): HTMLInputElement | null {
    return (
      this.cell(rowIndex)?.shadowRoot?.querySelector<HTMLInputElement>('input[data-apex-editor]') ??
      null
    );
  }

  public error(rowIndex: number): string | null {
    return (
      this.cell(rowIndex)?.shadowRoot?.querySelector('[part~="cell-error"]')?.textContent?.trim() ??
      null
    );
  }

  /** Scrolls the row out of the rendered range and back. */
  public async scrollAwayAndBack() {
    this.grid.scrollTop = 4000;
    await settle(this.grid);
    this.grid.scrollTop = 0;
    await settle(this.grid);
    await nextFrame();
  }
}

/** Makes the input report unreadable text, as Firefox does for "1,200". */
function typeUnreadable(input: HTMLInputElement): void {
  Object.defineProperty(input, 'validity', {
    configurable: true,
    get: () => ({ badInput: true, valid: false }),
  });
  input.value = '';
  input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
}

function typeReadable(input: HTMLInputElement, text: string): void {
  input.value = text;
  input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
}

const F = new Fixture(DATA);

describe('unreadable number text in an editor rendered again', () => {
  beforeEach(async () => await F.setUp());
  afterEach(() => F.tearDown());

  async function openAndType() {
    await F.grid.editCell(0, 'qty');
    await F.waitForUpdate();
    const input = F.input(0)!;
    input.focus();
    typeReadable(input, '1');
    typeUnreadable(input);
    return input;
  }

  it('shows the cell value in the new editor, and a commit keeps it', async () => {
    const input = await openAndType();
    await F.scrollAwayAndBack();
    expect(F.input(0), 'a new editor').to.not.equal(input);
    expect(F.input(0)!.value, 'not the readable start of the text').to.equal('10');
    expect(await F.grid.commitEdit(), 'the commit is not held back').to.be.true;
    await F.waitForUpdate();
    expect(F.grid.data[0].qty).to.equal(10);
    expect(F.grid.editingCell).to.be.null;
  });

  it('drops the error a refused commit showed for the text', async () => {
    await openAndType();
    await sendKeys({ press: 'Enter' });
    await F.waitForUpdate();
    expect(F.error(0)).to.equal('Enter a valid number');

    await F.scrollAwayAndBack();
    expect(F.error(0), 'no error on the new editor').to.be.null;
    expect(F.cell(0)!.hasAttribute('aria-invalid')).to.be.false;
    expect(F.input(0)!.hasAttribute('aria-invalid')).to.be.false;
    expect(F.grid.editingCell, 'still editing').to.deep.equal({ rowIndex: 0, columnKey: 'qty' });
    expect(await F.grid.commitEdit()).to.be.true;
    await F.waitForUpdate();
    expect(F.grid.data[0].qty).to.equal(10);
  });

  it('keeps holding commits back while the same input holds the text', async () => {
    const input = await openAndType();
    F.cell(0)!.requestUpdate();
    await F.waitForUpdate();
    expect(F.input(0)).to.equal(input);
    expect(await F.grid.commitEdit()).to.be.false;
    await F.waitForUpdate();
    expect(F.grid.data[0].qty).to.equal(10);
    expect(F.error(0)).to.equal('Enter a valid number');
  });
});
