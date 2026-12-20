import { LicenseManager, noticeKeyless } from 'apex-commons';
import { RELEASE } from './release.generated.js';

/**
 * The grid's one route into the apex-commons licence calls. Everything that
 * needs the key or this release goes through here, so the release this build
 * reports (`RELEASE`, written at the version bump) is passed in one place.
 */

/** The attribute every Apex product's trial watermark node carries (`Watermark.ATTR`). */
const WATERMARK_ATTR = 'data-apexcharts-watermark';

/** Sets the page-wide key every Apex product on the page reads. */
export function setLicense(key: string): void {
  LicenseManager.setLicense(key);
}

/**
 * The page-level key the ApexCharts family reads besides `setLicense`:
 * `window.Apex.license`. A page that set it has a key, so the keyless notice
 * would be wrong there.
 */
export function pageLicenseGlobal(): string | null {
  const apex = (globalThis as { Apex?: { license?: unknown } }).Apex;
  return typeof apex?.license === 'string' ? apex.license : null;
}

const isMark = (node: Element) => node.hasAttribute(WATERMARK_ATTR);

/**
 * Whether a component this grid renders inside shows its premium trial
 * watermark: a detail grid inside a keyless `<apex-grid-enterprise>`, say.
 * One mark at a time, so the grid then says nothing of its own.
 *
 * Walks the grid's ancestors across shadow roots and looks at their children:
 * a watermark node that is a sibling of the path, or one level down inside a
 * shadow root's top-level children (the out-of-flow layer the enterprise grid
 * paints into). Never deeper, so a watermarked chart elsewhere in the same app
 * shell does not count.
 */
export function insideTrialWatermark(grid: Element): boolean {
  let node: Node = grid;
  for (let parent = node.parentNode; parent; parent = node.parentNode) {
    const inShadowRoot = parent instanceof ShadowRoot;
    for (const child of Array.from((parent as ParentNode).children)) {
      if (child === node) continue;
      if (isMark(child)) return true;
      if (inShadowRoot && Array.from(child.children).some(isMark)) return true;
    }
    node = inShadowRoot ? (parent as ShadowRoot).host : parent;
  }
  return false;
}

/**
 * Asks apex-commons to log the keyless notice: one console line per page,
 * 2 seconds later, only on a production host and only if no key turned up and
 * no trial watermark showed in the meantime. Commons dedupes it across every
 * Apex product and copy on the page.
 */
export function noticeKeylessGrid(trialWatermark: () => boolean): void {
  noticeKeyless(RELEASE, { resolveKey: pageLicenseGlobal, trialWatermark });
}
