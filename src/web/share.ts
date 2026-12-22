// The share dialog. The link and its QR code both hold the board's key, so they stay hidden until asked for.
import { encode } from "uqr";
import { el, makeDialog, svg } from "./dom";

function qrCode(text: string): SVGElement {
  const { data, size } = encode(text, { ecc: "M", border: 4 }); // scanners need the white border
  const dark = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  const code = svg("svg", { viewBox: `0 0 ${size} ${size}`, role: "img", "aria-label": "QR code for the board's link", "shape-rendering": "crispEdges" });
  code.append(svg("path", { d: dark, fill: "currentColor" }));
  return code;
}

export function openShare(link: string): void {
  const { dialog, content, detail } = makeDialog("Share this board", "Anyone with the link can read and post. If you're sharing your screen, stop before you show it.");
  const close = el("button", "close", "✕");
  close.setAttribute("aria-label", "Close");
  const show = el("button", "quiet", "Show link and QR code");
  const copy = el("button", "", "Copy link");
  const buttons = el("div", "buttons");
  buttons.append(show, copy);
  content.append(close, buttons);

  close.addEventListener("click", () => dialog.close());
  show.addEventListener("click", () => {
    const text = el("pre", "", link);
    detail.after(qrCode(link), text);
    show.remove();
    getSelection()?.selectAllChildren(text);
  });
  copy.addEventListener("click", () => {
    navigator.clipboard.writeText(link).then(() => {
      copy.textContent = "Copied";
      setTimeout(() => { copy.textContent = "Copy link"; }, 2500);
    }, () => {
      detail.textContent = "Your browser blocked the copy. Show the link and copy it yourself, but if you're sharing your screen, stop first.";
      copy.remove();
    });
  });
  dialog.addEventListener("close", () => dialog.remove());
  dialog.showModal();
}
