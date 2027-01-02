# react-apex-grid

React wrappers for [`apex-grid`](https://www.npmjs.com/package/apex-grid), the
framework-agnostic web component data grid. You get declarative `on<Event>`
handlers, full TypeScript types for props and events, and a `ref` typed to the
grid element, all generated from the element's Custom Elements Manifest.

The root entry renders the community `<apex-grid>` element. The enterprise
grid and its companion elements have their own entry,
`react-apex-grid/enterprise`; see
[Using apex-grid-enterprise](#using-apex-grid-enterprise).

## Install

```sh
npm install react-apex-grid apex-grid
```

`react`, `react-dom`, and `apex-grid` are peer dependencies.

## Usage

The grid needs a bounded height (the virtualizer collapses without one). Pass it
through `style` or `className` like any React prop.

### Typed (recommended)

`createApexGrid<T>()` returns a component typed to your row shape `T`: `data` is
`T[]`, `columns` is `ColumnConfiguration<T>[]`, and every event detail is generic
over `T`.

```tsx
import { createApexGrid } from 'react-apex-grid';
import type { ColumnConfiguration } from 'apex-grid';

interface User {
  id: number;
  name: string;
  email: string;
}

const UserGrid = createApexGrid<User>();

const columns: ColumnConfiguration<User>[] = [
  { key: 'id' },
  { key: 'name' },
  { key: 'email' },
];

export function Users({ users }: { users: User[] }) {
  return (
    <UserGrid
      data={users}
      columns={columns}
      style={{ height: 480 }}
      onRowSelected={(e) => {
        // e.detail is ApexRowSelectedEvent<User>
        console.log(e.detail);
      }}
      onSorted={(e) => console.log(e.detail)}
    />
  );
}
```

### Base component

`ApexGrid` is the loosely typed base wrapper: `data` / `columns` are typed as
`object`. Good for JavaScript or quick usage.

```tsx
import { ApexGrid } from 'react-apex-grid';

<ApexGrid data={rows} columns={columns} style={{ height: 480 }} />;
```

The grid renders its own toolbar and paginator; configure them through its
props (`showQuickFilter`, `showExport`, `pagination`).

### Props

Both components accept the grid's settable properties (`data`, `columns`,
`pagination`, `rowRecycling`, `localeText` and the rest), the `theme`
attribute, every `on<Event>` handler, and standard HTML props such as `style`
and `className`. Read-only members (`totalItems`, `pageCount`, `canUndo`...) and
methods (`sort`, `getState`...) are not props, since React would assign them to
the element; read or call them through a `ref`:

```tsx
import { useRef } from 'react';
import type { ApexGridElement } from 'react-apex-grid';

export function SortableUsers({ users }: { users: User[] }) {
  const ref = useRef<ApexGridElement<User>>(null);
  return (
    <>
      <button
        onClick={() => ref.current?.sort({ key: 'name', direction: 'ascending' }, { replace: true })}
      >
        Sort by name
      </button>
      <UserGrid
        ref={ref}
        data={users}
        style={{ height: 480 }}
        onSorted={() => console.log(ref.current?.totalItems)}
      />
    </>
  );
}
```

`sort()` adds to the current sort, so after a header click on another column
a plain `sort({ key: 'name', ... })` only orders the ties. `{ replace: true }`
(apex-grid 5.3.0 and later) sorts by name alone, as one row animation.

Column, event, and configuration types all come from `apex-grid` directly:

```ts
import type { ColumnConfiguration, ApexRowSelectedEvent } from 'apex-grid';
```

### Controlled selection and expansion

Feed `selectedRows` / `expandedRows` back from the event detail:
`onRowSelected={(e) => setSelected(e.detail.selected)}` and
`onRowExpanded={(e) => setExpanded(e.detail.expanded)}`. Since apex-grid 5.4.0
these events also fire, with no cancellable `-ing` event first, when replacing
`data` drops selected or expanded rows that left it, so a controlled value
stays in step with a refresh. Set `rowId` when a refresh hands back copies of
the same records: the grid then keeps them selected and expanded, and fires
nothing. See the core README's row selection and row expansion sections for the
full rules.

### License key

apex-grid 5.4.0 and later read an optional page-wide ApexCharts license key.
This package's `ApexGrid` is the React component, and the element class of the
same name in `apex-grid` holds the static, so import the class under another
name (not `ApexGridElement`, which this package exports as the ref type) and
call it once at startup:

```ts
import { ApexGrid as ApexGridClass } from 'apex-grid';

ApexGridClass.setLicense(key);
```

The grid works the same without a key; a production page without one logs one
console notice. See the
[apex-grid README](https://github.com/apexcharts/apex-grid/tree/main/packages/core#license).
`ApexGridEnterprise.setLicense` (below) sets the same key.

## Using apex-grid-enterprise

`react-apex-grid/enterprise` wraps `<apex-grid-enterprise>` and its six
companion elements, generated from the enterprise package's Custom Elements
Manifest like the root entry. `apex-grid-enterprise` is an optional peer
dependency: install it to use this entry (any 0.x release from 0.10.0 on).
Community users need nothing else, since the root entry never imports it.

```sh
npm install react-apex-grid apex-grid apex-grid-enterprise
```

| Component | Element |
|---|---|
| `ApexGridEnterprise`, `createApexGridEnterprise<T>()` | `<apex-grid-enterprise>` |
| `ApexGridToolPanel` | `<apex-grid-tool-panel>` |
| `ApexGridStatusBar` | `<apex-grid-status-bar>` |
| `ApexGridSetFilter` | `<apex-grid-set-filter>` |
| `ApexGridFilterBuilder` | `<apex-grid-filter-builder>` |
| `ApexGridChart` | `<apex-grid-chart>` |
| `ApexGridAI` | `<apex-grid-ai>` |

Importing the entry opts the grid into every enterprise feature module and
registers the seven elements in the browser, as `apex-grid-enterprise/define`
does. On the server it registers nothing, like the root entry.

`createApexGridEnterprise<T>()` is the row-typed grid, as `createApexGrid<T>()`
is for the community one: `data` is `T[]`, `columns` is
`ColumnConfiguration<T>[]`, every enterprise property (`groupBy`,
`aggregations`, `pivotOn`, `rangeSelection`...) is a prop, and every community
and enterprise event has a typed `on<Event>` handler. Enterprise event names
map to props by the same rule: `apex-range-changed` is `onApexRangeChanged`,
`apex-view-changed` is `onApexViewChanged`.

A companion takes the grid it follows through its `grid` prop. Keep the grid
element in state with a ref callback, so the companion re-renders with it once
the grid mounts:

```tsx
'use client';

import { useState } from 'react';
import {
  ApexGridStatusBar,
  type ApexGridEnterpriseElement,
  createApexGridEnterprise,
} from 'react-apex-grid/enterprise';
import type { ColumnConfiguration } from 'apex-grid';

interface Sale {
  region: string;
  product: string;
  amount: number;
}

const SalesGrid = createApexGridEnterprise<Sale>();

const columns: ColumnConfiguration<Sale>[] = [
  { key: 'region' },
  { key: 'product' },
  { key: 'amount', type: 'number' },
];

export function Sales({ sales }: { sales: Sale[] }) {
  const [grid, setGrid] = useState<ApexGridEnterpriseElement<Sale> | null>(null);
  return (
    <>
      <SalesGrid
        ref={setGrid}
        data={sales}
        columns={columns}
        groupBy={['region']}
        style={{ height: 480 }}
        // e.detail is RangeChangedDetail: bounds, ranges and stats
        onApexRangeChanged={(e) => console.log(e.detail.stats.sum)}
      />
      <ApexGridStatusBar grid={grid} />
    </>
  );
}
```

The other companions bind the same way (`<ApexGridChart grid={grid} type="bar" />`,
`<ApexGridSetFilter grid={grid} column="region" />`). Their `grid` prop accepts
any `ApexGridEnterpriseElement<T>`, and `null` before the grid mounts.

Set the license once at startup on the element class, which
`apex-grid-enterprise` exports under the same name as this entry's component
(see its README):

```ts
import { ApexGridEnterprise } from 'apex-grid-enterprise';

ApexGridEnterprise.setLicense(key);
```

To opt into only some feature modules, wrap the element yourself with
`@lit/react` instead: call `ApexGridEnterprise.use(...)` with the modules you
need, register the elements you use, and pass the element class to
`createComponent`. This entry always turns every module on.

## Using with Ignite UI

With `apex-grid` 4.0.0 or later, the grid can follow an Ignite UI theme on
the page. Import the core's add-on once, anywhere in the app:

```ts
import 'apex-grid/ignite-ui';
```

Every grid then follows the Ignite UI theme the page loads. A grid whose
`theme` attribute has neither `dark` nor `light` follows the theme's variant,
light or dark; `theme="light"` or `theme="dark"` keeps that mode. The card and row surfaces take the theme's
surface (apex-grid 4.0.1 and later). The add-on needs no extra license key. Without it the grid
reads no `--ig-*` token; the `--ag-*` and family `--apx-*` tokens work either
way. The add-on is an ES module entry, so load it through your bundler (there
is no script-tag build).

To turn it off for one grid, pass the element's switches as props:

```tsx
// Ignite UI colours and font off (the Ignite UI variant still picks the mode)
<ApexGrid designSystem={false} data={rows} columns={columns} style={{ height: 480 }} />;

// Family --apx-* tokens and Ignite UI both off, for the grid and its content
<ApexGrid tokens={false} data={rows} columns={columns} style={{ height: 480 }} />;
```

They reflect as `design-system="off"` and `tokens="off"`, and both are typed
from the element, like every other prop. Ranking, the tokens the theme reaches
and the root-default note are in the `apex-grid` README (Customize the look).

## Next.js / server-side rendering

The wrapper is a **client component** and the package's entry points (the root
and `react-apex-grid/enterprise`) are marked `'use client'`. The grid renders
on the client after hydration; there is no server-rendered grid markup in this
release (no declarative shadow DOM).

- **App Router.** Import the grid inside a client component (a file with
  `'use client'` at the top). Importing it in a Server Component is a no-op on
  the server: the element registers itself only in the browser, so nothing
  throws and the registry stays clean.
- **Pages Router / other SSR.** Same rule: the component mounts and renders
  client-side after hydration.

```tsx
'use client';

import { createApexGrid } from 'react-apex-grid';
import type { ColumnConfiguration } from 'apex-grid';

interface Row {
  id: number;
  name: string;
}

const Grid = createApexGrid<Row>();

export default function DataGrid({ rows }: { rows: Row[] }) {
  const columns: ColumnConfiguration<Row>[] = [{ key: 'id' }, { key: 'name' }];
  return <Grid data={rows} columns={columns} style={{ height: 480 }} />;
}
```

## Vue and Angular

Vue 3 and Angular 15+ consume the `apex-grid` web component natively; see the
framework guides rather than a wrapper package.
