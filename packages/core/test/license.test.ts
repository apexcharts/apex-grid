import { elementUpdated, expect, fixture, fixtureCleanup, html } from '@open-wc/testing';
import { LicenseManager, parseReleaseDate } from 'apex-commons';
import { ApexGrid } from '../src/components/grid.js';
import { insideTrialWatermark, pageLicenseGlobal } from '../src/internal/license.js';
import { RELEASE } from '../src/internal/release.generated.js';

/** The protected licence hooks, read from a test. */
type LicenseHooks = { communityBadgeApplies(): boolean; trialWatermarkShown(): boolean };
const hooks = (grid: ApexGrid<object>) => grid as unknown as LicenseHooks;

const NOTICE_SLOT = '__apex_notice_v1__';

/** A trial watermark node as apex-commons' `Watermark` paints it. */
function watermarkNode(): HTMLElement {
  const node = document.createElement('div');
  node.setAttribute('data-apexcharts-watermark', '');
  return node;
}

/** A custom-element-like host with an open shadow root, holding `grid` somewhere inside. */
function shadowHost(): { host: HTMLElement; root: ShadowRoot } {
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  document.body.appendChild(host);
  return { host, root };
}

describe('Licence wiring', () => {
  before(() => ApexGrid.register());
  afterEach(() => {
    fixtureCleanup();
    LicenseManager.setLicense('');
    delete (globalThis as { Apex?: unknown }).Apex;
  });

  describe('RELEASE', () => {
    it('names this product with a real date and no badge before 6.0', () => {
      expect(RELEASE.product).to.equal('apexgrid');
      expect(parseReleaseDate(RELEASE.date)).to.equal(RELEASE.date);
      expect(RELEASE.version).to.match(/^\d+\.\d+\.\d+/);
      expect(RELEASE.badge).to.equal(Number(RELEASE.version.split('.')[0]) >= 6);
    });
  });

  describe('ApexGrid.setLicense', () => {
    it('sets the page-wide key every Apex product reads', () => {
      ApexGrid.setLicense('APEX-test-key');
      expect(LicenseManager.getKey()).to.equal('APEX-test-key');
      ApexGrid.setLicense('');
      expect(LicenseManager.getKey()).to.equal(null);
    });
  });

  describe('keyless notice', () => {
    it('is the community grid to give', async () => {
      const grid = await fixture<ApexGrid<object>>(html`<apex-grid></apex-grid>`);
      expect(hooks(grid).communityBadgeApplies()).to.be.true;
      expect(hooks(grid).trialWatermarkShown()).to.be.false;
    });

    it('schedules nothing on a development host (the test runner is on localhost)', async () => {
      const grid = await fixture<ApexGrid<object>>(html`<apex-grid></apex-grid>`);
      await elementUpdated(grid);
      const slot = (globalThis as unknown as Record<string, { keyless?: string } | undefined>)[
        NOTICE_SLOT
      ];
      expect(slot?.keyless).to.equal(undefined);
    });

    it('reads window.Apex.license as a page key', () => {
      expect(pageLicenseGlobal()).to.equal(null);
      (globalThis as { Apex?: unknown }).Apex = { chart: {} };
      expect(pageLicenseGlobal()).to.equal(null);
      (globalThis as { Apex?: unknown }).Apex = { license: 'APEX-page-global' };
      expect(pageLicenseGlobal()).to.equal('APEX-page-global');
    });
  });

  describe('insideTrialWatermark', () => {
    it('is false for a grid on its own', async () => {
      const grid = await fixture<ApexGrid<object>>(html`<apex-grid></apex-grid>`);
      expect(insideTrialWatermark(grid)).to.be.false;
    });

    it('sees a watermark layer at the top of a shadow root the grid renders in', async () => {
      const { host, root } = shadowHost();
      try {
        const grid = document.createElement('apex-grid') as ApexGrid<object>;
        const row = document.createElement('div');
        row.appendChild(grid);
        root.appendChild(row);
        expect(hooks(grid).trialWatermarkShown()).to.be.false;

        // The out-of-flow layer `<apex-grid-enterprise>` paints its watermark into.
        const layer = document.createElement('div');
        layer.appendChild(watermarkNode());
        root.appendChild(layer);
        expect(hooks(grid).trialWatermarkShown()).to.be.true;

        layer.remove();
        expect(hooks(grid).trialWatermarkShown()).to.be.false;
      } finally {
        host.remove();
      }
    });

    it('sees a watermark that is a sibling of one of its ancestors', () => {
      const container = document.createElement('div');
      const wrap = document.createElement('div');
      const grid = document.createElement('apex-grid') as ApexGrid<object>;
      wrap.appendChild(grid);
      container.append(wrap, watermarkNode());
      document.body.appendChild(container);
      try {
        expect(insideTrialWatermark(grid)).to.be.true;
      } finally {
        container.remove();
      }
    });

    it('ignores a watermark deeper inside an unrelated part of the same shadow root', () => {
      const { host, root } = shadowHost();
      try {
        const grid = document.createElement('apex-grid') as ApexGrid<object>;
        root.appendChild(grid);
        // A watermarked chart elsewhere in the same app shell: shell > card > chart > mark.
        const card = document.createElement('section');
        const chart = document.createElement('div');
        chart.appendChild(watermarkNode());
        card.appendChild(chart);
        root.appendChild(card);
        expect(insideTrialWatermark(grid)).to.be.false;
      } finally {
        host.remove();
      }
    });
  });
});
