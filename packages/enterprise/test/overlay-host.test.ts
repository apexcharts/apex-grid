import { expect, nextFrame } from '@open-wc/testing';
import {
  holdEscape,
  mountOverlay,
  overlayHost,
  placeFixed,
  scrollMoves,
  unmountOverlay,
  visibleRect,
  watchViewport,
  whenOverlayHostCloses,
} from '../src/features/overlay-host.js';

// The helper behind every enterprise overlay: where it mounts (the body, or the modal dialog or
// popover the grid sits in), how it is placed there, and when the grid's visible part changes.

const made: Element[] = [];

/** Append `el` to `parent` (the body by default) and remove it after the test. */
function add<E extends Element>(el: E, parent: Node = document.body): E {
  parent.appendChild(el);
  if (parent === document.body) made.push(el);
  return el;
}

function div(style: Partial<CSSStyleDeclaration> = {}): HTMLDivElement {
  const el = document.createElement('div');
  Object.assign(el.style, style);
  return el;
}

function modal(style: Partial<CSSStyleDeclaration> = {}): HTMLDialogElement {
  const dialog = add(document.createElement('dialog'));
  Object.assign(dialog.style, style);
  dialog.showModal();
  return dialog;
}

const round = (rect: { top: number; left: number; bottom: number; right: number } | null) =>
  rect && [rect.left, rect.top, rect.right, rect.bottom].map(Math.round);

async function frames(count = 2) {
  for (let i = 0; i < count; i += 1) await nextFrame();
}

