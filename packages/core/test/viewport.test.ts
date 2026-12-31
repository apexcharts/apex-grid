import { expect } from '@open-wc/testing';
import { viewportSize } from '../src/internal/viewport.js';

/**
 * Overlays clip and flip against the viewport. In quirks mode the root element
 * reports its own box (the whole page, or a few pixels with the content out of
 * flow) and `<body>` reports the viewport, so the helper must read the element
 * that holds the viewport in each mode.
 */
describe('viewportSize', () => {
  /** A `srcdoc` document is never in quirks mode; a written one with no doctype is. */
  function frame(body: string): HTMLIFrameElement {
    const iframe = document.createElement('iframe');
    iframe.style.cssText = 'width:400px;height:300px;border:0';
    document.body.append(iframe);
    const doc = iframe.contentDocument as Document;
    doc.open();
    doc.write(`<html>${body}</html>`);
    doc.close();
    return iframe;
  }

  afterEach(() => {
    for (const iframe of document.querySelectorAll('iframe')) iframe.remove();
  });

  it('reads the root element in standards mode', () => {
    const size = viewportSize();
    expect(size.width).to.equal(document.documentElement.clientWidth);
    expect(size.height).to.equal(document.documentElement.clientHeight);
  });

  it('reads the viewport, not the page, in a quirks-mode document that scrolls', () => {
    const iframe = frame('<body style="margin:0"><div style="height:2000px"></div></body>');
    const doc = iframe.contentDocument as Document;
    expect(doc.compatMode).to.equal('BackCompat');
    const size = viewportSize(doc);
    expect(size.height).to.be.at.most(300);
    expect(size.height).to.be.greaterThan(250);
  });

  it('reads the viewport in a quirks-mode document whose content is out of flow', () => {
    const iframe = frame(
      '<body style="margin:0"><div style="position:fixed;inset:0;overflow:auto">x</div></body>'
    );
    const size = viewportSize(iframe.contentDocument as Document);
    expect(size.height).to.be.greaterThan(250);
    expect(size.width).to.be.greaterThan(350);
  });
});
