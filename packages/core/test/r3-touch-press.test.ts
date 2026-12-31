import { expect, fixture, fixtureCleanup, html } from '@open-wc/testing';
import type { TemplateResult } from 'lit';
import { ApexGrid } from '../src/components/grid.js';
import type { StateController } from '../src/controllers/state.js';
import { pressOwned, TOUCH_HOLD_MS, TouchHold } from '../src/internal/touch-hold.js';
import type { ColumnConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';
import data, { type TestData } from './utils/test-data.js';

/**
 * The one rule for a press that belongs to what it landed on (a link, a form
 * control, editable content, an open editor), shared by every drag surface,
 * and the touch moves of an armed long press held on the node it pressed
 * even once that node has left the document. Real touch cannot be sent from
 * here: synthetic pointer and touch events drive the handlers, and a CDP
 * touch probe covers the real gesture.
 */

type Grid = ApexGrid<TestData>;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const HOLD = TOUCH_HOLD_MS + 60;

const stateOf = (grid: Grid) =>
  (grid as unknown as { stateController: StateController<TestData> }).stateController;

/** Dispatches a cancelable touch move on `target` and reports whether it was cancelled. */
function touchMoveCancelled(target: EventTarget) {
  const move = new TouchEvent('touchmove', { bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(move);
  return move.defaultPrevented;
}

/** The composed path a press on `target` takes, read while it is dispatched. */
function pathOf(target: Element): EventTarget[] {
  let path: EventTarget[] = [];
  const read = (event: Event) => {
    path = event.composedPath();
  };
  document.addEventListener('pointerdown', read, { capture: true, once: true });
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
  return path;
}

describe('pressOwned: the press-owner rule', () => {
  let page: HTMLElement;
  let surface: HTMLElement;

  beforeEach(() => {
    page = document.createElement('div');
    surface = document.createElement('div');
    page.append(surface);
    document.body.append(page);
    surface.attachShadow({ mode: 'open' }).innerHTML = `
      <a id="link" href="#x"><span id="in-link">link</span></a>
      <a id="bare">no href</a>
      <input id="check" type="checkbox" />
      <input id="text" />
      <textarea id="area"></textarea>
      <select id="pick"><option>1</option></select>
      <button id="btn"><span id="in-btn">go</span></button>
      <span id="editor" data-apex-editor>editor</span>
      <div contenteditable><b id="in-editable">rich</b></div>
      <div contenteditable="false"><b id="not-editable">fixed</b></div>
      <span id="plain">text</span>`;
  });

  afterEach(() => page.remove());

  const at = (id: string) => surface.shadowRoot!.getElementById(id)!;

  it('links, form controls, editor controls and editable content keep their press', () => {
    for (const id of ['link', 'in-link', 'check', 'text', 'area', 'pick', 'btn', 'in-btn']) {
      expect(pressOwned(pathOf(at(id)), surface), id).to.equal(true);
    }
    expect(pressOwned(pathOf(at('editor')), surface), 'editor').to.equal(true);
    expect(pressOwned(pathOf(at('in-editable')), surface), 'contenteditable').to.equal(true);
  });

  it('plain content, an anchor with no href and contenteditable="false" leave it to the surface', () => {
    for (const id of ['plain', 'bare', 'not-editable']) {
      expect(pressOwned(pathOf(at(id)), surface), id).to.equal(false);
    }
  });

  it('nothing outside the surface counts: a grid placed in editable content still drags', () => {
    page.contentEditable = 'true';
    expect(pressOwned(pathOf(at('plain')), surface)).to.equal(false);
    expect(pressOwned(pathOf(at('in-editable')), surface)).to.equal(true);
  });
});

describe('TouchHold: an armed press holds the moves aimed at the node it pressed', function () {
  this.timeout(5000);

  it('even once that node has left the document, until the hold ends', async () => {
    const host = document.createElement('div');
    const pressed = document.createElement('span');
    host.append(pressed);
    document.body.append(host);
    let hold = null as TouchHold | null;
    pressed.addEventListener(
      'pointerdown',
      (event) => {
        hold = new TouchHold(event, () => {});
      },
      { once: true }
    );
    pressed.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, composed: true, pointerType: 'touch' })
    );
    try {
      expect(touchMoveCancelled(pressed), 'a swipe may still pan').to.equal(false);
      await pause(HOLD);
      expect(hold?.armed).to.equal(true);
      // The virtualizer lets the pressed row go while the drag scrolls the
      // grid: the surface's listener no longer hears the moves.
      host.remove();
      expect(pressed.isConnected).to.equal(false);
      expect(touchMoveCancelled(pressed), 'armed: held on the detached node').to.equal(true);
      hold?.cancel();
      expect(touchMoveCancelled(pressed), 'ended').to.equal(false);
    } finally {
      hold?.cancel();
      host.remove();
    }
  });

  it('an armed hold leaves a link its own menu, by the same rule', async () => {
    const link = document.createElement('a');
    link.href = '#r3';
    const box = document.createElement('div');
    document.body.append(link, box);
    const hold = new TouchHold(new PointerEvent('pointerdown'), () => {});
    const menu = (target: Element) => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    try {
      await pause(HOLD);
      expect(hold.armed).to.equal(true);
      expect(menu(link), 'open or copy the link').to.equal(false);
      expect(menu(box), 'any other menu is held').to.equal(true);
    } finally {
      hold.cancel();
      link.remove();
      box.remove();
    }
  });

  it('a hold that never arms adds nothing to the node', async () => {
    const pressed = document.createElement('span');
    document.body.append(pressed);
    let hold = null as TouchHold | null;
    pressed.addEventListener(
      'pointerdown',
      (event) => {
        hold = new TouchHold(event, null);
      },
      { once: true }
    );
    pressed.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    try {
      await pause(HOLD);
      expect(touchMoveCancelled(pressed)).to.equal(false);
    } finally {
      hold?.cancel();
      pressed.remove();
    }
  });
});

