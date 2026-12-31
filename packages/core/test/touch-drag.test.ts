import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import type ApexGridHeader from '../src/components/header.js';
import ApexGridHeaderRow from '../src/components/header-row.js';
import type { StateController } from '../src/controllers/state.js';
import {
  isTouchPointer,
  TOUCH_HOLD_MS,
  TOUCH_HOLD_SLOP_PX,
  TouchHold,
} from '../src/internal/touch-hold.js';
import type { ColumnConfiguration, GridRowReorderingConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';
import data, { type TestData } from './utils/test-data.js';

/**
 * Header reorder, column resize and whole-row reorder with a finger. A swipe
 * that starts on a header or a row must still scroll, so those drags arm on a
 * long press and then cancel the touch moves (the browser would otherwise take
 * the gesture for a pan and cancel the pointer). The resize handle and the row
 * grip claim their gestures outright.
 *
 * Real touch input cannot be sent from here; these drive the handlers with
 * synthetic touch pointer events and check that the touch moves they need to
 * cancel are cancelled. The real gesture is covered by a CDP touch probe.
 */

type Grid = ApexGrid<TestData>;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const HOLD = TOUCH_HOLD_MS + 60;

const fixed = (key: keyof TestData, extra: Partial<ColumnConfiguration<TestData>> = {}) =>
  ({ key, width: '120px', ...extra }) as ColumnConfiguration<TestData>;

const columns = () => [
  fixed('id', { type: 'number', resizable: true }),
  fixed('name'),
  fixed('active', { type: 'boolean' }),
  fixed('importance'),
];

async function mount({
  reorder = true,
  rowReordering,
}: {
  reorder?: boolean;
  rowReordering?: GridRowReorderingConfiguration;
} = {}) {
  ApexGrid.register();
  const parentNode = document.createElement('div');
  Object.assign(parentNode.style, { width: '800px', height: '500px' });
  const grid = await fixture<Grid>(
    html`<apex-grid
      ?column-reordering=${reorder}
      .rowReordering=${rowReordering}
      .data=${JSON.parse(JSON.stringify(data))}
      .columns=${columns()}
    ></apex-grid>`,
    { parentNode }
  );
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

const keys = (grid: Grid) => grid.columns.map((c) => String(c.key));
const ids = (grid: Grid) => grid.pageItems.map((row) => row.id);

let nextId = 20;

/** A finger: synthetic touch pointer events sharing one pointer id. */
function finger(pointerType: 'touch' | 'pen' = 'touch') {
  const pointerId = nextId++;
  const event = (type: string, x: number, y: number) =>
    new PointerEvent(type, {
      bubbles: true,
      composed: true,
      pointerId,
      pointerType,
      isPrimary: true,
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
      clientX: x,
      clientY: y,
    });
  return {
    down: (target: EventTarget, x: number, y: number) =>
      target.dispatchEvent(event('pointerdown', x, y)),
    move: (target: EventTarget, x: number, y: number) =>
      target.dispatchEvent(event('pointermove', x, y)),
    up: (target: EventTarget, x: number, y: number) =>
      target.dispatchEvent(event('pointerup', x, y)),
  };
}

/** Dispatches a cancelable touch move and reports whether it was cancelled. */
function touchMoveCancelled(target: EventTarget) {
  const move = new TouchEvent('touchmove', { bubbles: true, composed: true, cancelable: true });
  target.dispatchEvent(move);
  return move.defaultPrevented;
}

/**
 * Runs `body` as on a device reporting `points` touch points: 0 for a
 * desktop (where a pen is a graphics tablet), more for a touch screen.
 */
async function withTouchPoints(points: number, body: () => Promise<void> | void) {
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value: points });
  try {
    await body();
  } finally {
    Reflect.deleteProperty(navigator, 'maxTouchPoints');
  }
}

