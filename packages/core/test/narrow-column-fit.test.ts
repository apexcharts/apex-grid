import { expect, fixture, fixtureCleanup, html, nextFrame, waitUntil } from '@open-wc/testing';
import type ApexGridCell from '../src/components/cell.js';
import { ApexGrid } from '../src/components/grid.js';
import type ApexGridHeader from '../src/components/header.js';
import ApexGridHeaderRow from '../src/components/header-row.js';
import type ApexGridRow from '../src/components/row.js';
import type { ColumnConfiguration, GridSortConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';

/**
 * Narrow columns must not lose space to chrome that is not there, nor spill
 * past their own edge:
 *
 * - A column sorted through the API whose header cannot change the sort shows
 *   a plain arrow. It is not a control, so it takes the arrow's width plus a
 *   4px gap, not the sort button's 16px box (which truncated a short label in
 *   a 96px column), and it tells assistive technology the column is sorted.
 * - A progress cell's track is what gives way when the column is narrow, so
 *   the label stays inside the cell and the grid does not scroll sideways.
 */

interface Row {
  id: number;
  name: string;
  density: number;
  visits: number;
  health: number;
}

const data: Row[] = Array.from({ length: 20 }, (_, id) => ({
  id,
  name: `Row ${id}`,
  density: id * 3,
  visits: 1000 - id,
  health: (id * 5) % 100,
}));

const STILL = '--ag-dur-fast: 0ms; --ag-dur-med: 0ms; --ag-dur-slow: 0ms;';

async function mount(
  columns: ColumnConfiguration<Row>[],
  opts: { width?: string; style?: string; sortConfiguration?: GridSortConfiguration } = {}
) {
  ApexGrid.register();
  const parent = document.createElement('div');
  parent.style.height = '400px';
  parent.style.width = opts.width ?? '400px';
  const grid = await fixture<ApexGrid<Row>>(
    html`<apex-grid
      style=${STILL + (opts.style ?? '')}
      .data=${data}
      .columns=${columns}
      .sortConfiguration=${opts.sortConfiguration ?? { multiple: false, triState: false }}
    ></apex-grid>`,
    { parentNode: parent }
  );
  await settle(grid);
  await waitUntil(() => grid.rows.length > 0, 'rows never rendered');
  return grid;
}

function header(grid: ApexGrid<Row>, key: keyof Row): ApexGridHeader<Row> {
  const row = grid.renderRoot.querySelector<ApexGridHeaderRow<Row>>(ApexGridHeaderRow.tagName)!;
  const found = (row.headers as ApexGridHeader<Row>[]).find((h) => h.column.key === key);
  if (!found) throw new Error(`no header for ${key}`);
  return found;
}

function headerPart(h: ApexGridHeader<Row>, selector: string): HTMLElement | null {
  return h.renderRoot.querySelector<HTMLElement>(selector);
}

function bodyRows(grid: ApexGrid<Row>): ApexGridRow<Row>[] {
  const v = grid.renderRoot.querySelector('apex-virtualizer')!;
  return Array.from(v.querySelectorAll<ApexGridRow<Row>>(':scope > apex-grid-row'));
}

function cellOf(row: ApexGridRow<Row>, key: keyof Row): ApexGridCell<Row> {
  const cell = Array.from(
    row.renderRoot.querySelectorAll<ApexGridCell<Row>>('apex-grid-cell')
  ).find((c) => c.column.key === key);
  if (!cell) throw new Error(`no ${key} cell`);
  return cell;
}

async function sortBy(grid: ApexGrid<Row>, key: keyof Row) {
  grid.sort({ key, direction: 'descending' });
  await settle(grid);
  await nextFrame();
}

describe('Narrow column fit', () => {
  afterEach(() => fixtureCleanup());

  describe('sort arrow of a column sorted through the API', () => {
    const columns: ColumnConfiguration<Row>[] = [
      { key: 'name', width: 'minmax(100px, 1fr)' },
      { key: 'density', type: 'number', headerText: 'Per sq mi', width: '96px' },
    ];

    it('takes the arrow width plus a 4px gap, not a 16px button box', async () => {
      const grid = await mount(columns, { style: '--ag-cell-pad-x: 8px;' });
      await sortBy(grid, 'density');
      const h = header(grid, 'density');

      const indicator = headerPart(h, '[part~="indicator"]');
      expect(indicator, 'the arrow is rendered').to.not.be.null;
      expect(indicator!.tagName).to.equal('SPAN');
      expect(indicator!.getAttribute('aria-hidden')).to.equal('true');
      // `action` stays on it, so `::part(action)` styling still matches.
      expect(indicator!.getAttribute('part')).to.contain('action');

      const arrows = indicator!.querySelector('svg')!.getBoundingClientRect().width;
      const box = indicator!.getBoundingClientRect().width;
      expect(box, 'box is the arrow, not a 16px button').to.be.closeTo(arrows, 0.5);
      expect(Number.parseFloat(getComputedStyle(indicator!).marginInlineStart)).to.equal(4);

      const cs = getComputedStyle(indicator!);
      expect(cs.cursor, 'not a control, no pointer').to.equal('default');
      expect(getComputedStyle(indicator!, '::before').content, 'no hover chip').to.equal('none');

      // The label may use everything but the padding, the arrow and the gap:
      // the actions area is the arrow and its gap, nothing more.
      const actions = headerPart(h, '[part~="actions"]')!;
      expect(actions.getBoundingClientRect().width).to.be.closeTo(arrows + 4, 0.5);
      const title = headerPart(h, '[part~="title"]')!;
      const label = title.getBoundingClientRect();
      const arrow = indicator!.getBoundingClientRect();
      expect(arrow.left - label.right, 'arrow sits 4px or more after the label').to.be.at.least(
        4 - 0.5
      );
      // "Per sq mi" fits in a 96px column with 8px padding.
      expect(title.scrollWidth, 'label not truncated').to.be.at.most(title.clientWidth);
    });

    it('tells assistive technology the column is sorted', async () => {
      const grid = await mount(columns);
      expect(header(grid, 'density').hasAttribute('aria-sort'), 'unsorted').to.equal(false);

      await sortBy(grid, 'density');
      expect(header(grid, 'density').getAttribute('aria-sort')).to.equal('descending');
      // A column that is neither sorted nor sortable says nothing.
      expect(header(grid, 'name').hasAttribute('aria-sort')).to.equal(false);

      grid.sort({ key: 'density', direction: 'ascending' });
      await settle(grid);
      expect(header(grid, 'density').getAttribute('aria-sort')).to.equal('ascending');

      grid.clearSort();
      await settle(grid);
      expect(header(grid, 'density').hasAttribute('aria-sort'), 'cleared').to.equal(false);
      expect(headerPart(header(grid, 'density'), '[part~="action"]'), 'no arrow').to.be.null;
    });

    it('sets the active label colour on the sorted header', async () => {
      const grid = await mount(columns);
      const title = () => headerPart(header(grid, 'density'), '[part~="title"]')!;
      const muted = getComputedStyle(title()).color;
      await sortBy(grid, 'density');
      expect(getComputedStyle(title()).color).to.not.equal(muted);
    });

    it('puts the multi-sort index beside the arrow, not over it', async () => {
      const grid = await mount(
        [
          { key: 'name', width: 'minmax(100px, 1fr)' },
          { key: 'density', type: 'number', width: '120px' },
          { key: 'visits', type: 'number', width: '120px' },
        ],
        { sortConfiguration: { multiple: true, triState: true } }
      );
      grid.sortExpressions = [
        { key: 'density', direction: 'descending' },
        { key: 'visits', direction: 'ascending' },
      ];
      await settle(grid);
      await nextFrame();

      const indicator = headerPart(header(grid, 'visits'), '[part~="indicator"]')!;
      expect(indicator.dataset.sortIndex).to.equal('2');
      const badge = getComputedStyle(indicator, '::after');
      expect(badge.content).to.equal('"2"');
      expect(badge.position, 'out of the flow').to.equal('absolute');
      const arrows = indicator.querySelector('svg')!.getBoundingClientRect();
      const box = indicator.getBoundingClientRect();
      // The box is the arrow alone, and the badge starts past its end.
      expect(box.width).to.be.closeTo(arrows.width, 0.5);
      expect(Number.parseFloat(badge.left)).to.be.at.least(box.width);
    });

    it('a multi-sort number costs a narrow label nothing', async () => {
      // "Per sq mi" in a 96px column with 8px padding, sorted first of two.
      const grid = await mount(
        [
          { key: 'name', width: 'minmax(100px, 1fr)' },
          { key: 'density', type: 'number', headerText: 'Per sq mi', width: '96px' },
          { key: 'visits', type: 'number', width: '96px' },
        ],
        { style: '--ag-cell-pad-x: 8px;', sortConfiguration: { multiple: true, triState: true } }
      );
      grid.sort([
        { key: 'density', direction: 'descending' },
        { key: 'visits', direction: 'ascending' },
      ]);
      await settle(grid);
      await nextFrame();

      const h = header(grid, 'density');
      const indicator = headerPart(h, '[part~="indicator"]')!;
      expect(indicator.dataset.sortIndex).to.equal('1');
      const arrows = indicator.querySelector('svg')!.getBoundingClientRect().width;
      const actions = headerPart(h, '[part~="actions"]')!;
      expect(actions.getBoundingClientRect().width, 'the arrow and its gap only').to.be.closeTo(
        arrows + 4,
        0.5
      );
      const title = headerPart(h, '[part~="title"]')!;
      expect(title.scrollWidth, 'label not truncated').to.be.at.most(title.clientWidth);
    });

    it('leaves the sort button of a sortable column as it was', async () => {
      const grid = await mount([
        { key: 'name', width: 'minmax(100px, 1fr)' },
        { key: 'density', type: 'number', width: '96px', sort: true },
      ]);
      await sortBy(grid, 'density');
      const h = header(grid, 'density');
      expect(headerPart(h, '[part~="indicator"]')).to.be.null;
      const button = headerPart(h, 'button[part~="action"]')!;
      expect(button).to.not.be.null;
      expect(button.getBoundingClientRect().width).to.equal(16);
      expect(getComputedStyle(button).cursor).to.equal('pointer');
      expect(h.getAttribute('aria-sort')).to.equal('descending');
    });
  });

  describe('progress cells', () => {
    it('shrink the track, not spill the label, in a narrow column', async () => {
      const grid = await mount(
        [
          { key: 'name', width: 'minmax(100px, 1fr)' },
          { key: 'health', type: 'progress', width: '96px' },
        ],
        { width: '300px', style: '--ag-cell-pad-x: 8px; --ag-progress-label-min-w: 46px;' }
      );
      await Promise.all(grid.rows.map((row) => row.updateComplete));
      const rows = bodyRows(grid);
      expect(rows.length).to.be.greaterThan(0);

      for (const row of rows) {
        const cell = cellOf(row, 'health');
        const cellRect = cell.getBoundingClientRect();
        const pad = Number.parseFloat(getComputedStyle(cell).paddingInlineEnd);
        const label = cell.renderRoot.querySelector<HTMLElement>('[part~="progress-label"]')!;
        const track = cell.renderRoot.querySelector<HTMLElement>('[part~="progress-track"]')!;
        expect(label.getBoundingClientRect().right, 'label inside the cell').to.be.at.most(
          cellRect.right - pad + 0.5
        );
        // 96 - 16 padding - 8 gap - 46 label leaves the track 26px.
        expect(track.getBoundingClientRect().width).to.be.closeTo(26, 1);
      }
      expect(grid.scrollWidth, 'no sideways scroll').to.equal(grid.clientWidth);
    });

    it('still gives the track the rest of a wide cell', async () => {
      const grid = await mount(
        [
          { key: 'name', width: '100px' },
          { key: 'health', type: 'progress', width: '200px' },
        ],
        { width: '300px', style: '--ag-cell-pad-x: 8px; --ag-progress-label-min-w: 46px;' }
      );
      const cell = cellOf(bodyRows(grid)[0], 'health');
      const track = cell.renderRoot.querySelector<HTMLElement>('[part~="progress-track"]')!;
      // 200 - 16 padding - 8 gap - 46 label.
      expect(track.getBoundingClientRect().width).to.be.closeTo(130, 1);
    });
  });
});
