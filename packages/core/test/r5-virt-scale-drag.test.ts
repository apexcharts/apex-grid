import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import type ApexVirtualizer from '../src/components/virtualizer.js';
import {
  BodyScale,
  MAX_BODY_HEIGHT,
  type ScaledVirtualizer,
} from '../src/components/virtualizer-scale.js';
import { settle } from './utils/settle.js';

// A slow scrollbar drag on a scaled body (src/components/virtualizer-scale.ts),
// or a script setting `scrollTop` frame by frame (a custom scrollbar, two
// synced grids): every frame is a jump from close by, which lands near the far
// end of a page. The layout can then correct the scroll by how far its
// estimate of the rows it rendered was off: upstream's own estimate did, by
// about 1,450px at a 900px view, until the scale corrected it. A correction
// must not change the page, which would scroll back by a whole page step and
// leave the scrollbar off the pointer.

const ROW = 36;
/**
 * What upstream asked for after each drag frame in Chromium, Firefox and
 * WebKit, before its estimate was corrected.
 */
const ERROR = -1450;
/** About what one frame of a slow drag scrolls at 3,000,000 rows (3 track px). */
const FRAME = 28_000;

/** The pages of the shift for a body `total` px tall, as the scale sets them. */
function pagesOf(total: number) {
  const count = Math.ceil(total / 100_000);
  return { height: total / count, step: Math.ceil(total - MAX_BODY_HEIGHT) / (count - 2) };
}

/**
 * A stand-in for the upstream virtualizer over a real scroll container, hooked
 * by the scale as upstream is. A frame is read the way upstream reads one:
 * the scroll, the layout sizing the host, its scroll correction, and the
 * scroll event the correction makes.
 */
function harness(rows: number) {
  const scroller = document.createElement('div');
  Object.assign(scroller.style, { height: '600px', width: '300px', overflow: 'auto' });
  const content = document.createElement('div');
  scroller.append(content);
  document.body.append(scroller);
  const total = rows * ROW;
  const virtualizer: ScaledVirtualizer = {
    _scrollerController: {
      element: scroller,
      scrollLeft: 0,
      correctScrollError: (to) => scroller.scrollTo(to),
    },
    _childrenPos: null,
    _scrollError: null,
    _updateView: () => {},
    _positionChildren: () => {},
    _sizeHostElement: (size) => {
      content.style.height = `${size?.height ?? 0}px`;
    },
    _correctScrollError: () => {},
  };
  const scale = new BodyScale();
  scale.attach(virtualizer);
  virtualizer._sizeHostElement({ width: null, height: total });
  const offset = () => scroller.scrollTop + scale.shift;
  return {
    scroller,
    ...pagesOf(total),
    shift: () => scale.shift,
    range: () => scroller.scrollHeight - scroller.clientHeight,
    /** Where the view's top edge is in the body, in px. */
    offset,
    /** Scrolls to `top` as the user or a script does, and lets the scale read it. */
    scrollTo(top: number) {
      scroller.scrollTop = top;
      virtualizer._updateView();
    },
    /** Upstream's scroll correction by `error`, as its layout asks for one. */
    correct(error: number) {
      virtualizer._sizeHostElement({ width: null, height: total });
      virtualizer._scrollError = { top: error, left: 0 };
      virtualizer._correctScrollError();
      virtualizer._updateView();
    },
    remove: () => scroller.remove(),
  };
}

type Harness = ReturnType<typeof harness>;

/**
 * Drags from 20% of the range by `frame` px a frame for `frames` frames and
 * back, with upstream's correction after each, and returns where scrollTop
 * read back against what was written, and the rows moving against the drag.
 */
function drag(view: Harness, frame: number, frames: number) {
  const start = Math.round(view.range() * 0.2);
  view.scrollTo(start);
  const off: string[] = [];
  const back: string[] = [];
  const step = (i: number, way: number) => {
    const written = start + i * frame;
    const before = view.offset();
    view.scrollTo(written);
    view.correct(ERROR);
    const read = view.scroller.scrollTop;
    if (Math.abs(read - written) > view.step / 2) off.push(`${i}: ${read - written}`);
    if ((view.offset() - before) * way <= 0) back.push(`${i}: ${view.offset() - before}`);
  };
  for (let i = 1; i <= frames; i++) step(i, 1);
  for (let i = frames - 1; i >= 0; i--) step(i, -1);
  return { off, back };
}

