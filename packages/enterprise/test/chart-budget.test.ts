import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import { type ColumnConfiguration, esLocale, type GridLocaleText } from 'apex-grid';
import {
  ApexGridChart,
  ApexGridEnterprise,
  type ChartModel,
  chartModelToApexOptions,
  DEFAULT_MAX_CHART_CATEGORIES,
  enterpriseModules,
  limitChartModel,
} from '../src/index.js';

// No render animation: its async callbacks can outlive a removed chart.
(window as unknown as { Apex?: unknown }).Apex = { chart: { animations: { enabled: false } } };

/** A model of `n` categories over two series. */
function model(n: number): ChartModel {
  const categories = Array.from({ length: n }, (_, i) => `C${i}`);
  return {
    categories,
    series: [
      { name: 'A', data: categories.map((_, i) => i) },
      { name: 'B', data: categories.map((_, i) => i * 2) },
    ],
  };
}

interface Row {
  name: string;
  amount: number;
}

const columns: ColumnConfiguration<Row>[] = [
  { key: 'name', type: 'string', headerText: 'Name' },
  { key: 'amount', type: 'number', headerText: 'Amount' },
];

const rows = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({ name: `R${i}`, amount: i }));

function sizedParent() {
  const node = document.createElement('div');
  node.style.height = '400px';
  return node;
}

async function mountGrid(data: Row[], localeText?: GridLocaleText) {
  const grid = await fixture<ApexGridEnterprise<Row>>(
    html`<apex-grid-enterprise
      .data=${data}
      .columns=${columns}
      .localeText=${localeText}
    ></apex-grid-enterprise>`,
    { parentNode: sizedParent() }
  );
  await grid.updateComplete;
  await nextFrame();
  return grid;
}

async function until(check: () => boolean, frames = 120) {
  for (let i = 0; i < frames && !check(); i += 1) await nextFrame();
  return check();
}

/**
 * The points per series the drawn chart holds, one per category (ApexCharts keeps its config on
 * the untyped `w`; a line chart moves its categories off `xaxis`, so the series tell).
 */
const drawnCategories = (panel: ApexGridChart): number | undefined =>
  (panel.getChart() as unknown as { w?: { config?: { series?: { data: unknown[] }[] } } } | null)?.w
    ?.config?.series?.[0]?.data.length;

const notice = (panel: ApexGridChart) =>
  panel.querySelector<HTMLElement>('[part="notice"]')!.textContent!.trim();

async function inlinePanel(props: Partial<ApexGridChart>) {
  const panel = document.createElement('apex-grid-chart') as ApexGridChart;
  panel.mode = 'inline';
  Object.assign(panel, props);
  const created = new Promise((resolve) =>
    panel.addEventListener('apex-chart-created', resolve, { once: true })
  );
  document.body.appendChild(panel);
  await created;
  await panel.updateComplete;
  return panel;
}

