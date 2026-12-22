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
export function copyOn(id: string, fallback: string, done: string, text: () => string, secret = false): void {
  const button = $(id);
  const label = button.querySelector("span") ?? button; // leaves any icons alone
  const usual = label.textContent;
  const showText = async (): Promise<void> => {
    if (secret && !(await ask("Couldn't copy", "Your browser blocked it. You can copy it yourself, but it has the board's key in it. Stop sharing your screen first.", "Show it"))) return;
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
    }, () => void showText());
  });
}

/** A dialog in the page, not open yet. Escape and a click outside close it. */
export function makeDialog(title: string, text: string): { dialog: HTMLDialogElement; content: HTMLElement; detail: HTMLElement } {
  const dialog = el("dialog");
  const [heading, detail] = [el("h2", "", title), el("p", "", text)];
  heading.id = "dialog-title";
  detail.id = "dialog-text";
  dialog.setAttribute("aria-labelledby", heading.id);
  dialog.setAttribute("aria-describedby", detail.id);
  const content = el("div", "content");
  content.append(heading, detail);
  dialog.append(content);
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); }); // the backdrop: `content` fills the rest
  document.body.append(dialog);
  return { dialog, content, detail };
}

/** Escape, Cancel and a click outside all give null; the other button gives the field's text. */
function openDialog(title: string, text: string, action: string, field?: HTMLInputElement): Promise<string | null> {
  const { dialog, content } = makeDialog(title, text);
  const [no, yes] = [el("button", "quiet", "Cancel"), el("button", "", action)];
  const buttons = el("div", "buttons");
  buttons.append(no, yes);
  content.append(...(field ? [field] : []), buttons);
  no.addEventListener("click", () => dialog.close());
  yes.addEventListener("click", () => dialog.close("yes"));
  field?.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) dialog.close("yes"); });
  dialog.showModal(); // focuses the field, or Cancel
  field?.select();
  return new Promise((resolve) => dialog.addEventListener("close", () => {
    dialog.remove();
    resolve(dialog.returnValue === "yes" ? field?.value ?? "" : null);
  }));
}

/** Asks before doing something that can't be undone. */
export const ask = async (title: string, text: string, action: string): Promise<boolean> => (await openDialog(title, text, action)) !== null;

/** Asks for a line of text. */
export function askFor(title: string, text: string, action: string, value: string, maxLength: number): Promise<string | null> {
  const field = el("input");
  field.value = value;
  field.maxLength = maxLength;
  field.setAttribute("aria-labelledby", "dialog-title");
  return openDialog(title, text, action, field);
}
