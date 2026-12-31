/**
 * The tallest the upstream virtualizer makes its host:
 * `Virtualizer._sizeHostElement` clamps the host to this height, the most it
 * found every browser lays out.
 */
export const MAX_BODY_HEIGHT = 8_200_000;

/** About how much of the body, in px of row height, one page of the shift covers. */
const PAGE_HEIGHT = 100_000;

/** What the upstream layout renders past each end of the view (`BaseLayout._overhang`). */
const OVERHANG = 1000;

/** One rendered row's place, as the upstream layout reports it. */
interface ChildPosition {
  top: number;
  left: number;
  [key: string]: unknown;
}

/** The private members of upstream's `FlowLayout` the scale corrects (see `#mend`). */
interface EstimatingLayout {
  /** First and last rendered item, -1 while nothing is rendered. */
  _first: number;
  _last: number;
  _metricsCache: { averageChildSize: number; averageMarginSize: number };
  /** Where item `index`, not rendered, is estimated to start, in body px. */
  _estimatePosition(index: number): number;
}

/** The private members of upstream's `Virtualizer` the scale hooks into. */
export interface ScaledVirtualizer {
  /** The layout, once upstream has loaded it. */
  _layout?: EstimatingLayout | null;
  /** Wraps the scroll container (`element`, the grid host). Null while disconnected. */
  _scrollerController: {
    element: HTMLElement;
    scrollLeft: number;
    /** Scrolls the host with `to` as given, as native `scrollTo` options. */
    correctScrollError(to: { top: number; left: number; behavior?: ScrollBehavior }): void;
  } | null;
  /** The rendered rows' places from the latest layout, by item index. */
  _childrenPos: Map<number, ChildPosition> | null;
  /** A scroll correction the layout asked for, in body px. */
  _scrollError: { top: number; left: number } | null;
  /** Reads the view (`hostElement.scrollTop` among it) into the layout. */
  _updateView(): void;
  _positionChildren(positions: Map<number, ChildPosition> | null): void;
  _sizeHostElement(size: { width: number | null; height: number | null } | null): void;
  _correctScrollError(): void;
}

/** How the shift steps through the body, for a given total height. */
interface Pages {
  /** The last page's shift, the most the content moves up. */
  max: number;
  /** Index of the last page. */
  last: number;
  /** Height of one page, in body px. */
  height: number;
  /** Shift added per page. */
  step: number;
  /** How far a shift may drift from its page's own before it is set again. */
  slack: number;
}

/**
 * Pages for a body `total` px tall. The first page has no shift and the last
 * has `max`, so the two ends of the scroll range stay the two ends of the
 * body. Every other page starts `height - step` px further down the scroll
 * range than the one before it, and it is sized so a page can always be
 * scrolled through without reaching either end of the range: the first page
 * and the last two pages' worth of the range hold the edges.
 */
function pagesFor(total: number): Pages {
  const max = Math.ceil(total - MAX_BODY_HEIGHT);
  const last = Math.max(1, Math.ceil(total / PAGE_HEIGHT) - 2);
  const height = total / (last + 2);
  const step = max / last;
  // Under half a step, so no shift fits two pages, and under half of what a
  // page moves down the range, so a page's scroll offsets stay in range.
  const slack = Math.max(0, Math.min(step, height - step) / 2);
  return { max, last, height, step, slack };
}

function pageOf(pages: Pages, offset: number): number {
  return Math.min(pages.last, Math.max(0, Math.floor(offset / pages.height)));
}

function shiftOf(pages: Pages, page: number): number {
  return page >= pages.last ? pages.max : Math.round(page * pages.step);
}

/** Whether the view at body `offset` may keep `shift`. */
function fits(pages: Pages, shift: number, offset: number): boolean {
  const page = pageOf(pages, offset);
  if (page === 0) return shift === 0;
  if (page === pages.last) return shift === pages.max;
  return Math.abs(shift - page * pages.step) <= pages.slack;
}

