import { isRTL } from 'apex-commons';
import type { ColumnConfiguration } from 'apex-grid';
import {
  type ColumnMenuProvider,
  type GridFeatureModule,
  type GridHost,
  isApexGrid,
  type StateController,
  viewportSize,
} from 'apex-grid/internal';
import type { ReactiveController } from 'lit';
import { html, nothing, render } from 'lit';
import { carryGridTheme } from './carry-theme.js';
import { captureFocus, type FocusReturn, returnFocus } from './focus-return.js';
import {
  ensureStyle,
  mountOverlay,
  overlayHost,
  placeFixed,
  unmountOverlay,
  whenOverlayHostCloses,
} from './overlay-host.js';
import {
  clipboardCell,
  RANGE_SELECTION_MODULE_ID,
  type RangeSelectionController,
  writeClipboard,
} from './range-selection.js';

export const CONTEXT_MENU_MODULE_ID = 'context-menu';

/** Fired on the grid before a context menu opens; cancellable, with a mutable `items` array. */
export const CONTEXT_MENU_OPENING_EVENT = 'apex-context-menu-opening';

/** Declarative config for the context menu (alternative to the boolean toggle). */
export interface ContextMenuConfig<T extends object = any> {
  /** Replace the default items: a static array or a per-target callback. */
  items?: ContextMenuItem<T>[] | ((target: ContextMenuTarget<T>) => ContextMenuItem<T>[]);
}

/** Detail of {@link CONTEXT_MENU_OPENING_EVENT}: mutate `items` (or `preventDefault()`) to customize. */
export interface ContextMenuOpeningDetail<T extends object = any> {
  readonly target: ContextMenuTarget<T>;
  items: ContextMenuItem<T>[];
}

/** Menu element augmented with the data the controller threads through render + keyboard nav. */
type MenuEl<T extends object> = HTMLElement & {
  __items?: ContextMenuItem<T>[];
  __parentButton?: HTMLElement;
};

/** What was right-clicked: a body cell (with its row) or a column header. */
export interface ContextMenuTarget<T extends object> {
  readonly kind: 'cell' | 'header';
  readonly column: ColumnConfiguration<T>;
  /** The row record (cell targets only). */
  readonly row?: T;
  /** Row index within `pageItems` (body cell targets only; unset for a pinned row). */
  readonly rowIndex?: number;
}

/** A single context-menu entry. Provide `submenu` for a nested menu, or `run` for a leaf. */
export interface ContextMenuItem<T extends object = any> {
  id: string;
  label: string;
  run?: (target: ContextMenuTarget<T>) => void;
  disabled?: boolean;
  submenu?: ContextMenuItem<T>[];
  /** Render a divider before this item. */
  separatorBefore?: boolean;
}

const MENU_STYLE_ID = 'apex-grid-context-menu-style';
// The menu itself is never a popover: where the browser has them it joins the top layer held in an
// empty layer element (see mountOverlay), so a page's rules for its own popovers ([popover],
// :popover-open) reach only that layer and neither move nor restyle the menu. An app's own rules
// for the menu cascade with these as on any element: one more specific than this selector
// (body .apex-grid-context-menu) changes its padding, border or colours. Its height is set nowhere
// here (only a 180px minimum width), so a capped height that scrolls needs nothing more.
const MENU_CSS = `
.apex-grid-context-menu {
  position: fixed;
  z-index: 12000;
  min-inline-size: 180px;
  padding: 4px;
  background: var(--_ag-surface, #fff);
  border: 1px solid var(--_ag-pin-line, #d8dade);
  border-radius: 6px;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.16);
  font: 12.8px/1.4 var(--_ag-overlay-font, system-ui, sans-serif);
  color: var(--_ag-text-body, #1f2328);
}
.apex-grid-context-menu .agcm-item {
  display: block;
  inline-size: 100%;
  text-align: start;
  font: inherit;
  padding: 6px 10px;
  border: none;
  background: none;
  border-radius: 4px;
  color: inherit;
  cursor: pointer;
}
.apex-grid-context-menu .agcm-item:hover:not([disabled]),
.apex-grid-context-menu .agcm-item:focus-visible {
  background: var(--_ag-row-hover, #f1f3f5);
  outline: none;
}
.apex-grid-context-menu .agcm-item[disabled] {
  opacity: 0.45;
  cursor: default;
}
.apex-grid-context-menu .agcm-sep {
  block-size: 1px;
  margin: 4px 2px;
  background: var(--_ag-hairline, #eef0f4);
}`;

