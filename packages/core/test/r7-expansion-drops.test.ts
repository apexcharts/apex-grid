import { expect, fixture, fixtureCleanup, html } from '@open-wc/testing';
import { ApexGrid } from '../src/components/grid.js';
import { withoutPending } from '../src/internal/held-records.js';
import type { ColumnConfiguration, GridExpansionConfiguration } from '../src/internal/types.js';
import { settle } from './utils/settle.js';

// Replacing `data` closes the expanded rows that left it. Those closes are
// reported once through `rowExpanded` (in `removed`, with no `rowExpanding`
// before it), as the selection reports rows that leave through
// `rowSelected`, so a controlled `expandedRows` kept in step through the
// event drops them too and cannot bring them back when assigned again.

interface Row {
  id: number;
  name: string;
}

const columns: ColumnConfiguration<Row>[] = [{ key: 'name' }];
const expansion: GridExpansionConfiguration<Row> = {
  enabled: true,
  detailTemplate: ({ data }) => html`<div class="detail">${data.name}</div>`,
};
const byId = (row: Row) => row.id;
const items = (tag = ''): Row[] =>
  Array.from({ length: 5 }, (_, i) => ({ id: i + 1, name: `R${i + 1}${tag}` }));
const without = (rows: Row[], id: number) => rows.filter((row) => row.id !== id);

/** A grid with master-detail expansion and checkbox selection over `rows`. */
async function mount(
  rows: Row[],
  rowId?: (row: Row) => number,
  before?: (grid: ApexGrid<Row>) => void
): Promise<ApexGrid<Row>> {
  ApexGrid.register();
  const parent = await fixture<HTMLDivElement>(html`<div style="height: 600px"></div>`);
  const grid = document.createElement(ApexGrid.tagName) as ApexGrid<Row>;
  grid.columns = columns;
  grid.selection = { enabled: true, mode: 'multiple', showCheckboxColumn: true };
  grid.expansion = expansion;
  grid.rowId = rowId;
  before?.(grid);
  grid.data = rows;
  parent.append(grid);
  await settle(grid);
  return grid;
}

/** The expansion and selection events as names, and what the live region was told. */
function watch(grid: ApexGrid<Row>) {
  const events: string[] = [];
  const said: string[] = [];
  const names = (rows: Row[]) => rows.map((row) => row.name).join(',');
  for (const type of ['rowExpanding', 'rowExpanded', 'rowSelecting', 'rowSelected'] as const) {
    grid.addEventListener(type, (event) => {
      const { added, removed } = (event as CustomEvent<{ added: Row[]; removed: Row[] }>).detail;
      events.push(`${type} +${names(added)} -${names(removed)}`);
    });
  }
  const announce = grid.announce.bind(grid);
  grid.announce = (message: string) => {
    said.push(message);
    announce(message);
  };
  return {
    events,
    said,
    expanded: () => grid.expandedRows.map((row) => row.name),
    expandedInData: () => grid.expandedRows.filter((row) => grid.data.includes(row)).length,
    panels: () =>
      [...grid.renderRoot.querySelectorAll('apex-grid-row')].flatMap((row) =>
        [...(row.shadowRoot?.querySelectorAll('.detail') ?? [])].map((el) => el.textContent)
      ),
  };
}

