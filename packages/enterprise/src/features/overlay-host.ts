/**
 * Where the enterprise grid's floating overlays live, and how they are placed and kept in view:
 * the context menu, the chart and Ask AI dialogs, the floating Create chart button and the
 * charted-range outline with its handle.
 *
 * They float outside the grid so its scroll and overflow never clip them, which on a plain page
 * means `document.body`. A grid inside a modal `<dialog>` (or a fullscreen element) or an open
 * popover sits in the top layer, though. A modal dialog makes everything outside its subtree inert
 * and the top layer paints over the body, so an overlay on the body could be neither seen nor used
 * there, and a click on it would light-dismiss a popover. Such overlays mount inside that dialog
 * or popover instead ({@link overlayHost}).
 */
import { setInTopLayer, supportsPopover, viewportSize } from 'apex-grid/internal';

/** A rectangle in viewport (client) coordinates. */
export interface ViewRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** The parent of `node` in the flat tree: its slot when slotted, a shadow root's host, else its parent. */
function flatParent(node: Node): Node | null {
  const slot = (node as Element).assignedSlot;
  if (slot) return slot;
  const parent = node.parentNode;
  return parent instanceof ShadowRoot ? parent.host : parent;
}

/** `el.matches(selector)`, false where the engine does not know the selector. */
function matches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

/**
 * Whether `el` is a top-layer host: a modal dialog, a fullscreen element (both `:modal`) or an
 * open popover, which overlays mount inside and which ends the clipping chain.
 */
function isTopLayerHost(el: Element): boolean {
  return matches(el, ':modal') || matches(el, ':popover-open');
}

/**
 * The element `owner`'s overlays mount in: the nearest modal dialog, fullscreen element or open
 * popover above it in the flat tree (across shadow roots and slots), else `document.body`.
 */
export function overlayHost(owner: Element): HTMLElement {
  const body = owner.ownerDocument.body;
  for (let node = flatParent(owner); node && node !== body; node = flatParent(node)) {
    if (node instanceof HTMLElement && isTopLayerHost(node)) return node;
  }
  return body;
}

/**
 * Whether an overlay {@link mountOverlay} mounts joins the top layer, held in a layer element
 * that is a manual popover (see {@link OVERLAY_LAYER_STYLE}):
 * - `'fixed'`: never. It stays an ordinary fixed element in its host, stacked by its z-index.
 * - `'host'`: when it lands in a dialog or popover, so it paints above that host, is placed
 *   against the viewport whatever transform the host has, and is never clipped by the host's
 *   overflow (a panel larger than the dialog still shows whole). On the body it stays fixed.
 * - `'always'`: on the body too. The top layer paints in the order elements join it, whatever
 *   their z-index, so a menu opened over a chart popover that is already there paints above it.
 */
export type OverlayLayer = 'fixed' | 'host' | 'always';

/** Marks the layers that hold the grid's overlays in the top layer, for {@link OVERLAY_CSS}. */
export const OVERLAY_ATTR = 'data-apex-overlay';

/**
 * Inline style of a layer: the empty manual popover that holds an overlay in the top layer, in
 * place of the overlay being the popover itself. A page styles its own popovers with rules as
 * generic as `[popover]` and `:popover-open`, which would reach any popover of the grid's too:
 * centre and transform it off its place, size it, give it a box that takes clicks, recolour,
 * refont or dim it. They reach only the layer, and this undoes all of them there: `unset` leaves
 * it no box of its own (its one child is fixed, so it is 0x0), nothing that would hold that fixed
 * child or clip, scale or fade it (a transform, a filter, containment, opacity), and passes the
 * inherited properties and the theme tokens through from its parent as if it were not there.
 * Inline and important, so no page rule outranks it. The overlay inside keeps its own class,
 * part names and specificity, so an app's rules for it apply as they would anywhere else.
 */
export const OVERLAY_LAYER_STYLE = 'all: unset !important';

/** The layer each overlay that joins the top layer is held in (see {@link mountOverlay}). */
const layers = new WeakMap<HTMLElement, HTMLElement>();

/**
 * Watches every layer, one observer for all of them. An app that takes an overlay off the page
 * itself (a panel's remove() in place of its close()) leaves its layer empty: the layer goes too,
 * so no empty popover stays open in the host. Checked in a microtask, so a remount by the same
 * script keeps it.
 */
let layerWatch: MutationObserver | null = null;

