/**
 * The size of the viewport that fixed and top-layer elements are placed in,
 * without scrollbars.
 *
 * @remarks
 * The viewport's client box is reported by the root element in standards mode
 * and by `<body>` in quirks mode. The other element reports its own box, which
 * can be the whole page (on a page that scrolls) or a few pixels (Firefox, with
 * the content out of flow), so reading the root in quirks mode clips or
 * misplaces anything sized to the viewport. Falls back to the window's inner
 * size, scrollbars included, when neither element has a box.
 */
export function viewportSize(doc: Document = document): { width: number; height: number } {
  const win = doc.defaultView;
  const element = doc.compatMode === 'BackCompat' ? doc.body : doc.documentElement;
  return {
    width: element?.clientWidth || win?.innerWidth || 0,
    height: element?.clientHeight || win?.innerHeight || 0,
  };
}
