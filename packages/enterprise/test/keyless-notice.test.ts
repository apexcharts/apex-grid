import { expect, fixture, fixtureCleanup, html, nextFrame } from '@open-wc/testing';
import type { ColumnConfiguration } from 'apex-grid';
import { ApexGrid } from 'apex-grid/internal';
import { ApexGridEnterprise, enterpriseModules, LicenseManager } from '../src/index.js';
import { installSigningKey, resetLicense, settleSignature, signedKey } from './license-fixtures.js';

/** The protected licence hooks, read from a test. */
type LicenseHooks = { communityBadgeApplies(): boolean; trialWatermarkShown(): boolean };
const hooks = (grid: HTMLElement) => grid as unknown as LicenseHooks;

type Item = { sku: string };
type Order = { id: number; items: Item[] };
const orders: Order[] = [{ id: 1, items: [{ sku: 'A-1' }] }];
const columns: ColumnConfiguration<Order>[] = [{ key: 'id', type: 'number' }];
const detailColumns: ColumnConfiguration<Record<string, unknown>>[] = [{ key: 'sku' }];

function deepQueryAll(root: ShadowRoot | Element, selector: string): Element[] {
  const out: Element[] = [];
  const visit = (node: ShadowRoot | Element) => {
    for (const el of node.querySelectorAll(selector)) out.push(el);
    for (const el of node.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot);
  };
  visit(root);
  return out;
}

async function waitFor(predicate: () => boolean, tries = 60): Promise<void> {
  for (let i = 0; i < tries && !predicate(); i += 1) await nextFrame();
}

/** A keyless master grid with one expanded row; resolves its community detail grid. */
async function masterWithDetail() {
  const parent = document.createElement('div');
  parent.style.height = '600px';
  const grid = await fixture<ApexGridEnterprise<Order>>(
    html`<apex-grid-enterprise
      .data=${orders}
      .columns=${columns}
      .masterDetail=${{ columns: detailColumns, getDetailData: (order: Order) => order.items }}
    ></apex-grid-enterprise>`,
    { parentNode: parent }
  );
  await grid.updateComplete;
  await grid.expandRow(orders[0]);
  await waitFor(() => deepQueryAll(grid.shadowRoot!, 'apex-grid').length > 0);
  const [detail] = deepQueryAll(grid.shadowRoot!, 'apex-grid') as HTMLElement[];
  return { grid, detail };
}

describe('Enterprise and the keyless notice', () => {
  before(async () => {
    ApexGridEnterprise.use(...enterpriseModules);
    ApexGridEnterprise.register();
    await installSigningKey();
  });
  beforeEach(() => resetLicense());
  afterEach(() => {
    fixtureCleanup();
    resetLicense();
  });

  it('setLicense sets the page key without the core static, so an older apex-grid works', () => {
    // apex-grid before the release that added `ApexGrid.setLicense` has no such
    // static, and the enterprise range still accepts it.
    const original = Object.getOwnPropertyDescriptor(ApexGrid, 'setLicense')!;
    delete (ApexGrid as unknown as { setLicense?: unknown }).setLicense;
    try {
      expect(() => ApexGridEnterprise.setLicense('APEX-shared-key')).not.to.throw();
    } finally {
      Object.defineProperty(ApexGrid, 'setLicense', original);
    }
    expect(LicenseManager.getKey()).to.equal('APEX-shared-key');

    // One page key: the community grid reads and clears the same one.
    ApexGrid.setLicense('');
    expect(LicenseManager.getKey()).to.equal(null);
  });

  it('a key set through the community grid removes the enterprise watermark', async () => {
    const parent = document.createElement('div');
    parent.style.height = '400px';
    const grid = await fixture<ApexGridEnterprise<Order>>(
      html`<apex-grid-enterprise .data=${orders} .columns=${columns}></apex-grid-enterprise>`,
      { parentNode: parent }
    );
    expect(grid.renderRoot.querySelector('[part~="license-watermark"]')).to.exist;
    ApexGrid.setLicense(await signedKey({ plan: 'premium' }));
    await settleSignature();
    await grid.updateComplete;
    expect(grid.renderRoot.querySelector('[part~="license-watermark"]')).to.equal(null);
  });

  it('never gives the Community notice, and reports its own trial watermark', async () => {
    const parent = document.createElement('div');
    parent.style.height = '400px';
    const grid = await fixture<ApexGridEnterprise<Order>>(
      html`<apex-grid-enterprise .data=${orders} .columns=${columns}></apex-grid-enterprise>`,
      { parentNode: parent }
    );
    expect(hooks(grid).communityBadgeApplies()).to.be.false;
    expect(hooks(grid).trialWatermarkShown()).to.be.true;

    ApexGridEnterprise.setLicense(await signedKey({ plan: 'premium' }));
    await settleSignature();
    expect(hooks(grid).trialWatermarkShown()).to.be.false;
  });

  it('a community detail grid inside a keyless master sees the master watermark', async () => {
    const { grid, detail } = await masterWithDetail();
    expect(detail, 'a community detail grid rendered').to.exist;
    expect(detail.localName).to.equal('apex-grid');
    expect(grid.renderRoot.querySelector('[data-apexcharts-watermark]')).to.exist;
    expect(hooks(detail).communityBadgeApplies()).to.be.true;
    expect(hooks(detail).trialWatermarkShown()).to.be.true;

    // A Premium key takes the master's watermark away, and the detail grid's answer with it.
    ApexGridEnterprise.setLicense(await signedKey({ plan: 'premium' }));
    await settleSignature();
    await grid.updateComplete;
    expect(grid.renderRoot.querySelector('[data-apexcharts-watermark]')).to.equal(null);
    expect(hooks(detail).trialWatermarkShown()).to.be.false;
  });
});
