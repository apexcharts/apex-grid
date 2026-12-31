import { consume } from '@lit/context';
import { html, LitElement, nothing } from 'lit';
import { property, state } from 'lit/decorators.js';
import { gridStateContext, type StateController } from '../controllers/state.js';
import { MIN_COL_RESIZE_WIDTH } from '../internal/constants.js';
import { renderIcon, renderSortArrows } from '../internal/icons.js';
import { partNameMap } from '../internal/part-map.js';
import { registerComponent } from '../internal/register.js';
import { GRID_HEADER_TAG } from '../internal/tags.js';
import { setInTopLayer, supportsPopover } from '../internal/top-layer.js';
import { isTouchPointer, pressOwned, TouchHold, TouchPanBlocker } from '../internal/touch-hold.js';
import type { ApexHeaderContext, ColumnConfiguration } from '../internal/types.js';
import { isRTL } from '../internal/utils.js';
import { styles } from '../styles/header-cell/header-cell.css.js';

/** Pixels of pointer travel before a hold turns into a drag — avoids
 * accidental drags on click. */
const DRAG_THRESHOLD_PX = 4;

export default class ApexGridHeader<T extends object> extends LitElement {
  public static get tagName() {
    return GRID_HEADER_TAG;
  }

  public static override styles = styles;

  public static register(): void {
    registerComponent(ApexGridHeader);
  }

  protected get context(): ApexHeaderContext<T> {
    return {
      parent: this,
      column: this.column,
    };
  }

  protected get isSortable() {
    // One rule with the enterprise context menu, kept in the sort controller.
    return Boolean(this.state?.sorting?.isSortable(this.column));
  }

  protected get isFilterable() {
    return Boolean(this.column.filter);
  }

  protected get hasActiveFilter() {
    return Boolean(this.state?.filtering?.state.has(this.column.key));
  }

  protected get resizeController() {
    return this.state.resizing;
  }

  protected get reorderController() {
    return this.state.reordering;
  }

  protected get isDraggable() {
    return Boolean(this.state?.reordering?.isDraggable(this.column));
  }

  @consume({ context: gridStateContext, subscribe: true })
  @property({ attribute: false })
  public state!: StateController<T>;

  @property({ attribute: false })
  public column!: ColumnConfiguration<T>;

  /** 1-based column index passed in by the parent header row for `aria-colindex`. */
  @property({ attribute: false, type: Number })
  public colindex = 0;

  /**
   * Spreadsheet column letter (A, B, C, ...) shown as a prefix while formula
   * coordinate hints are active. Empty string hides it.
   */
  @property({ attribute: false })
  public coordinateLetter = '';

  @state()
  protected menuOpen = false;

  #addResizeEventHandlers() {
    const config: AddEventListenerOptions = { once: true };

    this.addEventListener(
      'gotpointercapture',
      () => {
        this.resizeController.indicatorActive = true;
      },
      config
    );
    this.addEventListener('lostpointercapture', this.#handlePointerLost, config);
    this.addEventListener('pointerup', (e) => this.releasePointerCapture(e.pointerId), config);
    this.addEventListener('pointermove', this.#handleResize);
  }

  #handleClick(e: MouseEvent) {
    e.stopPropagation();
    // Ctrl/Cmd+click appends to a multi-column sort; a plain click sorts by
    // this column alone. Keyboard activation (Enter/Space) fires a click whose
    // modifier flags mirror the keys held, so Ctrl/Cmd+Enter is additive too.
    this.state.sorting.sortFromHeaderClick(this.column, e.ctrlKey || e.metaKey);
  }

  #handleResize = ({ clientX }: PointerEvent) => {
    const rect = this.getBoundingClientRect();
    // The inline-start edge stays put and the inline-end edge follows the
    // pointer. Under `dir="rtl"` inline-end is the *physical left* side, so the
    // column grows as the pointer moves left and the width is measured from the
    // fixed right edge instead.
    const rtl = isRTL(this);
    const width = Math.max(rtl ? rect.right - clientX : clientX - rect.left, MIN_COL_RESIZE_WIDTH);