/**
 * Enterprise feature: a right-click **context menu** on cells and headers. Listens for `contextmenu`
 * (and Shift+F10 / the Menu key) on the grid host, resolves the target column/row from the event's
 * `composedPath()`, and shows a keyboard-navigable menu portaled to `document.body`, or into the
 * modal dialog or popover the grid sits in, in the top layer either way where the browser supports
 * the Popover API and a fixed element above the page otherwise (see mountOverlay).
 *
 * Default items: sort asc/desc/clear, pin start/end/unpin, hide column, and copy (cells). Override
 * via {@link items}. Opt in with `ApexGridEnterprise.use(contextMenuModule)` (the `/define` entry
 * includes it).
 */
export class ContextMenuController<T extends object>
  implements ReactiveController, ColumnMenuProvider
{
  /** When `false`, the feature is inert. */
  public enabled = true;
  /** Replace the default items: a static array or a per-target callback. `null` = defaults. */
  public items:
    | ContextMenuItem<T>[]
    | ((target: ContextMenuTarget<T>) => ContextMenuItem<T>[])
    | null = null;

  /** Open menus, root first; submenus pushed on top. */
  #menus: MenuEl<T>[] = [];
  #target: ContextMenuTarget<T> | null = null;
  /** What had focus when the root menu opened, so a keyboard close can put focus back. */
  #restoreFocus: FocusReturn | null = null;
  /** The header kebab the open menu was opened from, so a second press closes it. */
  #anchor: HTMLElement | null = null;
  /**
   * The grid's direction, resolved when the root menu opens. The menus live outside the grid
   * (on the body, or in the dialog or popover it sits in), so they take it explicitly rather
   * than inheriting the page's.
   */
  #rtl = false;

  constructor(
    private host: GridHost<T>,
    private state?: StateController<T>
  ) {
    host.addController(this);
  }

  public hostConnected(): void {
    const el = this.host as unknown as HTMLElement;
    el.addEventListener('contextmenu', this.#onContextMenu);
    el.addEventListener('keydown', this.#onHostKeydown);
    el.addEventListener('apex-grid-column-menu', this.#onColumnMenu as EventListener);
  }

  public hostDisconnected(): void {
    const el = this.host as unknown as HTMLElement;
    el.removeEventListener('contextmenu', this.#onContextMenu);
    el.removeEventListener('keydown', this.#onHostKeydown);
    el.removeEventListener('apex-grid-column-menu', this.#onColumnMenu as EventListener);
    this.#close();
  }

  /** A menu opened from a header goes when the header hides (`showHeader` off). */
  public hostUpdated(): void {
    if (this.#target?.kind === 'header' && !this.host.showHeader) this.#close();
  }

  /**
   * {@link ColumnMenuProvider}: tell the core header to show its kebab button
   * (on every column, not just sortable / resizable ones) whenever the context
   * menu is enabled, since the kebab opens this shared menu.
   */
  public providesColumnMenu(): boolean {
    return this.enabled;
  }

  #onContextMenu = (event: MouseEvent): void => {
    if (!this.enabled) return;
    const resolved = this.#resolve(event);
    if (!resolved) return;
    event.preventDefault();
    this.#openAt(resolved.target, event.clientX, event.clientY);
  };

  #onHostKeydown = (event: KeyboardEvent): void => {
    if (!this.enabled) return;
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    const resolved = this.#resolve(event);
    if (!resolved) return;
    event.preventDefault();
    const rect = resolved.element.getBoundingClientRect();
    this.#openAt(resolved.target, rect.left, rect.bottom);
  };

  /**
   * Open the shared menu from a column header's kebab button. The core header
   * dispatches `apex-grid-column-menu` (with the column and the button element)
   * when its menu button is clicked; opening here means the kebab and the
   * right-click menu present exactly the same items. Calling `preventDefault()`
   * tells the core header a module owned the menu, so it skips its inline
   * fallback.
   */
  #onColumnMenu = (
    event: CustomEvent<{ column?: ColumnConfiguration<T>; anchor?: HTMLElement }>
  ): void => {
    const column = event.detail?.column;
    const anchor = event.detail?.anchor;
    if (!this.enabled || !column || !anchor || !this.#owns(event.composedPath())) return;
    event.preventDefault();
    // A second press on the kebab that opened the menu closes it.
    if (this.#anchor === anchor) {
      this.#close();
      return;
    }
    const rect = anchor.getBoundingClientRect();
    if (this.#openAt({ kind: 'header', column }, rect.left, rect.bottom)) {
      this.#anchor = anchor;
      anchor.setAttribute('aria-expanded', 'true');
    }
  };

  /**
   * Whether an event comes from this grid's own cells and headers: the first
   * grid element on its path is this host, not a nested (master-detail) grid.
   */
  #owns(path: EventTarget[]): boolean {
    return path.find(isApexGrid) === this.host;
  }

  /**
   * Resolve the cell/header (and its element) from an event's composed path.
   * A text-entry control (a cell editor) keeps the browser's own menu for
   * paste and spellcheck; checkboxes, selects and other controls do not.
   */
  #resolve(event: Event): { target: ContextMenuTarget<T>; element: HTMLElement } | null {
    const path = event.composedPath();
    const origin = path[0] as HTMLInputElement;
    if (
      origin.isContentEditable ||
      origin.localName === 'textarea' ||
      (origin.localName === 'input' &&
        !/^(checkbox|radio|button|submit|reset|range|color|file|image)$/.test(origin.type))
    )
      return null;
    if (!this.#owns(path)) return null;
    for (const node of path) {
      const { localName, column, row } = node as HTMLElement & {
        column?: ColumnConfiguration<T>;
        row?: { data?: T; index?: number };
      };
      if (!column) continue;
      if (localName === 'apex-grid-cell') {
        // The row element carries its own record (body and pinned rows alike)
        // and, for a body row, its pageItems index. Pinned rows are lifted out
        // of pageItems, so the identity check leaves them without an index.
        const data = row?.data;
        const at = row?.index;
        const rowIndex = at !== undefined && this.host.pageItems[at] === data ? at : undefined;
        return {
          target: { kind: 'cell', column, row: data, rowIndex },
          element: node as HTMLElement,
        };
      }
      if (localName === 'apex-grid-header') {
        return { target: { kind: 'header', column }, element: node as HTMLElement };
      }
    }
    return null;
  }

  #buildItems(target: ContextMenuTarget<T>): ContextMenuItem<T>[] {
    if (typeof this.items === 'function') return this.items(target);
    if (this.items) return this.items;
    return this.defaultItems(target);
  }

  /** The built-in items for a target. Exposed so a custom `items` callback can extend them. */
  public defaultItems(target: ContextMenuTarget<T>): ContextMenuItem<T>[] {
    const column = target.column;
    const key = column.key;
    const sorting = this.state?.sorting;
    // The same path as a header click: replaces the sort and fires the
    // cancellable `sorting` and the `sorted` events.
    const sortBy = (direction: 'ascending' | 'descending') =>
      void sorting?.sortFromUI(column, { direction });
    const pin = (pinned: 'start' | 'end' | null) => void this.host.pinColumn(key, pinned);
    const items: ContextMenuItem<T>[] = sorting?.isSortable(column)
      ? [
          {
            id: 'sort-asc',
            label: this.host.localize('contextMenu.sortAsc'),
            run: () => sortBy('ascending'),
          },
          {
            id: 'sort-desc',
            label: this.host.localize('contextMenu.sortDesc'),
            run: () => sortBy('descending'),
          },
          {
            id: 'sort-clear',
            label: this.host.localize('contextMenu.clearSort'),
            run: () => this.host.clearSort(key),
          },
        ]
      : [];
    items.push(
      {
        id: 'pin-start',
        label: this.host.localize('contextMenu.pinStart'),
        separatorBefore: items.length > 0,
        run: () => pin('start'),
      },
      {
        id: 'pin-end',
        label: this.host.localize('contextMenu.pinEnd'),
        run: () => pin('end'),
      },
      {
        id: 'unpin',
        label: this.host.localize('contextMenu.unpin'),
        disabled: !column.pinned,
        run: () => pin(null),
      },
      {
        id: 'hide',
        label: this.host.localize('contextMenu.hideColumn'),
        separatorBefore: true,
        run: () => this.#setHidden(column),
      }
    );
    if (target.kind === 'cell') {
      items.push({
        id: 'copy',
        label: this.host.localize('contextMenu.copy'),
        separatorBefore: true,
        // Returned, though typed void, so a caller can await the write.
        run: (t) => this.#copy(t),
      });
    }
    return items;
  }

  #setHidden(column: ColumnConfiguration<T>): void {
    this.host.columns = this.host.columns.map((c) =>
      c.key === column.key ? { ...c, hidden: true } : c
    );
  }

  /**
   * Copies the cell as a one-cell range copy would: the same text (ISO dates,
   * quoting, formula escaping and its opt-out), the same announcement, and a
   * denied write resolves quietly.
   */
  async #copy(target: ContextMenuTarget<T>): Promise<void> {
    if (target.row == null) return;
    const value = (target.row as Record<string, unknown>)[String(target.column.key)];
    const range = this.state?.module<RangeSelectionController<T>>(RANGE_SELECTION_MODULE_ID);
    if (await writeClipboard(clipboardCell(value, range?.escapeFormulas !== false))) {
      this.host.announce(this.host.localize('rangeSelection.copied'));
    }
  }

  // --- menu rendering ------------------------------------------------------

  /** Open the root menu for `target`; `false` when the opening event was cancelled or empty. */
  #openAt(target: ContextMenuTarget<T>, x: number, y: number): boolean {
    const host = overlayHost(this.host as unknown as Element);
    ensureStyle(host, MENU_STYLE_ID, MENU_CSS);
    this.#close();
    this.#target = target;

    const detail: ContextMenuOpeningDetail<T> = { target, items: this.#buildItems(target) };
    const opening = new CustomEvent<ContextMenuOpeningDetail<T>>(CONTEXT_MENU_OPENING_EVENT, {
      detail,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    (this.host as unknown as HTMLElement).dispatchEvent(opening);
    if (opening.defaultPrevented || detail.items.length === 0) {
      this.#target = null;
      return false;
    }

    // Remember what had focus (deep, across shadow roots) before the menu takes it,
    // so a keyboard close or a run item can put focus back where it was.
    this.#restoreFocus = captureFocus();

    this.#rtl = isRTL('auto', this.host as unknown as Element);
    const menu = this.#spawnMenu(detail.items);
    const rect = menu.getBoundingClientRect();
    // Held inside the viewport, clear of its scrollbars.
    const view = viewportSize(menu.ownerDocument);
    placeFixed(
      menu,
      Math.max(4, Math.min(x, view.width - rect.width - 4)),
      Math.max(4, Math.min(y, view.height - rect.height - 4))
    );
    this.#focusFirst(menu);
    document.addEventListener('pointerdown', this.#onOutside, true);
    // A menu left open in a closed dialog would come back with it, stale.
    this.#stopHostWatch = whenOverlayHostCloses(host, this.#close);
    return true;
  }

  /** Stops watching the dialog or popover the open menu sits in (see whenOverlayHostCloses). */
  #stopHostWatch: (() => void) | null = null;

  #spawnMenu(items: ContextMenuItem<T>[]): MenuEl<T> {
    const menu = document.createElement('div') as MenuEl<T>;
    menu.className = 'apex-grid-context-menu';
    menu.setAttribute('role', 'menu');
    // The grid's direction, which also mirrors the submenu caret (a bidi-mirrored glyph).
    menu.dir = this.#rtl ? 'rtl' : 'ltr';
    menu.__items = items;
    // Measured before it is placed (see #openAt, #openSubmenu): with no left of its own its width
    // would shrink to the room beside wherever the engine puts it or the layer that holds it (past
    // a page's wide gutter, at the far edge of an RTL dialog). Placement writes both again.
    menu.style.left = '0px';
    menu.style.top = '0px';
    // Outside the grid so it never clips it; carry the grid's theme with it. In the top layer
    // wherever it mounts (where the browser has one), so it paints above an overlay opened before
    // it there (an open chart popover, a column menu) and takes the clicks on its items.
    carryGridTheme(this.host, menu);
    mountOverlay(this.host as unknown as Element, menu, 'always');
    this.#menus.push(menu);
    render(
      html`${items.map(
        (item, index) => html`${
          item.separatorBefore ? html`<div class="agcm-sep" role="separator"></div>` : nothing
        }<button
            type="button"
            role="menuitem"
            class="agcm-item"
            tabindex="-1"
            data-index=${index}
            ?disabled=${item.disabled}
            aria-haspopup=${item.submenu ? 'menu' : nothing}
            @click=${(event: Event) =>
              this.#activate(item, menu, event.currentTarget as HTMLElement)}
          >
            ${item.label}${
              item.submenu ? html`<span class="agcm-caret" aria-hidden="true">›</span>` : nothing
            }
          </button>`
      )}`,
      menu
    );
    menu.addEventListener('keydown', this.#onMenuKeydown);
    return menu;
  }

  #activate(item: ContextMenuItem<T>, menu: MenuEl<T>, button: HTMLElement): void {
    if (item.disabled) return;
    if (item.submenu?.length) this.#openSubmenu(item, menu, button);
    else this.#run(item);
  }

  #openSubmenu(item: ContextMenuItem<T>, parentMenu: MenuEl<T>, button: HTMLElement): void {
    // Collapse anything stacked above the parent, then flyout to the button's inline end
    // side (the left under rtl), or the other side when that one has no room.
    this.#closeFrom(this.#menus.indexOf(parentMenu) + 1);
    const child = this.#spawnMenu(item.submenu ?? []);
    child.__parentButton = button;
    // All in viewport pixels, as placeFixed takes them: the child's rect, not its offset size,
    // which a page's or an ancestor's CSS zoom leaves unscaled.
    const rect = button.getBoundingClientRect();
    const size = child.getBoundingClientRect();
    const view = viewportSize(child.ownerDocument);
    const before = rect.left - size.width;
    const after = rect.right;
    const fitsAfter = after + size.width <= view.width - 4;
    const left = (this.#rtl ? before >= 4 || !fitsAfter : !fitsAfter) ? before : after;
    const top = Math.min(rect.top, view.height - size.height - 4);
    placeFixed(child, Math.max(4, left), Math.max(4, top));
    this.#focusFirst(child);
  }

  #buttonsOf(menu: MenuEl<T>): HTMLButtonElement[] {
    return [...menu.querySelectorAll<HTMLButtonElement>('.agcm-item:not([disabled])')];
  }

  #focusFirst(menu: MenuEl<T>): void {
    this.#buttonsOf(menu)[0]?.focus();
  }

  #onMenuKeydown = (event: KeyboardEvent): void => {
    const menu = event.currentTarget as MenuEl<T>;
    const buttons = this.#buttonsOf(menu);
    const active = document.activeElement as HTMLButtonElement;
    const current = buttons.indexOf(active);
    const move = (delta: number) => {
      event.preventDefault();
      const i = (((current + delta) % buttons.length) + buttons.length) % buttons.length;
      buttons[i]?.focus();
    };
    // The inline end arrow opens a submenu and the inline start arrow closes it,
    // so the keys mirror with the flyout side under rtl.
    const [open, close] = this.#rtl ? ['ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowLeft'];
    const key = event.key === open ? 'open' : event.key === close ? 'close' : event.key;
    switch (key) {
      case 'ArrowDown':
        move(1);
        break;
      case 'ArrowUp':
        move(-1);
        break;
      case 'Home':
        event.preventDefault();
        buttons[0]?.focus();
        break;
      case 'End':
        event.preventDefault();
        buttons[buttons.length - 1]?.focus();
        break;
      case 'open': {
        const item = menu.__items?.[Number(active?.dataset.index)];
        if (item?.submenu?.length) {
          event.preventDefault();
          this.#openSubmenu(item, menu, active);
        }
        break;
      }
      case 'close':
      case 'Escape': {
        event.preventDefault();
        const index = this.#menus.indexOf(menu);
        if (index > 0) {
          const parentButton = menu.__parentButton;
          this.#closeFrom(index);
          parentButton?.focus();
        } else {
          this.#closeAndRestore();
        }
        break;
      }
      case 'Tab':
        this.#closeAndRestore();
        break;
    }
  };

  #onOutside = (event: Event): void => {
    const path = event.composedPath();
    // A press on the opening kebab is left to its click, which closes the menu.
    if (this.#anchor && path.includes(this.#anchor)) return;
    if (this.#menus.length && !this.#menus.some((m) => path.includes(m))) {
      this.#close();
    }
  };

  #run(item: ContextMenuItem<T>): void {
    if (item.disabled) return;
    const target = this.#target;
    // Restore focus before running: an item that moves focus itself (e.g. opening
    // a chart dialog) still wins.
    this.#closeAndRestore();
    if (target) item.run?.(target);
  }

  /**
   * Close everything, then return focus to the pre-open element (keyboard close / run item),
   * or for a body cell to its address (see {@link returnFocus}).
   */
  #closeAndRestore(): void {
    const previous = this.#restoreFocus;
    this.#close();
    returnFocus(previous);
  }

  /** Tear down menus from `index` (inclusive) to the top of the stack. */
  #closeFrom(index: number): void {
    while (this.#menus.length > index) {
      const menu = this.#menus.pop()!;
      menu.removeEventListener('keydown', this.#onMenuKeydown);
      render(html``, menu);
      unmountOverlay(menu);
    }
  }

  #close = (): void => {
    if (this.#menus.length) {
      this.#closeFrom(0);
      document.removeEventListener('pointerdown', this.#onOutside, true);
    }
    this.#stopHostWatch?.();
    this.#stopHostWatch = null;
    this.#target = null;
    // Deliberately not restored on outside-pointerdown: the user clicked elsewhere.
    this.#restoreFocus = null;
    this.#anchor?.setAttribute('aria-expanded', 'false');
    this.#anchor = null;
  };
}

/** Feature module registered on the enterprise grid. */
export const contextMenuModule: GridFeatureModule = {
  id: CONTEXT_MENU_MODULE_ID,
  create: (host, state) => new ContextMenuController(host, state),
};