describe('chart category budget', () => {
  describe('limitChartModel / chartModelToApexOptions (pure)', () => {
    it('returns a model within the budget as is', () => {
      const small = model(20);
      const { model: limited, total } = limitChartModel(small, 50);
      expect(limited).to.equal(small);
      expect(total).to.equal(20);
    });

    it('cuts the categories and every series to the first maxCategories', () => {
      const { model: limited, total } = limitChartModel(model(1200), 300);
      expect(total).to.equal(1200);
      expect(limited.categories).to.have.length(300);
      expect(limited.categories.at(-1)).to.equal('C299');
      expect(limited.series.map((s) => s.data.length)).to.eql([300, 300]);
      expect(limited.series[1].data.at(-1)).to.equal(598);
    });

    it('defaults to 500, keeps every category for Infinity, and floors a fraction', () => {
      expect(DEFAULT_MAX_CHART_CATEGORIES).to.equal(500);
      expect(limitChartModel(model(800)).model.categories).to.have.length(500);
      expect(limitChartModel(model(800), Number.POSITIVE_INFINITY).model.categories).to.have.length(
        800
      );
      expect(limitChartModel(model(800), 10.9).model.categories).to.have.length(10);
      // Not a usable budget: the default applies rather than charting nothing.
      for (const bad of [0, -5, Number.NaN, null]) {
        expect(limitChartModel(model(800), bad).model.categories, String(bad)).to.have.length(500);
      }
    });

    it('cuts the drawn categories to the default budget', () => {
      const options = chartModelToApexOptions(model(900), { type: 'column' });
      expect((options.xaxis as { categories: unknown[] }).categories).to.have.length(500);
      expect((options.series as { data: unknown[] }[])[0].data).to.have.length(500);
      const all = chartModelToApexOptions(model(900), {
        type: 'line',
        maxCategories: Number.POSITIVE_INFINITY,
      });
      expect((all.xaxis as { categories: unknown[] }).categories).to.have.length(900);
    });

    it('samples the category axis and drops data labels past 100 categories', () => {
      const dense = chartModelToApexOptions(model(150), { type: 'line' });
      expect(dense.xaxis?.tickAmount).to.equal(10);
      expect(dense.dataLabels?.enabled).to.equal(false);
      const sparse = chartModelToApexOptions(model(100), { type: 'line' });
      expect(sparse.xaxis?.tickAmount).to.equal(undefined);
      expect(sparse.dataLabels).to.equal(undefined);
    });

    it('leaves a dense horizontal bar its value axis and a pie its slices without labels', () => {
      const bar = chartModelToApexOptions(model(150), { type: 'bar' });
      expect(bar.xaxis?.tickAmount).to.equal(undefined);
      expect(bar.dataLabels?.enabled).to.equal(false);
      const pie = chartModelToApexOptions(model(150), { type: 'pie' });
      expect(pie.dataLabels?.enabled).to.equal(false);
    });

    it("lets the caller's apexOptions turn labels back on", () => {
      const options = chartModelToApexOptions(model(150), {
        type: 'column',
        apexOptions: { dataLabels: { enabled: true }, xaxis: { tickAmount: 20 } },
      });
      expect(options.dataLabels?.enabled).to.equal(true);
      expect(options.xaxis?.tickAmount).to.equal(20);
    });
  });

  describe('<apex-grid-chart>', () => {
    before(() => {
      ApexGridEnterprise.use(...enterpriseModules);
      ApexGridEnterprise.register();
      ApexGridChart.register();
    });
    afterEach(() => {
      for (const el of document.querySelectorAll('apex-grid-chart')) el.remove();
      fixtureCleanup();
    });

    it('draws the first 500 categories of a large snapshot and says so', async () => {
      const panel = await inlinePanel({ type: 'column', staticModel: model(1200) });
      expect(drawnCategories(panel)).to.equal(500);
      expect(notice(panel)).to.equal(
        `Showing the first 500 of ${(1200).toLocaleString()} categories`
      );
      expect(panel.querySelector('[part="notice"]')!.getAttribute('role')).to.equal('status');
    });

    it('takes its own budget, the page-wide default, or none', async () => {
      const panel = await inlinePanel({ type: 'line', staticModel: model(900), maxCategories: 40 });
      expect(drawnCategories(panel)).to.equal(40);
      expect(notice(panel)).to.equal('Showing the first 40 of 900 categories');

      panel.maxCategories = Number.POSITIVE_INFINITY;
      expect(await until(() => drawnCategories(panel) === 900)).to.equal(true);
      await panel.updateComplete;
      expect(notice(panel)).to.equal('');

      const saved = ApexGridChart.defaultMaxCategories;
      ApexGridChart.defaultMaxCategories = 120;
      try {
        panel.maxCategories = null;
        expect(await until(() => drawnCategories(panel) === 120)).to.equal(true);
        await panel.updateComplete;
        expect(notice(panel)).to.equal('Showing the first 120 of 900 categories');
      } finally {
        ApexGridChart.defaultMaxCategories = saved;
      }
    });

    it('turns data labels off on a dense chart and disables their toggle', async () => {
      const panel = await inlinePanel({
        type: 'column',
        staticModel: model(150),
        format: { dataLabels: true },
      });
      const config = (panel.getChart() as unknown as { w: { config: Record<string, any> } }).w
        .config;
      expect(config.dataLabels.enabled).to.equal(false);
      const toggle = [...panel.querySelectorAll('[part="format-menu"] [part="format-row"]')]
        .find((row) => row.textContent?.includes('Data labels'))!
        .querySelector('input')!;
      expect(toggle.disabled).to.equal(true);

      panel.staticModel = model(20);
      expect(
        await until(() => (panel.getChart() as any)?.w?.config?.dataLabels?.enabled === true)
      ).to.equal(true);
      await panel.updateComplete;
      expect(toggle.disabled).to.equal(false);
    });

    it('keeps a forecast past the budget: the periods extend the drawn categories', async () => {
      const panel = await inlinePanel({
        type: 'line',
        staticModel: model(700),
        format: { forecast: 3 },
      });
      expect(drawnCategories(panel)).to.equal(503);
    });

    it('applies the budget to a live view chart on every redraw, in the grid locale', async () => {
      const grid = await mountGrid(rows(650), esLocale);
      const panel = await inlinePanel({ grid: grid as never, source: 'view', type: 'line' });
      expect(drawnCategories(panel)).to.equal(500);
      expect(notice(panel)).to.equal(
        `Se muestran las primeras 500 de ${(650).toLocaleString()} categorías`
      );

      grid.data = rows(80);
      expect(await until(() => drawnCategories(panel) === 80)).to.equal(true);
      await panel.updateComplete;
      expect(notice(panel)).to.equal('');

      grid.data = rows(2000);
      expect(await until(() => notice(panel) !== '')).to.equal(true);
      expect(drawnCategories(panel)).to.equal(500);
    });

    it('caps the chart Alt+F1 opens on a large range', async () => {
      const grid = await mountGrid(rows(2000));
      grid.selectRange({ row: 0, column: 'name' }, { row: 1999, column: 'amount' });
      grid.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'F1', altKey: true, bubbles: true, composed: true })
      );
      const panel = document.querySelector<ApexGridChart>('apex-grid-chart')!;
      expect(panel.staticModel?.categories).to.have.length(2000);
      expect(await until(() => drawnCategories(panel) !== undefined)).to.equal(true);
      expect(drawnCategories(panel)).to.equal(500);
      await panel.updateComplete;
      expect(notice(panel)).to.equal(
        `Showing the first 500 of ${(2000).toLocaleString()} categories`
      );
    });
  });
});
