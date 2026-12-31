import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { emulateMedia } from '@web/test-runner-commands';
import type { ColumnConfiguration } from 'apex-grid';
import { resolveColor } from '../../../test-setup/ignite-ui.js';
import {
  ApexGridAI,
  ApexGridEnterprise,
  ApexGridFilterBuilder,
  ApexGridSetFilter,
  ApexGridStatusBar,
  ApexGridToolPanel,
  enterpriseModules,
} from '../src/index.js';
import { mountPopups, type Popups, popupLook } from './popups.js';

/**
 * The five companion popups (filter builder, set filter, AI panel, tool panel,
 * status bar) read the grid's popup tokens, `--ag-overlay` and
 * `--ag-overlay-text`, carried from the grid they are bound to. Unset, each
 * keeps the colours it always had. This file never loads the Ignite UI add-on.
 */

interface Row {
  id: number;
  department: string;
}
const data: Row[] = [
  { id: 1, department: 'Engineering' },
  { id: 2, department: 'Sales' },
];
const columns: ColumnConfiguration<Row>[] = [
  { key: 'id', type: 'number', headerText: 'ID' },
  { key: 'department', type: 'string', headerText: 'Department' },
];

async function mountGrid(style = '', theme = '') {
  const grid = await fixture<ApexGridEnterprise<Row>>(
    html`<apex-grid-enterprise .data=${data} .columns=${columns}></apex-grid-enterprise>`
  );
  if (style) (grid as unknown as HTMLElement).style.cssText = style;
  if (theme) (grid as unknown as HTMLElement).setAttribute('theme', theme);
  await grid.updateComplete;
  return grid;
}

/** Today's colours, pinned: host background and text, a separator and the muted text. */
const BUILT_IN: Record<keyof Popups, { background: string; color: string }> = {
  filterBuilder: { background: 'rgb(255, 255, 255)', color: 'rgb(31, 35, 40)' },
  setFilter: { background: 'rgb(255, 255, 255)', color: 'rgb(31, 35, 40)' },
  ai: { background: 'rgb(255, 255, 255)', color: 'rgb(31, 35, 40)' },
  toolPanel: { background: 'rgb(246, 247, 248)', color: 'rgb(31, 35, 40)' },
  statusBar: { background: 'rgb(246, 247, 248)', color: 'rgb(58, 63, 69)' },
};