/** The platform's long-press menu, as Android fires it while the finger rests. */
function longPressMenu(target: EventTarget, x: number, y: number) {
  const menu = new MouseEvent('contextmenu', {
    bubbles: true,
    composed: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  target.dispatchEvent(menu);
  return menu;
}

/** Counts the context menus that reach `grid`, with where each was aimed. */
function menusReaching(grid: Grid) {
  const seen: { x: number; y: number }[] = [];
  grid.addEventListener('contextmenu', (event) =>
    seen.push({ x: event.clientX, y: event.clientY })
  );
  return seen;
}

describe('Touch: the long-press rule', function () {
  this.timeout(10000);
  afterEach(() => fixtureCleanup());

  it('a finger pans, and a pen pans only on a device with a touch screen', async () => {
    const press = (pointerType: string) => new PointerEvent('pointerdown', { pointerType });
    await withTouchPoints(0, () => {
      expect(isTouchPointer(press('touch'))).to.equal(true);
      expect(isTouchPointer(press('pen')), 'a graphics tablet').to.equal(false);
      expect(isTouchPointer(press('mouse'))).to.equal(false);
      expect(isTouchPointer(press(''))).to.equal(false);
    });
    await withTouchPoints(5, () => {
      expect(isTouchPointer(press('pen')), 'a stylus on a touch screen').to.equal(true);
    });
  });

  it('two holds on one press replay its menu once, and neither holds the replay back', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    const seen: Event[] = [];
    const count = (event: Event) => seen.push(event);
    target.addEventListener('contextmenu', count);
    try {
      const down = new PointerEvent('pointerdown', { clientX: 5, clientY: 5 });
      const a = new TouchHold(down, () => {});
      const b = new TouchHold(down, () => {});
      await pause(HOLD);
      expect(a.armed && b.armed).to.equal(true);
      expect(longPressMenu(target, 5, 5).defaultPrevented, 'held back').to.equal(true);
      expect(seen).to.have.length(0);
      a.release();
      expect(seen, 'replayed past the hold still armed').to.have.length(1);
      expect(seen[0].defaultPrevented).to.equal(false);
      b.release();
      expect(seen, 'once').to.have.length(1);
    } finally {
      target.remove();
    }
  });

  it('a hold released before it arms, or after it moved, replays nothing', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    let seen = 0;
    target.addEventListener('contextmenu', () => seen++);
    try {
      const at = (x: number) => new PointerEvent('pointermove', { clientX: x, clientY: 5 });
      const tap = new TouchHold(at(5), () => {});
      expect(tap.move(at(8))).to.equal('wait');
      tap.release();
      await pause(HOLD);
      expect(tap.armed, 'released, it never arms').to.equal(false);

      const drag = new TouchHold(at(5), () => {});
      await pause(HOLD);
      longPressMenu(target, 5, 5);
      expect(drag.move(at(9)), 'within the slop').to.equal('drag');
      expect(drag.moved).to.equal(false);
      expect(drag.move(at(5 + TOUCH_HOLD_SLOP_PX + 5))).to.equal('drag');
      expect(drag.moved).to.equal(true);
      drag.release();
      expect(seen, 'a drag gives the menu up').to.equal(0);

      const gone = new TouchHold(at(5), () => {});
      await pause(HOLD);
      longPressMenu(target, 5, 5);
      target.remove();
      gone.release();
      expect(seen, 'its target left the page').to.equal(0);
    } finally {
      target.remove();
    }
  });

  it('a hold with no onArm never arms: its press is only a tap or a pan', async () => {
    const target = document.createElement('div');
    document.body.append(target);
    try {
      const at = (x: number) => new PointerEvent('pointermove', { clientX: x, clientY: 5 });
      const hold = new TouchHold(at(5), null);
      await pause(HOLD);
      expect(hold.armed).to.equal(false);
      expect(longPressMenu(target, 5, 5).defaultPrevented, 'the menu is not held').to.equal(false);
      expect(hold.move(at(8))).to.equal('wait');
      expect(hold.move(at(5 + TOUCH_HOLD_SLOP_PX + 5))).to.equal('pan');
      hold.release();
    } finally {
      target.remove();
    }
  });

  it('an armed hold leaves a text field its own menu, and a second finger to the browser', async () => {
    const field = document.createElement('input');
    const box = document.createElement('div');
    document.body.append(field, box);
    const hold = new TouchHold(
      new PointerEvent('pointerdown', { clientX: 5, clientY: 5 }),
      () => {}
    );
    const touchMove = (fingers: number) => {
      const touches = Array.from(
        { length: fingers },
        (_, i) => new Touch({ identifier: i, target: box, clientX: 5 + 40 * i, clientY: 5 })
      );
      const move = new TouchEvent('touchmove', {
        cancelable: true,
        touches,
        changedTouches: touches,
      });
      hold.blockPan(move);
      return move.defaultPrevented;
    };
    try {
      await pause(HOLD);
      expect(hold.armed).to.equal(true);
      expect(longPressMenu(field, 5, 5).defaultPrevented, 'paste and spellcheck').to.equal(false);
      expect(longPressMenu(box, 5, 5).defaultPrevented, 'any other menu is held').to.equal(true);
      expect(touchMove(1), 'one finger drags').to.equal(true);
      expect(touchMove(2), 'two fingers pinch').to.equal(false);
    } finally {
      hold.cancel();
      field.remove();
      box.remove();
    }
  });
});

