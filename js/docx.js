// Word (.docx) export of a Class Module — same layout as the printed module:
// header and footer bars on every page, cover page, then the lessons.
import { zip } from "./xlsx.js?v=1.21.0";
import { sanitize } from "./richtext.js?v=1.21.0";

const NAVY = "1D4F6E", BAR = "3B3F45", GREY = "5B6168", INK = "1F2328";
const PAGE_W = 11906, PAGE_H = 16838, MAR_LR = 680;          // A4, twips
const TEXT_W = PAGE_W - 2 * MAR_LR;                           // 10546 twips
const EMU_PER_TWIP = 635;
const BODY_FONT = "Calibri", TITLE_FONT = "Calibri";   // one font everywhere (prints use Carlito = Calibri)
const URDU_FONT = "Jameel Noori Nastaleeq";             // Urdu text in Word (complex-script font)
const AR = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN = /[A-Za-z]/;
// paragraph direction from its first letter (like the print)
const firstIsUrdu = xml => { const t = xml.replace(/<[^>]+>/g, ""); for (const ch of t) { if (AR.test(ch)) return true; if (LATIN.test(ch)) return false; } return false; };

const x = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
const pad = n => String(n).padStart(2, "0");

// ---------------------------------------------------------------- run / paragraph helpers
function rPr(o = {}) {
  let p = "";
  if (o.font) p += `<w:rFonts w:ascii="${o.font}" w:hAnsi="${o.font}" w:cs="${URDU_FONT}"/>`;
  if (o.b) p += "<w:b/><w:bCs/>";
  if (o.i) p += "<w:i/><w:iCs/>";
  if (o.caps) p += "<w:caps/>";
  if (o.color) p += `<w:color w:val="${o.color}"/>`;
  if (o.spacing) p += `<w:spacing w:val="${o.spacing}"/>`;
  if (o.pos) p += `<w:position w:val="${o.pos}"/>`;
  if (o.sz) p += `<w:sz w:val="${o.sz}"/><w:szCs w:val="${o.sz}"/>`;
  if (o.u) p += `<w:u w:val="single"/>`;
  if (o.vert) p += `<w:vertAlign w:val="${o.vert}"/>`;
  if (o.rtl) p += "<w:rtl/>";
  return p ? `<w:rPr>${p}</w:rPr>` : "";
}
const run = (text, o = {}) => `<w:r>${rPr(AR.test(String(text ?? "")) ? { ...o, rtl: true } : o)}<w:t xml:space="preserve">${x(text)}</w:t></w:r>`;
function para(runs, o = {}) {
  let p = "";
  if (o.keepNext) p += "<w:keepNext/>";
  if (o.keepLines) p += "<w:keepLines/>";
  if (o.num) p += `<w:numPr><w:ilvl w:val="${o.num.lvl}"/><w:numId w:val="${o.num.id}"/></w:numPr>`;
  if (o.bdrTop || o.bdrBottom || o.bdrLeft) {
    p += "<w:pBdr>";
    if (o.bdrTop) p += `<w:top w:val="single" w:sz="${o.bdrTop.sz || 6}" w:space="${o.bdrTop.space ?? 4}" w:color="${o.bdrTop.color || INK}"/>`;
    if (o.bdrLeft) p += `<w:left w:val="single" w:sz="${o.bdrLeft.sz || 18}" w:space="6" w:color="${o.bdrLeft.color || NAVY}"/>`;
    if (o.bdrBottom) p += `<w:bottom w:val="single" w:sz="${o.bdrBottom.sz || 4}" w:space="2" w:color="${o.bdrBottom.color || "D5DAE1"}"/>`;
    p += "</w:pBdr>";
  }
  if (o.shd) p += `<w:shd w:val="clear" w:color="auto" w:fill="${o.shd}"/>`;
  if (o.tabs) p += o.tabs;
  if (firstIsUrdu(runs)) p += "<w:bidi/>";
  p += `<w:spacing w:before="${o.before ?? 0}" w:after="${o.after ?? 100}" w:line="${o.line ?? 264}" w:lineRule="auto"/>`;
  if (o.ind) p += `<w:ind w:left="${o.ind}"${o.hanging ? ` w:hanging="${o.hanging}"` : ""}/>`;
  if (o.jc) p += `<w:jc w:val="${o.jc}"/>`;
  return `<w:p><w:pPr>${p}</w:pPr>${runs}</w:p>`;
}
const emptyP = (after = 0, sz = 4) => `<w:p><w:pPr><w:spacing w:before="0" w:after="${after}"/><w:rPr><w:sz w:val="${sz}"/></w:rPr></w:pPr></w:p>`;
const pageBreak = () => `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>`;

