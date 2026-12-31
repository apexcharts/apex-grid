import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import type { ToolbarAction } from '../src/internal/types.js';
import { settle } from './utils/settle.js';
import data, { type TestData } from './utils/test-data.js';

/**
 * A grid with two labelled toolbar actions, as a derived grid adds them (the
 * enterprise grid's "Create chart" and "Ask AI").
 */
class ActionsGrid<T extends object> extends ApexGrid<T> {
  public static override get tagName() {
    return 'apex-grid-toolbar-actions-test';
  }
  public static override register() {
    ApexGrid.register();
    if (!customElements.get(ActionsGrid.tagName)) {
      customElements.define(ActionsGrid.tagName, ActionsGrid);
    }
  }
  public override get toolbarActions(): ReadonlyArray<ToolbarAction> {
    return [
      { id: 'create-chart', label: this.labels[0], run: () => {} },
      { id: 'ask-ai', label: this.labels[1], run: () => {} },
    ];
  }
  public labels = ['Create chart', 'Ask AI'];
}

async function mount(width: number, dir: 'ltr' | 'rtl' = 'ltr', labels?: string[]) {
  ActionsGrid.register();
  const parentNode = document.createElement('div');
  Object.assign(parentNode.style, { width: `${width}px`, height: '400px' });
  parentNode.dir = dir;
  const grid = await fixture<ActionsGrid<TestData>>(
    html`<apex-grid-toolbar-actions-test
      show-quick-filter
      show-export
      .labels=${labels ?? ['Create chart', 'Ask AI']}
      .data=${data}
      .columns=${[{ key: 'id' }, { key: 'name' }]}
    ></apex-grid-toolbar-actions-test>`,
    { parentNode }
  );
  await settle(grid);
  await nextFrame();
  return grid;
}

function controls(grid: ApexGrid<TestData>) {
  const root = grid.renderRoot.querySelector('apex-grid-toolbar')!.shadowRoot!;
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      '[part="search-field"],[part="toolbar-action"],[part="export-trigger"]'
    )
  );
}

describe('Toolbar on a narrow host', () => {
  afterEach(() => fixtureCleanup());

  for (const dir of ['ltr', 'rtl'] as const) {
    for (const width of [260, 320]) {
      it(`${dir}, ${width}px: every control stays inside the grid`, async () => {
        const grid = await mount(width, dir);
        const box = grid.getBoundingClientRect();
        const left = box.left + grid.clientLeft;
        const right = left + grid.clientWidth;
        const all = controls(grid);
        expect(all).to.have.length(4);
        for (const control of all) {
          const r = control.getBoundingClientRect();
          const name = control.dataset.actionId ?? control.getAttribute('part');
          expect(r.left, `${name} left`).to.be.at.least(left - 0.5);
          expect(r.right, `${name} right`).to.be.at.most(right + 0.5);
        }
        const toolbar = grid.renderRoot
          .querySelector('apex-grid-toolbar')!
          .shadowRoot!.querySelector<HTMLElement>('[part="toolbar"]')!;
        expect(toolbar.scrollWidth, 'nothing runs past the toolbar').to.be.at.most(
          toolbar.clientWidth
        );
      });
    }
  }

  it('long labels wrap among the actions instead of overflowing', async () => {
    const grid = await mount(260, 'ltr', [
      'Diagramm aus Auswahl erstellen',
      'Künstliche Intelligenz fragen',
    ]);
    const right = grid.getBoundingClientRect().left + grid.clientLeft + grid.clientWidth;
    for (const control of controls(grid)) {
      expect(control.getBoundingClientRect().right).to.be.at.most(right + 0.5);
    }
  });

  it('a wide host keeps the search and the actions on one row', async () => {
    const grid = await mount(1000);
    const centers = controls(grid).map((control) => {
      const r = control.getBoundingClientRect();
      return r.top + r.height / 2;
    });
    for (const center of centers) expect(center).to.be.closeTo(centers[0], 1);
    const search = controls(grid)[0].getBoundingClientRect();
    // The search grows to its 360px cap, as it always did.
    expect(search.width).to.be.closeTo(360, 0.5);
  });
});
