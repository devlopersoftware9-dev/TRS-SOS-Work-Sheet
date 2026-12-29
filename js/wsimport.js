// Turn an Excel sheet into worksheet questions.
// Two kinds of sheet are understood:
//  1. The template (header row: Q# | Type | Heading | Text | A | B | C | D | Answer | Marks | Lines)
//  2. A worksheet typed freely in Excel the usual way: "Q # 1 Choose the correct answer",
//     numbered questions with an "a) b) c)" options row under them, "●" lines with ------ blanks,
//     and ______ rows for answer lines. A sheet with two copies side by side is read once.
export const TEMPLATE_HEAD = ["Q#", "Type", "Heading", "Text", "A", "B", "C", "D", "Answer", "Marks", "Lines"];
const TYPE_WORDS = { mcq: "mcq", mcqs: "mcq", "multiple choice": "mcq", choice: "mcq", blank: "blanks", blanks: "blanks", "fill in the blanks": "blanks", fill: "blanks", tf: "tf", "true/false": "tf", "true false": "tf", truefalse: "tf", match: "match", matching: "match", short: "short", lines: "short", answer: "short", question: "short", picture: "picture", diagram: "picture", text: "text", passage: "text", instructions: "text" };
const L = ["A", "B", "C", "D", "E", "F"];
const blankify = t => String(t).replace(/(?:-{3,}|_{3,}|\.{5,}|…{2,})/g, "____");
const hasBlank = t => /-{3,}|_{3,}|\.{5,}|…{2,}/.test(String(t));
const isLineRow = cells => cells.length && cells.every(x => /^[\s_\-.]{8,}$/.test(x.v));
const qRe = /^\s*Q\s*(?:no\.?|#|\.)?\s*(\d+)\s*[:.)\-]*\s*/i;

export function parseImport(rows, settings) {
  const head = rows.find(r => { const t = r.cells.map(c => c.v.toLowerCase()); return t.includes("type") && (t.includes("text") || t.includes("heading")); });
  return head ? parseTemplate(rows, head) : parseFree(rows, settings);
}

function parseTemplate(rows, head) {
  const pics = rows.images || [];
  const col = {};
  head.cells.forEach(c => { col[c.v.trim().toLowerCase().replace(/\s+/g, " ")] = c.c; });
  const get = (r, ...names) => { for (const n of names) { const ci = col[n]; if (ci != null) { const x = r.cells.find(c => c.c === ci); if (x) return x.v; } } return ""; };
  const groups = new Map();
  for (const r of rows.filter(x => x.r > head.r)) {
    const qn = get(r, "q#", "q", "q no", "question no") || (groups.size ? [...groups.keys()].pop() : "1");
    if (!groups.has(qn)) groups.set(qn, { typeWord: "", heading: "", rows: [] });
    const g = groups.get(qn);
    if (get(r, "type")) g.typeWord = get(r, "type").toLowerCase().trim();
    if (get(r, "heading", "instruction", "question heading")) g.heading = get(r, "heading", "instruction", "question heading");
    g.rows.push(r);
  }
  const questions = [];
  for (const g of groups.values()) {
    const type = TYPE_WORDS[g.typeWord] || (g.rows.some(r => get(r, "a", "option a")) ? "mcq" : "short");
    const q = { type, title: g.heading || "" };
    const items = g.rows.map(r => ({ row: r.r, text: get(r, "text", "question"), a: get(r, "a", "option a"), b: get(r, "b", "option b"), c: get(r, "c", "option c"), d: get(r, "d", "option d"), ans: get(r, "answer"), marks: +get(r, "marks") || 0, lines: +get(r, "lines") || 0 }))
      .filter(x => x.text || x.a || x.b || pics.some(p => p.row === x.row));
    const marks = items.reduce((a, x) => a + x.marks, 0);
    if (type === "mcq") {
      q.items = items.map(x => {
        const opts = [x.a, x.b, x.c, x.d];
        let ans = String(x.ans).trim().toUpperCase(); let ai = L.indexOf(ans.replace(/[^A-F]/g, "").slice(0, 1));
        if (ai < 0 && ans) ai = opts.findIndex(o => String(o).trim().toUpperCase() === ans);
        const _optPics = {};
        ["a", "b", "c", "d"].forEach((k, oi) => { const ci = col[k] ?? col["option " + k]; pics.filter(p => p.row === x.row && p.col === ci).forEach(p => { _optPics[oi] = p.blob; }); });
        return { q: x.text, opts, ans: ai >= 0 ? String(ai) : "", _optPics };
      });
      q.marksEach = items[0]?.marks || 1;
    } else if (type === "blanks" || type === "tf") {
      q.items = items.map(x => ({ q: type === "blanks" ? blankify(x.text) : x.text, ans: type === "tf" ? (/^t/i.test(x.ans) ? "T" : /^f/i.test(x.ans) ? "F" : "") : x.ans }));
      q.marksEach = items[0]?.marks || 1;
    } else if (type === "match") {
      q.items = items.map(x => ({ a: x.text || x.a, b: x.text ? x.a : x.b }));
      q.marksEach = items[0]?.marks || 1;
    } else if (type === "short") {
      q.items = items.map(x => ({ q: x.text, marks: x.marks || 2, lines: x.lines || 3 }));
    } else {
      q.content = items.map(x => `<p>${escH(x.text)}</p>`).join("");
      q.marks = marks; if (type === "picture") q.lines = items[0]?.lines || 4;
    }
    // other pictures on this question's rows go with the question
    const optCols = ["a", "b", "c", "d"].map(k => col[k] ?? col["option " + k]);
    const rowsSet = new Set(g.rows.map(r => r.r));
    q._pics = pics.filter(p => rowsSet.has(p.row) && !(type === "mcq" && optCols.includes(p.col))).map(p => p.blob);
    if (!q.title) q.title = { mcq: "Choose the correct option.", blanks: "Fill in the blanks.", tf: "Write T for true and F for false.", match: "Match column A with column B.", short: "Answer the following questions." }[type] || "";
    questions.push(q);
  }
  return { meta: {}, questions, kind: "template" };
}
const escH = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function parseFree(rows, settings) {
  // two copies side by side: read only the first one
  let limit = Infinity;
  for (const r of rows) {
    const first = r.cells[0];
    if (first && qRe.test(first.v)) {
      const dup = r.cells.find(c => c.c > first.c + 2 && c.v.trim() === first.v.trim());
      if (dup) limit = dup.c;
      break;
    }
  }
  const classes = (settings?.classes || []).map(x => x.name);
  const meta = {};
  const questions = [];
  let q = null;
  const finish = () => { if (q) questions.push(q); q = null; };
  for (const row of rows) {
    const cells = row.cells.filter(c => c.c < limit && c.v.trim() !== "");
    if (!cells.length) continue;
    const first = cells[0].v.trim();
    const all = cells.map(c => c.v.trim()).join(" ");
    const qm = qRe.exec(first);
    if (qm) {
      finish();
      let title = (first.slice(qm[0].length) + " " + cells.slice(1).map(c => c.v).join(" ")).replace(/\/\s*\d+\s*$/, "").replace(/[:\-–\s]+$/, "").trim();
      const mk = /\/\s*(\d+)/.exec(cells.map(c => c.v).join(" "));
      q = { title, marksTotal: mk ? +mk[1] : 0, items: [], lines: 0, row: row.r };
      continue;
    }
    if (!q) {   // header area: class and chapter / title
      for (const c of cells) {
        const v = c.v.trim();
        const cls = classes.find(n => n.toLowerCase() === v.toLowerCase());
        if (cls) meta.cls = cls;
        else if (/(pg|page|unit|chapter|ch\b|lesson|topic)/i.test(v) && !meta.title) meta.title = v;
      }
      continue;
    }
    if (isLineRow(cells)) { q.lines++; continue; }
    // options row: "a)  10  b)  100  c)  80"  or  "a) 10" in one cell
    if (/^\(?[a-fA-F][).:]/.test(first)) {
      const opts = [], optCols = [];
      let pendingLabel = false;
      for (const c of cells) {
        const v = c.v.trim();
        const m = /^\(?([a-fA-F])[).:]\s*(.*)$/.exec(v);
        if (m) { optCols.push(c.c); if (m[2]) opts.push(m[2]); else { opts.push(""); pendingLabel = true; } }
        else if (pendingLabel && opts.length) { opts[opts.length - 1] = v; pendingLabel = false; }
        else { optCols.push(c.c); opts.push(v); }
      }
      const it = q.items[q.items.length - 1];
      if (it && !it.opts) Object.assign(it, { opts, optRow: row.r, optCols });
      else q.items.push({ q: "", opts, optRow: row.r, optCols, row: row.r });
      continue;
    }
    // numbered or bulleted question line
    const nm = /^(\d+)[.)]?$/.exec(first) || /^[●•▪◦*·\-]$/.exec(first);
    const text = (nm ? cells.slice(1) : cells).map(c => c.v.trim()).join(" ").trim();
    if (!text) continue;
    q.items.push({ q: text, row: row.r });
  }
  finish();
  // pictures: on an options row → that option's picture; otherwise the question's picture
  const firstRow = questions[0]?.row ?? Infinity;
  for (const p of (rows.images || [])) {
    if (p.col >= limit || p.toRow < firstRow) continue;          // the school header, or the second copy
    const qq = [...questions].reverse().find(x => x.row <= p.toRow) || questions[0];
    if (!qq) continue;
    const it = qq.items.find(i => i.optRow && i.optRow >= p.row && i.optRow <= p.toRow);
    if (it) {
      let oi = 0; (it.optCols || []).forEach((c, k) => { if (c <= p.col) oi = k; });
      it._optPics = it._optPics || {}; if (!it._optPics[oi]) { it._optPics[oi] = p.blob; continue; }
    }
    (qq._pics = qq._pics || []).push(p.blob);
  }
  // decide each question's type from what it holds
  const out = questions.map(x => {
    const items = x.items;
    const n = items.length;
    const each = n ? (x.marksTotal && x.marksTotal % n === 0 ? x.marksTotal / n : (x.marksTotal ? 0 : 1)) : 0;
    if (items.some(i => i.opts)) {
      return { type: "mcq", title: x.title || "Choose the correct option.", marksEach: each || 1, _pics: x._pics, items: items.map(i => ({ q: blankify(i.q), opts: [...(i.opts || []), "", "", ""].slice(0, Math.max(3, (i.opts || []).length)), ans: "", _optPics: i._optPics })), _note: x.marksTotal && !each ? `marks ${x.marksTotal}` : "" };
    }
    if (n && items.every(i => hasBlank(i.q))) {
      return { type: "blanks", title: x.title || "Fill in the blanks.", marksEach: each || 1, _pics: x._pics, items: items.map(i => ({ q: blankify(i.q), ans: "" })) };
    }
    if (n) {
      const per = x.marksTotal ? Math.max(1, Math.round(x.marksTotal / n)) : 2;
      const lines = x.lines ? Math.max(1, Math.round(x.lines / n)) : 2;
      return { type: "short", title: x.title || "Answer the following questions.", _pics: x._pics, items: items.map(i => ({ q: blankify(i.q), marks: per, lines })) };
    }
    return { type: "picture", title: x.title, marks: x.marksTotal || 0, lines: x.lines || 4, content: "", _pics: x._pics };
  });
  return { meta, questions: out, kind: "free" };
}