function cell(content, o = {}) {
  let p = `<w:tcW w:w="${o.w}" w:type="dxa"/>`;
  if (o.span) p += `<w:gridSpan w:val="${o.span}"/>`;
  if (o.borders) p += `<w:tcBorders>${o.borders}</w:tcBorders>`;
  if (o.shd) p += `<w:shd w:val="clear" w:color="auto" w:fill="${o.shd}"/>`;
  if (o.mar) p += `<w:tcMar><w:top w:w="${o.mar}" w:type="dxa"/><w:left w:w="${o.mar}" w:type="dxa"/><w:bottom w:w="${o.mar}" w:type="dxa"/><w:right w:w="${o.mar}" w:type="dxa"/></w:tcMar>`;
  p += `<w:vAlign w:val="${o.v || "top"}"/>`;
  return `<w:tc><w:tcPr>${p}</w:tcPr>${content || emptyP()}</w:tc>`;
}
function table(rows, widths, o = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const left = o.leftBar ? `<w:left w:val="single" w:sz="24" w:space="0" w:color="${o.leftBar}"/>` : `<w:left w:val="nil"/>`;
  const b = o.borders === false ? `<w:tblBorders><w:top w:val="nil"/>${left}<w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>`
    : `<w:tblBorders><w:top w:val="single" w:sz="4" w:color="${o.bc || "888888"}"/><w:left w:val="single" w:sz="4" w:color="${o.bc || "888888"}"/><w:bottom w:val="single" w:sz="4" w:color="${o.bc || "888888"}"/><w:right w:val="single" w:sz="4" w:color="${o.bc || "888888"}"/><w:insideH w:val="single" w:sz="4" w:color="${o.bc || "888888"}"/><w:insideV w:val="single" w:sz="4" w:color="${o.bc || "888888"}"/></w:tblBorders>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/>${o.ind ? `<w:tblInd w:w="${o.ind}" w:type="dxa"/>` : ""}${b}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="${o.cm ?? 100}" w:type="dxa"/><w:right w:w="${o.cm ?? 100}" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows.map(r => `<w:tr>${o.rowH ? `<w:trPr><w:trHeight w:val="${o.rowH}" w:hRule="${o.hRule || "atLeast"}"/><w:cantSplit/></w:trPr>` : "<w:trPr><w:cantSplit/></w:trPr>"}${r}</w:tr>`).join("")}</w:tbl>`;
}

// ---------------------------------------------------------------- HTML → Word
class Ctx {
  constructor(getImage) {
    this.getImage = getImage; this.media = []; this.nums = []; this.imgN = 0;
  }
  newList(ordered) { const id = this.nums.length + 3; this.nums.push({ id, ordered }); return id; }   // 1,2 reserved
}