describe('a slow drag in a very tall scaled body', () => {
  let view: Harness | undefined;
  afterEach(() => view?.remove());

  for (const rows of [3_000_000, 10_000_000]) {
    it(`reads scrollTop back within half a page step of what was written at ${rows} rows`, () => {
      view = harness(rows);
      const { off, back } = drag(view, FRAME, 80);
      expect(off, 'frames whose scrollTop slipped off what was written').to.eql([]);
      expect(back, 'frames that moved the rows against the drag').to.eql([]);
    });
  }

  it('moves the rows by exactly the correction, small or large', () => {
    view = harness(3_000_000);
    const v = view;
    for (const error of [ERROR, -10_000, 6000]) {
      v.scrollTo(Math.round(v.range() * 0.4));
      for (let i = 1; i <= 12; i++) {
        v.scrollTo(Math.round(v.range() * 0.4) + i * FRAME);
        const before = v.offset();
        v.correct(error);
        expect(v.offset() - before, `frame ${i}, error ${error}`).to.be.closeTo(-error, 1);
      }
    }
  });

  it('keeps wheel steps one for one after a correction left the view past its page', () => {
    view = harness(3_000_000);
    const v = view;
    const pastPage = () => Math.floor(v.offset() / v.height) !== Math.round(v.shift() / v.step);
    const start = Math.round(v.range() * 0.2);
    v.scrollTo(start);
    for (let i = 1; i <= 80 && !pastPage(); i++) {
      v.scrollTo(start + i * FRAME);
      v.correct(ERROR);
    }
    expect(pastPage(), 'a correction carried the view past its page').to.equal(true);
    const shift = v.shift();
    const errors: number[] = [];
    for (let i = 0; i < 120; i++) {
      const before = v.offset();
      v.scrollTo(v.scroller.scrollTop + 1200);
      if (Math.abs(v.offset() - before - 1200) > 1) errors.push(v.offset() - before);
    }
    expect(v.shift(), 'a page change on the way').to.not.equal(shift);
    expect(errors, 'wheel steps that moved the rows by other than 1200px').to.eql([]);
  });
});

describe('a scripted drag on a grid of 3,000,000 rows', function () {
  this.timeout(60_000);
  afterEach(() => fixtureCleanup());

  // The real layout, before the scale corrected its estimate, made the
  // correction itself, growing over the first frames of a drag until it
  // reached about half a view and the rows it renders past it.
  it('reads scrollTop back within half a page step of what was written', async () => {
    ApexGrid.register();
    const host = document.createElement('div');
    host.style.height = '600px';
    const data = Array.from({ length: 3_000_000 }, (_, id) => ({ id }));
    const grid = await fixture<ApexGrid<{ id: number }>>(
      html`<apex-grid .data=${data} .columns=${[{ key: 'id' }]}></apex-grid>`,
      { parentNode: host }
    );
    await settle(grid);
    const body = grid.renderRoot.querySelector('apex-virtualizer') as ApexVirtualizer;
    expect(Number.parseFloat(body.style.minHeight), 'scaled').to.equal(MAX_BODY_HEIGHT);
    const height = grid.renderRoot.querySelector('apex-grid-row')!.getBoundingClientRect().height;
    const { step } = pagesOf(3_000_000 * height);
    const start = Math.round((grid.scrollHeight - grid.clientHeight) * 0.2);
    grid.scrollTop = start;
    await settle(grid);
    const off: string[] = [];
    const frameAt = async (i: number) => {
      const written = start + i * FRAME;
      grid.scrollTop = written;
      for (let f = 0; f < 3; f++) await nextFrame();
      const slip = grid.scrollTop - written;
      if (Math.abs(slip) > step / 2) off.push(`${i}: ${slip}`);
    };
    for (let i = 1; i <= 80; i++) await frameAt(i);
    for (let i = 79; i >= 0; i--) await frameAt(i);
    expect(off, 'frames whose scrollTop slipped off what was written').to.eql([]);
  });
});