describe('overlay host', () => {
  afterEach(() => {
    for (const dialog of document.querySelectorAll('dialog')) if (dialog.open) dialog.close();
    for (const el of made.splice(0)) el.remove();
    window.scrollTo(0, 0);
  });

  describe('overlayHost', () => {
    it('is the body on a plain page and in a non-modal dialog', () => {
      const owner = add(div());
      expect(overlayHost(owner)).to.equal(document.body);
      const dialog = add(document.createElement('dialog'));
      dialog.show();
      const inner = add(div(), dialog);
      expect(overlayHost(inner)).to.equal(document.body);
    });

    it('is the modal dialog the owner sits in', () => {
      const dialog = modal();
      const owner = add(div(), add(div(), dialog));
      expect(overlayHost(owner)).to.equal(dialog);
    });

    it('crosses shadow roots up to a modal dialog', () => {
      const dialog = modal();
      const shadowHost = add(div(), dialog);
      const owner = add(div(), shadowHost.attachShadow({ mode: 'open' }));
      expect(overlayHost(owner)).to.equal(dialog);
    });

    it('follows a slot into the modal dialog of a component', () => {
      const component = add(div());
      const root = component.attachShadow({ mode: 'open' });
      const dialog = add(document.createElement('dialog'), root);
      add(document.createElement('slot'), dialog);
      dialog.showModal();
      const owner = add(div(), component);
      expect(overlayHost(owner)).to.equal(dialog);
    });

    it('is an open popover the owner sits in, and the body once it closes', () => {
      const popover = add(div());
      popover.popover = 'auto';
      popover.showPopover();
      const owner = add(div(), popover);
      expect(overlayHost(owner)).to.equal(popover);
      popover.hidePopover();
      expect(overlayHost(owner)).to.equal(document.body);
    });

    it('is the body for a detached owner', () => {
      expect(overlayHost(div())).to.equal(document.body);
    });

    it('skips a selector the engine does not know (an engine without popovers)', () => {
      const dialog = modal();
      const owner = add(div(), add(div(), dialog));
      const original = Element.prototype.matches;
      Element.prototype.matches = function (this: Element, selector: string) {
        if (selector === ':popover-open') throw new DOMException('unknown', 'SyntaxError');
        return original.call(this, selector);
      };
      try {
        expect(overlayHost(owner)).to.equal(dialog);
      } finally {
        Element.prototype.matches = original;
      }
    });
  });

  describe('mountOverlay', () => {
    /** The open layer `overlay` is held in, in the top layer (see OVERLAY_LAYER_STYLE). */
    function openLayerOf(overlay: HTMLElement): HTMLElement {
      const layer = overlay.parentElement!;
      expect(layer.hasAttribute('data-apex-overlay'), 'held in a layer').to.equal(true);
      expect(layer.getAttribute('popover')).to.equal('manual');
      expect(layer.matches(':popover-open'), 'the layer is in the top layer').to.equal(true);
      expect(overlay.hasAttribute('popover'), 'the overlay is no popover itself').to.equal(false);
      return layer;
    }

    it('mounts on the body as a plain fixed element for its host only', () => {
      const owner = add(div());
      const overlay = div();
      expect(mountOverlay(owner, overlay, 'host')).to.equal(document.body);
      made.push(overlay);
      expect(overlay.parentNode).to.equal(document.body);
      expect(overlay.closest(':popover-open')).to.equal(null);
    });

    it('joins the top layer on the body when always asked, above one shown before it', () => {
      const owner = add(div());
      const style = { position: 'fixed', width: '80px', height: '40px', margin: '0' };
      const earlier = add(div({ ...style, zIndex: '5' }));
      earlier.popover = 'manual';
      earlier.style.inset = 'auto';
      earlier.showPopover();
      placeFixed(earlier, 5, 5);
      const overlay = div({ ...style, zIndex: '1' });
      overlay.style.inset = 'auto';
      expect(mountOverlay(owner, overlay, 'always')).to.equal(document.body);
      const layer = openLayerOf(overlay);
      made.push(layer);
      expect(layer.parentNode).to.equal(document.body);
      placeFixed(overlay, 5, 5);
      expect(document.elementFromPoint(20, 20), 'opened later, whatever its z-index').to.equal(
        overlay
      );
    });

    it('joins the top layer inside a modal dialog, where it is not inert', () => {
      const dialog = modal({ width: '200px', height: '100px' });
      const owner = add(div(), dialog);
      const overlay = div({ position: 'fixed', width: '80px', height: '40px', margin: '0' });
      overlay.style.inset = 'auto';
      expect(mountOverlay(owner, overlay, 'host')).to.equal(dialog);
      const layer = openLayerOf(overlay);
      expect(layer.parentNode).to.equal(dialog);
      placeFixed(overlay, 5, 5);
      expect(document.elementFromPoint(20, 20)).to.equal(overlay);
      // Again: already in place and open, so nothing moves.
      mountOverlay(owner, overlay, 'host');
      expect(openLayerOf(overlay)).to.equal(layer);
      expect(dialog.querySelectorAll('[data-apex-overlay]')).to.have.length(1);
    });

    it('joins the top layer unrendered in a host that is not rendered, and renders with it', () => {
      // An open popover in a hidden tab.
      const tab = add(div({ display: 'none' }));
      const popover = add(div(), tab);
      popover.popover = 'manual';
      popover.showPopover();
      const owner = add(div(), popover);
      const overlay = div({ width: '10px', height: '10px' });
      expect(() => mountOverlay(owner, overlay, 'host')).to.not.throw();
      expect(openLayerOf(overlay).parentNode).to.equal(popover);
      expect(overlay.getClientRects().length, 'the tab is hidden').to.equal(0);
      tab.style.display = '';
      expect(overlay.getClientRects().length).to.equal(1);
    });

    it('mounts in the dialog without the top layer when not asked', () => {
      const dialog = modal();
      const overlay = div();
      mountOverlay(add(div(), dialog), overlay);
      expect(overlay.parentNode).to.equal(dialog);
      expect(overlay.hasAttribute('popover')).to.equal(false);
    });

    it('stays a fixed element in the host where the Popover API is missing', () => {
      const dialog = modal();
      const owner = add(div(), dialog);
      for (const layer of ['host', 'always'] as const) {
        const old = div();
        Object.defineProperty(old, 'showPopover', { value: undefined });
        mountOverlay(owner, old, layer);
        expect(old.parentNode, layer).to.equal(dialog);
      }
      expect(dialog.querySelector('[data-apex-overlay]'), 'no layer').to.equal(null);
    });

    it('drops the layer when the overlay moves onto the body, and on unmount', () => {
      const dialog = modal();
      const inDialog = add(div(), dialog);
      const overlay = div({ position: 'fixed' });
      mountOverlay(inDialog, overlay, 'host');
      const layer = openLayerOf(overlay);
      // The owner leaves the dialog: on the body a panel is a plain fixed element.
      const owner = add(div());
      mountOverlay(owner, overlay, 'host');
      expect(overlay.parentNode).to.equal(document.body);
      expect(layer.isConnected, 'the old layer went').to.equal(false);
      // Back into the dialog it gets its layer again, and unmounting takes both away.
      dialog.appendChild(owner);
      mountOverlay(owner, overlay, 'host');
      expect(openLayerOf(overlay)).to.equal(layer);
      unmountOverlay(overlay);
      expect(overlay.isConnected).to.equal(false);
      expect(layer.isConnected).to.equal(false);
      // An overlay that never had a layer unmounts as plainly.
      const plain = div();
      mountOverlay(owner, plain);
      unmountOverlay(plain);
      expect(plain.isConnected).to.equal(false);
    });

    it("keeps a page's rules for its own popovers off the overlay and gives the layer no box", () => {
      const css = add(document.createElement('style'));
      css.textContent = `
        [popover] { inset: 0; margin: 40px; width: 600px; height: 400px; min-width: 300px;
          transform: translate(30px, 30px); filter: blur(1px); contain: paint; opacity: 0.3;
          background: red; padding: 20px; border: 5px solid blue; overflow: hidden; }
        [popover]:popover-open, :popover-open { display: flex; gap: 12px; color: rgb(255, 0, 0);
          font: 30px serif; box-shadow: 0 0 30px black; border-radius: 30px; rotate: 10deg; }
        [popover]::backdrop { background: rgba(0, 0, 0, 0.5); }`;
      const wrap = add(div({ color: 'rgb(0, 0, 255)', font: '13px sans-serif' }));
      const dialog = add(document.createElement('dialog'), wrap);
      dialog.showModal();
      const owner = add(div(), dialog);
      const overlay = div({ position: 'fixed', width: '80px', height: '40px', margin: '0' });
      overlay.style.inset = 'auto';
      mountOverlay(owner, overlay, 'host');
      const layer = openLayerOf(overlay);
      placeFixed(overlay, 30, 50);
      const box = overlay.getBoundingClientRect();
      expect([box.left, box.top, box.width, box.height].map(Math.round)).to.eql([30, 50, 80, 40]);
      const l = layer.getBoundingClientRect();
      expect([l.width, l.height], 'the layer has no box').to.eql([0, 0]);
      expect(document.elementFromPoint(40, 60)).to.equal(overlay);
      const style = getComputedStyle(overlay);
      // The overlay inherits from the dialog through the layer, as if there were none.
      expect(style.color).to.equal(getComputedStyle(dialog).color);
      expect(style.fontSize).to.equal(getComputedStyle(dialog).fontSize);
      expect(style.opacity).to.equal('1');
      expect(getComputedStyle(layer).opacity).to.equal('1');
      expect(getComputedStyle(layer).transform).to.equal('none');
      expect(getComputedStyle(layer, '::backdrop').display).to.equal('none');
    });
  });

  describe('scrollMoves', () => {
    it('is true for the page and for scrollers that hold the element, across shadow roots and slots', () => {
      const pane = add(div());
      const shell = add(div(), pane);
      const root = shell.attachShadow({ mode: 'open' });
      const inner = add(div(), root);
      add(document.createElement('slot'), inner);
      const el = add(div(), shell);
      expect(scrollMoves(document, el)).to.equal(true);
      expect(scrollMoves(pane, el)).to.equal(true);
      expect(scrollMoves(inner, el), 'the slot it shows in').to.equal(true);
      expect(scrollMoves(el, el)).to.equal(true);
      expect(scrollMoves(null, el), 'an unknown scroller counts').to.equal(true);
      expect(scrollMoves(add(div()), el), 'a side pane').to.equal(false);
      expect(scrollMoves(add(div(), root), el), 'a sibling scroller in the shadow root').to.equal(
        false
      );
    });
  });

  describe('whenOverlayHostCloses', () => {
    it('does nothing for the body', () => {
      let calls = 0;
      const stop = whenOverlayHostCloses(document.body, () => {
        calls += 1;
      });
      document.body.dispatchEvent(new Event('close'));
      stop();
      expect(calls).to.equal(0);
    });

    it('fires when the dialog closes, not for its children, and stops on request', async () => {
      const dialog = modal();
      let calls = 0;
      const stop = whenOverlayHostCloses(dialog, () => {
        calls += 1;
      });
      add(div(), dialog).dispatchEvent(new Event('close', { bubbles: true }));
      expect(calls, 'a child event').to.equal(0);
      dialog.close();
      await frames();
      expect(calls).to.be.at.least(1);
      const seen = calls;
      stop();
      dialog.showModal();
      dialog.close();
      await frames();
      expect(calls).to.equal(seen);
    });

    it('fires when a popover host is hidden, not when it opens', async () => {
      const popover = add(div());
      popover.popover = 'manual';
      let calls = 0;
      const stop = whenOverlayHostCloses(popover, () => {
        calls += 1;
      });
      popover.showPopover();
      await frames();
      expect(calls).to.equal(0);
      popover.hidePopover();
      await frames();
      expect(calls).to.equal(1);
      stop();
    });
  });

  describe('holdEscape', () => {
    const escapeKey = (init: KeyboardEventInit = {}) =>
      new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, ...init });

    it('cancels an Escape in an overlay inside a host, and nothing else', () => {
      const dialog = modal();
      const overlay = add(div(), dialog);
      const event = escapeKey();
      holdEscape(event, overlay);
      expect(event.defaultPrevented).to.equal(true);
      const other = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      holdEscape(other, overlay);
      expect(other.defaultPrevented).to.equal(false);
      const composing = escapeKey({ isComposing: true });
      holdEscape(composing, overlay);
      expect(composing.defaultPrevented, 'the IME owns it').to.equal(false);
    });

    it('leaves an Escape on the body alone', () => {
      const event = escapeKey();
      holdEscape(event, add(div()));
      expect(event.defaultPrevented).to.equal(false);
    });
  });

  describe('placeFixed', () => {
    it('writes viewport coordinates as they are on the body', () => {
      const overlay = add(div({ position: 'fixed' }));
      placeFixed(overlay, 12, 34, 56, 78);
      expect([
        overlay.style.left,
        overlay.style.top,
        overlay.style.width,
        overlay.style.height,
      ]).to.eql(['12px', '34px', '56px', '78px']);
    });

    it('lands at the viewport point inside a transformed dialog', () => {
      const dialog = modal({ transform: 'translate(30px, 20px) scale(0.5)', width: '400px' });
      const overlay = add(div({ position: 'fixed', boxSizing: 'border-box' }), dialog);
      placeFixed(overlay, 100, 120, 50, 40);
      expect(round(overlay.getBoundingClientRect())).to.eql([100, 120, 150, 160]);
      const plain = add(div({ position: 'fixed', width: '10px', height: '10px' }), dialog);
      placeFixed(plain, 60, 70);
      expect(round(plain.getBoundingClientRect())?.slice(0, 2)).to.eql([60, 70]);
    });

    it('moves an empty box inside a transformed dialog by the offset alone', () => {
      const dialog = modal({ transform: 'translate(30px, 20px)', width: '400px' });
      const empty = add(div({ position: 'fixed', width: '0', height: '0' }), dialog);
      placeFixed(empty, 60, 70);
      expect(round(empty.getBoundingClientRect())?.slice(0, 2)).to.eql([60, 70]);
    });

    it('leaves a box already in place where it is', () => {
      const dialog = modal();
      const overlay = add(div({ position: 'fixed', width: '10px', height: '10px' }), dialog);
      placeFixed(overlay, 40, 50);
      expect([overlay.style.left, overlay.style.top]).to.eql(['40px', '50px']);
    });
  });

  describe('visibleRect', () => {
    it('is the box on screen, null when not rendered or out of view', () => {
      const el = add(
        div({ position: 'absolute', left: '10px', top: '20px', width: '100px', height: '50px' })
      );
      expect(round(visibleRect(el))).to.eql([10, 20, 110, 70]);
      el.style.top = `${innerHeight + 100}px`;
      expect(visibleRect(el), 'below the fold').to.equal(null);
      el.style.top = '20px';
      el.style.visibility = 'hidden';
      expect(visibleRect(el), 'visibility hidden').to.equal(null);
      el.style.visibility = '';
      el.style.display = 'none';
      expect(visibleRect(el), 'display none').to.equal(null);
      expect(visibleRect(div()), 'detached').to.equal(null);
    });

    it('clips a given rect by the viewport', () => {
      const el = add(div({ width: '100px', height: '50px' }));
      expect(round(visibleRect(el, { top: -10, left: -10, bottom: 30, right: 40 }))).to.eql([
        0, 0, 40, 30,
      ]);
    });

    it('clips by scrolling ancestors, across shadow roots, and is null once scrolled away', () => {
      const pane = add(
        div({
          position: 'absolute',
          left: '0',
          top: '0',
          width: '200px',
          height: '100px',
          overflow: 'auto',
        })
      );
      const shadowHost = add(div(), pane);
      const root = shadowHost.attachShadow({ mode: 'open' });
      const scroller = add(div({ height: '100px', overflow: 'auto' }), root);
      add(div({ height: '40px' }), scroller);
      const el = add(div({ height: '60px', width: '300px' }), scroller);
      add(div({ height: '200px' }), scroller);
      // In the scroller's padding box: 40px down, 60px tall, cut at its 100px bottom and width.
      const r = visibleRect(el)!;
      expect(Math.round(r.top)).to.equal(40);
      expect(Math.round(r.bottom)).to.equal(100);
      expect(r.right).to.be.at.most(200);
      scroller.scrollTop = 150;
      expect(visibleRect(el)).to.equal(null);
    });

    it('lets fixed and absolute boxes escape the scrollers they are not positioned in', () => {
      const clipper = add(
        div({
          position: 'absolute',
          left: '0',
          top: '0',
          width: '50px',
          height: '50px',
          overflow: 'hidden',
        })
      );
      const wrapper = add(div(), clipper);
      const fixed = add(
        div({ position: 'fixed', left: '0', top: '0', width: '120px', height: '20px' }),
        wrapper
      );
      expect(round(visibleRect(fixed))).to.eql([0, 0, 120, 20]);
      const unpositioned = add(div({ overflow: 'hidden', width: '30px', height: '30px' }), clipper);
      const absolute = add(
        div({ position: 'absolute', left: '0', top: '0', width: '80px', height: '20px' }),
        unpositioned
      );
      // Its containing block is the clipper (positioned), not the unpositioned scroller in between.
      expect(round(visibleRect(absolute))).to.eql([0, 0, 50, 20]);
      clipper.style.transform = 'translate(0, 0)';
      expect(round(visibleRect(fixed)), 'a transformed clipper holds the fixed box').to.eql([
        0, 0, 50, 20,
      ]);
    });

    it('skips display: contents ancestors and stops at a top-layer ancestor', () => {
      const clipper = add(div({ width: '40px', height: '40px', overflow: 'hidden' }));
      const contents = add(div({ display: 'contents', overflow: 'hidden' }), clipper);
      const dialog = add(document.createElement('dialog'), contents);
      Object.assign(dialog.style, { width: '300px', height: '200px', padding: '0' });
      dialog.showModal();
      made.push(clipper);
      const el = add(div({ width: '250px', height: '100px' }), dialog);
      const r = visibleRect(el)!;
      expect(r.right - r.left, 'not cut by the 40px box above the dialog').to.be.greaterThan(200);
    });

    it('is null inside a clipping ancestor of no size', () => {
      const clipper = add(div({ width: '0', height: '0', overflow: 'hidden' }));
      const el = add(div({ width: '50px', height: '50px' }), clipper);
      expect(visibleRect(el)).to.equal(null);
    });

    describe('in a quirks-mode document', () => {
      /** A written `about:blank` document with no doctype; a `srcdoc` one is never in quirks mode. */
      function quirks(body: string): Document {
        const iframe = add(document.createElement('iframe'));
        iframe.style.cssText = 'width: 400px; height: 300px; border: 0';
        const doc = iframe.contentDocument!;
        doc.open();
        doc.write(`<html><body style="margin: 0">${body}</body></html>`);
        doc.close();
        expect(doc.compatMode).to.equal('BackCompat');
        return doc;
      }

      it('clips by the viewport, not the page, on a page that scrolls', () => {
        const doc = quirks(
          '<div id="el" style="height: 1000px; margin-top: 100px"></div><div style="height: 2000px"></div>'
        );
        expect(doc.documentElement.clientHeight, 'the root reports the page').to.be.greaterThan(
          300
        );
        const el = doc.getElementById('el')!;
        const r = visibleRect(el)!;
        expect(Math.round(r.top)).to.equal(100);
        expect(Math.round(r.bottom), 'cut at the bottom of the viewport').to.equal(300);
        el.style.marginTop = '500px';
        expect(visibleRect(el), 'below the fold').to.equal(null);
      });

      it('keeps what is in view when the root reports less than the viewport', () => {
        // Firefox in quirks mode, with the content in a fixed app shell: the root is a few pixels.
        const doc = quirks(
          '<div style="position: fixed; inset: 0"><div id="el" style="height: 200px"></div></div>'
        );
        Object.defineProperty(doc.documentElement, 'clientHeight', { get: () => 8 });
        const r = visibleRect(doc.getElementById('el')!)!;
        expect(r, 'still in view').to.not.equal(null);
        expect(Math.round(r.bottom)).to.equal(200);
      });
    });

    it('scales the padding box of a transformed clipper', () => {
      const clipper = add(
        div({
          position: 'absolute',
          left: '0',
          top: '0',
          width: '200px',
          height: '200px',
          overflow: 'hidden',
          transform: 'scale(0.5)',
          transformOrigin: '0 0',
        })
      );
      const el = add(div({ width: '400px', height: '400px' }), clipper);
      expect(round(visibleRect(el))).to.eql([0, 0, 100, 100]);
    });
  });

  describe('watchViewport', () => {
    it('reports window scroll and resize, shadow-root scrolls, resizes, and stops', async () => {
      const shadowHost = add(div());
      const root = shadowHost.attachShadow({ mode: 'open' });
      const scroller = add(div({ height: '50px', overflow: 'auto' }), root);
      const el = add(div({ height: '100px' }), scroller);
      let calls = 0;
      const stop = watchViewport(el, () => {
        calls += 1;
      });
      await frames(3);
      calls = 0;
      window.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new Event('resize'));
      expect(calls).to.equal(2);
      scroller.dispatchEvent(new Event('scroll'));
      expect(calls, 'a scroll inside the shadow root').to.equal(3);
      el.style.height = '0';
      el.style.display = 'none';
      await frames(3);
      expect(calls, 'the observers saw it hide').to.be.greaterThan(3);
      stop();
      const seen = calls;
      window.dispatchEvent(new Event('scroll'));
      scroller.dispatchEvent(new Event('scroll'));
      expect(calls).to.equal(seen);
    });

    it('reports a style, class or hidden change on an ancestor across a shadow root', async () => {
      const outer = add(div());
      const shadowHost = add(div(), outer);
      const inner = add(div(), shadowHost.attachShadow({ mode: 'open' }));
      const el = add(div({ height: '20px' }), inner);
      let calls = 0;
      const stop = watchViewport(el, () => {
        calls += 1;
      });
      await frames(3);
      calls = 0;
      // Hidden with `visibility`: no size, intersection or scroll changes.
      outer.style.visibility = 'hidden';
      await Promise.resolve();
      expect(calls, 'style on an ancestor outside the shadow root').to.equal(1);
      inner.className = 'x';
      await Promise.resolve();
      expect(calls, 'class inside it').to.equal(2);
      el.className = 'own';
      await Promise.resolve();
      expect(calls, 'its own class is not watched').to.equal(2);
      stop();
      outer.style.visibility = '';
      await frames(3);
      expect(calls, 'stopped').to.equal(2);
    });

    it('still listens where the observers are missing', () => {
      const win = window as unknown as Record<string, unknown>;
      const saved = [win.ResizeObserver, win.IntersectionObserver, win.MutationObserver];
      win.ResizeObserver = undefined;
      win.IntersectionObserver = undefined;
      win.MutationObserver = undefined;
      try {
        let calls = 0;
        const stop = watchViewport(add(div()), () => {
          calls += 1;
        });
        window.dispatchEvent(new Event('scroll'));
        stop();
        expect(calls).to.equal(1);
      } finally {
        [win.ResizeObserver, win.IntersectionObserver, win.MutationObserver] = saved;
      }
    });
  });
});
