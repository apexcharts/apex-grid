import { expect, html } from '@open-wc/testing';
import type { GridExpansionConfiguration } from '../src/internal/types.js';
import GridTestFixture from './utils/grid-fixture.js';
import data, { type TestData } from './utils/test-data.js';

// Replacing the expansion config lets go of the last `expandedRows`
// assignment, which held the old config and so its detailTemplate (and, in
// enterprise master-detail, the old detail grids). That release is checked
// by a heap probe; these tests pin the behaviour around it, which must not
// change: the shortcut never applied across a config change.

class ExpansionFixture extends GridTestFixture<TestData> {
  public expansion: GridExpansionConfiguration<TestData> = {
    enabled: true,
    detailTemplate: ({ data }) => html`<div class="detail">a-${data.id}</div>`,
  };

  public override setupTemplate() {
    return html`<apex-grid
      .data=${this.data}
      .columns=${this.columnConfig}
      .expansion=${this.expansion}
    ></apex-grid>`;
  }
}

describe('Expansion config replaced after an expandedRows assignment (round 4)', () => {
  let fx: ExpansionFixture;

  beforeEach(async () => {
    fx = new ExpansionFixture(JSON.parse(JSON.stringify(data)));
    await fx.setUp();
  });

  afterEach(() => fx.tearDown());

  it('the same rows assigned again under the new config are no change', async () => {
    const rows = [fx.grid.data[0], fx.grid.data[2]];
    fx.grid.expandedRows = rows;
    await fx.waitForUpdate();

    fx.grid.expansion = {
      enabled: true,
      detailTemplate: ({ data }) => html`<div class="detail">b-${data.id}</div>`,
    };
    await fx.waitForUpdate();

    let events = 0;
    fx.grid.addEventListener('rowExpanding', () => events++);
    fx.grid.expandedRows = rows;
    await fx.waitForUpdate();

    expect(events).to.equal(0);
    expect(fx.grid.expandedRows).to.deep.equal(rows);
  });

  it('an isExpandable on the new config still trims the same rows', async () => {
    const rows = [fx.grid.data[0], fx.grid.data[2]];
    fx.grid.expandedRows = rows;
    await fx.waitForUpdate();

    const keep = rows[1];
    fx.grid.expansion = {
      enabled: true,
      isExpandable: (row) => row === keep,
      detailTemplate: ({ data }) => html`<div class="detail">b-${data.id}</div>`,
    };
    await fx.waitForUpdate();
    fx.grid.expandedRows = rows;
    await fx.waitForUpdate();

    expect(fx.grid.expandedRows).to.deep.equal([keep]);
  });
});
