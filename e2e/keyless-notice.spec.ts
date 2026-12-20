import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { COMMUNITY_KEY_URL, keylessNoticeText } from 'apex-commons';

// The keyless console notice, run against the shipped bundles (`apex-grid.min.js`,
// `apex-grid-enterprise.min.js`, rebuilt by `pree2e`) on a production origin.
// apex-commons stays silent on localhost and 127.0.0.1, which is where every
// other test runs, so these pages are served from https://example.com/ (and
// http://localhost/ for the development-host case) through request routing.
// The page clock is faked, so "2 seconds after the first grid" is exact.

const root = new URL('../', import.meta.url);
const corePkg = JSON.parse(readFileSync(new URL('packages/core/package.json', root), 'utf-8'));
const NOTICE = keylessNoticeText({
  product: 'apexgrid',
  version: corePkg.version,
  date: corePkg.releaseDate,
  badge: false,
});

const BUNDLES = {
  core: { file: 'apex-grid.min.js', global: 'apexGrid', tag: 'apex-grid' },
  enterprise: {
    file: 'apex-grid-enterprise.min.js',
    global: 'apexGridEnterprise',
    tag: 'apex-grid-enterprise',
  },
} as const;
type Bundle = keyof typeof BUNDLES;

const PRODUCTION = 'https://example.com/';
const DEVELOPMENT = 'http://localhost/';

/**
 * Opens `origin` with one bundle loaded and the clock faked, and collects every
 * console warning the page logs.
 */
async function open(page: Page, origin: string, bundle: Bundle) {
  const { file } = BUNDLES[bundle];
  const script = readFileSync(new URL(file, root), 'utf-8');
  const html = `<!doctype html><html><head><meta charset="utf-8">
<script src="/${file}"></script></head>
<body><div id="mount" style="height:300px;width:600px"></div></body></html>`;
  await page.route(/^https?:\/\/(?!example\.com\/|localhost\/)/, (route) => route.abort());
  await page.route(`${origin}**`, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === `/${file}`) {
      return route.fulfill({ contentType: 'text/javascript', body: script });
    }
    return route.fulfill({ contentType: 'text/html', body: html });
  });
  const warnings: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text());
  });
  const start = Date.parse('2027-01-04T12:00:00Z');
  await page.clock.install({ time: start });
  await page.goto(origin);
  // An installed clock still flows with real time; from here on it moves only
  // when a test runs it, so 1999 ms means 1999 ms.
  await page.clock.pauseAt(start + 60_000);
  return warnings;
}

/** Appends one grid of `bundle`'s element to the page and waits for its first render. */
async function addGrid(page: Page, bundle: Bundle) {
  await page.evaluate(async (tag) => {
    const grid = document.createElement(tag) as HTMLElement & {
      data: unknown[];
      updateComplete: Promise<unknown>;
    };
    grid.style.height = '300px';
    grid.data = [{ id: 1, name: 'a' }];
    document.getElementById('mount')!.appendChild(grid);
    await grid.updateComplete;
  }, BUNDLES[bundle].tag);
}

/** Calls `<global>.<className>.setLicense(key)` from the page. */
async function setLicense(page: Page, bundle: Bundle, key: string) {
  const className = bundle === 'core' ? 'ApexGrid' : 'ApexGridEnterprise';
  await page.evaluate(
    ([global, name, value]) => {
      const lib = (window as unknown as Record<string, Record<string, { setLicense(k: string): void }>>)[
        global
      ];
      lib[name].setLicense(value);
    },
    [BUNDLES[bundle].global, className, key] as const
  );
}

const ours = (warnings: string[]) => warnings.filter((w) => w.includes(COMMUNITY_KEY_URL));