describe('Touch: header reorder', function () {
  this.timeout(10000);
  afterEach(() => fixtureCleanup());

  it('a quick swipe is a pan: no drag, and the touch moves are left to scroll', async () => {
    const grid = await mount();
    const header = headers(grid).get('name')!;
    const r = header.getBoundingClientRect();
    const y = r.top + r.height / 2;
    const f = finger();
    f.down(header, r.left + 10, y);
    expect(touchMoveCancelled(header), 'not armed yet').to.equal(false);
    f.move(document.body, r.left + 10 + TOUCH_HOLD_SLOP_PX + 20, y);
    await pause(HOLD);
    f.move(document.body, r.left + 200, y);
    await grid.updateComplete;
    expect(stateOf(grid).reordering.state).to.equal(null);
    expect(header.hasAttribute('data-dragging')).to.equal(false);
    expect(touchMoveCancelled(header)).to.equal(false);
    expect(keys(grid)).to.deep.equal(['id', 'name', 'active', 'importance']);
  });

  it('a long press arms the drag, holds the gesture and reorders', async () => {
    const grid = await mount();
    const hs = headers(grid);
    const header = hs.get('name')!;
    const r = header.getBoundingClientRect();
    const t = hs.get('active')!.getBoundingClientRect();
    const y = r.top + r.height / 2;
    const f = finger();
    f.down(header, r.left + 10, y);
    // A little drift while resting is not a pan.
    f.move(document.body, r.left + 13, y + 2);
    await pause(HOLD);
    await grid.updateComplete;

    expect(stateOf(grid).reordering.state?.sourceKey, 'armed').to.equal('name');
    expect(header.hasAttribute('data-dragging')).to.equal(true);
    expect(grid.renderRoot.querySelector('[part~="drag-ghost"]'), 'the ghost lifts').to.exist;
    expect(touchMoveCancelled(header), 'the touch move is held').to.equal(true);

    f.move(document.body, t.left + t.width * 0.75, y);
    await grid.updateComplete;
    await nextFrame();
    expect(keys(grid)).to.deep.equal(['id', 'active', 'name', 'importance']);

    f.up(document.body, t.left + t.width * 0.75, y);
    await grid.updateComplete;
    expect(stateOf(grid).reordering.state).to.equal(null);
    expect(header.hasAttribute('data-dragging')).to.equal(false);
    expect(touchMoveCancelled(header), 'released').to.equal(false);
  });

  it('a pen on a touch screen arms the same way', async () => {
    const grid = await mount();
    const header = headers(grid).get('name')!;
    const r = header.getBoundingClientRect();
    await withTouchPoints(1, async () => {
      const f = finger('pen');
      f.down(header, r.left + 10, r.top + 8);
      f.move(document.body, r.left + 40, r.top + 8);
      await grid.updateComplete;
      expect(stateOf(grid).reordering.state, 'no drag before the hold').to.equal(null);
      f.up(document.body, r.left + 40, r.top + 8);

      const g = finger('pen');
      g.down(header, r.left + 10, r.top + 8);
      await pause(HOLD);
      expect(stateOf(grid).reordering.state?.sourceKey).to.equal('name');
      g.up(document.body, r.left + 10, r.top + 8);
      expect(stateOf(grid).reordering.state).to.equal(null);
    });
  });

  it('a pen on a desktop (a graphics tablet) drags at once, like a mouse', async () => {
    const grid = await mount();
    const hs = headers(grid);
    const header = hs.get('name')!;
    const r = header.getBoundingClientRect();
    const t = hs.get('active')!.getBoundingClientRect();
    const y = r.top + r.height / 2;
    await withTouchPoints(0, async () => {
      const f = finger('pen');
      f.down(header, r.left + 10, y);
      f.move(document.body, r.left + 30, y);
      expect(stateOf(grid).reordering.state?.sourceKey, 'no hold').to.equal('name');
      expect(touchMoveCancelled(header), 'nothing to hold').to.equal(false);
      f.move(document.body, t.left + t.width * 0.75, y);
      await grid.updateComplete;
      await nextFrame();
      expect(keys(grid)).to.deep.equal(['id', 'active', 'name', 'importance']);
      f.up(document.body, t.left + t.width * 0.75, y);
      expect(stateOf(grid).reordering.state).to.equal(null);
    });
  });

  it('while armed the long-press menu and text selection are held off', async () => {
    const grid = await mount();
    const header = headers(grid).get('name')!;
    const r = header.getBoundingClientRect();
    const reached = menusReaching(grid);
    const f = finger();
    f.down(header, r.left + 10, r.top + 8);
    await pause(HOLD);

    const menu = longPressMenu(header, r.left + 10, r.top + 8);
    expect(menu.defaultPrevented).to.equal(true);
    expect(reached, 'the grid does not see it mid-drag').to.have.length(0);

    const select = new Event('selectstart', { bubbles: true, composed: true, cancelable: true });
    header.dispatchEvent(select);
    expect(select.defaultPrevented).to.equal(true);

    f.up(document.body, r.left + 10, r.top + 8);
    expect(reached, 'a still release replays it at the press point').to.deep.equal([
      { x: r.left + 10, y: r.top + 8 },
    ]);
    expect(keys(grid), 'and drags nothing').to.deep.equal(['id', 'name', 'active', 'importance']);
    expect(stateOf(grid).reordering.state).to.equal(null);

    const after = longPressMenu(header, 1, 1);
    expect(after.defaultPrevented, 'released: menus are back').to.equal(false);
    expect(reached).to.have.length(2);
  });

  it('a long press that drags gives its menu up', async () => {
    const grid = await mount();
    const hs = headers(grid);
    const header = hs.get('name')!;
    const r = header.getBoundingClientRect();
    const t = hs.get('active')!.getBoundingClientRect();
    const y = r.top + r.height / 2;
    const reached = menusReaching(grid);
    const f = finger();
    f.down(header, r.left + 10, y);
    await pause(HOLD);
    longPressMenu(header, r.left + 10, y);
    f.move(document.body, t.left + t.width * 0.75, y);
    await grid.updateComplete;
    await nextFrame();
    f.up(document.body, t.left + t.width * 0.75, y);
    expect(keys(grid)).to.deep.equal(['id', 'active', 'name', 'importance']);
    expect(reached, 'no menu after a drag').to.have.length(0);
  });

  it('a long press the browser cancels opens no menu', async () => {
    const grid = await mount();
    const header = headers(grid).get('name')!;
    const r = header.getBoundingClientRect();
    const reached = menusReaching(grid);
    const f = finger();
    f.down(header, r.left + 10, r.top + 8);
    await pause(HOLD);
    longPressMenu(header, r.left + 10, r.top + 8);
    document.body.dispatchEvent(
      new PointerEvent('pointercancel', {
        bubbles: true,
        pointerId: nextId - 1,
        pointerType: 'touch',
      })
    );
    expect(stateOf(grid).reordering.state).to.equal(null);
    expect(reached).to.have.length(0);
  });

  it('a long-press menu that comes first wins: the press never arms', async () => {
    const grid = await mount();
    const header = headers(grid).get('name')!;
    const r = header.getBoundingClientRect();
    const f = finger();
    f.down(header, r.left + 10, r.top + 8);
    const menu = new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true });
    header.dispatchEvent(menu);
    expect(menu.defaultPrevented, 'left to the page or a menu module').to.equal(false);
    const select = new Event('selectstart', { bubbles: true, composed: true, cancelable: true });
    header.dispatchEvent(select);
    expect(select.defaultPrevented).to.equal(false);
    await pause(HOLD);
    expect(stateOf(grid).reordering.state).to.equal(null);
    // Any further move ends the press: it is not a drag.
    f.move(document.body, r.left + 11, r.top + 8);
    f.move(document.body, r.left + 200, r.top + 8);
    await grid.updateComplete;
    expect(stateOf(grid).reordering.state).to.equal(null);
  });

  it('a second finger replaces the first press, whose hold never arms', async () => {
    const grid = await mount();
    const header = headers(grid).get('name')!;
    const r = header.getBoundingClientRect();
    const a = finger();
    const b = finger();
    a.down(header, r.left + 10, r.top + 8);
    b.down(header, r.left + 30, r.top + 8);
    b.up(document.body, r.left + 30, r.top + 8);
    await pause(HOLD);
    expect(stateOf(grid).reordering.state).to.equal(null);
    expect(header.hasAttribute('data-dragging')).to.equal(false);
  });

  it('a header that stops being reorderable stops holding touches', async () => {
    const grid = await mount();
    grid.columnReordering = false;
    await settle(grid);
    const header = headers(grid).get('name')!;
    const r = header.getBoundingClientRect();
    const f = finger();
    f.down(header, r.left + 10, r.top + 8);
    await pause(HOLD);
    expect(stateOf(grid).reordering.state).to.equal(null);
    expect(touchMoveCancelled(header)).to.equal(false);
  });

  it('the resize handle claims its drag from the browser', async () => {
    const grid = await mount();
    const handle = headers(grid)
      .get('id')!
      .renderRoot.querySelector<HTMLElement>('[part~="resizable"]')!;
    const style = getComputedStyle(handle);
    expect(style.touchAction).to.equal('none');
    if (!matchMedia('(pointer: coarse)').matches) {
      // A mouse keeps the 3px handle, its bar hidden until the header is hovered.
      expect(handle.getBoundingClientRect().width).to.equal(3);
      expect(getComputedStyle(handle, '::after').backgroundColor).to.equal('rgba(0, 0, 0, 0)');
    }
  });

  it('on a coarse pointer the wide resize handle leaves the trailing button whole', async () => {
    const grid = await mount();
    const hs = headers(grid);
    const resizable = hs.get('id')!;
    const plain = hs.get('name')!;
    expect(resizable.hasAttribute('data-resizable')).to.equal(true);
    expect(plain.hasAttribute('data-resizable')).to.equal(false);
    const root = resizable.shadowRoot!;
    const padOf = (header: ApexGridHeader<TestData>) =>
      getComputedStyle(header.shadowRoot!.querySelector('[part~="content"]')!).paddingInlineEnd;
    const plainPad = padOf(plain);
    if (!matchMedia('(pointer: coarse)').matches) {
      expect(padOf(resizable), 'a fine pointer keeps the plain padding').to.equal(plainPad);
    }

    // The test browser has a fine pointer, so apply the coarse-pointer rules
    // as a touch device would: last, as the media query would let them win.
    const rules = root.adoptedStyleSheets.flatMap((sheet) => [...sheet.cssRules]);
    const coarse = rules.find(
      (rule): rule is CSSMediaRule =>
        rule instanceof CSSMediaRule && rule.conditionText.trim() === '(pointer: coarse)'
    )!;
    const touch = new CSSStyleSheet();
    touch.replaceSync([...coarse.cssRules].map((rule) => rule.cssText).join('\n'));
    for (const header of [resizable, plain]) {
      const shadow = header.shadowRoot!;
      shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, touch];
    }

    const handle = root.querySelector('[part~="resizable"]')!.getBoundingClientRect();
    const buttons = root.querySelectorAll('[part~="action"]');
    const button = buttons[buttons.length - 1].getBoundingClientRect();
    expect(handle.width).to.equal(16);
    // The button's 24px hit area reaches 4px past its 16px box.
    expect(button.right + 4, 'clear of the handle').to.be.at.most(handle.left + 0.5);
    for (const dx of [0, 4, 7, 10]) {
      const hit = root.elementFromPoint(button.left + button.width / 2 + dx, button.top + 8);
      expect(hit?.closest('[part~="action"]'), `a tap ${dx}px right of centre`).to.exist;
    }
    const edge = root.elementFromPoint(handle.right - 2, handle.top + handle.height / 2);
    expect(edge?.getAttribute('part'), 'the handle keeps its strip').to.equal('resizable');
    expect(padOf(plain), 'a column with no handle keeps its label room').to.equal(plainPad);
  });

  it('the resize handle takes clicks only beside a trailing button', async () => {
    const grid = await mount();
    // A tap goes to the nearest element that takes clicks, so a handle that
    // listens for them beside no button would pull touches off the label.
    const clickReachesHeader = () => {
      const header = headers(grid).get('id')!;
      let reached = 0;
      const count = () => reached++;
      header.addEventListener('click', count);
      header.renderRoot.querySelector<HTMLElement>('[part~="resizable"]')!.click();
      header.removeEventListener('click', count);
      return reached > 0;
    };
    expect(clickReachesHeader(), 'beside the kebab the handle keeps its click').to.equal(false);
    grid.columnMenu = false;
    await settle(grid);
    expect(clickReachesHeader(), 'beside no button it takes none').to.equal(true);
    grid.columns = grid.columns.map((c) => (c.key === 'id' ? { ...c, sort: true } : c));
    await settle(grid);
    expect(clickReachesHeader(), 'beside the sort button').to.equal(false);
  });
});

