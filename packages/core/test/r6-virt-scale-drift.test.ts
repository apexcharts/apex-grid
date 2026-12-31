import { virtualizerRef } from '@lit-labs/virtualizer/virtualize.js';
import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import type ApexVirtualizer from '../src/components/virtualizer.js';
import {
  BodyScale,
  MAX_BODY_HEIGHT,
  type ScaledVirtualizer,
} from '../src/components/virtualizer-scale.js';
import { settle } from './utils/settle.js';

// Upstream's scroll corrections on a scaled body (src/components/virtualizer-scale.ts).
// Upstream's own estimate put every row past the rendered ones a row too far
// down, so through a session of drags its correction grew by a row a frame
// until the view reached either end of the body. The scale corrects that
// estimate (`#mend`), and a real drag then asks for no correction at all.
// Any correction still asked for (uneven rows, rows measured late) moves the
// rows on a middle page and leaves the scrollbar where the user or a script
// put it: the scrollbar of a drag stays under the pointer however large the
// corrections are, and the next scroll is read from the scrollbar, so
// repeated relative scrolls move the rows as one scroll alone does. The
// stand-in below asks for corrections like the ones the old estimate made.

const ROW = 36;
/** About what one frame of a slow drag scrolls at 3,000,000 rows (3 track px). */
const FRAME = 28_000;
/** Upstream's correction once its estimate is off by about half a view and its overhang. */
const ERROR = -1450;

/** The pages of the shift for a body `total` px tall, as the scale sets them. */
function pagesOf(total: number) {
  const count = Math.ceil(total / 100_000);
  return { height: total / count, step: Math.ceil(total - MAX_BODY_HEIGHT) / (count - 2) };
}

/**
 * A stand-in for the upstream virtualizer over a real scroll container, hooked
 * by the scale as upstream is. A frame is read the way upstream reads one: the
 * scroll, the layout sizing the host, its scroll correction, and the view read
 * after it.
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
  return {
    scroller,
    ...pagesOf(total),
    shift: () => scale.shift,
    range: () => scroller.scrollHeight - scroller.clientHeight,
    /** Where the view's top edge is in the body, in px. */
    offset: () => scroller.scrollTop + scale.shift,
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

describe('repeated long relative scrolls in a very tall scaled body', () => {
  let view: Harness | undefined;
  afterEach(() => view?.remove());

  // A relative scroll that leaves its page moves the rows one page step for
  // every `height - step` px (about 2,200 here) it ran past the page, so one
  // of 4,000px moves them at most two page steps more than the scroll. Each
  // one after the first starts where upstream's correction left the view,
  // which on these pages is past the end of the page more often than not.
  it('moves the rows at most two page steps more than each scroll, after every correction', () => {
    view = harness(10_000_000);
    const v = view;
    const delta = 4000;
    const off: string[] = [];
    for (const fraction of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
      v.scrollTo(Math.round(v.range() * fraction));
      v.correct(ERROR);
      for (let i = 0; i < 12; i++) {
        const before = v.offset();
        v.scrollTo(v.scroller.scrollTop + delta);
        v.correct(ERROR);
        const moved = v.offset() - before;
        if (moved < delta - ROW || moved > delta + 2 * v.step - ERROR) {
          off.push(
            `${fraction} #${i}: ${Math.round(moved)} (${(moved / v.step).toFixed(2)} steps)`
          );
        }
      }
    }
    expect(off, 'scrolls that moved the rows otherwise').to.eql([]);
  });
});