/**
 * Scrolls `scroller` to `top` at once. A scroll the scale makes must land
 * before it is read back, so it does not follow a CSS `scroll-behavior:
 * smooth` on the grid host, which would animate it from where it started.
 */
function scrollInstantly(scroller: HTMLElement, top: number): void {
  scroller.scrollTo({ top, behavior: 'instant' });
}

/** The grid hosts whose scrolling a scaled body follows. */
const scales = new WeakMap<Element, BodyScale>();

/** The scale following `scroller`'s scrolling, while it scales a body. */
export function scaleOf(scroller: Element | null): BodyScale | undefined {
  // A WeakMap answers undefined for null.
  const scale = scales.get(scroller as Element);
  return scale?.active ? scale : undefined;
}

/**
 * Lets the body grow past {@link MAX_BODY_HEIGHT}.
 *
 * Upstream sizes its host to the rows' total height clamped to
 * {@link MAX_BODY_HEIGHT}, and scrolls nothing past it. Above the clamp the
 * host stays at the clamp and the rendered rows sit {@link shift} px above
 * their place in the body: the layout keeps working in body px (a row's
 * place among all rows), which is its offset in the host plus the shift.
 *
 * The shift moves in pages, so scrolling stays one pixel for one pixel: a
 * wheel, a key, a reveal moves the rows by exactly what it scrolled. When the
 * view crosses into another page the shift changes along with a scroll by the
 * same amount the other way, so nothing on screen moves. A jump, a long
 * scroll past the current page such as a scrollbar drag or a script setting
 * `scrollTop` makes, lands on a page that holds the scroll offset reached
 * instead, without scrolling again: the pages step through the body in
 * proportion to the scroll range, so the scrollbar still spans every row and
 * its two ends are the first and the last row. The scrolls the grid makes
 * itself go through {@link place} or {@link excuse}, so they are never read
 * as a jump. Between the first and the last page, the scroll corrections
 * upstream asks for move the rows through the shift instead and leave the
 * scrollbar where it was (see `#correct`), and the layout's estimate for
 * rows past the rendered ones, which every jump forward anchors on, is
 * corrected so a drag does not make it drift (see `#mend`).
 *
 * Below the clamp the shift is 0 and every hook passes straight through to
 * upstream: nothing changes for a body that fits.
 */
export class BodyScale {
  /** The body's total height, in body px, as the layout last sized it. */
  #total = 0;
  /** The page's shift: what the pages are chosen and kept by. */
  #shift = 0;
  /**
   * The scroll corrections upstream asked for since the page's shift was
   * set, in body px and under a page step, which move the rows on top of it
   * (see `#correct`). Back to 0 whenever the shift is set.
   */
  #drift = 0;
  /** The scroll offset the latest scroll was read at, plus any scroll this made since. */
  #last = 0;
  #virtualizer: ScaledVirtualizer | null = null;
  /** The layout whose estimate is corrected, once upstream has loaded it. */
  #layout: EstimatingLayout | null = null;

  /** How far above their place in the body the rows are drawn. */
  public get shift(): number {
    return this.#shift + this.#drift;
  }

  /** The body's total height in body px, as the layout last sized it. */
  public get total(): number {
    return this.#total;
  }

  /** Whether the body is taller than its host can be. */
  public get active(): boolean {
    return this.#total > MAX_BODY_HEIGHT;
  }

