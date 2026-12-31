type ApexComponent = CustomElementConstructor & {
  tagName: string;
  register: () => void;
};

export function registerComponent(
  component: ApexComponent,
  ...dependencies: ApexComponent[]
): void {
  for (const dependency of dependencies) {
    dependency.register();
  }

  // A tag another copy of this package registered first stays theirs (a page
  // can load two copies: the community and enterprise bundles, or a CDN's
  // per-entry builds), and defining it again would throw. That copy's
  // elements then render inside this copy's grid, which is why the grid
  // recognizes its elements by brand rather than by class (see brand.ts).
  if (!customElements.get(component.tagName)) {
    customElements.define(component.tagName, component);
  }
}