async function imageRun(ctx, img, maxW = TEXT_W) {
  const id = img.getAttribute("data-img"); if (!id) return "";
  const url = await ctx.getImage(id); if (!url) return "";
  const m = /^data:(image\/(png|jpe?g|gif));base64,(.*)$/i.exec(url); if (!m) return "";
  const ext = m[2].toLowerCase().replace("jpeg", "jpg");
  const bin = atob(m[3]); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const dims = await new Promise(res => { const im = new Image(); im.onload = () => res([im.naturalWidth, im.naturalHeight]); im.onerror = () => res([4, 3]); im.src = url; });
  const pct = { s: 0.3, m: 0.48, l: 0.72, f: 1 }[img.getAttribute("data-size")] || 0.48;
  let w = Math.round(maxW * pct * EMU_PER_TWIP), h = Math.round(w * dims[1] / dims[0]);
  const maxH = 8.2 * 914400; if (h > maxH) { w = Math.round(w * maxH / h); h = maxH; }
  const n = ++ctx.imgN, rid = `rIdImg${n}`;
  ctx.media.push({ rid, name: `media/image${n}.${ext}`, bytes, ext });
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="${n}" name="Picture ${n}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.${ext}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

// Inline picture from a file in the app (e.g. the school logo), heightIn inches
async function fileImageRun(ctx, url, heightIn) {
  try {
    const r = await fetch(url); if (!r.ok) return "";
    const bytes = new Uint8Array(await r.arrayBuffer());
    const ext = /\.png$/i.test(url) ? "png" : "jpg";
    const dims = await new Promise(res => { const im = new Image(); im.onload = () => res([im.naturalWidth, im.naturalHeight]); im.onerror = () => res([560, 243]); im.src = url; });
    const h = Math.round(heightIn * 914400), w = Math.round(h * dims[0] / dims[1]);
    const n = ++ctx.imgN, rid = `rIdImg${n}`;
    ctx.media.push({ rid, name: `media/image${n}.${ext}`, bytes, ext });
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="${n}" name="Logo ${n}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="logo.${ext}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  } catch { return ""; }
}

const INLINE = new Set(["strong", "em", "u", "sub", "sup", "br", "img", "#text"]);

async function inlineRuns(ctx, nodes, fmt = {}, maxW) {
  let out = "";
  for (const n of nodes) {
    if (n.nodeType === 3) { if (n.nodeValue) out += run(n.nodeValue, fmt); continue; }
    if (n.nodeType !== 1) continue;
    const t = n.tagName.toLowerCase();
    if (t === "br") out += "<w:r><w:br/></w:r>";
    else if (t === "img") out += await imageRun(ctx, n, maxW);
    else {
      const f = { ...fmt };
      if (t === "strong") f.b = true; if (t === "em") f.i = true; if (t === "u") f.u = true;
      if (t === "sub") f.vert = "subscript"; if (t === "sup") f.vert = "superscript";
      out += await inlineRuns(ctx, [...n.childNodes], f, maxW);
    }
  }
  return out;
}
const jcOf = el => { const a = el.style && el.style.textAlign; return a === "center" ? "center" : a === "right" ? "right" : a === "justify" ? "both" : undefined; };

async function blocks(ctx, root, maxW = TEXT_W) {
  let out = "", pending = [];
  const flush = async () => {
    if (pending.length) { const r = await inlineRuns(ctx, pending, {}, maxW); if (r) out += para(r, { after: 100 }); pending = []; }
  };
  for (const n of [...root.childNodes]) {
    const t = n.nodeType === 3 ? "#text" : n.nodeType === 1 ? n.tagName.toLowerCase() : "";
    if (!t) continue;
    if (INLINE.has(t)) { pending.push(n); continue; }
    await flush();
    if (t === "p") out += para(await inlineRuns(ctx, [...n.childNodes], {}, maxW), { jc: jcOf(n), after: 100 });
    else if (t === "h3" || t === "h4") out += para(await inlineRuns(ctx, [...n.childNodes], { b: true, color: NAVY, sz: 22 }, maxW), { jc: jcOf(n), before: 120, after: 60, keepNext: true });
    else if (t === "ul" || t === "ol") out += await list(ctx, n, 0, maxW);
    else if (t === "blockquote") out += para(await inlineRuns(ctx, [...n.childNodes], { i: true }, maxW), { ind: 400 });
    else if (t === "hr") out += para("", { bdrBottom: { sz: 6, color: "999999" } });
    else if (t === "table") out += await htmlTable(ctx, n, maxW);
    else out += await blocks(ctx, n, maxW);
  }
  await flush();
  return out;
}
async function list(ctx, el, lvl, maxW) {
  const ordered = el.tagName.toLowerCase() === "ol";
  const id = ordered ? ctx.newList(true) : 1;
  let out = "";
  for (const li of el.children) {
    if (li.tagName.toLowerCase() !== "li") continue;
    const own = [...li.childNodes].filter(c => !(c.nodeType === 1 && /^(ul|ol)$/i.test(c.tagName)));
    const inner = own.some(c => c.nodeType === 1 && /^(p|h3|h4)$/i.test(c.tagName))
      ? (await Promise.all(own.map(c => c.nodeType === 1 && /^(p|h3|h4)$/i.test(c.tagName) ? inlineRuns(ctx, [...c.childNodes], {}, maxW) : inlineRuns(ctx, [c], {}, maxW)))).join("")
      : await inlineRuns(ctx, own, {}, maxW);
    out += para(inner, { num: { id, lvl: Math.min(lvl, 2) }, after: 40, jc: jcOf(li) });
    for (const sub of li.children) if (/^(ul|ol)$/i.test(sub.tagName)) out += await list(ctx, sub, lvl + 1, maxW);
  }
  return out;
}
async function htmlTable(ctx, el, maxW) {
  const rows = [...el.querySelectorAll("tr")];
  const cols = Math.max(1, ...rows.map(r => [...r.children].reduce((a, c) => a + (+c.getAttribute("colspan") || 1), 0)));
  const cw = Math.floor(maxW / cols);
  const out = [];
  for (const r of rows) {
    let cells = "";
    for (const c of r.children) {
      const span = +c.getAttribute("colspan") || 1;
      let inner = await blocks(ctx, c, cw * span - 200);
      if (!inner) inner = emptyP();
      cells += cell(inner, { w: cw * span, span: span > 1 ? span : 0 });
    }
    out.push(cells);
  }
  return table(out, Array(cols).fill(cw), { bc: "888888" }) + emptyP(80);
}

// ---------------------------------------------------------------- document parts
function headerXml(name, year) {
  const w = TEXT_W + 500;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr ${NS}>${table([
    cell(para(run(name, { b: true, color: "FFFFFF", sz: 28 }), { after: 0 }), { w: w - 3200, shd: BAR, v: "center" }) +
    cell(para(run(`Year ${year}`, { b: true, color: "FFFFFF", sz: 22 }), { after: 0, jc: "right" }), { w: 3200, shd: BAR, v: "center" })
  ], [w - 3200, 3200], { borders: false, ind: -250, cm: 220, rowH: 620, hRule: "exact" })}${emptyP(0, 4)}</w:hdr>`;
}
function footerXml(line1, line2) {
  const w = TEXT_W + 500;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr ${NS}>${emptyP(0, 4)}${table([
    cell(para(run(line1, { b: true, color: "FFFFFF", sz: 18 }), { after: 0, jc: "center" }) + para(run(line2, { color: "FFFFFF", sz: 17 }), { after: 0, jc: "center" }), { w, shd: BAR, v: "center" })
  ], [w], { borders: false, ind: -250, rowH: 680, hRule: "exact" })}${emptyP(0, 2)}</w:ftr>`;
}

function coverXml(d, s) {
  const cv = s.moduleCover, year = d.session;
  const lab = 2100, val = TEXT_W - lab;
  const grey = `<w:bottom w:val="single" w:sz="4" w:color="C9CED6"/>`, thick = `<w:bottom w:val="single" w:sz="16" w:color="${NAVY}"/>`;
  const meta = [["MODULES", d.subject], ["CLASS", d.cls], ["MONTH", d.month]].map(([k, v], i) =>
    cell(para(run(k, { b: true, color: GREY, sz: 17, spacing: 30 }), { after: 0 }), { w: lab, v: "center", borders: i === 2 ? thick : grey }) +
    cell(para(run(v, { b: true, font: TITLE_FONT, sz: 42, color: INK }), { after: 0 }), { w: val, v: "center", borders: i === 2 ? thick : grey }));
  let out = table(meta, [lab, val], { borders: false, rowH: 720, cm: 0 }) + emptyP(240);

  const inner = TEXT_W - 560;
  const half = Math.floor((inner - 200) / 2);
  const card = k => cell(
    para(run(k.title, { b: true, font: TITLE_FONT, sz: 26, color: NAVY }), { after: 60 }) + para(run(k.text, { sz: 19, color: "333333" }), { after: 0 }),
    { w: half, shd: "FFFFFF", mar: 160, borders: `<w:top w:val="single" w:sz="4" w:color="D5DAE1"/><w:left w:val="single" w:sz="4" w:color="D5DAE1"/><w:bottom w:val="single" w:sz="4" w:color="D5DAE1"/><w:right w:val="single" w:sz="4" w:color="D5DAE1"/>` });
  const gap = cell(emptyP(), { w: 200 });
  const cards = cv.cards || [];
  const cardRows = [];
  for (let i = 0; i < cards.length; i += 2) cardRows.push(card(cards[i]) + gap + (cards[i + 1] ? card(cards[i + 1]) : cell(emptyP(), { w: half })));
  const cardTbl = cardRows.map((r, i) => table([r], [half, 200, half], { borders: false, cm: 0 }) + (i < cardRows.length - 1 ? emptyP(160) : "")).join("");
  const focus = para(run(`OUR FOCUS FOR ${year}`, { b: true, color: NAVY, sz: 16, spacing: 40 }), { after: 60 }) +
    para(run(cv.focusTitle, { b: true, font: TITLE_FONT, sz: 40, color: INK }), { after: 80 }) +
    para(run(cv.focusIntro, { sz: 21, color: "333333" }), { after: 180 }) +
    cardTbl + emptyP(120) +
    para(run(`${cv.aligned} ${year}`, { sz: 17, color: GREY }), { after: 0 });
  out += table([cell(focus, { w: TEXT_W, shd: "F3F4F6", mar: 280 })], [TEXT_W], { borders: false, cm: 0 });

  const sigs = (s.moduleSignatures || []).filter(g => g.show);
  if (sigs.length) {
    const gapW = 500, cw = Math.floor((TEXT_W - gapW * (sigs.length - 1)) / sigs.length);
    const cells = [], widths = [];
    sigs.forEach((g, i) => {
      cells.push(cell(para(run(i === 0 && d.teacherName ? d.teacherName : " ", { sz: 19 }), { after: 40 }) +
        para(run(g.label, { b: true, sz: 20 }), { after: 0, bdrTop: { sz: 8, space: 4 } }), { w: cw, v: "bottom" }));
      widths.push(cw);
      if (i < sigs.length - 1) { cells.push(cell(emptyP(), { w: gapW })); widths.push(gapW); }
    });
    out += para("", { before: 2600, after: 0 }) + table([cells.join("")], widths, { borders: false, cm: 0 });
  }
  return out + pageBreak();
}

async function lessonsXml(ctx, d, s) {
  const secs = s.moduleSections.filter(x => x.show);
  const lessons = Object.entries(d.lessons || {}).map(([id, l]) => ({ id, ...l })).sort((a, b) => (a.order || 0) - (b.order || 0));
  if (!lessons.length) return para(run("No lessons yet.", { i: true, color: GREY }));
  const label = k => (secs.find(x => x.key === k) || {}).label || k;
  const has = k => secs.some(x => x.key === k);
  let out = "";
  for (let i = 0; i < lessons.length; i++) {
    const l = lessons[i];
    const w3 = Math.floor(TEXT_W / 3);
    const barCell = (txt, jc) => cell(para(txt, { after: 0, jc }), { w: w3, shd: "E8EEF5", v: "center" });
    out += table([
      barCell(run("Week: ", { color: NAVY, sz: 20 }) + run(pad(l.week || 1), { b: true, color: NAVY, sz: 20 })) +
      barCell(run(`Lesson ${i + 1}`, { color: NAVY, sz: 20 }), "center") +
      barCell(run("Period: ", { color: NAVY, sz: 20 }) + run(l.period || "—", { b: true, color: NAVY, sz: 20 }), "right")
    ], [w3, w3, TEXT_W - 2 * w3], { borders: false, leftBar: NAVY, rowH: 420, cm: 160 }) + emptyP(100);
    if (has("topic")) out += para(run(label("topic") + ": ", { b: true, sz: 26 }) + run(String(l.topic || "—").trim(), { sz: 26 }), { after: 60, keepNext: true });
    if (has("time") && String(l.time || "").trim()) out += para(run(label("time") + ": ", { b: true }) + run(String(l.time).trim()), { after: 80 });
    for (const sec of secs) {
      if (["topic", "time", "diaryCw", "diaryHw"].includes(sec.key)) continue;
      const v = l[sec.key];
      if (sec.type === "text") { if (String(v || "").trim()) out += para(run(sec.label + ": ", { b: true }) + run(String(v).trim()), { after: 80 }); continue; }
      if (!v) continue;
      const tmp = document.createElement("div"); tmp.innerHTML = sanitize(v);
      const body = await blocks(ctx, tmp);
      if (!body) continue;
      out += para(run(sec.label, { b: true, sz: 22, color: INK }), { before: 160, after: 60, keepNext: true, bdrBottom: { sz: 4 } }) + body;
    }
    const cw = has("diaryCw") ? String(l.diaryCw || "").trim() : "", hw = has("diaryHw") ? String(l.diaryHw || "").trim() : "";
    if (cw || hw) {
      const inner = para(run("Diary", { b: true, color: NAVY }), { after: 40 }) +
        (cw ? para(run("CW: ", { b: true }) + run(cw), { after: 20 }) : "") +
        (hw ? para(run("HW: ", { b: true }) + run(hw), { after: 0 }) : "");
      out += emptyP(60) + table([cell(inner, { w: TEXT_W, mar: 120 })], [TEXT_W], { bc: NAVY });
    }
    out += emptyP(i < lessons.length - 1 ? 360 : 0);
  }
  return out;
}

function numberingXml(ctx) {
  const bulletLvls = [0, 1, 2].map(l => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${["•", "◦", "▪"][l]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 * (l + 1) + 80}" w:hanging="300"/></w:pPr><w:rPr><w:rFonts w:ascii="${BODY_FONT}" w:hAnsi="${BODY_FONT}"/></w:rPr></w:lvl>`).join("");
  const decLvls = [0, 1, 2].map(l => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${["decimal", "lowerLetter", "lowerRoman"][l]}"/><w:lvlText w:val="%${l + 1}."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 * (l + 1) + 80}" w:hanging="340"/></w:pPr></w:lvl>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${bulletLvls}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${decLvls}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>${ctx.nums.map(n => `<w:num w:numId="${n.id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`).join("")}</w:numbering>`;
}

const NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${BODY_FONT}" w:eastAsia="${BODY_FONT}" w:hAnsi="${BODY_FONT}" w:cs="${URDU_FONT}"/><w:color w:val="${INK}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;

export async function buildModuleDocx(d, s, getImage) {
  const ctx = new Ctx(getImage);
  const year = d.session;
  const body = coverXml(d, s) + await lessonsXml(ctx, d, s);
  const sect = `<w:sectPr><w:headerReference w:type="default" r:id="rIdH1"/><w:footerReference w:type="default" r:id="rIdF1"/><w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/><w:pgMar w:top="1340" w:right="${MAR_LR}" w:bottom="1400" w:left="${MAR_LR}" w:header="430" w:footer="430" w:gutter="0"/></w:sectPr>`;
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${NS}><w:body>${body}${sect}</w:body></w:document>`;
  const exts = [...new Set(ctx.media.map(m => m.ext))];
  const ct = { jpg: "image/jpeg", png: "image/png", gif: "image/gif" };
  const files = [
    { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.map(e => `<Default Extension="${e}" ContentType="${ct[e]}"/>`).join("")}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
    { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
    { name: "docProps/core.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(`Class Module - ${d.cls} - ${d.subject} - ${d.month} ${year}`)}</dc:title><dc:creator>${x(d.teacherName || s.schoolName)}</dc:creator></cp:coreProperties>` },
    { name: "word/document.xml", data: docXml },
    { name: "word/styles.xml", data: STYLES },
    { name: "word/numbering.xml", data: numberingXml(ctx) },
    { name: "word/settings.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>` },
    { name: "word/header1.xml", data: headerXml(s.moduleHeaderName || s.schoolName, year) },
    { name: "word/footer1.xml", data: footerXml(`${s.moduleCover.resolution} ${year}`, s.moduleCover.motto) },
    { name: "word/_rels/document.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rIdSet" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rIdH1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rIdF1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${ctx.media.map(m => `<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${m.name}"/>`).join("")}</Relationships>` },
    ...ctx.media.map(m => ({ name: "word/" + m.name, data: m.bytes }))
  ];
  return zip(files, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
}

// ================================================================ worksheet (.docx)
// A5 portrait, one column.
export async function buildWorksheetDocx(d, s, getImage, h) {
  // A5 portrait, one column
  const pw = 8391, ph = 11906, mar = 567;
  const colW = pw - 2 * mar;
  const ctx = new Ctx(getImage);
  const tabR = (pos, leader) => `<w:tabs><w:tab w:val="right"${leader ? ` w:leader="${leader}"` : ""} w:pos="${pos}"/></w:tabs>`;
  const tp = (runs, o = {}) => para(runs, { ...o, tabs: tabR(colW, o.leader) });
  const TAB = "<w:r><w:tab/></w:r>";
  const line = () => tp(TAB, { leader: "underscore", before: 160, after: 0 });
  const total = h.totalMarks(d), wsSet = s.worksheet || {};
  let out = "";
  const logo = await fileImageRun(ctx, "icons/school-logo.jpg", 0.43);
  const up = logo ? 18 : 0;   // lift the text to the middle of the logo
  out += tp((logo ? logo + run("  ") : "") + run((s.schoolName || "").toUpperCase(), { b: true, sz: 21, pos: up }) + TAB + run("Total Marks ", { b: true, pos: up }) + run("_______ /" + total, { pos: up }), { after: 60 });
  out += tp(run("CLASS ", { b: true }) + run(d.cls) + TAB + run("SUBJECT ", { b: true }) + run(d.subject + (d.title ? " · " + d.title : "")), { after: 60 });
  out += tp(run("Name ", { b: true }) + TAB, { leader: "dot", after: 60 });
  if (wsSet.showRoll) out += tp(run("Roll No. ", { b: true }) + TAB, { leader: "dot", after: 60 });
  if (wsSet.showDate) out += tp(run("Date ", { b: true }) + TAB, { leader: "dot", after: 60 });
  out += emptyP(60);
  const qs = h.qSorted(d);
  for (let qi = 0; qi < qs.length; qi++) {
    const q = qs[qi], m = h.qMarks(q), items = h.filledItems(q);
    out += tp(run(`Q#${qi + 1}. ${q.title || ""}`, { b: true }) + (m && q.type !== "short" ? TAB + run("/" + m, { b: true }) : ""), { before: 140, after: 60, keepNext: true });
    if (q.type === "mcq") items.forEach((it, i) => {
      out += para(run(`${i + 1}. ${it.q || ""}`, { b: true }), { after: 20, keepNext: true });
      out += para((it.opts || []).map((o, oi) => run(`${h.L[oi]}) ${o}`)).join(run("     ")), { after: 80 });
    });
    if (q.type === "blanks") items.forEach((it, i) => {
      let t = String(it.q || ""); t = /_{2,}/.test(t) ? t.replace(/_{2,}/g, "______________") : t + " ______________";
      out += para(run(`${i + 1}. `) + run(t), { after: 80 });
    });
    if (q.type === "tf") items.forEach((it, i) => { out += tp(run(`${i + 1}. ${it.q || ""}`) + TAB + run("T / F"), { after: 80 }); });
    if (q.type === "match" && items.length) {
      const order = h.matchOrder(items), w1 = 450, w2 = Math.floor((colW - 2 * w1) / 2);
      const hdr = cell(emptyP(), { w: w1 }) + cell(para(run("Column A", { b: true }), { after: 0 }), { w: w2 }) + cell(emptyP(), { w: w1 }) + cell(para(run("Column B", { b: true }), { after: 0 }), { w: colW - 2 * w1 - w2 });
      const rows = [hdr, ...items.map((it, i) => cell(para(run(`${i + 1}.`), { after: 0 }), { w: w1 }) + cell(para(run(it.a || ""), { after: 0 }), { w: w2 }) + cell(para(run(String.fromCharCode(97 + i) + ")"), { after: 0 }), { w: w1 }) + cell(para(run(order[i]?.t || ""), { after: 0 }), { w: colW - 2 * w1 - w2 }))];
      out += table(rows, [w1, w2, w1, colW - 2 * w1 - w2], { bc: "999999" }) + emptyP(60);
      out += para(run("Answers: ", { b: true }) + run(items.map((_, i) => `${i + 1} → ____`).join("    ")), { after: 80 });
    }
    if (q.type === "short") items.forEach((it, i) => {
      out += tp(run(`${i + 1}. ${it.q || ""}`, { b: true }) + (+it.marks ? TAB + run("/" + it.marks, { b: true }) : ""), { after: 20, keepNext: true });
      for (let k = 0; k < (+it.lines || 0); k++) out += line();
      out += emptyP(100);
    });
    if (q.type === "picture" || q.type === "text") {
      if (q.content) { const tmp = document.createElement("div"); tmp.innerHTML = sanitize(q.content); out += await blocks(ctx, tmp, colW); }
      if (q.type === "picture") for (let k = 0; k < (+q.lines || 0); k++) out += line();
    }
  }
  const sect = `<w:sectPr><w:pgSz w:w="${pw}" w:h="${ph}" w:code="11"/><w:pgMar w:top="${mar}" w:right="${mar}" w:bottom="${mar}" w:left="${mar}" w:header="300" w:footer="300" w:gutter="0"/><w:cols w:space="720"/></w:sectPr>`;
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${NS}><w:body>${out}${sect}</w:body></w:document>`;
  const exts = [...new Set(ctx.media.map(m => m.ext))];
  const ct = { jpg: "image/jpeg", png: "image/png", gif: "image/gif" };
  return zip([
    { name: "[Content_Types].xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.map(e => `<Default Extension="${e}" ContentType="${ct[e]}"/>`).join("")}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>` },
    { name: "_rels/.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>` },
    { name: "word/document.xml", data: docXml },
    { name: "word/styles.xml", data: STYLES },
    { name: "word/numbering.xml", data: numberingXml(ctx) },
    { name: "word/settings.xml", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>` },
    { name: "word/_rels/document.xml.rels", data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdN" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rIdSet" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>${ctx.media.map(m => `<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${m.name}"/>`).join("")}</Relationships>` },
    ...ctx.media.map(m => ({ name: "word/" + m.name, data: m.bytes }))
  ], "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
}
