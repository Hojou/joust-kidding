/** Looks up an element `index.html` must provide; throws at startup if it is missing. */
export function requireElement(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`index.html is missing required element #${id}`);
  }
  return el;
}
