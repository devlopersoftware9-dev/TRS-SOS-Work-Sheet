// Rich text editor for Class Module sections.
// - Paste text from anywhere (Word, web pages, WhatsApp): formatting is cleaned so
//   every teacher's module prints with the same fonts and sizes.
// - Paste or drop pictures, or upload from computer / phone camera / gallery.
//   Pictures are compressed and stored separately; the text keeps <img data-img="id">.

const ALLOWED = {
  p: "p", div: "p", br: "br", strong: "strong", b: "strong", em: "em", i: "em", u: "u",
  ul: "ul", ol: "ol", li: "li", h1: "h3", h2: "h3", h3: "h3", h4: "h4", h5: "h4", h6: "h4",
  sub: "sub", sup: "sup", blockquote: "blockquote", hr: "hr", img: "img",
  table: "table", thead: "thead", tbody: "tbody", tr: "tr", td: "td", th: "th"
};
const DROP = new Set(["script", "style", "meta", "link", "title", "head", "xml", "template", "iframe", "object", "embed", "svg", "math", "button", "input", "select", "textarea", "noscript"]);
const ALIGNABLE = new Set(["p", "h3", "h4", "li", "td", "th"]);
const SIZES = ["s", "m", "l", "f"];

export function sanitize(html, { keepSrc = false } = {}) {
  const src = new DOMParser().parseFromString(`<body>${html || ""}</body>`, "text/html").body;
  const out = document.createElement("div");
  const walk = (node, parent) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) { parent.appendChild(document.createTextNode(n.nodeValue.replace(/ /g, " "))); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.tagName.toLowerCase();
      if (DROP.has(tag) || tag.includes(":")) {            // Word's <o:p>, <v:shape> …
        if (tag === "o:p") walk(n, parent);
        continue;
      }
      const to = ALLOWED[tag];
      if (!to) { walk(n, parent); continue; }               // span, font, a … → keep the text
      if (to === "img") {
        const id = n.getAttribute("data-img");
        const s = n.getAttribute("src") || "";
        const img = document.createElement("img");
        if (id) img.setAttribute("data-img", id);
        else if (keepSrc && /^(data:image\/|https?:|blob:)/i.test(s)) img.setAttribute("data-src", s);
        else continue;
        const size = n.getAttribute("data-size");
        img.setAttribute("data-size", SIZES.includes(size) ? size : "m");
        parent.appendChild(img);
        continue;
      }
      const el = document.createElement(to);
      if (ALIGNABLE.has(to)) {
        const a = (n.style && n.style.textAlign) || n.getAttribute("align") || "";
        if (/^(center|right|justify)$/i.test(a)) el.style.textAlign = a.toLowerCase();
      }
      if (to === "td" || to === "th") {
        for (const k of ["colspan", "rowspan"]) { const v = +n.getAttribute(k); if (v > 1 && v < 20) el.setAttribute(k, v); }
      }
      walk(n, el);
      parent.appendChild(el);
    }
  };
  walk(src, out);
  // tidy: remove empty formatting tags, collapse runs of empty paragraphs
  out.querySelectorAll("strong,em,u,sub,sup").forEach(e => { if (!e.textContent && !e.querySelector("img")) e.remove(); });
  let html2 = out.innerHTML.replace(/(<p><\/p>\s*){2,}/g, "<p></p>").replace(/(<p><br><\/p>\s*){3,}/g, "<p><br></p><p><br></p>");
  return html2.trim();
}

// Store only image ids, never the image data, in the text.
export function serialize(editorEl) {
  const c = editorEl.cloneNode(true);
  c.querySelectorAll("img").forEach(img => {
    if (!img.getAttribute("data-img")) { img.remove(); return; }
    img.removeAttribute("src"); img.removeAttribute("class");
  });
  const h = sanitize(c.innerHTML);
  return h === "<p></p>" || h === "<br>" ? "" : h;
}

export async function hydrateImages(root, getImage) {
  const imgs = [...root.querySelectorAll("img[data-img]")].filter(i => !i.getAttribute("src"));
  await Promise.all(imgs.map(async img => {
    img.classList.add("loading");
    const url = await getImage(img.getAttribute("data-img"));
    img.classList.remove("loading");
    if (url) img.src = url; else img.classList.add("missing");
  }));
}

