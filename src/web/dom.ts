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
      button.classList.add("done");
      setTimeout(() => { label.textContent = usual; button.classList.remove("done"); }, 2500);
    }, showText);
  });
}

/** Asks before doing something that can't be undone. Escape, Cancel and a click outside all mean no. */
export function ask(title: string, text: string, action: string): Promise<boolean> {
  const dialog = el("dialog");
  const [heading, detail] = [el("h2", "", title), el("p", "", text)];
  heading.id = "dialog-title";
  detail.id = "dialog-text";
  dialog.setAttribute("aria-labelledby", heading.id);
  dialog.setAttribute("aria-describedby", detail.id);
  const [no, yes] = [el("button", "quiet", "Cancel"), el("button", "", action)];
  const buttons = el("div", "buttons");
  buttons.append(no, yes);
  const content = el("div", "content");
  content.append(heading, detail, buttons);
  dialog.append(content);
  document.body.append(dialog);
  no.addEventListener("click", () => dialog.close());
  yes.addEventListener("click", () => dialog.close("yes"));
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); }); // the backdrop: `content` fills the rest
  dialog.showModal(); // focuses Cancel, the first button
  return new Promise((resolve) => dialog.addEventListener("close", () => {
    dialog.remove();
    resolve(dialog.returnValue === "yes");
  }));
}