/** The layer `overlay` is held in, made the first time. */
function layerOf(overlay: HTMLElement): HTMLElement {
  let layer = layers.get(overlay);
  if (!layer) {
    layer = overlay.ownerDocument.createElement('div');
    layer.setAttribute('popover', 'manual');
    layer.setAttribute(OVERLAY_ATTR, '');
    layer.style.cssText = OVERLAY_LAYER_STYLE;
    layers.set(overlay, layer);
    if (typeof MutationObserver === 'function') {
      layerWatch ??= new MutationObserver((records) => {
        for (const { target } of records) {
          if (!target.firstChild && target.isConnected) (target as Element).remove();
        }
      });
      layerWatch.observe(layer, { childList: true });
    }
  }
  return layer;
}

/**
 * Add a stylesheet, once per `id`, where an overlay mounted in `host` can see it: the document's
 * head, or the shadow root of a component whose own modal dialog hosts the overlay.
 */
export function ensureStyle(host: HTMLElement, id: string, css: string): void {
  const root = host.getRootNode();
  const scope = root instanceof ShadowRoot ? root : host.ownerDocument.head;
  if (scope.querySelector(`#${id}`)) return;
  const style = host.ownerDocument.createElement('style');
  style.id = id;
  style.textContent = css;
  scope.appendChild(style);
}

const OVERLAY_STYLE_ID = 'apex-grid-overlay-style';
/**
 * Everything in the top layer has a backdrop, which a page styles for its own popovers
 * (`[popover]::backdrop { background: ... }`), and which would then dim the page while a menu or
 * a panel is open. The grid's layers have none.
 */
const OVERLAY_CSS = `[${OVERLAY_ATTR}]::backdrop { display: none !important; }`;

/**
 * Mount `overlay` in `owner`'s {@link overlayHost} and return the host, in the top layer when
 * `layer` asks for it there ({@link OverlayLayer}): held in a layer element in the host, which
 * joins the top layer (see {@link OVERLAY_LAYER_STYLE}). Browsers without the Popover API keep it
 * a fixed element directly in the host, still usable and above the host's content. Take it off
 * the page with {@link unmountOverlay}, which removes its layer too.
 */
export function mountOverlay(
  owner: Element,
  overlay: HTMLElement,
  layer: OverlayLayer = 'fixed'
): HTMLElement {
  const host = overlayHost(owner);
  const top =
    (layer === 'always' || (layer === 'host' && host !== owner.ownerDocument.body)) &&
    supportsPopover(overlay);
  const held = top ? layerOf(overlay) : null;
  const parent = held ?? host;
  if (held && held.parentNode !== host) host.appendChild(held);
  if (overlay.parentNode !== parent) parent.appendChild(overlay);
  if (held) {
    ensureStyle(host, OVERLAY_STYLE_ID, OVERLAY_CSS);
    // In a host that is not rendered (a hidden tab) it joins the top layer unrendered, and
    // renders once the host does.
    setInTopLayer(held, true);
  } else {
    // Moved out of a dialog onto the body: the layer it had there goes.
    layers.get(overlay)?.remove();
  }
  return host;
}

/** Take an overlay {@link mountOverlay} mounted off the page, with the layer that holds it. */
export function unmountOverlay(overlay: HTMLElement): void {
  overlay.remove();
  layers.get(overlay)?.remove();
}

/**
 * Call `onClose` once `host` (from {@link overlayHost}) closes: a dialog's `close`, a popover's
 * `toggle` to closed. Overlays left in a closed host would stay open unseen and come back with
 * it. Returns the function that stops listening; for the body it does nothing.
 */
export function whenOverlayHostCloses(host: HTMLElement, onClose: () => void): () => void {
  if (host === host.ownerDocument.body) return () => {};
  const listener = (event: Event): void => {
    if (event.target !== host) return;
    if (event.type === 'toggle' && (event as ToggleEvent).newState !== 'closed') return;
    onClose();
  };
  host.addEventListener('close', listener);
  host.addEventListener('toggle', listener);
  return () => {
    host.removeEventListener('close', listener);
    host.removeEventListener('toggle', listener);
  };
}

/**
 * Cancel an Escape keydown that an overlay inside a dialog or popover handles (the overlay closes
 * itself), so it does not also become the host's close request: a modal dialog and a popover close
 * on an Escape keydown nobody cancelled. On the body there is no host to protect.
 */
export function holdEscape(event: KeyboardEvent, overlay: HTMLElement): void {
  if (event.key !== 'Escape' || event.isComposing) return;
  if (overlay.parentNode !== overlay.ownerDocument.body) event.preventDefault();
}