describe('companion popups follow the grid popup tokens', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
    for (const el of [
      ApexGridFilterBuilder,
      ApexGridSetFilter,
      ApexGridAI,
      ApexGridToolPanel,
      ApexGridStatusBar,
    ]) {
      el.register();
    }
  });
  afterEach(() => {
    for (const el of document.querySelectorAll('[data-popup]')) el.remove();
    fixtureCleanup();
  });

  for (const theme of ['', 'dark']) {
    it(`keeps today's colours with no token set${theme ? ' on a dark grid' : ''}`, async () => {
      const popups = await mountPopups(await mountGrid('', theme));
      for (const [name, el] of Object.entries(popups) as [keyof Popups, HTMLElement][]) {
        const look = popupLook(el);
        expect({ background: look.background, color: look.color }, name).to.eql(BUILT_IN[name]);
        expect(look.font, name).to.contain('system-ui');
      }
      // Separators and muted text keep their own literals.
      expect(getComputedStyle(popups.filterBuilder).borderTopColor).to.equal('rgb(216, 218, 222)');
      // A form control keeps the browser's own colours.
      const reference = document.createElement('input');
      document.body.append(reference);
      const search =
        popups.setFilter.shadowRoot!.querySelector<HTMLInputElement>('[part="search"]')!;
      expect(getComputedStyle(search).color).to.equal(getComputedStyle(reference).color);
      expect(getComputedStyle(search).backgroundColor).to.equal(
        getComputedStyle(reference).backgroundColor
      );
      reference.remove();
    });
  }

  it('takes --ag-overlay and --ag-overlay-text from the bound grid', async () => {
    const popups = await mountPopups(
      await mountGrid('--ag-overlay: rgb(20, 20, 20); --ag-overlay-text: rgb(240, 240, 240);')
    );
    const line = resolveColor('color-mix(in srgb, rgb(240, 240, 240) 16%, rgb(20, 20, 20))');
    for (const [name, el] of Object.entries(popups)) {
      const look = popupLook(el as HTMLElement);
      expect(look.background, name).to.equal('rgb(20, 20, 20)');
      expect(look.color, name).to.equal('rgb(240, 240, 240)');
    }
    expect(getComputedStyle(popups.filterBuilder).borderTopColor).to.equal(line);
    const search = popups.setFilter.shadowRoot!.querySelector<HTMLInputElement>('[part="search"]')!;
    expect(getComputedStyle(search).backgroundColor).to.equal('rgb(20, 20, 20)');
    expect(getComputedStyle(search).color).to.equal('rgb(240, 240, 240)');
  });

  it('reads the dark twins on a dark grid, and ignores the light ones there', async () => {
    const popups = await mountPopups(
      await mountGrid(
        '--ag-overlay: white; --ag-overlay-text: black; --ag-dark-overlay: rgb(20, 20, 20); --ag-dark-overlay-text: rgb(240, 240, 240);',
        'dark'
      )
    );
    expect(popupLook(popups.toolPanel).background).to.equal('rgb(20, 20, 20)');
  });

  it('follows the grid theme attribute flipped at runtime, with no re-render', async () => {
    const root = document.documentElement;
    root.style.setProperty('--ag-dark-overlay', 'rgb(20, 20, 20)');
    root.style.setProperty('--ag-dark-overlay-text', 'rgb(240, 240, 240)');
    try {
      const grid = await mountGrid();
      const popups = await mountPopups(grid);
      expect(popupLook(popups.statusBar).background).to.equal(BUILT_IN.statusBar.background);
      (grid as unknown as HTMLElement).setAttribute('theme', 'dark');
      await nextFrame();
      await nextFrame();
      expect(popupLook(popups.statusBar).background).to.equal('rgb(20, 20, 20)');
      expect(popupLook(popups.toolPanel).background).to.equal('rgb(20, 20, 20)');
      // Unbound, a companion stops following: no watcher outlives its grid.
      (popups.toolPanel as unknown as { grid: unknown }).grid = null;
      await popups.toolPanel.updateComplete;
      (grid as unknown as HTMLElement).removeAttribute('theme');
      await nextFrame();
      await nextFrame();
      expect(popupLook(popups.statusBar).background).to.equal(BUILT_IN.statusBar.background);
      expect(popupLook(popups.toolPanel).background).to.equal(BUILT_IN.toolPanel.background);
    } finally {
      root.style.removeProperty('--ag-dark-overlay');
      root.style.removeProperty('--ag-dark-overlay-text');
    }
  });

  it('follows a token change on an ancestor, with no re-render', async () => {
    const grid = await mountGrid();
    const popups = await mountPopups(grid);
    const parent = (grid as unknown as HTMLElement).parentElement!;
    parent.style.setProperty('--ag-overlay', 'rgb(20, 20, 20)');
    parent.style.setProperty('--ag-overlay-text', 'rgb(240, 240, 240)');
    await nextFrame();
    await nextFrame();
    expect(popupLook(popups.statusBar).background).to.equal('rgb(20, 20, 20)');
  });

  it('gives a popup its own colours back when the grid drops the tokens', async () => {
    const grid = await mountGrid(
      '--ag-overlay: rgb(20, 20, 20); --ag-overlay-text: rgb(240, 240, 240);'
    );
    const popups = await mountPopups(grid);
    expect(popupLook(popups.statusBar).background).to.equal('rgb(20, 20, 20)');
    (grid as unknown as HTMLElement).style.cssText = '';
    popups.statusBar.requestUpdate();
    await popups.statusBar.updateComplete;
    await nextFrame();
    expect(popupLook(popups.statusBar).background).to.equal(BUILT_IN.statusBar.background);
  });
});