describe('drag passes in one session on a very tall scaled body', () => {
  let view: Harness | undefined;
  afterEach(() => view?.remove());

  /**
   * Drags `passes` times from different places, `frames` frames down and back
   * each, with a correction that grows by a row for every frame forward, as
   * upstream's did. Returns the frames whose scrollTop slipped off what was
   * written, and those whose rows moved against the drag.
   */
  function session(v: Harness, passes: number, frames: number) {
    let forward = 0;
    const off: string[] = [];
    const back: string[] = [];
    let largest = 0;
    for (let pass = 0; pass < passes; pass++) {
      const start = Math.round(v.range() * (0.1 + 0.15 * pass));
      v.scrollTo(start);
      const step = (i: number, way: number) => {
        if (way > 0) forward++;
        const error = ERROR - ROW * forward;
        largest = Math.max(largest, -error);
        const written = start + i * FRAME;
        const before = v.offset();
        v.scrollTo(written);
        v.correct(error);
        const read = v.scroller.scrollTop;
        if (Math.abs(read - written) > v.step / 2) off.push(`${pass}/${i}: ${read - written}`);
        if ((v.offset() - before) * way <= 0) back.push(`${pass}/${i}: ${v.offset() - before}`);
      };
      for (let i = 1; i <= frames; i++) step(i, 1);
      for (let i = frames - 1; i >= 0; i--) step(i, -1);
    }
    return { off, back, largest };
  }

  for (const rows of [3_000_000, 10_000_000]) {
    it(`keeps scrollTop where every pass wrote it at ${rows} rows`, () => {
      view = harness(rows);
      const { off, back, largest } = session(view, 4, 80);
      // Late in the session the correction is larger than the room a frame
      // leaves before the end of the page it lands on (under 7,500px here).
      expect(largest, 'the largest correction').to.be.greaterThan(10_000);
      expect(off, 'frames whose scrollTop slipped off what was written').to.eql([]);
      expect(back, 'frames that moved the rows against the drag').to.eql([]);
    });
  }

  it('moves the rows by the correction and leaves the scrollbar where it was', () => {
    view = harness(3_000_000);
    const v = view;
    v.scrollTo(Math.round(v.range() * 0.4));
    for (const error of [ERROR, -10_000, -40_000, 6000]) {
      for (let i = 1; i <= 6; i++) {
        v.scrollTo(v.scroller.scrollTop + FRAME);
        const top = v.scroller.scrollTop;
        const before = v.offset();
        v.correct(error);
        expect(v.offset() - before, `frame ${i}, error ${error}`).to.be.closeTo(-error, 1);
        expect(v.scroller.scrollTop, `frame ${i}, error ${error}: scrollTop`).to.equal(top);
      }
    }
  });

  // Where a drag turns, its first frames back stay on the page the last
  // frame forward landed on, and each can be corrected again: upstream's old
  // estimate did so, late in a session, by more than a page step over three
  // frames.
  it('keeps the scrollbar where a drag turning on one page put it, however the corrections add up', () => {
    view = harness(3_000_000);
    const v = view;
    const error = -40_000;
    const start = Math.round(v.range() * 0.4);
    v.scrollTo(start);
    const frames: string[] = [];
    let previous = start;
    for (const i of [1, 2, 3, 4, 3, 2, 1, 0]) {
      const written = start + i * FRAME;
      const before = v.offset();
      v.scrollTo(written);
      const shift = v.shift();
      v.correct(error);
      const read = v.scroller.scrollTop;
      if (Math.abs(read - written) > 0.5) frames.push(`${i}: scrollTop ${read - written}`);
      if (Math.abs(v.shift() - shift + error) > 1) frames.push(`${i}: rows ${v.shift() - shift}`);
      // The first three frames back stay on the page: the scroll one for one.
      const moved = v.offset() - before;
      if (i > 0 && written < previous && Math.abs(moved - (written - previous) + error) > 1) {
        frames.push(`${i}: moved ${moved}`);
      }
      previous = written;
    }
    expect(frames, 'frames whose scrollbar or rows moved otherwise').to.eql([]);
  });

  // Upstream can re-anchor on the rows it rendered before a jump and correct
  // by the whole jump; the rows then go back there, and the scrollbar with
  // them, so it never points a page or more from the rows on screen.
  it('follows a correction of a page step or more with the scrollbar', () => {
    view = harness(10_000_000);
    const v = view;
    v.scrollTo(Math.round(v.range() * 0.4));
    v.correct(ERROR);
    const top = v.scroller.scrollTop;
    const offset = v.offset();
    v.scrollTo(top + 5 * FRAME);
    const error = v.offset() - offset;
    expect(error, 'the jump').to.be.greaterThan(v.step);
    v.correct(error);
    expect(v.offset(), 'the rows back where they were').to.be.closeTo(offset, 1);
    expect(Math.abs(v.scroller.scrollTop - top), 'the scrollbar back near them').to.be.lessThan(
      v.step
    );
  });
});