    this.resizeController.resize(this.column, width, this.resizeController.edge(this, width, rtl));
  };

  #handleResizeStart(ev: PointerEvent) {
    const { target, pointerId } = ev;

    ev.preventDefault();
    // Resize takes priority over reorder — stop the event so the header's
    // pointerdown listener doesn't also start arming a drag.
    ev.stopPropagation();

    this.#addResizeEventHandlers();
    this.resizeController.start(this);

    (target as HTMLElement).setPointerCapture(pointerId);
  }

  #handlePointerLost = () => {
    this.resizeController.indicatorActive = false;
    this.removeEventListener('pointermove', this.#handleResize);
    this.resizeController.stop();
  };

  #handleAutosize = () => this.resizeController.autosize(this.column, this);

  /**
   * The click that ends a press on the resize handle stays with the handle,
   * as its pointerdown does. The handle listens for it only beside a trailing
   * action button: the browser moves a tap toward the nearest element that
   * takes clicks, and a handle with only pointer listeners does not count, so
   * a tap on the wide coarse-pointer handle went to the button. With no
   * button beside it the listener would instead pull touches that start on
   * the label onto the handle.
   */
  #handleResizeClick = (event: MouseEvent) => event.stopPropagation();

  /** Whether the last render put a trailing action button beside the resize handle. */
  #besideButton = false;

  // --- Reorder (pointer-driven) ------------------------------------------

  #dragStartX = 0;
  #dragStartY = 0;
  #dragPointerId = -1;
  #isDragging = false;

  /**
   * A touch press waiting to become a drag. A finger swipe on the header must
   * still scroll the grid, so a touch drag starts only after a long press.
   */
  #touchHold: TouchHold | null = null;

  /** Holds the touch moves of an armed press; only a header that can be dragged carries it. */
  #panBlocker = new TouchPanBlocker(this, () => this.#touchHold);

  #handleReorderPointerDown = (event: PointerEvent) => {
    if (!this.isDraggable) return;
    if (event.button !== 0) return;
    // Skip if the user grabbed an interactive part of the header (the resize
    // handle, sort/action icons, filter button, menu button, or the column
    // menu dropdown) or interactive content from a `headerTemplate` (an input,
    // a button, a link, editable content: the rule every drag surface
    // follows). Those have their own behaviour, and selecting text in a
    // header input or clicking a custom button must not start a drag.
    const path = event.composedPath();
    const target = path[0];
    if (
      (target instanceof Element &&
        target.closest('[part~="resizable"],[part~="action"],[part~="col-menu"]')) ||
      pressOwned(path, this)
    ) {
      return;
    }
    this.#dragStartX = event.clientX;
    this.#dragStartY = event.clientY;
    this.#dragPointerId = event.pointerId;
    this.#listenReorder(true);
    // A second finger replaces the press, so the first one's hold must not arm.
    this.#touchHold?.cancel();
    this.#touchHold = null;
    if (isTouchPointer(event)) {
      const pointerId = event.pointerId;
      this.#touchHold = new TouchHold(event, () => this.#beginReorder(pointerId));
    }
  };

  /**
   * Tracks the armed or dragging pointer on the document, not on this header.
   * A live swap re-inserts this element into the header row, which releases
   * its pointer capture, so after the first swap later moves and the release
   * land on other elements. Listening on the document (capture phase) sees
   * them wherever they land, and also sees a release outside the header that
   * would otherwise leave the drag armed.
   */
  #listenReorder(on: boolean) {
    const doc = this.ownerDocument;
    const toggle = on ? doc.addEventListener.bind(doc) : doc.removeEventListener.bind(doc);
    toggle('pointermove', this.#handleReorderPointerMove, true);
    toggle('pointerup', this.#handleReorderPointerUp, true);
    toggle('pointercancel', this.#handleReorderPointerUp, true);
  }

  #handleReorderPointerMove = (event: PointerEvent) => {
    if (event.pointerId !== this.#dragPointerId) return;
    // A mouse move with the primary button up means the release was lost
    // (window blur, a dialog while held), so disarm instead of dragging.
    if (event.pointerType === 'mouse' && !(event.buttons & 1)) return this.#endReorder();
    const phase = this.#touchHold?.move(event);
    // A finger that moves before the long press arms is panning: the browser
    // scrolls, and the press is no drag. Armed, the drag is already lifted.
    if (phase === 'pan') return this.#endReorder();
    if (phase === 'wait') return;
    if (!this.#isDragging) {
      const dx = event.clientX - this.#dragStartX;
      const dy = event.clientY - this.#dragStartY;
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      // Threshold crossed — start the drag in earnest.
      this.#beginReorder(event.pointerId);
    }
    this.reorderController.move(event.clientX, event.clientY);
  };

  /**
   * Starts the drag in earnest: past the mouse threshold, or when a touch
   * long press arms (the ghost then lifts under the resting finger).
   */
  #beginReorder(pointerId: number) {
    this.#isDragging = true;
    try {
      this.setPointerCapture(pointerId);
    } catch {
      /* the pointer is already gone; the document listeners still end the drag */
    }
    this.setAttribute('data-dragging', '');
    const rect = this.getBoundingClientRect();
    const label = this.column.headerText ?? String(this.column.key);
    this.reorderController.start(this.column.key, rect, this.#dragStartX, this.#dragStartY, label);
  }

  #handleReorderPointerUp = (event: PointerEvent) => {
    if (event.pointerId !== this.#dragPointerId) return;
    try {
      if (this.hasPointerCapture(event.pointerId)) {
        this.releasePointerCapture(event.pointerId);
      }
    } catch {
      /* capture was already released */
    }
    const hold = event.type === 'pointerup' ? this.#touchHold : null;
    this.#endReorder();
    // A still long press is no drag: the context menu it held back opens now.
    hold?.release();
  };

  /** Disarms the reorder and ends a drag in progress. */
  #endReorder() {
    this.#touchHold?.cancel();
    this.#touchHold = null;
    this.#listenReorder(false);
    if (this.#isDragging) {
      this.#isDragging = false;
      this.removeAttribute('data-dragging');
      this.reorderController.end();
    }
    this.#dragPointerId = -1;
  }

  // --- Filter button --------------------------------------------------

  #handleFilterClick = (e: MouseEvent) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.state.filtering.setActiveColumn(this.column, rect);
  };

  // --- Column menu button ---------------------------------------------

  #handleMenuClick = (e: MouseEvent) => {
    e.stopPropagation();
    // Offer the column menu to a feature module first: the enterprise context
    // menu opens its richer, shared menu (sort / pin / hide / group / chart)
    // anchored at this button and calls preventDefault(). When nothing handles
    // it (the community grid), fall back to the built-in inline menu below.
    // Event name is a stable string contract (mirrored in the enterprise
    // context-menu controller), like the native 'contextmenu'.
    const request = new CustomEvent('apex-grid-column-menu', {
      detail: { column: this.column, anchor: e.currentTarget as HTMLElement },
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    this.dispatchEvent(request);
    if (request.defaultPrevented) return;
    this.menuOpen = !this.menuOpen;
  };

  #handleMenuOutside = (e: PointerEvent) => {
    if (!this.menuOpen) return;
    if (e.composedPath().includes(this)) return;
    this.menuOpen = false;
  };

  /** ArrowDown on the kebab opens the menu and moves focus to its first item. */
  #handleMenuTriggerKeydown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'Down') return;
    e.preventDefault();
    e.stopPropagation();
    if (!this.menuOpen) {
      // Route through the same module-first contract as a click.
      this.#handleMenuClick(e as unknown as MouseEvent);
    }
    this.#focusMenuItem(0);
  };

  #menuItems(): HTMLElement[] {
    return Array.from(this.renderRoot.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  }

  #focusMenuItem(index: number) {
    requestAnimationFrame(() => {
      const items = this.#menuItems();
      if (!items.length) return;
      items[(index + items.length) % items.length]?.focus();
    });
  }

  /**
   * Shows the open column menu in the top layer (a manual popover), so the
   * pinned rows, later header cells, the paginator and the grid's own scroll
   * clip cannot cover it, and places it where the absolute fallback sits:
   * below this cell, aligned to its inline-end edge. Browsers without the
   * Popover API keep that fallback. Removing the menu on close hides it.
   *
   * It re-places itself every frame while open, because no event covers
   * every move: a scroll inside an ancestor shadow root never reaches
   * window, and a layout shift fires nothing. Once the kebab scrolls out
   * of the grid the menu closes, as the clipped fallback would vanish, and
   * so it does when the header hides (`showHeader` off), which leaves
   * nothing to anchor it to.
   */
  #placeMenu = () => {
    const menu = this.renderRoot.querySelector<HTMLElement>('[part="col-menu"]');
    if (!menu || !supportsPopover(menu)) return;
    const kebab = this.renderRoot.querySelector('[part~="menu-btn"]')?.getBoundingClientRect();
    const grid = this.state.host.getBoundingClientRect();
    if (
      !kebab ||
      !this.state.host.showHeader ||
      kebab.right <= grid.left ||
      kebab.left >= grid.right
    ) {
      this.#closeMenu(menu.matches(':focus-within'));
      return;
    }
    setInTopLayer(menu, true);
    const { left, right, bottom } = this.getBoundingClientRect();
    menu.style.top = `${bottom}px`;
    menu.style.left = `${isRTL(this) ? left : right - menu.getBoundingClientRect().width}px`;
    this.#menuFrame = requestAnimationFrame(this.#placeMenu);
  };

  /** The pending frame that keeps the open menu on this cell. */
  #menuFrame = 0;

  /** Places the menu now and keeps it on the cell while open. */
  #trackMenu(open: boolean) {
    cancelAnimationFrame(this.#menuFrame);
    if (open) this.#placeMenu();
  }

  #closeMenu(returnFocus = false) {
    this.menuOpen = false;
    if (returnFocus) {
      // No scroll: the kebab is in view on Escape, and a kebab scrolled out
      // of the grid must not drag the grid back.
      requestAnimationFrame(() =>
        this.renderRoot
          .querySelector<HTMLElement>('[part~="menu-btn"]')
          ?.focus({ preventScroll: true })
      );
    }
  }

  /** Menu keyboard pattern: arrows/Home/End rove, Escape closes and restores focus. */
  #handleColMenuKeydown = (e: KeyboardEvent) => {
    const items = this.#menuItems();
    const current = items.findIndex((item) => item.matches(':focus'));
    switch (e.key) {
      case 'ArrowDown':
      case 'Down':
        e.preventDefault();
        e.stopPropagation();
        items[(current + 1) % items.length]?.focus();
        return;
      case 'ArrowUp':
      case 'Up':
        e.preventDefault();
        e.stopPropagation();
        items[(current - 1 + items.length) % items.length]?.focus();
        return;
      case 'Home':
        e.preventDefault();
        e.stopPropagation();
        items[0]?.focus();
        return;
      case 'End':
        e.preventDefault();
        e.stopPropagation();
        items[items.length - 1]?.focus();
        return;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        this.#closeMenu(true);
        return;
      case 'Tab':
        this.#closeMenu();
        return;
      default:
        return;
    }
  };

  protected override updated() {
    // A detached header can still update (its grid removed mid-update): it
    // must not re-arm the frame its disconnect just cancelled.
    this.#trackMenu(this.menuOpen && this.isConnected);
    // Mirror the column's data type onto the host so the header label can match
    // the body cell alignment by default (numeric/currency cells right-align,
    // so their headers should too). Kept in sync on every update because the
    // column config can change at runtime (reorder, reconfigure).
    this.setAttribute('data-cell-type', this.column.type ?? 'string');
    // Reflect reorderability as an attribute so SCSS can show the grab
    // cursor only on columns that can actually be dragged. Tracks both the
    // grid-level `columnReordering` flag (arriving via context) and the
    // per-column `reorderable: false` opt-out at runtime.
    if (this.isDraggable) {
      this.setAttribute('data-reorderable', '');
    } else {
      this.removeAttribute('data-reorderable');
    }
    this.#panBlocker.listen(this.isDraggable);
    // On a coarse pointer the resize handle widens to a touch target, and the
    // header keeps its trailing action buttons clear of it (header-cell.scss).
    this.toggleAttribute('data-resizable', Boolean(this.column.resizable));
    // aria-colindex stays in sync with the parent header row's numbering.
    if (this.colindex > 0) {
      this.setAttribute('aria-colindex', String(this.colindex));
    }
    // aria-sort communicates current sort direction for this column to AT. A
    // column sorted through the API (`sort()`, `sortExpressions`) is sorted
    // whether or not its header can change the sort, so it carries its
    // direction too, matching the arrow it shows. `none` is kept for sortable
    // columns that are not sorted.
    const dir = this.state?.sorting.state.get(this.column.key)?.direction;
    if (dir === 'ascending' || dir === 'descending') {
      this.setAttribute('aria-sort', dir);
    } else if (this.isSortable) {
      this.setAttribute('aria-sort', 'none');
    } else {
      this.removeAttribute('aria-sort');
    }
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    this.setAttribute('role', 'columnheader');
    this.addEventListener('pointerdown', this.#handleReorderPointerDown);
    document.addEventListener('pointerdown', this.#handleMenuOutside, true);
  }

  public override disconnectedCallback(): void {
    this.removeEventListener('pointerdown', this.#handleReorderPointerDown);
    document.removeEventListener('pointerdown', this.#handleMenuOutside, true);
    this.#trackMenu(false);
    // A live swap moves this header, which disconnects and reconnects it in
    // the same task, so only a header still detached a microtask later (its
    // column hidden mid-drag, or the grid removed) ends the drag.
    if (this.#dragPointerId !== -1) {
      queueMicrotask(() => {
        if (!this.isConnected) this.#endReorder();
      });
    }
    super.disconnectedCallback();
  }

  protected renderSortPart() {
    const state = this.state.sorting.state.get(this.column.key);
    const idx = Array.from(this.state.sorting.state.values()).indexOf(state!);
    const attr = this.state.host.sortConfiguration.multiple
      ? idx > -1
        ? idx + 1
        : nothing
      : nothing;
    const direction = state?.direction ?? 'none';

    const label =
      state?.direction === 'ascending'
        ? this.state.localize('header.sortedAscending')
        : state?.direction === 'descending'
          ? // Without the third state a descending sort turns ascending, not off.
            this.state.localize(
              this.state.host.sortConfiguration.triState === false
                ? 'header.sortedDescendingToggle'
                : 'header.sortedDescending'
            )
          : this.state.localize('header.notSorted');

    return state || this.isSortable
      ? this.isSortable
        ? html`<button
            type="button"
            part=${partNameMap({ action: true, sorted: !!state?.direction })}
            data-sort-active=${direction}
            data-sort-index=${attr === nothing ? '' : (attr as number)}
            aria-label=${label}
            @click=${this.#handleClick}
          >
            ${renderSortArrows()}
          </button>`
        : // A column sorted through the API whose header cannot change the
          // sort: a plain indicator, not a control. It keeps the `action`
          // part so existing `::part(action)` styling still matches, and adds
          // `indicator` so it drops the button's 16px box and pointer target
          // and takes only the arrow's width beside the label.
          html`<span
            part=${partNameMap({ action: true, indicator: true, sorted: !!state?.direction })}
            data-sort-active=${direction}
            data-sort-index=${attr === nothing ? '' : (attr as number)}
            aria-hidden="true"
          >
            ${renderSortArrows()}
          </span>`
      : nothing;
  }

  protected renderFilterButton() {
    if (!this.isFilterable) return nothing;
    const count = this.state?.filtering?.state.get(this.column.key)?.length ?? 0;
    return html`<button
      type="button"
      part=${partNameMap({ action: true, 'filter-btn': true, 'filter-active': this.hasActiveFilter })}
      aria-label=${this.state.localize('header.filterColumn')}
      @click=${this.#handleFilterClick}
    >
      ${renderIcon('filter')}
      ${count > 1 ? html`<span part="filter-count">${count}</span>` : nothing}
    </button>`;
  }

  protected renderMenuButton() {
    // Suppress the kebab entirely when the grid opts out.
    if (this.state?.host?.columnMenu === false) return nothing;
    // Show the kebab when this column has built-in menu items (sort / autosize)
    // or when a feature module provides a richer column menu (the enterprise
    // context menu: pin / hide / group / chart), so the affordance appears even
    // on columns that are neither sortable nor resizable.
    const hasMenuItems =
      this.isSortable || this.column.resizable || Boolean(this.state?.hasColumnMenu);
    if (!hasMenuItems) return nothing;
    return html`<button
      type="button"
      part=${partNameMap({ action: true, 'menu-btn': true })}
      aria-label=${this.state.localize('header.columnMenu')}
      aria-expanded=${this.menuOpen ? 'true' : 'false'}
      aria-haspopup="menu"
      @click=${this.#handleMenuClick}
      @keydown=${this.#handleMenuTriggerKeydown}
    >
      ${renderIcon('more-vert')}
    </button>`;
  }

  protected renderColumnMenu() {
    if (!this.menuOpen) return nothing;
    return html`<div
      part="col-menu"
      role="menu"
      popover="manual"
      @keydown=${this.#handleColMenuKeydown}
    >
      ${
        this.isSortable
          ? html`
            <button
              type="button"
              part="col-menu-item"
              role="menuitem"
              tabindex="-1"
              @click=${() => {
                this.state.sorting.sortFromUI(this.column, { direction: 'ascending' });
                this.menuOpen = false;
              }}
            >
              ${renderIcon('sort-asc')} ${this.state.localize('contextMenu.sortAsc')}
            </button>
            <button
              type="button"
              part="col-menu-item"
              role="menuitem"
              tabindex="-1"
              @click=${() => {
                this.state.sorting.sortFromUI(this.column, { direction: 'descending' });
                this.menuOpen = false;
              }}
            >
              ${renderIcon('sort-desc')} ${this.state.localize('contextMenu.sortDesc')}
            </button>
          `
          : nothing
      }
      ${
        this.column.resizable
          ? html`<button
            type="button"
            part="col-menu-item"
            role="menuitem"
            tabindex="-1"
            @click=${() => {
              this.state.resizing.autosize(this.column, this);
              this.menuOpen = false;
            }}
          >
            ${renderIcon('arrow-upward')} ${this.state.localize('header.autosizeColumn')}
          </button>`
          : nothing
      }
    </div>`;
  }

  protected renderContentPart() {
    const defaultContent = this.column.headerText ?? this.column.key;
    const template = this.column.headerTemplate;

    return html`
      <span part="title">
        ${
          this.coordinateLetter
            ? html`<span part="coord-letter" aria-hidden="true">${this.coordinateLetter}</span>`
            : nothing
        }
        <span>${template ? template(this.context) : html`${defaultContent}`}</span>
      </span>
    `;
  }

  protected renderResizePart() {
    return this.column.resizable
      ? html`<span
          part="resizable"
          @click=${this.#besideButton ? this.#handleResizeClick : nothing}
          @dblclick=${this.#handleAutosize}
          @pointerdown=${this.#handleResizeStart}
        ></span>`
      : nothing;
  }

  protected override render() {
    const sort = this.renderSortPart();
    const filter = this.renderFilterButton();
    const menu = this.renderMenuButton();
    // A sort indicator that is no button takes no taps.
    this.#besideButton = this.isSortable || filter !== nothing || menu !== nothing;
    return html`
      <div
        part=${partNameMap({
          content: true,
          sortable: this.isSortable,
          resizing: this.resizeController.indicatorActive,
        })}
      >
        ${this.renderContentPart()}
        <div part="actions">
          ${sort}
          ${filter}
          ${menu}
        </div>
      </div>
      ${this.renderResizePart()}
      ${this.renderColumnMenu()}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    [ApexGridHeader.tagName]: ApexGridHeader<object>;
  }
}