/** WCAG relative luminance of a computed `rgb()` colour. */
function luminance(color: string): number {
  const [r, g, b] = color
    .match(/[\d.]+/g)!
    .slice(0, 3)
    .map((value) => {
      const c = Number(value) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The first opaque background behind `el`, across shadow boundaries. */
function backdrop(el: Element): string {
  for (let node: Element | null = el; node; ) {
    const bg = getComputedStyle(node).backgroundColor;
    if (bg !== 'rgba(0, 0, 0, 0)') return bg;
    node = node.parentElement ?? ((node.getRootNode() as ShadowRoot).host || null);
  }
  return 'rgb(255, 255, 255)';
}

/** Every rendered button and field of a companion. */
function controls(el: HTMLElement): HTMLElement[] {
  return [
    ...el.shadowRoot!.querySelectorAll<HTMLElement>('button, input, select, textarea'),
  ].filter((control) => control.getClientRects().length > 0);
}

describe('companion popups on a page in dark mode that declares color-scheme: light dark', () => {
  const root = document.documentElement;
  before(async () => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
    for (const el of [
      ApexGridFilterBuilder,
      ApexGridSetFilter,
      ApexGridAI,
      ApexGridToolPanel,
      ApexGridStatusBar,
    ]) {
      el.register();
    }
    root.style.colorScheme = 'light dark';
    await emulateMedia({ colorScheme: 'dark' });
  });
  after(async () => {
    root.style.colorScheme = '';
    await emulateMedia({ colorScheme: 'light' });
  });
  afterEach(() => {
    for (const el of document.querySelectorAll('[data-popup]')) el.remove();
    fixtureCleanup();
  });

  for (const theme of ['', 'dark']) {
    it(`keeps every control readable on its light surface${theme ? ' beside a dark grid' : ''}`, async () => {
      const popups = await mountPopups(await mountGrid('', theme));
      let checked = 0;
      for (const [name, el] of Object.entries(popups) as [keyof Popups, HTMLElement][]) {
        expect(popupLook(el).background, name).to.equal(BUILT_IN[name].background);
        for (const control of controls(el)) {
          const style = getComputedStyle(control);
          const label = `${name} ${control.getAttribute('part') ?? control.localName}`;
          expect(contrast(style.color, backdrop(control)), label).to.be.at.least(4.5);
          expect(style.colorScheme, label).to.equal('light');
          checked += 1;
        }
        expect(getComputedStyle(el).colorScheme, name).to.equal('light');
      }
      // The filter builder's buttons and the set filter's fields are among them.
      expect(checked).to.be.greaterThan(10);
    });
  }

  it("gives the fields the light scheme's own colours", async () => {
    const popups = await mountPopups(await mountGrid());
    const reference = document.createElement('input');
    reference.style.colorScheme = 'light';
    document.body.append(reference);
    try {
      const search =
        popups.setFilter.shadowRoot!.querySelector<HTMLInputElement>('[part="search"]')!;
      expect(getComputedStyle(search).color).to.equal(getComputedStyle(reference).color);
      expect(getComputedStyle(search).backgroundColor).to.equal(
        getComputedStyle(reference).backgroundColor
      );
    } finally {
      reference.remove();
    }
  });

  it('keeps the controls light when a page rule sets a dark scheme on the host', async () => {
    const popups = await mountPopups(await mountGrid());
    popups.filterBuilder.style.colorScheme = 'dark';
    for (const control of controls(popups.filterBuilder)) {
      expect(getComputedStyle(control).colorScheme).to.equal('light');
      expect(contrast(getComputedStyle(control).color, backdrop(control))).to.be.at.least(4.5);
    }
  });

  it('gives the controls the dark scheme while dark popup colours are carried', async () => {
    const grid = await mountGrid(
      '--ag-overlay: rgb(20, 20, 20); --ag-overlay-text: rgb(240, 240, 240);'
    );
    const popups = await mountPopups(grid);
    for (const [name, el] of Object.entries(popups) as [keyof Popups, HTMLElement][]) {
      expect(getComputedStyle(el).colorScheme, name).to.equal('dark');
      for (const control of controls(el)) {
        expect(getComputedStyle(control).colorScheme, name).to.equal('dark');
      }
    }
    const search = popups.setFilter.shadowRoot!.querySelector<HTMLInputElement>('[part="search"]')!;
    expect(getComputedStyle(search).color).to.equal('rgb(240, 240, 240)');
    expect(getComputedStyle(search).backgroundColor).to.equal('rgb(20, 20, 20)');

    // Light popup colours, or a text colour this check cannot read, keep the light scheme.
    const host = grid as unknown as HTMLElement;
    for (const [style, scheme] of [
      ['--ag-overlay: white; --ag-overlay-text: black;', 'light'],
      ['--ag-overlay: black; --ag-overlay-text: color-mix(in srgb, white 90%, black);', 'dark'],
      ['--ag-overlay: black; --ag-overlay-text: oklch(0.95 0 0);', 'light'],
    ]) {
      host.style.cssText = style;
      popups.statusBar.requestUpdate();
      await popups.statusBar.updateComplete;
      expect(getComputedStyle(popups.statusBar).colorScheme, style).to.equal(scheme);
    }

    // The grid drops its tokens: the companion goes back to the light scheme.
    host.style.cssText = '';
    popups.statusBar.requestUpdate();
    await popups.statusBar.updateComplete;
    expect(getComputedStyle(popups.statusBar).colorScheme).to.equal('light');
  });
});
