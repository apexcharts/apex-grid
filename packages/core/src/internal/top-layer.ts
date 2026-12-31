import { ref } from 'lit/directives/ref.js';

/**
 * Whether the browser has the Popover API, and so a top layer an element can
 * be shown in.
 */
export function supportsPopover(element: HTMLElement): boolean {
  return typeof element.showPopover === 'function';
}

/**
 * Shows a `popover="manual"` element in the top layer, or hides it.
 *
 * @remarks
 * A `position: fixed` element normally takes an ancestor with a transform,
 * filter, `will-change` or paint/layout containment as its containing block,
 * so viewport coordinates written to it land offset by that ancestor and its
 * overflow clips it. In the top layer the containing block is always the
 * viewport. A no-op without the Popover API (the element keeps its fixed
 * placement) and on an element that is not connected, which cannot be shown.
 */
export function setInTopLayer(element: HTMLElement, on: boolean): void {
  if (!supportsPopover(element) || !element.isConnected || !element.hasAttribute('popover')) return;
  const open = element.matches(':popover-open');
  if (on && !open) element.showPopover();
  else if (!on && open) element.hidePopover();
}

/**
 * Element binding that shows a `popover="manual"` element in the top layer as
 * soon as it renders. Lit hands a new element to the callback before it is
 * inserted, so the show waits for the end of the render, still before paint.
 * Removing the element hides it.
 */
export const inTopLayer = ref((element?: Element) => {
  if (element instanceof HTMLElement) queueMicrotask(() => setInTopLayer(element, true));
});