test.describe('keyless notice (built bundles)', () => {
  test('a keyless grid on a production host warns once, 2 seconds after it connects', async ({
    page,
  }) => {
    const warnings = await open(page, PRODUCTION, 'core');
    await addGrid(page, 'core');
    await page.clock.runFor(1999);
    expect(ours(warnings)).toEqual([]);
    await page.clock.runFor(1);
    expect(warnings).toEqual([NOTICE]);

    // Later grids and later time add nothing: one line per page.
    await addGrid(page, 'core');
    await page.clock.runFor(10_000);
    expect(warnings).toEqual([NOTICE]);
  });

  test('a development host stays silent', async ({ page }) => {
    const warnings = await open(page, DEVELOPMENT, 'core');
    await addGrid(page, 'core');
    await page.clock.runFor(10_000);
    expect(ours(warnings)).toEqual([]);
  });

  test('a key set before the first grid keeps it quiet', async ({ page }) => {
    const warnings = await open(page, PRODUCTION, 'core');
    await setLicense(page, 'core', 'APEX-not-checked-by-the-notice');
    await addGrid(page, 'core');
    await page.clock.runFor(10_000);
    expect(ours(warnings)).toEqual([]);
  });

  test('a key set within the 2 seconds keeps it quiet', async ({ page }) => {
    const warnings = await open(page, PRODUCTION, 'core');
    await addGrid(page, 'core');
    await page.clock.runFor(1000);
    await setLicense(page, 'core', 'APEX-arrives-after-a-fetch');
    await page.clock.runFor(10_000);
    expect(ours(warnings)).toEqual([]);
  });

  test('window.Apex.license counts as a page key', async ({ page }) => {
    const warnings = await open(page, PRODUCTION, 'core');
    await page.evaluate(() => {
      (window as unknown as { Apex: unknown }).Apex = { license: 'APEX-page-global' };
    });
    await addGrid(page, 'core');
    await page.clock.runFor(10_000);
    expect(ours(warnings)).toEqual([]);
  });

  test('a keyless enterprise grid shows its trial watermark and never the notice', async ({
    page,
  }) => {
    const warnings = await open(page, PRODUCTION, 'enterprise');
    await addGrid(page, 'enterprise');
    const marked = await page.evaluate(
      () =>
        document
          .querySelector('apex-grid-enterprise')
          ?.shadowRoot?.querySelector('[data-apexcharts-watermark]') != null
    );
    expect(marked).toBe(true);
    await page.clock.runFor(10_000);
    expect(ours(warnings)).toEqual([]);
  });

  test('a community grid inside a keyless enterprise grid stays quiet', async ({ page }) => {
    const warnings = await open(page, PRODUCTION, 'enterprise');
    await addGrid(page, 'enterprise');
    // Where a master/detail detail grid lives: inside the master's shadow root.
    await page.evaluate(async () => {
      const master = document.querySelector('apex-grid-enterprise')!;
      const detail = document.createElement('apex-grid') as HTMLElement & {
        updateComplete: Promise<unknown>;
      };
      detail.style.height = '200px';
      master.shadowRoot!.appendChild(detail);
      await detail.updateComplete;
    });
    await page.clock.runFor(10_000);
    expect(ours(warnings)).toEqual([]);
  });

  test('a grid that connected while a watermarked check was pending asks again on a later render', async ({
    page,
  }) => {
    const warnings = await open(page, PRODUCTION, 'core');
    // The first check on the page comes from a grid inside a component that
    // paints its trial watermark only after the check was scheduled, the way a
    // premium chart or a master grid can. When the check comes due the
    // watermark shows, so commons stays quiet and frees the page slot.
    await page.evaluate(async () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = host.attachShadow({ mode: 'open' });
      const inner = document.createElement('apex-grid') as HTMLElement & {
        updateComplete: Promise<unknown>;
      };
      inner.style.height = '200px';
      root.appendChild(inner);
      await inner.updateComplete;
      const mark = document.createElement('div');
      mark.setAttribute('data-apexcharts-watermark', '');
      root.appendChild(mark);
    });
    await page.clock.runFor(500);
    // A plain grid connects while that check is still pending, so its own ask
    // finds the slot taken.
    await addGrid(page, 'core');
    await page.clock.runFor(10_000);
    expect(ours(warnings)).toEqual([]);

    // Its next render asks again, now that the slot is free: one line, once.
    await page.evaluate(async () => {
      const grid = document.querySelector('#mount > apex-grid') as HTMLElement & {
        data: unknown[];
        updateComplete: Promise<unknown>;
      };
      grid.data = [{ id: 2, name: 'b' }];
      await grid.updateComplete;
    });
    await page.clock.runFor(1999);
    expect(ours(warnings)).toEqual([]);
    await page.clock.runFor(10_000);
    expect(warnings).toEqual([NOTICE]);
  });
});