  /**
   * Hooks into `virtualizer`, once per upstream instance. Upstream runs these
   * hooks only while connected, so its scroll controller is there for them.
   */
  public attach(virtualizer: ScaledVirtualizer | null | undefined): void {
    if (!virtualizer || virtualizer === this.#virtualizer) return;
    this.#virtualizer = virtualizer;
    const view = virtualizer._updateView;
    const position = virtualizer._positionChildren;
    const sizeHost = virtualizer._sizeHostElement;
    const correct = virtualizer._correctScrollError;

    virtualizer._updateView = () => {
      this.#mend(virtualizer._layout);
      if (this.active) this.#follow(this.#scroller()!);
      view.call(virtualizer);
    };
    virtualizer._positionChildren = (positions) => {
      const shift = this.shift;
      position.call(virtualizer, shift && positions ? lift(positions, shift) : positions);
    };
    virtualizer._sizeHostElement = (size) => {
      const was = this.active;
      this.#total = size?.height ?? 0;
      if (!this.active) {
        sizeHost.call(virtualizer, size);
        if (this.shift) this.#unscale(this.#scroller()!);
        return;
      }
      sizeHost.call(virtualizer, { width: size?.width ?? null, height: MAX_BODY_HEIGHT });
      const scroller = this.#scroller()!;
      if (!was) this.#last = scroller.scrollTop;
      this.#keep(scroller, pagesFor(this.#total));
    };
    virtualizer._correctScrollError = () => {
      const error = virtualizer._scrollError;
      if (!this.active || !error) {
        correct.call(virtualizer);
        return;
      }
      virtualizer._scrollError = null;
      const controller = virtualizer._scrollerController!;
      const scroller = controller.element;
      // The left offset is corrected as upstream does it; the top one goes
      // through the shift, or through the pages at once, since it is read
      // back right after.
      const top = this.#correct(scroller, error.top);
      controller.correctScrollError({
        top,
        left: controller.scrollLeft - error.left,
        behavior: 'instant',
      });
      this.#last = scroller.scrollTop;
    };
  }

  /**
   * The scroll offset that shows `offset`, an offset in the scroll range the
   * body would have at its full height, choosing the page for it. The caller
   * scrolls there next, which this then reads as no move. Returns `offset`
   * unchanged when the body is not scaled.
   */
  public place(offset: number): number {
    const scroller = this.active ? this.#scroller() : null;
    if (!scroller) return offset;
    const top = this.#place(scroller, offset);
    this.#last = Math.max(0, Math.min(top, scroller.scrollHeight - scroller.clientHeight));
    return top;
  }

  /**
   * Notes that a scroll of `delta` px just made, which moved a rendered row
   * or cell into view, was one pixel for one pixel. A reveal can scroll
   * further than any wheel turn, and must not be read as a jump.
   */
  public excuse(delta: number): void {
    this.#last += delta;
  }

  #scroller(): HTMLElement | null {
    const scroller = this.#virtualizer?._scrollerController?.element ?? null;
    if (scroller) scales.set(scroller, this);
    return scroller;
  }

  /**
   * Corrects where the layout estimates an item past the rendered rows,
   * once per layout, while the body is scaled.
   *
   * Upstream's `FlowLayout._estimatePosition` (2.1.1, pinned) puts such an
   * item one row too far down: it adds the last rendered row's size on top
   * of a row for every item from that row on. A jump forward past the
   * rendered rows anchors the layout on that estimate, so the rows drift a
   * row further from their place with every one (an estimate before the
   * rendered rows is right, and does not undo it), until the view reaches
   * either end of the body. Once the drift passes half the view and the
   * overhang, the layout corrects the scroll by the rest of it on every
   * jump. On a scaled body, where every frame of a scrollbar drag is a jump,
   * that correction grows by a row a frame forward (about 2,900px over a
   * slow drag of 80 frames, session long), and comes back on every frame
   * of a drag back and every long scroll back. Without the extra row the
   * estimate matches the rows it starts from, and those corrections stop.
   * A body that fits is left as upstream draws it.
   */
  #mend(layout: EstimatingLayout | null | undefined): void {
    if (!layout || layout === this.#layout) return;
    this.#layout = layout;
    const estimate = layout._estimatePosition;
    layout._estimatePosition = (index) => {
      const at = estimate.call(layout, index);
      if (!this.active || layout._first < 0 || layout._last < 0 || index <= layout._last) {
        return at;
      }
      const { averageChildSize, averageMarginSize } = layout._metricsCache;
      return at - averageChildSize - averageMarginSize;
    };
  }

