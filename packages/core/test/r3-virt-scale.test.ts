import { expect } from '@open-wc/testing';
import { BodyScale, type ScaledVirtualizer } from '../src/components/virtualizer-scale.js';

// The scale's reading of scrolls on bodies too tall to render a grid for in a
// test (3,000,000 and 10,000,000 rows of 36px). A stand-in for the upstream
// virtualizer wraps a real scroll container, and the scale hooks it as it
// hooks upstream's; a scroll is read as upstream reads one, through
// `_updateView`. Each page of the shift starts `height - step` px further down
// the scroll range, which shrinks as the body grows (about 7,400px at 3M rows,
// 2,200px at 10M), so many neighbouring pages hold one scroll offset. A
// script's relative scroll of a few thousand px just after the view entered a
// new page must still move the rows about that far, not start from the page
// the share of the range points at, at the far end of the holding pages.

const ROW = 36;
/**
 * The page steps the rows may move past a relative scroll that leaves its
 * page: one for every `height - step` px (or part of that) it ran past it.
 */
const STEPS = 2;

function harness(rows: number) {
  const scroller = document.createElement('div');
  Object.assign(scroller.style, { height: '600px', width: '300px', overflow: 'auto' });
  const content = document.createElement('div');
  scroller.append(content);
  document.body.append(scroller);
  const virtualizer: ScaledVirtualizer = {
    _scrollerController: { element: scroller, scrollLeft: 0, correctScrollError: () => {} },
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
  virtualizer._sizeHostElement({ width: null, height: rows * ROW });
  /** Scrolls to `top` as the user or a script does, then lets the scale read it. */
  const scrollTo = (top: number) => {
    scroller.scrollTop = top;
    virtualizer._updateView();
  };
  return {
    scale,
    range: () => scroller.scrollHeight - scroller.clientHeight,
    /** Where the view's top edge is in the body, in px. */
    offset: () => scroller.scrollTop + scale.shift,
    scrollTo,
    scrollBy: (delta: number) => scrollTo(scroller.scrollTop + delta),
    remove: () => scroller.remove(),
  };
}

type Harness = ReturnType<typeof harness>;

/**
 * Scrolls by wheel-sized steps of `notch` px until the shift changes, so the
 * view sits just inside the next page. Returns the shift one page moved.
 */
function enterNextPage(view: Harness, notch: number): number {
  const start = view.scale.shift;
  for (let i = 0; i < 200 && view.scale.shift === start; i++) view.scrollBy(notch);
  expect(view.scale.shift, 'a page change').to.not.equal(start);
  return Math.abs(view.scale.shift - start);
}

/**
 * From several places, crosses a page with wheel steps going one way, then
 * makes one relative scroll of `delta` px the other way (or the same way),
 * and returns what each moved the view by, in body px, with the page step.
 */
function crossThenScroll(view: Harness, notch: number, delta: number) {
  const moves: number[] = [];
  let step = 0;
  for (const fraction of [0.12, 0.3, 0.45, 0.55, 0.62, 0.7, 0.8, 0.9]) {
    view.scrollTo(Math.round(view.range() * fraction));
    step = enterNextPage(view, notch);
    const before = view.offset();
    view.scrollBy(delta);
    moves.push(view.offset() - before);
  }
  return { moves, step };
}

function expectNearOneForOne(moves: number[], delta: number, step: number) {
  for (const moved of moves) {
    expect(Math.sign(moved), `${moved} moved the way of ${delta}`).to.equal(Math.sign(delta));
    expect(Math.abs(moved), `${moved} for ${delta}`).to.be.at.least(Math.abs(delta) - ROW);
    expect(Math.abs(moved), `${moved} for ${delta}: at most two page steps more`).to.be.at.most(
      Math.abs(delta) + STEPS * step + ROW
    );
  }
}

describe('a relative scroll just after a page change in a very tall scaled body', () => {
  let view: Harness | undefined;
  afterEach(() => view?.remove());

  for (const [rows, delta] of [
    [3_000_000, 4000],
    [3_000_000, 8000],
    [10_000_000, 4000],
  ]) {
    it(`moves ${rows} rows about ${delta}px back after crossing a page going down`, () => {
      view = harness(rows);
      const { moves, step } = crossThenScroll(view, 1200, -delta);
      expectNearOneForOne(moves, -delta, step);
    });

    it(`moves ${rows} rows about ${delta}px down after crossing a page going up`, () => {
      view = harness(rows);
      const { moves, step } = crossThenScroll(view, -1200, delta);
      expectNearOneForOne(moves, delta, step);
    });
  }

  it('keeps moving the rows the way of a scroll longer than two page spans', () => {
    view = harness(10_000_000);
    for (const delta of [-30_000, 30_000]) {
      const { moves } = crossThenScroll(view, delta < 0 ? 1200 : -1200, delta);
      for (const moved of moves) {
        expect(Math.sign(moved), `${moved} for ${delta}`).to.equal(Math.sign(delta));
        expect(Math.abs(moved), `${moved} for ${delta}`).to.be.at.least(Math.abs(delta) - ROW);
      }
    }
  });
});

describe('a jump in a very tall scaled body', () => {
  let view: Harness | undefined;
  afterEach(() => view?.remove());

  // A scroll of up to a page's height (100,000px here, 1.2% of the range) is
  // read from where the view is, like any relative scroll; one this far is
  // read as a jump wherever it starts.
  it('lands on the same rows from above, from below and from 5% of the range away', () => {
    const rows = 10_000_000;
    view = harness(rows);
    const v = view;
    const firstAt = (fraction: number, from: number) => {
      v.scrollTo(Math.round(v.range() * from));
      // A wheel turn first, so the jump starts from wherever wheels left the view.
      v.scrollBy(1200);
      v.scrollTo(Math.round(v.range() * fraction));
      return Math.floor(v.offset() / ROW);
    };
    for (const fraction of [0.25, 0.5, 0.8]) {
      const fromAbove = firstAt(fraction, 0);
      const fromBelow = firstAt(fraction, 1);
      const fromNear = firstAt(fraction, fraction + 0.05);
      expect(Math.abs(fromAbove - fromBelow), `${fraction}: above vs below`).to.be.at.most(2);
      expect(Math.abs(fromAbove - fromNear), `${fraction}: above vs 5% below`).to.be.at.most(2);
      expect(fromAbove / rows, `${fraction}: in proportion`).to.be.closeTo(fraction, 0.01);
    }
  });
});
