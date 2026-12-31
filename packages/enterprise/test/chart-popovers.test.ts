import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { sendKeys, setViewport } from '@web/test-runner-commands';
import type { ColumnConfiguration } from 'apex-grid';
import { ApexGridChart, ApexGridEnterprise, enterpriseModules } from '../src/index.js';
import { inTopLayer } from './overlay-layer.js';

// The Format, Data and Export popovers of the chart panel open in the top layer, placed from their
// toggle: whatever the panel's size, mode, position or direction, they stay on screen and every
// control in them can be seen, clicked and focused. Their number fields keep their setting when
// the browser cannot read an entry.

interface Row {
  name: string;
  salary: number;
  bonus: number;
}

const columns: ColumnConfiguration<Row>[] = [
  { key: 'name', type: 'string', headerText: 'Name' },
  { key: 'salary', type: 'number', headerText: 'Salary' },
  { key: 'bonus', type: 'number', headerText: 'Bonus' },
];

const data: Row[] = Array.from({ length: 12 }, (_, i) => ({
  name: `P${i}`,
  salary: 50000 + i * 1000,
  bonus: 1000 + i * 50,
}));

// No render animation: its async callbacks can outlive a removed chart.
(window as unknown as { Apex?: unknown }).Apex = { chart: { animations: { enabled: false } } };

const DEFAULT_VIEWPORT = { width: 800, height: 600 };

async function mountGrid() {
  const parent = document.createElement('div');
  parent.style.height = '300px';
  const grid = await fixture<ApexGridEnterprise<Row>>(
    html`<apex-grid-enterprise .data=${data.map((r) => ({ ...r }))} .columns=${columns}></apex-grid-enterprise>`,
    { parentNode: parent }
  );
  await grid.updateComplete;
  await nextFrame();
  return grid;
}

async function frames(n = 2) {
  for (let i = 0; i < n; i += 1) await nextFrame();
}

/** A chart panel bound to `grid`, drawn (`attrs` set before it connects). */
async function mountPanel(
  grid: ApexGridEnterprise<Row>,
  attrs: Partial<ApexGridChart> = {},
  parent: HTMLElement = document.body
) {
  const panel = document.createElement('apex-grid-chart') as ApexGridChart;
  Object.assign(panel, { grid, ...attrs });
  const created = new Promise((resolve) =>
    panel.addEventListener('apex-chart-created', resolve, { once: true })
  );
  parent.appendChild(panel);
  if (panel.mode === 'dialog') panel.show();
  await created;
  await panel.updateComplete;
  return panel;
}

const part = (panel: ApexGridChart, name: string) =>
  panel.querySelector<HTMLElement>(`[part="${name}"]`)!;

async function openPopover(panel: ApexGridChart, name: string) {
  part(panel, `${name}-button`).click();
  await panel.updateComplete;
  await frames();
  return part(panel, `${name}-menu`);
}

/**
 * The viewport. The test runner page has no doctype, and a quirks-mode root reports the whole
 * document as its client box, so the window caps it.
 */
function viewport() {
  const doc = document.documentElement;
  return { vw: Math.min(doc.clientWidth, innerWidth), vh: Math.min(doc.clientHeight, innerHeight) };
}

/**
 * Every control of `menu` it cannot reach: scrolled into view inside the popover (it caps its
 * height and scrolls), its centre must be on screen and hit the control or its label.
 */
function unreachable(menu: HTMLElement): string[] {
  const { vw, vh } = viewport();
  return [...menu.querySelectorAll<HTMLElement>('input, select, button')]
    .filter((control) => control.getClientRects().length > 0)
    .filter((control) => {
      control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = control.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x >= vw || y >= vh) return true;
      const hit = document.elementFromPoint(x, y);
      return !(
        hit &&
        (hit === control || control.contains(hit) || control.closest('label')?.contains(hit))
      );
    })
    .map((control) => control.closest('label')?.textContent?.trim() || control.outerHTML);
}

function onScreen(menu: HTMLElement): boolean {
  const r = menu.getBoundingClientRect();
  const { vw, vh } = viewport();
  return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh;
}

