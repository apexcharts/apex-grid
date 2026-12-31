import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import { settle } from './utils/settle.js';
import data, { type TestData } from './utils/test-data.js';

// The toolbar and the paginator are as wide as the host's client box (`--apex-host-width`). A
// hidden host (a tab with `display: none`) reads 0 wide; writing that would lay the toolbar out
// at 0px on the first frames after the host is shown again, wrapped two or three rows tall, with
// the header and the body pushed down under it until the next frame.

async function frames(count: number) {
  for (let i = 0; i < count; i += 1) await nextFrame();
}

describe('Host width while the grid is hidden', () => {
  afterEach(() => fixtureCleanup());

  it('keeps the last width, so the toolbar keeps its height on the first frame shown again', async () => {
    ApexGrid.register();
    const tab = document.createElement('div');
    tab.style.width = '700px';
    const grid = await fixture<ApexGrid<TestData>>(
      html`<apex-grid
        style="height: 300px"
        show-quick-filter
        show-export
        .data=${data}
        .columns=${[{ key: 'id' }, { key: 'name' }]}
      ></apex-grid>`,
      { parentNode: tab }
    );
    await settle(grid);
    await nextFrame();
    const toolbar = grid.renderRoot.querySelector<HTMLElement>('[part~="toolbar-host"]')!;
    const header = grid.renderRoot.querySelector<HTMLElement>('apex-grid-header-row')!;
    const width = grid.style.getPropertyValue('--apex-host-width');
    const height = toolbar.getBoundingClientRect().height;
    const headerTop = header.getBoundingClientRect().top;
    expect(width).to.equal(`${grid.clientWidth}px`);

    tab.style.display = 'none';
    // The host's resize observer runs and its frame passes.
    await frames(3);
    expect(grid.style.getPropertyValue('--apex-host-width')).to.equal(width);

    tab.style.display = '';
    expect(toolbar.getBoundingClientRect().height, 'toolbar').to.equal(height);
    expect(header.getBoundingClientRect().top, 'header').to.equal(headerTop);

    // A width change while shown still reaches it.
    tab.style.width = '600px';
    await frames(3);
    expect(grid.style.getPropertyValue('--apex-host-width')).to.equal(`${grid.clientWidth}px`);
    expect(grid.style.getPropertyValue('--apex-host-width')).to.not.equal(width);
  });
});