  /**
   * Runs before every view read: places the shift for the scroll since the
   * last one. Every scroll the grid makes itself is placed or excused as it
   * is made, so what is left to tell apart here is a scroll by the user or a
   * script. One the current page still holds stays one pixel for one pixel
   * however long it is (a script's `scrollTop +=`, one frame of a fling after
   * a long stall); only a long one past the page reads as a jump.
   */
  #follow(scroller: HTMLElement): void {
    const pages = pagesFor(this.#total);
    const top = scroller.scrollTop;
    const long = Math.abs(top - this.#last) >= 2 * scroller.clientHeight + 2 * OVERHANG;
    if (long && !fits(pages, this.#shift, top + this.#shift)) {
      this.#setShift(this.#jump(pages, top, scroller.scrollHeight - scroller.clientHeight));
    } else {
      this.#keep(scroller, pages);
    }
    this.#last = scroller.scrollTop;
  }

  /**
   * The shift for a jump to scroll offset `top` the current page cannot
   * hold, and the ends exactly. Each page starts `height - step` px further
   * down the scroll range, so on a tall body several neighbouring pages hold
   * the same scroll offset (about 45 at 10,000,000 rows), each showing other
   * rows, and the start of the search decides where a jump lands:
   *
   * - A scroll of up to a page's height starts from the current page and
   *   takes the holding page nearest it. That covers every scroll made from
   *   where the view is (a script's `scrollTop +=` or `scrollBy`, a fling
   *   frame after a stall, a frame of a scrollbar drag): the rows move the
   *   way the scroll went, by as little more than it as the pages allow, one
   *   page step for every `height - step` px (or part of that) the scroll
   *   ran past the page. The scroll correction upstream makes next moves
   *   the rows, not the scrollbar (see `#correct`), so the scrollbar of a
   *   drag stays under the pointer.
   * - A longer one (the thumb dragged far in one frame, a script setting
   *   `scrollTop` to a share of the range, a restored position) starts from
   *   the page as far through the pages as the offset is through the scroll
   *   range, and takes the holding page nearest that, so it lands on the
   *   same rows wherever it came from, close to where the scrollbar says.
   *
   * The cut is a page's height because `height - step` shrinks towards 0 as
   * the body grows (about 2,200 px at 10,000,000 rows): a scroll of a few
   * thousand px just after the view entered a new page would start from the
   * share instead, at the far end of the holding pages, many pages past the
   * rows the view had.
   *
   * Either way the rows move the way the scroll went: the current page
   * cannot hold the offset, so every page that does lies beyond it. Moving
   * one page at a time always gets there, since each page further moves the
   * offset reached by less than a page.
   */
  #jump(pages: Pages, top: number, range: number): number {
    if (top <= 0) return 0;
    if (top >= range - 0.5) return pages.max;
    const far = Math.abs(top - this.#last) > pages.height;
    // The current page comes from its shift (a middle page's drifts by at
    // most the slack, under half a step).
    let page = Math.min(
      pages.last,
      Math.max(0, Math.round(far ? (top / range) * pages.last : this.#shift / pages.step))
    );
    for (
      let held = pageOf(pages, top + shiftOf(pages, page));
      held !== page;
      held = pageOf(pages, top + shiftOf(pages, page))
    ) {
      page += Math.sign(held - page);
    }
    return shiftOf(pages, page);
  }

  /**
   * Keeps what is on screen in place while the shift moves to the page the
   * view is in, when the current one no longer fits it. The pages go by the
   * page's own shift; the view, drift and all, goes onto the new page.
   */
  #keep(scroller: HTMLElement, pages: Pages): void {
    const top = scroller.scrollTop;
    if (fits(pages, this.#shift, top + this.#shift)) return;
    const offset = top + this.shift;
    const page = pageOf(pages, offset);
    const shift = shiftOf(pages, page);
    scrollInstantly(scroller, offset - shift);
    const landed = scroller.scrollTop;
    // The browser can round the offset it scrolls to (Firefox does); a middle
    // page takes up the difference, so the rows stay exactly where they were.
    this.#setShift(page === 0 || page === pages.last ? shift : offset - landed);
    this.#last += landed - top;
  }

  /** The body fits its host again: back to no shift, keeping the view. */
  #unscale(scroller: HTMLElement): void {
    const top = scroller.scrollTop;
    const offset = top + this.shift;
    this.#setShift(0);
    scrollInstantly(scroller, offset);
    this.#last += scroller.scrollTop - top;
  }

  /** {@link place}, without noting the scroll the caller makes next. */
  #place(scroller: HTMLElement, offset: number): number {
    const range = scroller.scrollHeight - scroller.clientHeight;
    // A host that does not scroll (sized to its rows, in a page that scrolls
    // instead) has no pages to move through: its shift stays 0.
    if (range < 1) return offset;
    const pages = pagesFor(this.#total);
    const target = Math.max(0, Math.min(offset, range + pages.max));
    // The page keeps its shift and drift while it fits the scroll offset
    // they put the target at.
    if (fits(pages, this.#shift, target - this.#drift)) return target - this.shift;
    const shift = shiftOf(pages, pageOf(pages, target));
    this.#setShift(shift);
    return target - shift;
  }

  /**
   * The scroll offset after a correction upstream asks for, of `error` px,
   * the amount it would scroll up by.
   *
   * After a jump the layout places the rows it renders from an estimate of
   * where they are, and corrects the scroll by how far that was off: rows
   * of uneven heights, rows measured only once rendered, an estimate made
   * before the rows of the last jump were measured. With the estimate
   * itself corrected (see `#mend`) a drag over rows of one height asks for
   * none, but any it does ask for would, scrolled by, move the scrollbar of
   * a drag, or of a script setting `scrollTop` frame by frame, off the
   * pointer by that much, and by a page step more wherever it carried the
   * view into another page. On a middle page the correction moves the rows
   * through the shift instead, as drift on top of the page's own shift, and
   * the scroll offset stays: the pages still go by where the scrollbar is,
   * so the next scroll or jump is read from there, and the drift goes with
   * the view onto the next page.
   *
   * The drift stays under a page step: corrections that add up to one (each
   * scroll the page holds that leaves the rendered rows behind can be
   * corrected again) move a step of it into the page's own shift, onto the
   * next page that way, when that page still holds the scroll offset.
   *
   * The scroll is corrected as upstream does it, through the pages, on the
   * first and the last page, which hold the two ends of the body at the two
   * ends of the range, and for a single correction of a page step or more:
   * upstream can re-anchor on the rows it rendered before a jump and correct
   * by the whole jump, and the scrollbar then follows the rows back there.
   */
  #correct(scroller: HTMLElement, error: number): number {
    const top = scroller.scrollTop;
    const pages = pagesFor(this.#total);
    const shift = this.shift - error;
    let base = this.#shift;
    if (Math.abs(shift - base) >= pages.step) {
      base = shiftOf(pages, Math.round(base / pages.step) + Math.sign(shift - base));
    }
    const middle = (s: number) => s > 0 && s < pages.max;
    if (
      Math.abs(error) < pages.step &&
      middle(this.#shift) &&
      middle(base) &&
      fits(pages, base, top + base)
    ) {
      this.#shift = base;
      this.#drift = shift - base;
      this.#position();
      return top;
    }
    return this.#place(scroller, top + shift);
  }

  /** Sets the page's shift, with no drift on top of it yet. */
  #setShift(shift: number): void {
    if (shift === this.#shift && !this.#drift) return;
    this.#shift = shift;
    this.#drift = 0;
    this.#position();
  }

  /**
   * Moves the rendered rows by a change of shift right away: the layout only
   * places them again once the range or a size changes.
   */
  #position(): void {
    const virtualizer = this.#virtualizer;
    if (virtualizer?._childrenPos) virtualizer._positionChildren(virtualizer._childrenPos);
  }
}

/** `positions` drawn `shift` px higher. Upstream keeps the map, so it is copied. */
function lift(positions: Map<number, ChildPosition>, shift: number): Map<number, ChildPosition> {
  const lifted = new Map<number, ChildPosition>();
  for (const [index, place] of positions) lifted.set(index, { ...place, top: place.top - shift });
  return lifted;
}