describe('Touch: whole-row reorder', function () {
  this.timeout(10000);
  afterEach(() => fixtureCleanup());

  const rowEl = (grid: Grid, index: number) => grid.rows[index] as unknown as HTMLElement;
  const cellOf = (grid: Grid, index: number) =>
    rowEl(grid, index).shadowRoot!.querySelector<HTMLElement>('apex-grid-cell')!;

  it('a quick swipe on a row is a pan: no drag', async () => {
    const grid = await mount({ rowReordering: { enabled: true, handle: false } });
    const cell = cellOf(grid, 0);
    const r = rowEl(grid, 0).getBoundingClientRect();
    const f = finger();
    f.down(cell, r.left + 20, r.top + 8);
    expect(touchMoveCancelled(cell)).to.equal(false);
    f.move(cell, r.left + 20, r.top + 8 + TOUCH_HOLD_SLOP_PX + 30);
    await pause(HOLD);
    f.move(cell, r.left + 20, r.top + 120);
    await grid.updateComplete;
    expect(stateOf(grid).rowReorder.dragging).to.equal(null);
    expect(stateOf(grid).rowReorder.ghost).to.equal(null);
    expect(ids(grid)).to.deep.equal([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('a long press arms the drag, holds the gesture and reorders', async () => {
    const grid = await mount({ rowReordering: { enabled: true, handle: false } });
    const cell = cellOf(grid, 0);
    const r0 = rowEl(grid, 0).getBoundingClientRect();
    const r1 = rowEl(grid, 1).getBoundingClientRect();
    const f = finger();
    f.down(cell, r0.left + 20, r0.top + 8);
    f.move(cell, r0.left + 22, r0.top + 10);
    expect(stateOf(grid).rowReorder.dragging, 'not before the hold').to.equal(null);
    await pause(HOLD);
    await grid.updateComplete;
    const reorder = stateOf(grid).rowReorder;
    expect(reorder.dragging, 'armed').to.equal(grid.pageItems[0]);
    expect(reorder.ghost).to.not.equal(null);
    expect(touchMoveCancelled(cell), 'the touch move is held').to.equal(true);

    f.move(cell, r0.left + 20, r1.top + r1.height * 0.75);
    await grid.updateComplete;
    await nextFrame();
    expect(ids(grid)).to.deep.equal([2, 1, 3, 4, 5, 6, 7, 8]);

    f.up(document.body, r0.left + 20, r1.top + r1.height * 0.75);
    expect(reorder.dragging).to.equal(null);
    expect(reorder.ghost).to.equal(null);
    expect(touchMoveCancelled(cell), 'released').to.equal(false);
  });

  it('a long press released where it rested drags nothing and opens the menu it held back', async () => {
    const grid = await mount({ rowReordering: { enabled: true, handle: false } });
    const cell = cellOf(grid, 1);
    const r = rowEl(grid, 1).getBoundingClientRect();
    const reached = menusReaching(grid);
    const f = finger();
    f.down(cell, r.left + 20, r.top + 8);
    await pause(HOLD);
    expect(stateOf(grid).rowReorder.dragging, 'armed').to.equal(grid.pageItems[1]);
    expect(longPressMenu(cell, r.left + 20, r.top + 8).defaultPrevented).to.equal(true);
    expect(reached).to.have.length(0);
    f.move(cell, r.left + 24, r.top + 10);
    f.up(cell, r.left + 24, r.top + 10);
    expect(stateOf(grid).rowReorder.dragging).to.equal(null);
    expect(ids(grid)).to.deep.equal([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(reached, 'replayed on the row at the press point').to.deep.equal([
      { x: r.left + 20, y: r.top + 8 },
    ]);
  });

  it('a long press that moves the row opens no menu', async () => {
    const grid = await mount({ rowReordering: { enabled: true, handle: false } });
    const cell = cellOf(grid, 0);
    const r0 = rowEl(grid, 0).getBoundingClientRect();
    const r1 = rowEl(grid, 1).getBoundingClientRect();
    const reached = menusReaching(grid);
    const f = finger();
    f.down(cell, r0.left + 20, r0.top + 8);
    await pause(HOLD);
    longPressMenu(cell, r0.left + 20, r0.top + 8);
    f.move(cell, r0.left + 20, r1.top + r1.height * 0.75);
    await grid.updateComplete;
    await nextFrame();
    f.up(document.body, r0.left + 20, r1.top + r1.height * 0.75);
    expect(ids(grid)).to.deep.equal([2, 1, 3, 4, 5, 6, 7, 8]);
    expect(reached).to.have.length(0);
  });

  it('a pen on a desktop drags a whole row at once', async () => {
    const grid = await mount({ rowReordering: { enabled: true, handle: false } });
    const cell = cellOf(grid, 0);
    const r0 = rowEl(grid, 0).getBoundingClientRect();
    await withTouchPoints(0, async () => {
      const f = finger('pen');
      f.down(cell, r0.left + 20, r0.top + 8);
      f.move(cell, r0.left + 20, r0.top + 20);
      expect(stateOf(grid).rowReorder.dragging, 'no hold').to.equal(grid.pageItems[0]);
      f.up(document.body, r0.left + 20, r0.top + 20);
      expect(stateOf(grid).rowReorder.dragging).to.equal(null);
    });
  });

  it('a second finger replaces the first press, whose hold never arms', async () => {
    const grid = await mount({ rowReordering: { enabled: true, handle: false } });
    const r0 = rowEl(grid, 0).getBoundingClientRect();
    const r1 = rowEl(grid, 1).getBoundingClientRect();
    const a = finger();
    const b = finger();
    a.down(cellOf(grid, 0), r0.left + 20, r0.top + 8);
    b.down(cellOf(grid, 1), r1.left + 20, r1.top + 8);
    b.up(document.body, r1.left + 20, r1.top + 8);
    await pause(HOLD);
    expect(stateOf(grid).rowReorder.dragging).to.equal(null);
    expect(stateOf(grid).rowReorder.ghost).to.equal(null);
  });

  it('the grip of handle mode drags at once, and holds no touches itself', async () => {
    const grid = await mount({ rowReordering: { enabled: true, handle: false } });
    grid.rowReordering = { enabled: true };
    await settle(grid);
    const row = rowEl(grid, 0);
    const grip = row.shadowRoot!.querySelector<HTMLElement>('[part="reorder-handle"]')!;
    const r = row.getBoundingClientRect();
    const f = finger();
    f.down(grip, r.left + 8, r.top + 8);
    f.move(row, r.left + 8, r.top + 20);
    await grid.updateComplete;
    expect(stateOf(grid).rowReorder.dragging, 'no long press').to.equal(grid.pageItems[0]);
    // The grip claims the gesture with `touch-action: none`; the grid adds no
    // touch-move listener of its own in handle mode.
    expect(touchMoveCancelled(row)).to.equal(false);
    f.up(document.body, r.left + 8, r.top + 20);
    expect(stateOf(grid).rowReorder.dragging).to.equal(null);
  });

  it('a mouse press on a whole row still drags past the threshold at once', async () => {
    const grid = await mount({ rowReordering: { enabled: true, handle: false } });
    const cell = cellOf(grid, 0);
    const r = rowEl(grid, 0).getBoundingClientRect();
    const pe = (type: string, y: number) =>
      new PointerEvent(type, {
        bubbles: true,
        composed: true,
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: r.left + 20,
        clientY: y,
      });
    cell.dispatchEvent(pe('pointerdown', r.top + 8));
    cell.dispatchEvent(pe('pointermove', r.top + 20));
    await grid.updateComplete;
    expect(stateOf(grid).rowReorder.dragging).to.equal(grid.pageItems[0]);
    document.body.dispatchEvent(pe('pointerup', r.top + 20));
    expect(stateOf(grid).rowReorder.dragging).to.equal(null);
  });
});
