import type ApexGridCell from '../components/cell.js';
import type { ApexGrid } from '../components/grid.js';
import type ApexGridRow from '../components/row.js';
import type ApexVirtualizer from '../components/virtualizer.js';

/**
 * Element identity that holds across copies of this package.
 *
 * A page can load two copies: the community bundle and the enterprise bundle
 * each carry one, and a CDN serving each entry point on its own does the
 * same. Custom element tags are global, so whichever copy registers a tag
 * first owns it, and a grid from one copy renders the rows and cells of the
 * other. `instanceof` against a copy's own classes is false for those, so
 * the grid recognizes its elements by a brand instead: a `Symbol.for` key,
 * the same symbol in every copy, set on each element class's prototype.
 */
const BRANDS = {
  grid: Symbol.for('apex-grid.grid'),
  body: Symbol.for('apex-grid.body'),
  row: Symbol.for('apex-grid.row'),
  cell: Symbol.for('apex-grid.cell'),
} as const;

/** The kinds of element {@link brand} marks. */
export type GridElementKind = keyof typeof BRANDS;

/** Marks the instances of `element` as the grid's `kind` of element, in every copy. */
export function brand(element: { prototype: object }, kind: GridElementKind): void {
  Object.defineProperty(element.prototype, BRANDS[kind], { value: true });
}

function isBranded(node: unknown, kind: GridElementKind): boolean {
  return (
    typeof node === 'object' &&
    node !== null &&
    (node as Record<symbol, unknown>)[BRANDS[kind]] === true
  );
}

/** Whether `node` is a grid element (`<apex-grid>`, or a grid built on it), from any copy. */
export function isApexGrid<T extends object = any>(node: unknown): node is ApexGrid<T> {
  return isBranded(node, 'grid');
}

/** Whether `node` is a grid's scrolling body (`<apex-virtualizer>`), from any copy. */
export function isGridBody(node: unknown): node is ApexVirtualizer {
  return isBranded(node, 'body');
}

/** Whether `node` is a grid row (`<apex-grid-row>`), from any copy. */
export function isGridRow<T extends object = any>(node: unknown): node is ApexGridRow<T> {
  return isBranded(node, 'row');
}

/** Whether `node` is a grid cell (`<apex-grid-cell>`), from any copy. */
export function isGridCell<T extends object = any>(node: unknown): node is ApexGridCell<T> {
  return isBranded(node, 'cell');
}