/**
 * How many viewport pixels one of `el`'s CSS pixels covers: its CSS zoom, its own times its
 * ancestors' (a page's `html { zoom: 1.5 }`, a zoomed dialog). Its rects are in viewport pixels,
 * while the offsets and sizes in its style are in its own, scaled by this, even in the top layer.
 * An engine without `currentCSSZoom` measures it, and an element with no box reads 1.
 */
export function cssZoom(el: HTMLElement): number {
  const zoom = (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom;
  if (typeof zoom === 'number' && zoom > 0) return zoom;
  const width = el.offsetWidth;
  const scale = width > 0 ? el.getBoundingClientRect().width / width : 1;
  // offsetWidth is rounded to a whole pixel: a ratio within that of 1 is no zoom.
  return Math.abs(scale - 1) * width < 1 ? 1 : scale;
}

/**
 * Place a `position: fixed` overlay so its border box lands at viewport (`left`, `top`), sized
 * `width` x `height` when given. On the body and in the top layer fixed coordinates are the
 * viewport's. Inside a host that is itself the containing block of fixed boxes (a dialog with a
 * transform, a filter or containment) they are the host's: the overlay is measured where it landed
 * and moved by the difference, scaled by the host's transform.
 */
export function placeFixed(
  overlay: HTMLElement,
  left: number,
  top: number,
  width?: number,
  height?: number
): void {
  const set = (x: number, y: number, w?: number, h?: number): void => {
    overlay.style.left = `${x}px`;
    overlay.style.top = `${y}px`;
    if (w !== undefined) overlay.style.width = `${w}px`;
    if (h !== undefined) overlay.style.height = `${h}px`;
  };
  set(left, top, width, height);
  if (overlay.parentNode === overlay.ownerDocument.body) return;
  const rect = overlay.getBoundingClientRect();
  const sx = overlay.offsetWidth > 0 ? rect.width / overlay.offsetWidth : 1;
  const sy = overlay.offsetHeight > 0 ? rect.height / overlay.offsetHeight : 1;
  const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) < tolerance;
  if (
    near(rect.left, left, 0.5) &&
    near(rect.top, top, 0.5) &&
    near(sx, 1, 1e-3) &&
    near(sy, 1, 1e-3)
  )
    return;
  // The containing block maps a style offset p to the viewport point origin + p * scale.
  const originX = rect.left - left * sx;
  const originY = rect.top - top * sy;
  set(
    (left - originX) / sx,
    (top - originY) / sy,
    width === undefined ? undefined : width / sx,
    height === undefined ? undefined : height / sy
  );
}

/** Whether an element with this computed style is the containing block of its fixed descendants. */
function holdsFixed(style: CSSStyleDeclaration): boolean {
  // An engine without one of these properties reads it as undefined.
  const set = (value: string | undefined) => !!value && value !== 'none';
  return (
    set(style.transform) ||
    set(style.translate) ||
    set(style.rotate) ||
    set(style.scale) ||
    set(style.perspective) ||
    set(style.filter) ||
    set(style.backdropFilter) ||
    /paint|layout|strict|content/.test(style.contain) ||
    /transform|translate|rotate|scale|perspective|filter/.test(style.willChange)
  );
}

/**
 * The part of `rect` (by default `el`'s border box) that can be seen: clipped by the layout
 * viewport and by every ancestor that clips `el`'s overflow, across shadow roots and slots. Only
 * ancestors on the containing-block chain clip, so a fixed or absolute box escapes the scrollers
 * it is not positioned in, and a top-layer ancestor (a modal dialog, an open popover) ends the
 * chain. `null` when `el` is not rendered (detached, `display: none` or `visibility: hidden` on it
 * or an ancestor) or nothing of `rect` is left.
 */