describe('Whole-row reorder follows the press-owner rule', function () {
  this.timeout(10000);
  afterEach(() => fixtureCleanup());

  let nextId = 300;

  /** One finger or mouse: synthetic pointer events sharing a pointer id. */
  function pointer(pointerType: 'touch' | 'mouse') {
    const pointerId = nextId++;
    const fire = (target: EventTarget, type: string, x: number, y: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          composed: true,
          pointerId,
          pointerType,
          isPrimary: true,
          button: type === 'pointermove' ? -1 : 0,
          buttons: type === 'pointerup' ? 0 : 1,
          clientX: x,
          clientY: y,
        })
      );
    return {
      down: (target: Element) => {
        const r = target.getBoundingClientRect();
        const at = { x: r.left + 4, y: r.top + r.height / 2 };
        fire(target, 'pointerdown', at.x, at.y);
        return at;
      },
      move: (target: EventTarget, x: number, y: number) => fire(target, 'pointermove', x, y),
      up: (target: EventTarget, x: number, y: number) => fire(target, 'pointerup', x, y),
    };
  }

  async function mount(template: (ctx: { value: unknown }) => TemplateResult, editable = false) {
    ApexGrid.register();
    const parentNode = document.createElement('div');
    Object.assign(parentNode.style, { width: '800px', height: '500px' });
    const columns: ColumnConfiguration<TestData>[] = [
      { key: 'id', width: '120px', type: 'number' },
      {
        key: 'name',
        width: '200px',
        cellTemplate: template as ColumnConfiguration<TestData>['cellTemplate'],
        editable,
        editorTemplate: editable ? () => html`<span data-probe-editor>editing</span>` : undefined,
      } as ColumnConfiguration<TestData>,
    ];
    const grid = await fixture<Grid>(
      html`<apex-grid
        .rowReordering=${{ enabled: true, handle: false }}
        .editing=${editable ? { enabled: true } : undefined}
        .data=${JSON.parse(JSON.stringify(data))}
        .columns=${columns}
      ></apex-grid>`,
      { parentNode }
    );
    await settle(grid);
    return grid;
  }

  const cellOf = (grid: Grid, index: number) =>
    [...(grid.rows[index] as unknown as HTMLElement).shadowRoot!.querySelectorAll('apex-grid-cell')]
      .map((cell) => cell as HTMLElement & { column: { key: string } })
      .find((cell) => cell.column.key === 'name')!;

  const probeIn = (grid: Grid, index: number, selector = '[data-probe]') =>
    cellOf(grid, index).shadowRoot!.querySelector<HTMLElement>(selector)!;

  it('a long press on editable content in a cell arms no row drag', async () => {
    const grid = await mount(({ value }) => html`<span data-probe contenteditable>${value}</span>`);
    const probe = probeIn(grid, 1);
    const f = pointer('touch');
    const at = f.down(probe);
    await pause(HOLD);
    expect(stateOf(grid).rowReorder.dragging, 'not armed').to.equal(null);
    expect(touchMoveCancelled(probe), 'the caret keeps its moves').to.equal(false);
    f.up(probe, at.x, at.y);
  });

  it('a mouse drag on editable content in a cell selects its text, not the row', async () => {
    const grid = await mount(({ value }) => html`<span data-probe contenteditable>${value}</span>`);
    const probe = probeIn(grid, 1);
    const m = pointer('mouse');
    const at = m.down(probe);
    m.move(probe, at.x + 40, at.y + 30);
    await grid.updateComplete;
    expect(stateOf(grid).rowReorder.dragging).to.equal(null);
    m.up(document.body, at.x + 40, at.y + 30);
  });

  it('an anchor with no href is no link: a long press on it lifts the row', async () => {
    const grid = await mount(({ value }) => html`<a data-probe>${value}</a>`);
    const probe = probeIn(grid, 1);
    const f = pointer('touch');
    const at = f.down(probe);
    await pause(HOLD);
    expect(stateOf(grid).rowReorder.dragging).to.equal(grid.pageItems[1]);
    f.up(document.body, at.x, at.y);
    expect(stateOf(grid).rowReorder.dragging).to.equal(null);
  });

  it('a press anywhere in an open editor drags no row, whatever the editor is made of', async () => {
    const grid = await mount(({ value }) => html`<span data-probe>${value}</span>`, true);
    expect(await grid.editCell(1, 'name')).to.equal(true);
    await settle(grid);
    const editor = probeIn(grid, 1, '[data-probe-editor]');
    expect(editor, 'the custom editor is open').to.exist;
    const m = pointer('mouse');
    const at = m.down(editor);
    m.move(editor, at.x + 40, at.y + 30);
    await grid.updateComplete;
    expect(stateOf(grid).rowReorder.dragging).to.equal(null);
    m.up(document.body, at.x + 40, at.y + 30);
  });
});
