/**
 * The grid shows an overlay in the top layer held in a layer: an empty popover that joins the top
 * layer in its place (see OVERLAY_LAYER_STYLE in src/features/overlay-host.ts), so the overlay
 * itself is never a popover.
 */

/** The layer that holds `el` in the top layer, or null. */
export function layerOf(el: Element): HTMLElement | null {
  const parent = el.parentElement;
  return parent?.hasAttribute('data-apex-overlay') ? parent : null;
}

/** Whether `el` is in the top layer, held in its open layer. */
export function inTopLayer(el: Element): boolean {
  return layerOf(el)?.matches(':popover-open') ?? false;
}

/** Where `el` was mounted: its parent, past the layer that holds it. */
export function mountedIn(el: Element): Node | null {
  const layer = layerOf(el);
  return layer ? layer.parentNode : el.parentNode;
}

/** Remove the layers an overlay a test took off the page by hand left behind. */
export function removeLayers(root: ParentNode = document): void {
  for (const layer of root.querySelectorAll('[data-apex-overlay]')) {
    if (!layer.closest('apex-grid-chart')) layer.remove();
  }
}