export function visibleRect(el: Element, rect?: ViewRect): ViewRect | null {
  if (!el.isConnected || el.getClientRects().length === 0) return null;
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true }))
    return null;
  const doc = el.ownerDocument;
  const root = doc.documentElement;
  const box = rect ?? el.getBoundingClientRect();
  // The viewport, which a quirks-mode page reports on <body> (its root reports the page).
  const view = viewportSize(doc);
  let top = Math.max(box.top, 0);
  let left = Math.max(box.left, 0);
  let bottom = Math.min(box.bottom, view.height);
  let right = Math.min(box.right, view.width);
  let flow = getComputedStyle(el).position;
  for (let node = flatParent(el); node && node !== doc.body && node !== root; ) {
    if (node instanceof HTMLElement) {
      const style = getComputedStyle(node);
      const holds =
        flow === 'fixed'
          ? holdsFixed(style)
          : flow === 'absolute'
            ? style.position !== 'static' || holdsFixed(style)
            : true;
      if (holds && style.display !== 'contents') {
        const clipX = style.overflowX !== 'visible';
        const clipY = style.overflowY !== 'visible';
        if (clipX || clipY) {
          // The padding box: inside the borders, without the scrollbars, scaled by any transform.
          const r = node.getBoundingClientRect();
          const sx = node.offsetWidth > 0 ? r.width / node.offsetWidth : 1;
          const sy = node.offsetHeight > 0 ? r.height / node.offsetHeight : 1;
          const x = r.left + node.clientLeft * sx;
          const y = r.top + node.clientTop * sy;
          if (clipX) {
            left = Math.max(left, x);
            right = Math.min(right, x + node.clientWidth * sx);
          }
          if (clipY) {
            top = Math.max(top, y);
            bottom = Math.min(bottom, y + node.clientHeight * sy);
          }
        }
        flow = style.position === 'fixed' || style.position === 'absolute' ? style.position : '';
      }
      // A top-layer element is placed against the viewport: nothing above it clips or holds it.
      if (isTopLayerHost(node)) break;
    }
    node = flatParent(node);
  }
  return right > left && bottom > top ? { top, left, bottom, right } : null;
}

/**
 * Whether a scroll of `scroller` (a scroll event's target, as {@link watchViewport} reports it)
 * can move `el`: the page's own scroll, or a scroller that holds `el` in the flat tree (across
 * shadow roots and slots). Any other scroller (another grid, a side pane) moves only its own
 * content, inside its own box.
 */
export function scrollMoves(scroller: EventTarget | null, el: Element): boolean {
  if (!(scroller instanceof Node) || scroller === el.ownerDocument) return true;
  for (let node: Node | null = el; node; node = flatParent(node)) {
    if (node === scroller) return true;
  }
  return false;
}

/** Ancestor attributes whose change can hide or move an element without resizing it. */
const ANCESTOR_ATTRIBUTES = ['style', 'class', 'hidden'];

/**
 * Call `onChange` whenever `el` can have moved, resized, or been shown or hidden: a window scroll
 * (any light-DOM scroller, in the capture phase) or resize, a scroll inside any shadow root above
 * it (a scroll event never leaves its shadow root), its own size changing (a tab hidden with
 * `display: none` leaves it 0x0), its share of the viewport changing (a layout shift moving it
 * out of an inner pane), and a style, class or `hidden` change on an ancestor (`visibility:
 * hidden` or a transform changes none of the others). Listeners are bound to the tree as it is
 * now, so call it again after a move. `onChange` gets what fired it: the scroll or resize event,
 * or the observer's entries. Returns the function that stops watching.
 */
export function watchViewport(el: Element, onChange: (cause: unknown) => void): () => void {
  const stops: Array<() => void> = [];
  const listen = (target: EventTarget, type: string, capture: boolean) => {
    target.addEventListener(type, onChange, { capture, passive: true });
    stops.push(() => target.removeEventListener(type, onChange, { capture }));
  };
  listen(window, 'scroll', true);
  listen(window, 'resize', false);
  const roots = new Set<ShadowRoot>();
  for (let node: Node | null = el; node; node = flatParent(node)) {
    const root = node.getRootNode();
    if (root instanceof ShadowRoot && !roots.has(root)) {
      roots.add(root);
      listen(root, 'scroll', true);
    }
  }
  if (typeof ResizeObserver === 'function') {
    const resize = new ResizeObserver(onChange);
    resize.observe(el);
    stops.push(() => resize.disconnect());
  }
  if (typeof IntersectionObserver === 'function') {
    const intersect = new IntersectionObserver(onChange, { threshold: [0, 0.25, 0.5, 0.75, 1] });
    intersect.observe(el);
    stops.push(() => intersect.disconnect());
  }
  if (typeof MutationObserver === 'function') {
    const mutations = new MutationObserver(onChange);
    for (let node = flatParent(el); node; node = flatParent(node)) {
      if (node instanceof Element) {
        mutations.observe(node, { attributes: true, attributeFilter: ANCESTOR_ATTRIBUTES });
      }
    }
    stops.push(() => mutations.disconnect());
  }
  return () => {
    for (const stop of stops) stop();
  };
}