// Resize + compress so each picture stays small (fast on mobile, fits the database).
export async function compressImage(blob, maxDim = 1400) {
  const url = URL.createObjectURL(blob);
  try {
    const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    let w = im.naturalWidth, h = im.naturalHeight;
    if (!w || !h) throw new Error("Unsupported image");
    let dim = maxDim, q = 0.82, out = "";
    for (let tries = 0; tries < 8; tries++) {
      const k = Math.min(1, dim / Math.max(w, h));
      const cw = Math.round(w * k), ch = Math.round(h * k);
      const cv = document.createElement("canvas"); cv.width = cw; cv.height = ch;
      const g = cv.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, cw, ch);            // transparent PNGs → white
      g.drawImage(im, 0, 0, cw, ch);
      out = cv.toDataURL("image/jpeg", q);
      if (out.length < 650000) return { url: out, w: cw, h: ch };
      if (q > 0.55) q -= 0.12; else dim = Math.round(dim * 0.8);
    }
    return { url: out, w, h };
  } finally { URL.revokeObjectURL(url); }
}

async function urlToBlob(u) {
  const r = await fetch(u, { mode: "cors" });
  if (!r.ok) throw new Error("fetch failed");
  const b = await r.blob();
  if (!b.type.startsWith("image/")) throw new Error("not an image");
  return b;
}

const TOOLS = [
  ["bold", "<b>B</b>", "Bold"], ["italic", "<i>I</i>", "Italic"], ["underline", "<u>U</u>", "Underline"],
  ["|"],
  ["insertUnorderedList", "•&thinsp;List", "Bulleted list"], ["insertOrderedList", "1.&thinsp;List", "Numbered list"],
  ["heading", "H", "Sub-heading"],
  ["|"],
  ["justifyLeft", "⯇", "Align left"], ["justifyCenter", "≡", "Align center"], ["justifyRight", "⯈", "Align right"],
  ["|"],
  ["image", "🖼&thinsp;Picture", "Insert picture (computer, phone camera or gallery)"],
  ["removeFormat", "T̸", "Clear formatting"],
  ["undo", "↶", "Undo"], ["redo", "↷", "Redo"]
];