describe('scripted drag passes on a grid of 3,000,000 rows', function () {
  this.timeout(120_000);
  afterEach(() => fixtureCleanup());

  async function scaledGrid() {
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
    return { grid, body, height, range: grid.scrollHeight - grid.clientHeight };
  }

  // Before the scale corrected upstream's estimate, its correction grew by a
  // row with every frame forward, by about 2,900px over a pass of 80 frames,
  // and only reaching an end of the body reset it: from the second pass on it
  // carried the view past the end of its page on most frames.
  it('reads scrollTop back within half a page step of what was written in every pass', async () => {
    const { grid, height, range } = await scaledGrid();
    const { step } = pagesOf(3_000_000 * height);
    const off: string[] = [];
    for (const [pass, fraction] of [0.1, 0.4, 0.25].entries()) {
      const start = Math.round(range * fraction);
      grid.scrollTop = start;
      await settle(grid);
      const frameAt = async (i: number) => {
        const written = start + i * FRAME;
        grid.scrollTop = written;
        for (let f = 0; f < 3; f++) await nextFrame();
        const slip = grid.scrollTop - written;
        if (Math.abs(slip) > step / 2) off.push(`${pass}/${i}: ${slip}`);
      };
      for (let i = 1; i <= 80; i++) await frameAt(i);
      for (let i = 79; i >= 0; i--) await frameAt(i);
    }
    expect(off, 'frames whose scrollTop slipped off what was written').to.eql([]);
  });

  // Every frame of the drag is a jump past the rendered rows, which the
  // layout anchors on its estimate of where the next rows sit. Upstream's put
  // them a row too far down on every jump forward, so the rows drifted off
  // their place a row a frame and, past half the view, it corrected the
  // scroll on every frame, forward and back.
  it('draws every row at its place and asks for no scroll correction through a drag pass', async () => {
    const { grid, body, height, range } = await scaledGrid();
    const upstream = (body as unknown as Record<symbol, ScaledVirtualizer>)[virtualizerRef];
    const corrections: number[] = [];
    const correct = upstream._correctScrollError;
    upstream._correctScrollError = () => {
      if (upstream._scrollError) corrections.push(Math.round(upstream._scrollError.top));
      correct.call(upstream);
    };
    const start = Math.round(range * 0.3);
    grid.scrollTop = start;
    await settle(grid);
    const misplaced: string[] = [];
    const frameAt = async (i: number) => {
      grid.scrollTop = start + i * FRAME;
      for (let f = 0; f < 3; f++) await nextFrame();
      // A row's place in the body: where it is drawn in the body element,
      // plus the shift the body element reports.
      const top = body.getBoundingClientRect().top - body.scrollTop;
      for (const row of body.querySelectorAll('apex-grid-row')) {
        const { index } = row as Element & { index: number };
        const off = row.getBoundingClientRect().top - top - index * height;
        if (Math.abs(off) > 1) {
          misplaced.push(`${i}: row ${index} ${Math.round(off)}px off`);
          break;
        }
      }
    };
    for (let i = 1; i <= 80; i++) await frameAt(i);
    for (let i = 79; i >= 0; i--) await frameAt(i);
    expect(misplaced, 'frames with a row off its place').to.eql([]);
    expect(corrections, 'scroll corrections upstream asked for').to.eql([]);
  });
});