describe('Expanded rows that leave the data (round 7)', () => {
  afterEach(() => fixtureCleanup());

  it('reports a row a refresh removed once, with no rowExpanding and no announcement', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    await grid.expandRow(rows[1]);
    await grid.expandRow(rows[3]);
    await settle(grid);
    const state = watch(grid);

    grid.data = without(items(' v2'), 2);
    await settle(grid);
    await settle(grid);

    expect(state.events).to.deep.equal(['rowExpanded + -R2']);
    expect(state.said, 'nothing closed on a row still on screen').to.deep.equal([]);
    expect(state.expanded()).to.deep.equal(['R4 v2']);
    expect(state.expandedInData()).to.equal(1);
  });

  it('reports the removed row as the object that was expanded', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    await grid.expandRow(rows[1]);
    await settle(grid);
    const details: Array<{ added: Row[]; removed: Row[]; expanded: Row[] }> = [];
    grid.addEventListener('rowExpanded', (event) => details.push(event.detail));

    grid.data = without(items(' v2'), 2);
    await settle(grid);

    expect(details).to.have.length(1);
    expect(details[0].added).to.deep.equal([]);
    expect(details[0].removed).to.have.length(1);
    expect(details[0].removed[0]).to.equal(rows[1]);
    expect(details[0].expanded).to.deep.equal([]);
  });

  it('without rowId reports the rows a refresh with copies replaced', async () => {
    const rows = items();
    const grid = await mount(rows);
    await grid.expandRow(rows[1]);
    await grid.expandRow(rows[3]);
    await settle(grid);
    const state = watch(grid);

    grid.data = items(' v2');
    await settle(grid);

    expect(state.events).to.deep.equal(['rowExpanded + -R2,R4']);
    expect(state.expanded()).to.deep.equal([]);
    expect(state.panels()).to.deep.equal([]);
  });

  it('fires nothing when every expanded row is carried', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    await grid.expandRow(rows[1]);
    await settle(grid);
    const state = watch(grid);

    grid.data = items(' v2');
    await settle(grid);
    grid.data = [...grid.data, { id: 9, name: 'R9' }];
    await settle(grid);

    expect(state.events).to.deep.equal([]);
    expect(state.expanded()).to.deep.equal(['R2 v2']);
  });

  it('a controlled expandedRows fed from rowExpanded does not bring back a removed row', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    const state = watch(grid);
    // The usual controlled pattern: the app keeps what rowExpanded reports
    // and assigns it back on every render, whether it changed or not.
    let controlled: Row[] = [];
    grid.addEventListener('rowExpanded', (event) => {
      controlled = event.detail.expanded;
    });
    const render = async () => {
      grid.expandedRows = controlled;
      await settle(grid);
    };
    await grid.expandRow(rows[1]);
    await grid.expandRow(rows[3]);
    await render();
    state.events.length = 0;

    // The grid applies the refresh before the app renders again.
    grid.data = without(items(' v2'), 2);
    await settle(grid);
    expect(controlled.map((row) => row.name)).to.deep.equal(['R4 v2']);
    await render();
    await render();

    expect(state.events).to.deep.equal(['rowExpanded + -R2']);
    expect(state.expanded()).to.deep.equal(['R4 v2']);
    expect(state.expandedInData()).to.equal(1);

    // A later refresh that brings the row back leaves it closed.
    grid.data = items(' v3');
    await render();
    expect(state.expanded()).to.deep.equal(['R4 v3']);
    expect(state.panels()).to.deep.equal(['R4 v3']);
    expect(state.events, 'no change after the report').to.have.length(1);
  });

  it('a controlled value assigned in the same tick as the refresh does not keep the removed row', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    const state = watch(grid);
    let controlled: Row[] = [];
    grid.addEventListener('rowExpanded', (event) => {
      controlled = event.detail.expanded;
    });
    const render = async (data?: Row[]) => {
      if (data) grid.data = data;
      grid.expandedRows = controlled;
      await settle(grid);
    };
    await grid.expandRow(rows[1]);
    await grid.expandRow(rows[3]);
    await render();
    state.events.length = 0;

    await render(without(items(' v2'), 2));
    expect(state.events).to.deep.equal(['rowExpanded + -R2']);
    expect(controlled.map((row) => row.name)).to.deep.equal(['R4 v2']);

    await render();
    await render(items(' v3'));
    expect(state.events, 'later renders are no change').to.have.length(1);
    expect(state.expanded()).to.deep.equal(['R4 v3']);
  });

  it('the stale value assigned before the new rows is reported the same way', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    await grid.expandRow(rows[1]);
    await grid.expandRow(rows[3]);
    await settle(grid);
    const saved = grid.expandedRows;
    const state = watch(grid);

    grid.expandedRows = saved;
    grid.data = without(items(' v2'), 2);
    await settle(grid);

    expect(state.events).to.deep.equal(['rowExpanded + -R2']);
    expect(state.expanded()).to.deep.equal(['R4 v2']);
  });

  it('a row expanded again before the report is not reported as removed', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    await grid.selectRow(rows[1]);
    await grid.expandRow(rows[1]);
    await settle(grid);
    const state = watch(grid);
    // The selection reports its own drop first; a listener that expands the
    // row again from there acts before the expansion report.
    grid.addEventListener(
      'rowSelected',
      () => {
        void grid.expandRow(rows[1]);
      },
      { once: true }
    );

    grid.data = without(items(' v2'), 2);
    await settle(grid);
    await settle(grid);

    expect(state.events).to.deep.equal([
      'rowSelected + -R2',
      'rowExpanding +R2 -',
      'rowExpanded +R2 -',
    ]);
    expect(state.expanded()).to.deep.equal(['R2']);
  });

  it('rows assigned before the data open when the data arrives, with no report', async () => {
    const rows = items();
    let early: string[] = [];
    const grid = await mount(rows, undefined, (g) => {
      g.expandedRows = [rows[1]];
      g.addEventListener('rowExpanded', (event) => {
        early = event.detail.removed.map((row) => row.name);
      });
    });
    expect(grid.expandedRows).to.deep.equal([rows[1]]);
    expect(early, 'nothing reported removed').to.deep.equal([]);

    // With rowId, a copy assigned while the grid is empty moves onto its record.
    const fresh = items(' v2');
    const second = await mount([], byId);
    second.expandedRows = [{ id: 3, name: 'saved copy' }];
    await settle(second);
    const state = watch(second);
    second.data = fresh;
    await settle(second);
    expect(second.expandedRows).to.deep.equal([fresh[2]]);
    expect(second.expandedRows[0]).to.equal(fresh[2]);
    expect(state.events).to.deep.equal([]);
  });

  it('a row assigned that is in no data is reported when the next refresh drops it', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    const state = watch(grid);
    const foreign = { id: 42, name: 'R42' };

    grid.expandedRows = [foreign];
    await settle(grid);
    expect(state.events).to.deep.equal(['rowExpanding +R42 -', 'rowExpanded +R42 -']);
    state.events.length = 0;

    grid.data = items(' v2');
    await settle(grid);
    expect(state.events).to.deep.equal(['rowExpanded + -R42']);
    expect(state.expanded()).to.deep.equal([]);
  });

  it('an app rendering synchronously from the selection report does not put the row back', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    // A vanilla app that keeps both values from the events and renders at
    // once on every one: the selection report comes first, so its render
    // still holds the expanded row the expansion report is about to drop.
    const app = { selected: [] as Row[], expanded: [] as Row[] };
    const render = () => {
      grid.selectedRows = app.selected;
      grid.expandedRows = app.expanded;
    };
    grid.addEventListener('rowSelected', (event) => {
      app.selected = event.detail.selected;
      render();
    });
    grid.addEventListener('rowExpanded', (event) => {
      app.expanded = event.detail.expanded;
      render();
    });
    await grid.selectRow(rows[1]);
    await grid.expandRow(rows[1]);
    await grid.expandRow(rows[3]);
    await settle(grid);
    const state = watch(grid);

    grid.data = without(items(' v2'), 2);
    await settle(grid);
    await settle(grid);

    expect(state.events).to.deep.equal(['rowSelected + -R2', 'rowExpanded + -R2']);
    expect(state.expanded()).to.deep.equal(['R4 v2']);
    expect(app.expanded.map((row) => row.name)).to.deep.equal(['R4 v2']);

    grid.data = items(' v3');
    await settle(grid);
    expect(state.expanded(), 'the row is not reopened when it comes back').to.deep.equal(['R4 v3']);
  });

  it('a synchronous app holding an older copy of the removed row does not put it back', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    const app = { selected: [] as Row[], expanded: [] as Row[] };
    const render = () => {
      grid.selectedRows = app.selected;
      grid.expandedRows = app.expanded;
    };
    grid.addEventListener('rowSelected', (event) => {
      app.selected = event.detail.selected;
      render();
    });
    grid.addEventListener('rowExpanded', (event) => {
      app.expanded = event.detail.expanded;
      render();
    });
    await grid.selectRow(rows[1]);
    await grid.expandRow(rows[1]);
    await grid.expandRow(rows[3]);
    await settle(grid);
    // A refresh with copies carries both silently, so the app keeps the
    // first objects; the next refresh removes R2.
    grid.data = items(' v2');
    await settle(grid);
    expect(app.expanded.map((row) => row.name)).to.deep.equal(['R2', 'R4']);
    const state = watch(grid);

    grid.data = without(items(' v3'), 2);
    await settle(grid);
    await settle(grid);

    expect(state.events).to.deep.equal(['rowSelected + -R2 v2', 'rowExpanded + -R2 v2']);
    expect(state.expanded()).to.deep.equal(['R4 v3']);
    expect(state.expandedInData()).to.equal(1);
    grid.data = items(' v4');
    await settle(grid);
    expect(state.expanded(), 'not reopened when it comes back').to.deep.equal(['R4 v4']);
  });

  it('a value assigned after the data was replaced again is not held back', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    await grid.selectRow(rows[1]);
    await grid.expandRow(rows[1]);
    await settle(grid);
    // From the selection report, the app puts the old rows back and expands
    // R2 again: the drop it was about no longer applies.
    grid.addEventListener(
      'rowSelected',
      () => {
        grid.data = rows;
        grid.expandedRows = [rows[1]];
      },
      { once: true }
    );

    grid.data = without(items(' v2'), 2);
    await settle(grid);
    await settle(grid);
    await settle(grid);

    expect(grid.expandedRows).to.deep.equal([rows[1]]);
    expect(grid.data).to.equal(rows);
  });

  for (const variant of ['a new empty array', 'the same empty array'] as const) {
    it(`a synchronous app that renders ${variant} while loading does not put the rows back`, async () => {
      const rows = items();
      const grid = await mount(rows, byId);
      // `data ?? []` makes a new empty array on every render, so the render
      // from the selection report replaces the data again.
      const empty: Row[] = [];
      const app = { rows: rows as Row[] | null, selected: [] as Row[], expanded: [] as Row[] };
      const render = () => {
        grid.data = app.rows ?? (variant === 'a new empty array' ? [] : empty);
        grid.selectedRows = app.selected;
        grid.expandedRows = app.expanded;
      };
      grid.addEventListener('rowSelected', (event) => {
        app.selected = event.detail.selected;
        render();
      });
      grid.addEventListener('rowExpanded', (event) => {
        app.expanded = event.detail.expanded;
        render();
      });
      await grid.selectRow(rows[1]);
      await grid.expandRow(rows[1]);
      await grid.expandRow(rows[3]);
      await settle(grid);
      const state = watch(grid);

      app.rows = null;
      render();
      await settle(grid);
      await settle(grid);
      expect(state.events).to.deep.equal(['rowSelected + -R2', 'rowExpanded + -R2,R4']);
      expect(app.expanded).to.deep.equal([]);
      expect(state.said, 'nothing announced as expanded').to.not.include('2 rows expanded');

      app.rows = items(' v2');
      render();
      await settle(grid);
      await settle(grid);
      expect(state.expanded(), 'not reopened when the rows arrive').to.deep.equal([]);
      expect(state.panels()).to.deep.equal([]);
    });
  }

  it('a synchronous app that renders a copy of the rows does not open the removed row again', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    const app = { rows, selected: [] as Row[], expanded: [] as Row[] };
    const render = () => {
      grid.data = [...app.rows];
      grid.selectedRows = app.selected;
      grid.expandedRows = app.expanded;
    };
    grid.addEventListener('rowSelected', (event) => {
      app.selected = event.detail.selected;
      render();
    });
    grid.addEventListener('rowExpanded', (event) => {
      app.expanded = event.detail.expanded;
      render();
    });
    await grid.selectRow(rows[1]);
    await grid.expandRow(rows[1]);
    await settle(grid);
    const state = watch(grid);

    app.rows = without(items(' v2'), 2);
    render();
    await settle(grid);
    await settle(grid);
    expect(state.events).to.deep.equal(['rowSelected + -R2', 'rowExpanded + -R2']);
    expect(state.said).to.not.include('Row expanded');
    expect(state.expanded()).to.deep.equal([]);
  });

  describe('rows that share an id', () => {
    const twins = () => {
      const t2a = { id: 2, name: 'T2a' };
      const t2b = { id: 2, name: 'T2b' };
      return { t2a, t2b, rows: [{ id: 1, name: 'R1' }, t2a, t2b, { id: 3, name: 'R3' }] };
    };

    it('a refresh that keeps one of two expanded twins reports the other', async () => {
      const { t2a, t2b, rows } = twins();
      const grid = await mount(rows, byId);
      await grid.expandRow(t2a);
      await grid.expandRow(t2b);
      await settle(grid);
      const state = watch(grid);

      grid.data = [{ id: 2, name: 'T2 v2' }, rows[0]];
      await settle(grid);
      await settle(grid);
      expect(state.events).to.deep.equal(['rowExpanded + -T2b']);
      expect(state.expanded()).to.deep.equal(['T2 v2']);
    });

    it('a twin the data put back keeps its row while the other is reported', async () => {
      const { t2a, t2b, rows } = twins();
      const grid = await mount(rows, byId);
      await grid.selectRow(rows[0]);
      await grid.expandRow(t2a);
      await grid.expandRow(t2b);
      await settle(grid);
      const state = watch(grid);
      grid.addEventListener(
        'rowSelected',
        () => {
          grid.data = [t2a, rows[3]];
          grid.expandedRows = [t2a, t2b];
        },
        { once: true }
      );

      grid.data = [];
      await settle(grid);
      await settle(grid);
      await settle(grid);
      expect(state.expanded()).to.deep.equal(['T2a']);
      expect(state.events).to.deep.equal([
        'rowSelected + -R1',
        'rowExpanding +T2a -',
        'rowExpanded +T2a -',
        'rowExpanded + -T2b',
      ]);
    });

    for (const action of ['assigns the stale value', 'expands another row'] as const) {
      it(`a listener that renders fresh copies and ${action} still gets the other twin reported`, async () => {
        const { t2a, t2b, rows } = twins();
        const grid = await mount(rows, byId);
        await grid.selectRow(rows[0]);
        await grid.expandRow(t2a);
        await grid.expandRow(t2b);
        await settle(grid);
        const state = watch(grid);
        const copies = [
          { id: 2, name: 'T2 v3' },
          { id: 3, name: 'R3 v3' },
        ];
        grid.addEventListener(
          'rowSelected',
          () => {
            // The carried twin moves onto its fresh copy: no row was
            // expanded since that could stand for the twin that left.
            grid.data = copies;
            if (action === 'assigns the stale value') grid.expandedRows = [t2a, t2b];
            else void grid.expandRow(copies[1]);
          },
          { once: true }
        );

        grid.data = [
          { id: 2, name: 'T2 v2' },
          { id: 3, name: 'R3 v2' },
        ];
        await settle(grid);
        await settle(grid);
        await settle(grid);
        expect(
          state.events.filter((line) => line === 'rowExpanded + -T2b'),
          'reported once'
        ).to.have.length(1);
        expect(state.expanded()).to.deep.equal(
          action === 'assigns the stale value' ? ['T2 v3'] : ['T2 v3', 'R3 v3']
        );
      });
    }
  });

  it('a copy put back with the id of a dropped row is not reported removed', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    await grid.selectRow(rows[0]);
    await grid.expandRow(rows[1]);
    await settle(grid);
    const state = watch(grid);
    grid.addEventListener(
      'rowSelected',
      () => {
        grid.data = [{ id: 2, name: 'other 2' }, ...items(' v2').slice(2)];
        grid.expandedRows = [rows[1]];
      },
      { once: true }
    );

    grid.data = [];
    await settle(grid);
    await settle(grid);
    await settle(grid);
    expect(state.expanded()).to.deep.equal(['other 2']);
    expect(state.events).to.deep.equal([
      'rowSelected + -R1',
      'rowExpanding +other 2 -',
      'rowExpanded +other 2 -',
    ]);
  });

  it('withoutPending leaves out the rows still waiting for their report, and with rowId their older copies', () => {
    const [a, b, c] = items();
    const rows = [a, b, c];
    expect(withoutPending(rows, [])).to.equal(rows);
    expect(withoutPending(rows, [{ id: 9, name: 'other' }])).to.equal(rows);
    expect(withoutPending(rows, [b])).to.deep.equal([a, c]);
    const copy = { ...b, name: 'R2 v2' };
    expect(withoutPending(rows, [copy]), 'by identity only without rowId').to.equal(rows);
    expect(withoutPending(rows, [copy], byId)).to.deep.equal([a, c]);
    expect(withoutPending(rows, [copy], byId, new Set([b])), 'a row of current stays').to.equal(
      rows
    );
    expect(
      withoutPending(rows, [copy], byId, new Set(), (list) =>
        list.map((row) => (row === b ? row : undefined))
      ),
      'a held record with the id stays'
    ).to.equal(rows);
    // Rows that share pending ids are checked in one call, not one per row.
    const twinsOf = items(' twin');
    let calls = 0;
    const kept = withoutPending(twinsOf, items(' gone'), byId, new Set(), (list) => {
      calls++;
      return list;
    });
    expect(calls).to.equal(1);
    expect(kept).to.equal(twinsOf);
  });
});