describe('chart panel popovers', () => {
  before(() => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
    ApexGridChart.register();
  });
  afterEach(async () => {
    for (const el of document.querySelectorAll('apex-grid-chart')) el.remove();
    fixtureCleanup();
    await setViewport(DEFAULT_VIEWPORT);
  });

  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 664 },
    { width: 320, height: 568 },
  ]) {
    const size = `${viewport.width}x${viewport.height}`;

    it(`keeps every Format and Export control of the default dialog reachable at ${size}`, async () => {
      await setViewport(viewport);
      const grid = await mountGrid();
      const panel = await mountPanel(grid, { mode: 'dialog' });
      for (const name of ['format', 'export']) {
        const menu = await openPopover(panel, name);
        expect(inTopLayer(menu), `${name} in the top layer`).to.equal(true);
        expect(onScreen(menu), `${name} on screen`).to.equal(true);
        expect(unreachable(menu), name).to.eql([]);
        await openPopover(panel, name); // the toggle closes it again
        expect(menu.hidden).to.equal(true);
      }
    });

    it(`keeps every Data control of a view dialog reachable at ${size}`, async () => {
      await setViewport(viewport);
      const grid = await mountGrid();
      const panel = await mountPanel(grid, { mode: 'dialog', source: 'view' });
      const menu = await openPopover(panel, 'data');
      expect(onScreen(menu)).to.equal(true);
      expect(unreachable(menu)).to.eql([]);
    });
  }

  it('takes a real click on a Format checkbox where it is drawn', async () => {
    await setViewport({ width: 1280, height: 900 });
    const grid = await mountGrid();
    const panel = await mountPanel(grid, { mode: 'dialog' });
    const menu = await openPopover(panel, 'format');
    const gridlines = [...menu.querySelectorAll('[part="format-row"]')]
      .find((row) => row.textContent?.includes('Gridlines'))!
      .querySelector('input')!;
    const r = gridlines.getBoundingClientRect();
    (document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) as HTMLElement).click();
    await panel.updateComplete;
    expect(panel.format.gridlines).to.equal(false);
  });

  it('keeps the dialog header in view while focus walks the Format controls', async () => {
    await setViewport({ width: 1280, height: 900 });
    const grid = await mountGrid();
    const panel = await mountPanel(grid, { mode: 'dialog' });
    const box = part(panel, 'panel');
    const headerTop = part(panel, 'header').getBoundingClientRect().top;
    const menu = await openPopover(panel, 'format');
    for (const control of menu.querySelectorAll<HTMLElement>('input, select')) {
      if (!control.getClientRects().length) continue;
      control.focus();
      expect(box.scrollTop, 'panel never scrolls').to.equal(0);
      expect(part(panel, 'header').getBoundingClientRect().top).to.equal(headerTop);
    }
    expect(getComputedStyle(box).overflow).to.equal('clip');
  });

  it('scrolls a capped popover to show a control that takes focus at its edge', async () => {
    await setViewport({ width: 320, height: 256 });
    const grid = await mountGrid();
    const panel = await mountPanel(grid, { mode: 'dialog' });
    const menu = await openPopover(panel, 'format');
    expect(menu.scrollHeight).to.be.greaterThan(menu.clientHeight);
    const box = () => {
      const top = menu.getBoundingClientRect().top + menu.clientTop;
      return { top, bottom: top + menu.clientHeight };
    };
    for (const control of menu.querySelectorAll<HTMLElement>('input, select')) {
      if (!control.getClientRects().length) continue;
      control.focus();
      const r = control.getBoundingClientRect();
      expect(r.top, 'top inside').to.be.at.least(box().top - 1);
      expect(r.bottom, 'bottom inside').to.be.at.most(box().bottom + 1);
    }
  });

  it('opens an inline panel popover over a clipping, narrow container without page scroll', async () => {
    await setViewport({ width: 390, height: 664 });
    const grid = await mountGrid();
    const wrap = document.createElement('div');
    wrap.style.cssText = 'width: 320px; overflow: hidden; margin-inline-start: 40px';
    document.body.appendChild(wrap);
    try {
      const panel = await mountPanel(grid, { mode: 'inline', source: 'view' }, wrap);
      for (const name of ['format', 'data']) {
        const menu = await openPopover(panel, name);
        expect(onScreen(menu), name).to.equal(true);
        expect(unreachable(menu), name).to.eql([]);
        expect(document.documentElement.scrollWidth).to.equal(document.documentElement.clientWidth);
        await openPopover(panel, name);
      }
    } finally {
      wrap.remove();
    }
  });

  it('lines the Data popover up with its toggle from the inline start edge, also in RTL', async () => {
    await setViewport({ width: 1280, height: 900 });
    const grid = await mountGrid();
    for (const dir of ['ltr', 'rtl']) {
      const wrap = document.createElement('div');
      wrap.dir = dir;
      // Room on the start side of the toggle in either direction.
      wrap.style.cssText = 'width: 900px; margin-inline: auto';
      document.body.appendChild(wrap);
      try {
        const panel = await mountPanel(grid, { mode: 'inline', source: 'view' }, wrap);
        const menu = await openPopover(panel, 'data');
        const toggle = part(panel, 'data-button').getBoundingClientRect();
        const r = menu.getBoundingClientRect();
        if (dir === 'ltr') expect(r.left, dir).to.be.closeTo(toggle.left, 1);
        else expect(r.right, dir).to.be.closeTo(toggle.right, 1);
        expect(r.top).to.be.closeTo(toggle.bottom + 4, 1);
        panel.remove();
      } finally {
        wrap.remove();
      }
    }
  });

  it('flips to the other edge when the start edge has no room, and is held on screen', async () => {
    await setViewport({ width: 1280, height: 900 });
    const grid = await mountGrid();
    const wrap = document.createElement('div');
    wrap.dir = 'rtl';
    wrap.style.width = '900px';
    document.body.appendChild(wrap);
    try {
      const panel = await mountPanel(grid, { mode: 'inline', source: 'view' }, wrap);
      const menu = await openPopover(panel, 'data');
      const toggle = part(panel, 'data-button').getBoundingClientRect();
      const r = menu.getBoundingClientRect();
      // The toggle sits near the viewport's left edge: opening leftward from its right (the RTL
      // start) would run off screen, so the popover lines up with its left edge instead.
      expect(toggle.right - r.width).to.be.lessThan(8);
      expect(r.left).to.be.closeTo(toggle.left, 1);
      expect(onScreen(menu)).to.equal(true);
    } finally {
      wrap.remove();
    }
  });

  it('follows its toggle when the dialog moves and stays on screen when the window shrinks', async () => {
    await setViewport({ width: 1280, height: 900 });
    const grid = await mountGrid();
    const panel = await mountPanel(grid, { mode: 'dialog' });
    const menu = await openPopover(panel, 'format');
    const offset = () => {
      const t = part(panel, 'format-button').getBoundingClientRect();
      const m = menu.getBoundingClientRect();
      return { x: Math.round(m.right - t.right), y: Math.round(m.bottom - t.top) };
    };
    const before = offset();
    part(panel, 'move-handle').focus();
    for (let i = 0; i < 5; i += 1) await sendKeys({ press: 'Shift+ArrowLeft' });
    await sendKeys({ press: 'Shift+ArrowUp' });
    await frames(3);
    expect(offset()).to.eql(before);

    await setViewport({ width: 700, height: 500 });
    await frames(3);
    expect(onScreen(menu)).to.equal(true);
    expect(unreachable(menu)).to.eql([]);
  });

  it('follows its toggle when the page scrolls an inline panel', async () => {
    await setViewport({ width: 800, height: 900 });
    const grid = await mountGrid();
    const spacer = document.createElement('div');
    spacer.style.height = '1500px';
    document.body.appendChild(spacer);
    try {
      const panel = await mountPanel(grid, { mode: 'inline', source: 'view' });
      // The toggle 200px down: the popover opens below it before and after the scroll.
      part(panel, 'format-button').scrollIntoView({ block: 'start' });
      window.scrollBy(0, -200);
      const menu = await openPopover(panel, 'format');
      const gap = () =>
        Math.round(
          menu.getBoundingClientRect().top -
            part(panel, 'format-button').getBoundingClientRect().top
        );
      const before = gap();
      window.scrollBy(0, 40);
      await frames(3);
      expect(gap()).to.equal(before);
    } finally {
      spacer.remove();
      window.scrollTo(0, 0);
    }
  });

  it('takes the popovers down with the dialog', async () => {
    const grid = await mountGrid();
    const panel = await mountPanel(grid, { mode: 'dialog' });
    const menu = await openPopover(panel, 'format');
    expect(inTopLayer(menu)).to.equal(true);
    panel.open = false;
    await panel.updateComplete;
    expect(inTopLayer(menu)).to.equal(false);
    expect(menu.hidden).to.equal(true);
    panel.show();
    await panel.updateComplete;
    await frames();
    expect(inTopLayer(menu), 'a reopened dialog starts closed').to.equal(false);
  });

  it('brings an open popover back when the panel moves in the document', async () => {
    const grid = await mountGrid();
    const panel = await mountPanel(grid, { mode: 'inline', source: 'view' });
    const menu = await openPopover(panel, 'format');
    const host = document.createElement('div');
    document.body.appendChild(host);
    try {
      host.appendChild(panel);
      await panel.updateComplete;
      await frames();
      expect(inTopLayer(menu)).to.equal(true);
      expect(onScreen(menu)).to.equal(true);
    } finally {
      host.remove();
    }
  });

  describe('number fields the browser cannot read', () => {
    async function formatFields() {
      const grid = await mountGrid();
      const panel = await mountPanel(grid, {
        mode: 'inline',
        source: 'view',
        type: 'column',
        format: { referenceLine: 70000, referenceBand: { from: 1, to: 2 }, forecast: 3 },
      });
      const menu = await openPopover(panel, 'format');
      const [line, from, to, forecast] =
        menu.querySelectorAll<HTMLInputElement>('[part="format-number"]');
      return { panel, line, from, to, forecast };
    }

    /** Type `text` over the field and commit it with Tab, as a user would. */
    async function typeInto(input: HTMLInputElement, text: string) {
      input.focus();
      input.select();
      if (text) await sendKeys({ type: text });
      else await sendKeys({ press: 'Backspace' });
      await sendKeys({ press: 'Tab' });
    }

    it('keeps the reference line and marks the field invalid, then clears on an empty field', async () => {
      const { panel, line } = await formatFields();
      // An exponent with no digits is not a number: Chromium keeps the text and reports badInput,
      // as Firefox does for "60,000".
      await typeInto(line, '1e');
      expect(line.validity.badInput, 'unreadable entry').to.equal(true);
      expect(panel.format.referenceLine).to.equal(70000);
      expect(line.getAttribute('aria-invalid')).to.equal('true');

      await typeInto(line, '65000');
      expect(panel.format.referenceLine).to.equal(65000);
      expect(line.hasAttribute('aria-invalid')).to.equal(false);

      await typeInto(line, '');
      expect(panel.format.referenceLine).to.equal(undefined);
    });

    it('keeps a band edge and the forecast too', async () => {
      const { panel, to, forecast } = await formatFields();
      await typeInto(to, '1e');
      expect(panel.format.referenceBand).to.eql({ from: 1, to: 2 });
      expect(to.getAttribute('aria-invalid')).to.equal('true');
      await typeInto(to, '5');
      expect(panel.format.referenceBand).to.eql({ from: 1, to: 5 });

      await typeInto(forecast, '1e');
      expect(panel.format.forecast).to.equal(3);
      expect(forecast.getAttribute('aria-invalid')).to.equal('true');
      await typeInto(forecast, '');
      expect(panel.format.forecast).to.equal(undefined);
      expect(forecast.hasAttribute('aria-invalid')).to.equal(false);
    });
  });
});
