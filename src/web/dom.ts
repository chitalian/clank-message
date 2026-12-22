// Small helpers for building the page. Text only ever goes in as text nodes, never as HTML.
export const $ = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found as T;
};

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.className = className;
  n.textContent = text;
  return n;
}

export function svg(tag: string, attrs: Record<string, string | number>): SVGElement {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
}

/** Makes a button copy some text. If the browser won't allow it, shows the text in `fallback`, selected. */
export function copyOn(id: string, fallback: string, done: string, text: () => string): void {
  const button = $(id);
  const label = button.querySelector("span") ?? button; // leaves any icons alone
  const usual = label.textContent;
  const showText = (): void => {
    const out = $(fallback);
    out.textContent = text();
    out.hidden = false;
    getSelection()?.selectAllChildren(out);
    out.scrollIntoView({ block: "nearest" });
  };
  button.addEventListener("click", () => {
    navigator.clipboard.writeText(text()).then(() => {
      label.textContent = done;
      setTimeout(() => { label.textContent = usual; }, 2500);
    }, showText);
  });
}