describe('Rows named before the grid holds any data (round 7)', () => {
  afterEach(() => fixtureCleanup());

  /** Copies of saved rows, as a state restored from storage holds them. */
  const saved = (...ids: number[]) => ids.map((id) => ({ id, name: `saved ${id}` }));

  for (const order of ['data first', 'value first'] as const) {
    it(`a controlled value restored before the first fetch survives the empty first render (${order})`, async () => {
      // A framework binding: the restored values are assigned before the
      // grid's first update, which runs with no data yet; the fetch resolves
      // later and one render assigns the rows and the values together.
      let expanded: Row[] = saved(3);
      let selected: Row[] = saved(3);
      const events: string[] = [];
      const grid = await mount([], byId, (g) => {
        g.addEventListener('rowExpanded', (event) => {
          expanded = event.detail.expanded;
          events.push(`exp -${event.detail.removed.map((row) => row.name)}`);
        });
        g.addEventListener('rowSelected', (event) => {
          selected = event.detail.selected;
          events.push(`sel -${event.detail.removed.map((row) => row.name)}`);
        });
        g.expandedRows = expanded;
        g.selectedRows = selected;
      });
      expect(
        grid.expandedRows.map((row) => row.name),
        'kept while there is no data'
      ).to.deep.equal(['saved 3']);
      expect(
        expanded.map((row) => row.name),
        'the controlled value is not cleared'
      ).to.deep.equal(['saved 3']);

      const fetched = items();
      if (order === 'data first') grid.data = fetched;
      grid.expandedRows = expanded;
      grid.selectedRows = selected;
      if (order === 'value first') grid.data = fetched;
      await settle(grid);
      await settle(grid);

      expect(grid.expandedRows).to.deep.equal([fetched[2]]);
      expect(grid.expandedRows[0]).to.equal(fetched[2]);
      expect(grid.selectedRows).to.deep.equal([fetched[2]]);
      expect(
        events.filter((line) => !line.endsWith(' -')),
        'nothing reported removed'
      ).to.deep.equal([]);
    });
  }

  it('an imperative restore before the first update waits for the data', async () => {
    const grid = await mount([], byId, (g) => {
      g.expandedRows = saved(2, 4);
      g.selectedRows = saved(4);
    });
    const state = watch(grid);

    const fetched = items();
    grid.data = fetched;
    await settle(grid);

    expect(grid.expandedRows).to.deep.equal([fetched[1], fetched[3]]);
    expect(grid.selectedRows).to.deep.equal([fetched[3]]);
    expect(state.events, 'moving onto the records is no change').to.deep.equal([]);
  });

  it('restored rows the first data does not hold are reported when it arrives', async () => {
    const grid = await mount([], byId, (g) => {
      g.expandedRows = saved(3, 9);
      g.selectedRows = saved(9);
    });
    const state = watch(grid);

    grid.data = items();
    await settle(grid);

    expect(state.expanded()).to.deep.equal(['R3']);
    expect(grid.selectedRows).to.deep.equal([]);
    expect(state.events).to.deep.equal(['rowSelected + -saved 9', 'rowExpanded + -saved 9']);
  });

  it('the header checkbox stays clear and Select all does nothing while the rows wait', async () => {
    const grid = await mount([], byId, (g) => {
      g.selectedRows = saved(2, 4);
    });
    const state = watch(grid);
    const box = grid.renderRoot
      .querySelector('apex-grid-header-row')!
      .shadowRoot!.querySelector<HTMLInputElement>(
        '[part="selection-header"] input[type="checkbox"]'
      )!;
    expect(box.checked || box.indeterminate, 'no partial mark over an empty grid').to.equal(false);

    box.click();
    await settle(grid);
    expect(grid.selectedRows.map((row) => row.name)).to.deep.equal(['saved 2', 'saved 4']);
    expect(state.events).to.deep.equal([]);
    expect(box.checked).to.equal(false);

    const fetched = items();
    grid.data = fetched;
    await settle(grid);
    expect(grid.selectedRows).to.deep.equal([fetched[1], fetched[3]]);
    expect(box.indeterminate, 'the mark comes back with the records').to.equal(true);
  });

  it('a filter that hides every row leaves the header clear and Select all keeps the hidden rows', async () => {
    const rows = items();
    const grid = await mount(rows, byId);
    await grid.selectRow(rows[1]);
    await settle(grid);
    const box = grid.renderRoot
      .querySelector('apex-grid-header-row')!
      .shadowRoot!.querySelector<HTMLInputElement>(
        '[part="selection-header"] input[type="checkbox"]'
      )!;
    expect(box.indeterminate).to.equal(true);
    const state = watch(grid);

    grid.quickFilter = 'no such row';
    await settle(grid);
    expect(box.checked || box.indeterminate, 'no partial mark over an empty view').to.equal(false);
    expect(await grid.selectAllRows()).to.equal(false);
    box.click();
    await settle(grid);
    expect(grid.selectedRows).to.deep.equal([rows[1]]);
    expect(state.events).to.deep.equal([]);

    grid.quickFilter = '';
    await settle(grid);
    expect(box.indeterminate).to.equal(true);
  });

  it('data that stays empty keeps the rows named in advance', async () => {
    const grid = await mount([], byId, (g) => {
      g.expandedRows = saved(3);
    });
    const state = watch(grid);

    grid.data = [];
    await settle(grid);
    grid.data = [];
    await settle(grid);

    expect(state.expanded()).to.deep.equal(['saved 3']);
    expect(state.events).to.deep.equal([]);
  });

  it('emptying data the grid held still drops and reports its rows', async () => {
    // A refetch that shows no rows while loading: the rows were on screen,
    // so they leave as with any other data change.
    const rows = items();
    const grid = await mount(rows, byId);
    await grid.expandRow(rows[1]);
    await settle(grid);
    const state = watch(grid);

    grid.data = [];
    await settle(grid);
    grid.data = items(' v2');
    await settle(grid);

    expect(state.events).to.deep.equal(['rowExpanded + -R2']);
    expect(state.expanded()).to.deep.equal([]);
  });
});