// Creates an editor inside `host`. opts: { html, placeholder, getImage, putImage, onChange, toast }
export function createEditor(host, opts) {
  host.classList.add("rte");
  host.innerHTML = `
    <div class="rte-bar" role="toolbar">
      ${TOOLS.map(t => t[0] === "|" ? `<span class="rte-sep"></span>` :
        `<button type="button" data-cmd="${t[0]}" title="${t[2]}" aria-label="${t[2]}">${t[1]}</button>`).join("")}
      <span class="rte-img-tools" hidden>
        <span class="rte-sep"></span>
        <span class="rte-lbl">Picture size</span>
        ${SIZES.map((s, i) => `<button type="button" data-size="${s}" title="Picture size">${["S", "M", "L", "Full"][i]}</button>`).join("")}
        <button type="button" data-cmd="delimg" title="Remove picture">✕</button>
      </span>
    </div>
    <div class="rte-body" contenteditable="true" spellcheck="true" data-ph="${(opts.placeholder || "").replace(/"/g, "&quot;")}"></div>
    <input type="file" accept="image/*" multiple hidden>`;
  const bar = host.querySelector(".rte-bar"), body = host.querySelector(".rte-body"), file = host.querySelector("input[type=file]");
  const imgTools = host.querySelector(".rte-img-tools");
  body.innerHTML = opts.html || "";
  hydrateImages(body, opts.getImage);
  let savedRange = null, selImg = null;
  const changed = () => opts.onChange && opts.onChange();

  const saveRange = () => {
    const s = getSelection();
    if (s.rangeCount && body.contains(s.anchorNode)) savedRange = s.getRangeAt(0).cloneRange();
  };
  const restoreRange = () => {
    body.focus();
    if (savedRange) { const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); }
    else { const r = document.createRange(); r.selectNodeContents(body); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  };
  document.addEventListener("selectionchange", () => { if (document.activeElement === body) saveRange(); });

  const selectImg = img => {
    body.querySelectorAll("img.sel").forEach(i => i.classList.remove("sel"));
    selImg = img || null;
    if (selImg) selImg.classList.add("sel");
    imgTools.hidden = !selImg;
  };
  body.addEventListener("click", e => selectImg(e.target.tagName === "IMG" ? e.target : null));
  body.addEventListener("input", changed);
  body.addEventListener("blur", () => setTimeout(() => { if (!host.contains(document.activeElement)) selectImg(null); }, 200));

  // ---- toolbar
  bar.addEventListener("mousedown", e => { if (e.target.closest("button")) e.preventDefault(); }); // keep caret
  bar.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.size) { if (selImg) { selImg.setAttribute("data-size", b.dataset.size); changed(); } return; }
    const cmd = b.dataset.cmd;
    if (cmd === "image") { saveRange(); file.click(); return; }
    if (cmd === "delimg") { if (selImg) { selImg.remove(); selectImg(null); changed(); } return; }
    restoreRange();
    if (cmd === "heading") {
      const cur = document.queryCommandValue("formatBlock").toLowerCase();
      document.execCommand("formatBlock", false, cur === "h4" ? "p" : "h4");
    } else document.execCommand(cmd, false, null);
    changed();
  });

  // ---- pictures
  async function insertImages(blobs) {
    for (const blob of blobs) {
      const tmp = "t" + Math.random().toString(36).slice(2);
      restoreRange();
      document.execCommand("insertHTML", false, `<img data-pending="${tmp}" data-size="m" class="loading" alt="">`);
      saveRange();
      const el = body.querySelector(`img[data-pending="${tmp}"]`);
      try {
        const { url, w, h } = await compressImage(blob);
        if (el) el.src = url;
        const id = await opts.putImage(url, { w, h });
        if (el) { el.setAttribute("data-img", id); el.removeAttribute("data-pending"); el.classList.remove("loading"); }
      } catch (err) {
        console.error(err);
        if (el) el.remove();
        opts.toast && opts.toast("Couldn't add the picture: " + (err.message || err), "err");
      }
      changed();
    }
  }
  file.addEventListener("change", () => { const f = [...file.files]; file.value = ""; if (f.length) insertImages(f); });

  async function processPastedImgs() {
    const list = [...body.querySelectorAll("img[data-src]")];
    for (const el of list) {
      const s = el.getAttribute("data-src"); el.removeAttribute("data-src");
      el.classList.add("loading");
      try {
        const blob = await urlToBlob(s);
        const { url, w, h } = await compressImage(blob);
        el.src = url;
        el.setAttribute("data-img", await opts.putImage(url, { w, h }));
        el.classList.remove("loading");
      } catch {
        el.remove();
        opts.toast && opts.toast("A picture from the web couldn't be copied. Right-click it → Copy image, then paste again (or save it and use 🖼 Picture).", "err");
      }
    }
    changed();
  }

  body.addEventListener("paste", e => {
    const cd = e.clipboardData; if (!cd) return;
    const files = [...(cd.files || [])].filter(f => f.type.startsWith("image/"));
    const html = cd.getData("text/html"), text = cd.getData("text/plain");
    e.preventDefault();
    if (html) {
      const clean = sanitize(html, { keepSrc: true });
      const hadLocalImgs = /<img[^>]+src=["']?file:/i.test(html);
      document.execCommand("insertHTML", false, clean || "");
      processPastedImgs();
      if (files.length && (hadLocalImgs || !/<img/i.test(clean))) insertImages(files);
    } else if (files.length) {
      insertImages(files);
    } else if (text) {
      const esc = t => t.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
      const paras = text.replace(/\r/g, "").split(/\n{2,}/).map(p => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
      document.execCommand("insertHTML", false, paras);
    }
    changed();
  });
  body.addEventListener("dragover", e => { if ([...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
  body.addEventListener("drop", e => {
    const files = [...e.dataTransfer.files].filter(f => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
    if (r) savedRange = r;
    insertImages(files);
  });

  return {
    el: body,
    getHTML: () => serialize(body),
    busy: () => !!body.querySelector("img[data-pending], img[data-src]")
  };
}
