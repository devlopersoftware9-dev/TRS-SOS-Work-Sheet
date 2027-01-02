// Worksheets: question papers with Q#1, Q#2 … (MCQs, blanks, true/false,
// match the columns, written answers with lines, picture questions, passages).
import * as S from "./store.js?v=1.27.2";
import { createEditor, sanitize, compressImage } from "./richtext.js?v=1.27.2";

const COLL = "worksheets";
export const QTYPES = {
  mcq: { label: "Multiple choice (MCQs)", hint: "Questions with options A, B, C, D", title: "Choose the correct option.", each: true },
  blanks: { label: "Fill in the blanks", hint: "Type ____ (underscores) where the blank goes", title: "Fill in the blanks.", each: true },
  tf: { label: "True / False", hint: "Statements students mark T or F", title: "Write T for true and F for false.", each: true },
  match: { label: "Match the columns", hint: "Column A with column B", title: "Match column A with column B.", each: true },
  short: { label: "Answer in lines", hint: "Questions with marks and lines to write on", title: "Answer the following questions.", each: false },
  picture: { label: "Picture / diagram question", hint: "Paste or upload a picture, with lines to answer", title: "Explain the diagram.", each: false },
  text: { label: "Passage / instructions", hint: "Text or pictures, e.g. a reading passage", title: "", each: false }
};
const L = ["A", "B", "C", "D", "E", "F"];
const pad = n => String(n).padStart(2, "0");
const qSorted = w => Object.entries(w?.questions || {}).map(([id, q]) => ({ id, ...q })).sort((a, b) => (a.order || 0) - (b.order || 0));
// Items the teacher left empty are not printed and get no marks
export function filledItems(q) {
  const t = v => String(v ?? "").trim();
  return (q.items || []).filter(it => q.type === "mcq" ? t(it.q) || (it.opts || []).some(t) || (it.optImgs || []).some(Boolean)
    : q.type === "match" ? t(it.a) || t(it.b) : t(it.q));
}
export function qMarks(q) {
  const items = filledItems(q);
  if (QTYPES[q.type]?.each) return items.length * (+q.marksEach || 0);
  if (q.type === "short") return items.reduce((a, it) => a + (+it.marks || 0), 0);
  return +q.marks || 0;
}
const hash = s => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
// Column B of "match the columns" is printed in a fixed jumbled order
export function matchOrder(items) {
  const bs = (items || []).map((it, i) => ({ t: it.b, i }));
  const o = [...bs].sort((a, b) => hash(a.t + "|" + a.i) - hash(b.t + "|" + b.i));
  if (o.length > 1 && o.every((x, k) => x.i === k)) o.push(o.shift());   // never leave it in the right order
  return o;
}
export const totalMarks = w => qSorted(w).reduce((a, q) => a + qMarks(q), 0);
const blankItem = type => ({
  mcq: { q: "", opts: ["", "", "", ""], ans: "" }, blanks: { q: "", ans: "" }, tf: { q: "", ans: "" },
  match: { a: "", b: "" }, short: { q: "", marks: 2, lines: 3 }
}[type]);

export function initWorksheets(ctx) {
  const { $, $$, esc, toast, modal, closeModal, confirmBox, go, st, isAdmin, isStaff, isSuper, canDelete, canAssign, assignFlow, changeDetails, statusBadge, visible } = ctx;
  const ws = { id: null, doc: null, unsub: null, unsubList: null, dirty: new Set(), top: {}, editors: {}, timer: null, saving: false };
  const canEdit = d => isAdmin() || (d && d.createdBy === st.user.uid && st.user.role !== "coordinator");

  function cleanup() {
    [ws.unsub, ws.unsubList].forEach(f => f && f());
    ws.unsub = ws.unsubList = null; ws.id = null; ws.doc = null; ws.editors = {};
  }
  const hasUnsaved = () => ws.dirty.size > 0 || Object.keys(ws.top).length > 0 || ws.saving;

  // ================================================================ new
  function renderNew() {
    const s = st.settings; if (!s) return;
    const sessions = visible(s.sessions);
    const opt = (list, val, ph) => `<option value="" disabled ${val ? "" : "selected"}>${ph}</option>` + list.map(v => `<option ${v === val ? "selected" : ""}>${esc(v)}</option>`).join("");
    $("#view").innerHTML = `
    <section class="container">
      <div class="page-head"><h1>New Worksheet</h1>
        <p class="muted">Make a worksheet or test paper with Q#1, Q#2 … Choose the class and subject, and give it a chapter or title.</p></div>
      <div class="grid-2 top mod-top">
        <form class="card stack" id="wsSel">
          <div class="grid-2">
            <label>Session<select name="session" required>${opt(sessions, sessions.length === 1 ? sessions[0] : "", "Select session")}</select></label>
            <label><span>Month <span class="req">*</span></span><select name="month" required>${opt(visible(s.months), "", "Select month")}</select></label>
            <label><span>Class <span class="req">*</span></span><select name="cls" required>${opt(visible(s.classes), "", "Select class")}</select></label>
            <label><span>Subject <span class="req">*</span></span><select name="subject" required>${opt(visible(s.subjects), "", "Select subject")}</select></label>
          </div>
          <label><span>Chapter / title <span class="req">*</span></span><input name="title" required placeholder="e.g. Ch#7 Solutions and mixtures"></label>
          <p class="hint">Worksheets print as A5 pages: two pages side by side on A4 landscape, or on A5 paper.</p>
          <button class="btn primary block lg" type="submit">Create Worksheet →</button>
        </form>
        <div class="card soft tips">
          <b>How it works</b>
          <ol>
            <li>Add questions one by one: MCQs, fill in the blanks, true/false, match the columns, answers with lines, or a picture question.</li>
            <li>Marks add up automatically into <b>Total Marks</b>.</li>
            <li>You can type the right answers too, then print an <b>answer key</b> for checking.</li>
            <li>Print on A4 landscape (2 pages per sheet) or A5, or download it as a Word file.</li>
          </ol>
        </div>
      </div>
    </section>`;
    $("#wsSel").onsubmit = async e => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.target));
      if (!v.session || !v.month || !v.cls || !v.subject || !v.title.trim()) return toast("Please fill in all the boxes marked *", "err");
      const id = S.newId("ws");
      const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true; btn.textContent = "Creating…";
      try {
        await S.ensureBatch(id, { session: v.session, month: v.month, cls: v.cls, subject: v.subject, title: v.title.trim(), layout: "a5" }, COLL);
        openWorksheet(id);
      } catch (err) { console.error(err); toast("Could not create: " + (err.message || err), "err"); btn.disabled = false; btn.textContent = "Create Worksheet →"; }
    };
  }

  // ================================================================ list
  function renderList() {
    const s = st.settings; if (!s) return;
    const opt = (list, val, ph) => `<option value="">${ph}</option>` + list.map(v => `<option ${v === val ? "selected" : ""}>${esc(v)}</option>`).join("");
    const f = (st.wsFilter = st.wsFilter || {});
    const names = s.sessions.map(x => x.name);
    if (!f.session || !names.includes(f.session)) f.session = visible(s.sessions)[0] || names[0];
    $("#view").innerHTML = `
    <section class="container">
      <div class="page-head row">
        <div><h1>Saved Worksheets</h1><p class="muted">${isStaff() ? "All teachers' worksheets." : "Your worksheets."} Open, print or download them.</p></div>
        <button class="btn primary" data-neww>＋ New Worksheet</button>
      </div>
      <div class="card filters">
        <select data-wf="session">${s.sessions.map(x => `<option ${x.name === f.session ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        <select data-wf="month">${opt(s.months.map(x => x.name), f.month, "All months")}</select>
        <select data-wf="cls">${opt(s.classes.map(x => x.name), f.cls, "All classes")}</select>
        <select data-wf="subject">${opt(s.subjects.map(x => x.name), f.subject, "All subjects")}</select>
        <input data-wf="q" type="search" placeholder="Search title${isStaff() ? " or teacher" : ""}…" value="${esc(f.q || "")}">
      </div>
      <div class="stats" id="wsStats"></div>
      <div id="wsList"><div class="loading">Loading…</div></div>
    </section>`;
    $("[data-neww]").onclick = () => go("wnew");
    let all = [];
    const draw = () => {
      const ord = a => (a || []).map(x => x.name);
      const mo = ord(s.months), co = ord(s.classes), so = ord(s.subjects);
      const q = (f.q || "").toLowerCase();
      const rows = all.filter(b => (!f.month || b.month === f.month) && (!f.cls || b.cls === f.cls) && (!f.subject || b.subject === f.subject) &&
        (!q || (b.title || "").toLowerCase().includes(q) || (b.teacherName || "").toLowerCase().includes(q)))
        .sort((a, b) => (mo.indexOf(a.month) - mo.indexOf(b.month)) || (co.indexOf(a.cls) - co.indexOf(b.cls)) || (so.indexOf(a.subject) - so.indexOf(b.subject)) || S.tsToMs(b.updatedAt) - S.tsToMs(a.updatedAt));
      const cnt = k => all.filter(b => (b.status || "draft") === k).length;
      $("#wsStats").innerHTML = `<div class="stat"><b>${all.length}</b><span>Total</span></div><div class="stat"><b>${cnt("draft")}</b><span>Draft</span></div><div class="stat"><b>${cnt("submitted")}</b><span>Submitted</span></div><div class="stat"><b>${all.reduce((a, b) => a + Object.keys(b.questions || {}).length, 0)}</b><span>Questions</span></div>`;
      if (!rows.length) { $("#wsList").innerHTML = `<div class="empty card">No worksheets found. Try changing the filters, or create a new worksheet.</div>`; return; }
      $("#wsList").innerHTML = `<div class="blist">` + rows.map(b => {
        const n = Object.keys(b.questions || {}).length;
        return `<div class="bitem card" data-id="${esc(b.id)}">
          <div class="bi-main" data-open>
            <div class="bi-title">${esc(b.cls)} · ${esc(b.subject)}</div>
            <div class="bi-sub"><b>${esc(b.title || "Untitled")}</b> · ${esc(b.month)} · ${esc(b.session)}${b.teacherName ? " · " + esc(b.teacherName) : ""}</div>
            <div class="bi-meta">${statusBadge(b.status)}<span class="muted">${n} question${n === 1 ? "" : "s"} · ${totalMarks(b)} marks</span></div>
          </div>
          <div class="bi-actions">
            <button class="btn sm primary" data-open>Open</button>
            <button class="btn sm ghost" data-print>Print</button>
            <button class="btn sm ghost" data-pdf title="Save as a PDF file">⬇ PDF</button>
            <button class="btn sm ghost" data-word>⬇ Word</button>
            ${canEdit(b) ? `<button class="btn sm ghost" data-copy title="Make a copy to edit">Copy</button>` : ""}
            ${canAssign() ? `<button class="btn sm ghost" data-assign title="Give to another user">⇄ Assign</button>` : ""}
            ${canDelete() ? `<button class="btn sm ghost danger-t" data-del>Delete</button>` : ""}
          </div></div>`;
      }).join("") + `</div>`;
    };
    const sub = () => {
      if (ws.unsubList) ws.unsubList();
      ws.unsubList = S.watchBatches(f.session, (list, err) => {
        if (err) { $("#wsList").innerHTML = `<div class="card">Load error: ${esc(err.message)}</div>`; return; }
        all = list; draw();
      }, isStaff() ? null : st.user.uid, COLL);
    };
    sub();
    $$("[data-wf]").forEach(el => el.addEventListener(el.tagName === "INPUT" ? "input" : "change", () => {
      f[el.dataset.wf] = el.value; if (el.dataset.wf === "session") sub(); else draw();
    }));
    $("#wsList").onclick = async e => {
      const item = e.target.closest(".bitem"); if (!item) return;
      const id = item.dataset.id, b = all.find(x => x.id === id);
      if (e.target.closest("[data-print]")) return printWorksheet(b, id);
      if (e.target.closest("[data-word]")) return wordExport(b, id);
      if (e.target.closest("[data-pdf]")) { st.pdfNext = true; return printWorksheet(b, id); }
      if (e.target.closest("[data-copy]")) return copyWorksheet(b, id);
      if (e.target.closest("[data-assign]")) return assignFlow(COLL, id, b);
      if (e.target.closest("[data-del]")) {
        if (!canDelete()) return;
        if (await confirmBox("Delete worksheet?", `<b>${esc(b.title || "")}</b> (${esc(b.cls)} · ${esc(b.subject)}) will be permanently deleted. This cannot be undone.`, "Delete", true)) {
          await S.deleteBatch(id, COLL); toast("Deleted", "ok");
        }
        return;
      }
      if (e.target.closest("[data-open]")) openWorksheet(id);
    };
  }

  async function copyWorksheet(b, oldId) {
    const id = S.newId("ws");
    try {
      await S.ensureBatch(id, { session: b.session, month: b.month, cls: b.cls, subject: b.subject, title: (b.title || "") + " (copy)", layout: "a5" }, COLL);
      // pictures are copied so the new worksheet has its own
      const qs = JSON.parse(JSON.stringify(b.questions || {}));
      for (const q of Object.values(qs)) if (q.content && /data-img=/.test(q.content)) {
        const tmp = document.createElement("div"); tmp.innerHTML = q.content;
        for (const im of tmp.querySelectorAll("img[data-img]")) {
          const url = await S.getImage(oldId, im.getAttribute("data-img"), COLL);
          if (url) im.setAttribute("data-img", await S.putImage(id, url, {}, COLL)); else im.remove();
        }
        q.content = tmp.innerHTML;
      }
      await S.updateBatch(id, { questions: qs }, COLL);
      toast("Copy created ✓", "ok");
      openWorksheet(id);
    } catch (e) { console.error(e); toast("Couldn't copy: " + e.message, "err"); }
  }

  // ================================================================ editor
  function openWorksheet(id) {
    go("weditor");
    cleanup();
    ws.id = id; ws.dirty = new Set(); ws.top = {};
    history.replaceState(null, "", "#worksheet");
    $("#view").innerHTML = `<div class="container"><div class="loading">Loading worksheet…</div></div>`;
    let first = true;
    ws.unsub = S.watchBatch(id, (d, pending, err) => {
      if (err || (d && !isStaff() && d.createdBy && d.createdBy !== st.user.uid)) {
        $("#view").innerHTML = `<div class="container narrow"><div class="card"><h3>You don't have access to this worksheet</h3><p class="muted">Teachers can only open their own worksheets.</p><button class="btn primary" id="wBack">Back</button></div></div>`;
        $("#wBack").onclick = () => go("wlist"); return;
      }
      if (!d) { if (!first) { toast("This worksheet has been deleted", "err"); go("wlist"); } return; }
      if (first) {
        ws.doc = d; first = false; renderEditor();
        if (!d.teacherName && st.user.role === "teacher" && st.user.name) { ws.top.teacherName = st.user.name; schedule(); }
        return;
      }
      // structure changed elsewhere (another device) and nothing pending here: redraw
      const keys = o => qSorted(o).map(q => q.id + ":" + q.order).join("|");
      if (!hasUnsaved() && keys(d) !== keys(ws.doc)) { ws.doc = d; renderEditor(true); }
    }, COLL);
  }

  const qTitle = (q, i) => `Q#${i + 1}`;

  function itemRows(q, ed) {
    const dis = ed ? "" : "disabled";
    const items = q.items || [];
    if (q.type === "mcq") return items.map((it, i) => `
      <div class="ws-item" data-i="${i}">
        <div class="ws-item-h"><span class="ws-no">${i + 1}.</span><input data-if="q" value="${esc(it.q)}" placeholder="Question" ${dis}>${ed ? `<button type="button" class="icon danger-t" data-rmi title="Remove">✕</button>` : ""}</div>
        <div class="ws-opts-in">${(it.opts || []).map((o, oi) => `<label class="ws-opt"><span>${L[oi]})</span><input data-if="opt" data-oi="${oi}" value="${esc(o)}" placeholder="Option ${L[oi]}" ${dis}>${it.optImgs?.[oi] ? `<span class="ws-oimg"><img data-wimg="${esc(it.optImgs[oi])}" alt="">${ed ? `<button type="button" class="icon danger-t" data-rmoimg="${oi}" title="Remove picture">✕</button>` : ""}</span>` : ed ? `<button type="button" class="icon" data-addoimg="${oi}" title="Add a picture to option ${L[oi]}">🖼</button>` : ""}</label>`).join("")}
          ${ed ? `<span class="ws-opt-btns">${(it.opts || []).length < 6 ? `<button type="button" class="btn sm ghost" data-addopt>＋ Option</button>` : ""}${(it.opts || []).length > 2 ? `<button type="button" class="btn sm ghost" data-rmopt>− Option</button>` : ""}</span>` : ""}</div>
        <label class="ws-ans">Correct answer <select data-if="ans" ${dis}><option value="">—</option>${(it.opts || []).map((o, oi) => `<option value="${oi}" ${String(it.ans) === String(oi) ? "selected" : ""}>${L[oi]}</option>`).join("")}</select></label>
      </div>`).join("");
    if (q.type === "blanks") return items.map((it, i) => `
      <div class="ws-item" data-i="${i}"><div class="ws-item-h"><span class="ws-no">${i + 1}.</span><input data-if="q" value="${esc(it.q)}" placeholder="e.g. Water is a ____ solvent." ${dis}>${ed ? `<button type="button" class="icon danger-t" data-rmi>✕</button>` : ""}</div>
      <label class="ws-ans">Answer <input data-if="ans" value="${esc(it.ans || "")}" placeholder="for the answer key" ${dis}></label></div>`).join("");
    if (q.type === "tf") return items.map((it, i) => `
      <div class="ws-item" data-i="${i}"><div class="ws-item-h"><span class="ws-no">${i + 1}.</span><input data-if="q" value="${esc(it.q)}" placeholder="Statement" ${dis}>${ed ? `<button type="button" class="icon danger-t" data-rmi>✕</button>` : ""}</div>
      <label class="ws-ans">Answer <select data-if="ans" ${dis}><option value="">—</option><option value="T" ${it.ans === "T" ? "selected" : ""}>True</option><option value="F" ${it.ans === "F" ? "selected" : ""}>False</option></select></label></div>`).join("");
    if (q.type === "match") return items.map((it, i) => `
      <div class="ws-item ws-pair" data-i="${i}"><span class="ws-no">${i + 1}.</span><input data-if="a" value="${esc(it.a)}" placeholder="Column A" ${dis}><span class="ws-arrow">↔</span><input data-if="b" value="${esc(it.b)}" placeholder="Column B (matching answer)" ${dis}>${ed ? `<button type="button" class="icon danger-t" data-rmi>✕</button>` : ""}</div>`).join("")
      + `<p class="hint">Write each pair on the same row. Column B is printed in a jumbled order, and the answer key shows the right matches.</p>`;
    if (q.type === "short") return items.map((it, i) => `
      <div class="ws-item" data-i="${i}"><div class="ws-item-h"><span class="ws-no">${i + 1}.</span><input data-if="q" value="${esc(it.q)}" placeholder="Question" ${dis}>${ed ? `<button type="button" class="icon danger-t" data-rmi>✕</button>` : ""}</div>
      <div class="ws-row2"><label>Marks<input type="number" min="0" max="50" data-if="marks" value="${esc(it.marks ?? 2)}" ${dis}></label><label>Lines to write<input type="number" min="0" max="20" data-if="lines" value="${esc(it.lines ?? 3)}" ${dis}></label></div></div>`).join("");
    return "";
  }

  function qBody(q, ed) {
    const t = QTYPES[q.type] || QTYPES.text, dis = ed ? "" : "disabled";
    let h = `<div class="ws-qtop">
      <label class="grow">Question heading<input data-qf="title" value="${esc(q.title || "")}" placeholder="${esc(t.title || "Heading (optional)")}" ${dis}></label>
      ${t.each ? `<label class="w-num">Marks each<input type="number" min="0" max="20" step="0.5" data-qf="marksEach" value="${esc(q.marksEach ?? 1)}" ${dis}></label>` : ""}
      ${q.type === "picture" || q.type === "text" ? `<label class="w-num">Marks<input type="number" min="0" max="50" data-qf="marks" value="${esc(q.marks ?? (q.type === "text" ? 0 : 3))}" ${dis}></label>` : ""}
      ${q.type === "picture" ? `<label class="w-num">Lines<input type="number" min="0" max="20" data-qf="lines" value="${esc(q.lines ?? 4)}" ${dis}></label>` : ""}
    </div>`;
    if (q.type === "picture" || q.type === "text") h += `<div class="rte-host" data-rich="content"></div>`;
    else h += `<div class="ws-qpics">${(q.pics || []).map((id, k) => `<span class="ws-qpic"><img data-wimg="${esc(id)}" alt="">${ed ? `<button type="button" class="icon danger-t" data-rmqpic="${k}" title="Remove picture">✕</button>` : ""}</span>`).join("")}${ed ? `<button type="button" class="btn sm ghost" data-addqpic>🖼 Add picture</button>` : ""}</div>
      <div class="ws-items">${itemRows(q, ed)}</div>${ed ? `<button type="button" class="btn ghost sm" data-addi>＋ Add ${q.type === "match" ? "pair" : q.type === "short" ? "question" : "item"}</button>` : ""}`;
    return h;
  }

  function qCard(q, i, ed, open) {
    const m = qMarks(q);
    return `<section class="week lesson q-card ${open ? "open" : ""}" data-qid="${q.id}">
      <div class="week-head lesson-head">
        <button type="button" class="lh-toggle"><span class="lh-no">${qTitle(q, i)}</span><span class="lh-meta">${esc(QTYPES[q.type]?.label || "")}</span><span class="lh-title q-sum">${m ? m + " marks" : ""}</span></button>
        ${ed ? `<span class="lh-actions"><button type="button" class="icon" data-mv="-1" title="Move up">↑</button><button type="button" class="icon" data-mv="1" title="Move down">↓</button><button type="button" class="icon danger-t" data-dq title="Delete question">✕</button></span>` : ""}
        <span class="chev">▾</span>
      </div>
      <div class="week-body lesson-body">${qBody(q, ed)}</div>
    </section>`;
  }

  function renderEditor(keepScroll) {
    const d = ws.doc; if (!d) return;
    const y = window.scrollY, ed = canEdit(d);
    const qs = qSorted(d);
    const openSet = new Set(JSON.parse(sessionStorage.getItem("wopen_" + ws.id) || "null") || qs.map(q => q.id));
    ws.editors = {};
    $("#view").innerHTML = `
    <section class="container editor">
      <div class="ed-head card">
        <div class="ed-title">
          <div><div class="crumbs"><a href="#" data-back>Saved Worksheets</a> / ${esc(d.session)}</div>
            <h1>${esc(d.cls)} · ${esc(d.subject)}</h1>${isSuper() ? `<button type="button" class="btn sm ghost chg-btn" id="chgDetails">✎ Change class / subject / month</button>` : ""}</div>
          <div class="ed-status">${statusBadge(d.status)}<span class="save-state" id="wSave">All changes saved</span></div>
        </div>
        <div class="grid-2 ws-meta">
          <label>Chapter / title<input id="wTitle" value="${esc(d.title || "")}" ${ed ? "" : "disabled"}></label>
          <div class="submit-info muted">Prints as A5 pages (2 per A4 landscape sheet).</div>
        </div>
        <div class="chips"><span class="chip"><b>Class</b> ${esc(d.cls)}</span><span class="chip"><b>Subject</b> ${esc(d.subject)}</span><span class="chip"><b>Month</b> ${esc(d.month)}</span><span class="chip total-chip"><b>Total Marks</b> <span id="wTotal">${totalMarks(d)}</span></span></div>
        ${!ed ? `<div class="notice">You can view and print this worksheet, but only its teacher or the Admin can edit it.</div>` : ""}
      </div>
      <div class="weeks" id="qList">${qs.length ? qs.map((q, i) => qCard(q, i, ed, openSet.has(q.id))).join("") : `<div class="empty card">No questions yet.${ed ? " Click <b>＋ Add question</b> to start." : ""}</div>`}</div>
      ${ed ? `<button class="btn ghost block lg add-lesson" id="addQ">＋ Add question</button>
      <div class="row gap wrap imp-row"><button class="btn ghost" id="impXl" type="button">📥 Import questions from Excel</button><button class="btn ghost sm" id="impTpl" type="button">⬇ Excel template</button></div>` : ""}
      <div class="card submit-card"><div class="grid-2">
        <label>Teacher Name<input id="wTeacher" value="${esc(ws.top.teacherName ?? d.teacherName ?? "")}" ${ed && (isAdmin() || !st.user.name) ? "" : "readonly"} ${ed ? "" : "disabled"}></label>
        <div class="submit-info muted">${d.submittedAt ? `Last submitted on ${new Date(S.tsToMs(d.submittedAt)).toLocaleString("en-GB")}` : "When you're done, click Submit. You can still edit and print it any time."}</div>
      </div></div>
    </section>
    <div class="actionbar"><div class="ab-inner">
      <button class="btn ghost" id="wBackBtn">← Back</button>
      <div class="ab-right">
        <button class="btn ghost" id="wPrint">🖨 Print</button>
        ${ed ? `<button class="btn primary" id="wSubmit">${d.status === "submitted" ? "Re-submit" : "Submit"}</button>` : ""}
      </div></div></div>`;
    if (keepScroll) window.scrollTo(0, y);
    $$(".q-card.open").forEach(c => initRich(c, ed));
    showPics($("#view"));
    bind(ed);
  }

  function initRich(card, ed) {
    const qid = card.dataset.qid, host = card.querySelector(".rte-host");
    if (!host || ws.editors[qid]) return;
    const q = ws.doc.questions[qid];
    if (!ed) { host.classList.add("rte-ro"); host.innerHTML = `<div class="rte-body">${sanitize(q.content || "") || '<span class="muted">—</span>'}</div>`; import("./richtext.js?v=1.27.2").then(m => m.hydrateImages(host, id => S.getImage(ws.id, id, COLL))); return; }
    ws.editors[qid] = createEditor(host, {
      html: q.content || "", placeholder: q.type === "picture" ? "Paste or upload the picture here (🖼 Picture), and add any text…" : "Write or paste the passage or instructions here…",
      getImage: id => S.getImage(ws.id, id, COLL), putImage: (url, info) => S.putImage(ws.id, url, info, COLL),
      onChange: () => { ws.dirty.add(qid); schedule(); }, toast
    });
  }

  function refreshTotals(card) {
    $("#wTotal").textContent = totalMarks(ws.doc);
    if (card) { const m = qMarks(ws.doc.questions[card.dataset.qid]); card.querySelector(".q-sum").textContent = m ? m + " marks" : ""; }
  }
  // choose a picture (computer, phone camera or gallery), compress it and store it
  function pickPicture() {
    return new Promise(res => {
      const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*";
      inp.onchange = async () => {
        const f = inp.files?.[0]; if (!f) return res("");
        try { res(await savePicture(f)); } catch (e) { toast("Couldn't add the picture: " + e.message, "err"); res(""); }
      };
      inp.click();
    });
  }
  async function savePicture(blob) {
    const c = await compressImage(blob, 1100);
    return await S.putImage(ws.id, c.url, { w: c.w, h: c.h }, COLL);
  }
  function showPics(root) {
    (root || document).querySelectorAll("img[data-wimg]:not([src])").forEach(async im => { const u = await S.getImage(ws.id, im.dataset.wimg, COLL); if (u) im.src = u; });
  }

  function rerenderBody(card, ed) {
    const qid = card.dataset.qid; const q = { id: qid, ...ws.doc.questions[qid] };
    const body = card.querySelector(".lesson-body");
    const focusSel = document.activeElement && body.contains(document.activeElement) ? null : null;
    body.innerHTML = qBody(q, ed); delete ws.editors[qid]; initRich(card, ed); refreshTotals(card); showPics(body);
    return focusSel;
  }

  function bind(ed) {
    const v = $("#view");
    v.querySelector("[data-back]").onclick = async e => { e.preventDefault(); await flush(); go("wlist"); };
    if ($("#chgDetails")) $("#chgDetails").onclick = () => changeDetails(COLL, ws.id, ws.doc);
    $("#wBackBtn").onclick = async () => { await flush(); go("wlist"); };
    $("#wPrint").onclick = async () => { await flush(); printWorksheet(ws.doc, ws.id); };

    const remember = () => sessionStorage.setItem("wopen_" + ws.id, JSON.stringify($$(".q-card.open").map(x => x.dataset.qid)));
    v.addEventListener("click", async e => {
      const tg = e.target.closest(".lh-toggle");
      if (tg) { const c = tg.closest(".q-card"); c.classList.toggle("open"); if (c.classList.contains("open")) initRich(c, ed); remember(); return; }
      if (!ed) return;
      const card = e.target.closest(".q-card"); if (!card) return;
      const qid = card.dataset.qid, q = ws.doc.questions[qid];
      if (e.target.closest("[data-mv]")) { await flush(); return moveQ(qid, +e.target.closest("[data-mv]").dataset.mv); }
      if (e.target.closest("[data-dq]")) {
        if (await confirmBox("Delete question?", "This question and everything in it will be removed.", "Delete", true)) {
          await flush(); await S.updateBatch(ws.id, { [`questions.${qid}`]: S.DELETE }, COLL);
          S.logEvent({ kind: "question", docId: qid, parent: ws.id, summary: `Question${q?.title ? " \"" + String(q.title).slice(0, 60) + "\"" : ""} in ${S.docSummary(COLL, ws.doc)}`, ownerName: ws.doc.teacherName, ownerEmail: ws.doc.ownerEmail, data: q || null });
          toast("Question deleted", "ok");
        }
        return;
      }
      const itemEl = e.target.closest(".ws-item"), i = itemEl ? +itemEl.dataset.i : -1;
      if (e.target.closest("[data-addi]")) {
        q.items = q.items || []; q.items.push(blankItem(q.type)); ws.dirty.add(qid); schedule(); rerenderBody(card, ed);
        const last = card.querySelectorAll(".ws-item"); const inp = last[last.length - 1]?.querySelector("input"); inp && inp.focus();
        return;
      }
      if (e.target.closest("[data-rmi]")) {
        const it = q.items[i];
        const filled = it && Object.values(it).some(x => Array.isArray(x) ? x.some(Boolean) : String(x ?? "").trim() && !["2", "3"].includes(String(x)));
        if (filled && !(await confirmBox("Remove this item?", "What you typed in it will be removed.", "Remove", true))) return;
        q.items.splice(i, 1); ws.dirty.add(qid); schedule(); rerenderBody(card, ed); return;
      }
      // pictures for the question or for an MCQ option
      if (e.target.closest("[data-addqpic]") || e.target.closest("[data-addoimg]")) {
        const oiBtn = e.target.closest("[data-addoimg]");
        const id = await pickPicture(); if (!id) return;
        const cur = ws.doc.questions[qid]; if (!cur) return;
        if (oiBtn) { const it2 = cur.items[i]; it2.optImgs = it2.optImgs || []; it2.optImgs[+oiBtn.dataset.addoimg] = id; for (let k = 0; k < it2.optImgs.length; k++) if (it2.optImgs[k] === undefined) it2.optImgs[k] = ""; }
        else cur.pics = [...(cur.pics || []), id];
        ws.dirty.add(qid); schedule(); rerenderBody(card, ed); return;
      }
      if (e.target.closest("[data-rmqpic]")) { q.pics.splice(+e.target.closest("[data-rmqpic]").dataset.rmqpic, 1); ws.dirty.add(qid); schedule(); rerenderBody(card, ed); return; }
      if (e.target.closest("[data-rmoimg]")) { q.items[i].optImgs[+e.target.closest("[data-rmoimg]").dataset.rmoimg] = ""; ws.dirty.add(qid); schedule(); rerenderBody(card, ed); return; }
      if (e.target.closest("[data-addopt]")) { q.items[i].opts.push(""); ws.dirty.add(qid); schedule(); rerenderBody(card, ed); return; }
      if (e.target.closest("[data-rmopt]")) { q.items[i].opts.pop(); if (+q.items[i].ans >= q.items[i].opts.length) q.items[i].ans = ""; ws.dirty.add(qid); schedule(); rerenderBody(card, ed); return; }
    });
    if (!ed) return;
    const onField = e => {
      const el = e.target;
      if (el.id === "wTitle") { ws.top.title = el.value; return schedule(); }
      if (el.id === "wTeacher") { ws.top.teacherName = el.value; return schedule(); }
      const card = el.closest(".q-card"); if (!card) return;
      const qid = card.dataset.qid, q = ws.doc.questions[qid];
      if (el.dataset.qf) { q[el.dataset.qf] = el.type === "number" ? (el.value === "" ? "" : +el.value) : el.value; }
      else if (el.dataset.if) {
        const it = q.items[+el.closest(".ws-item").dataset.i];
        if (el.dataset.if === "opt") it.opts[+el.dataset.oi] = el.value;
        else it[el.dataset.if] = el.type === "number" ? (el.value === "" ? "" : +el.value) : el.value;
      } else return;
      ws.dirty.add(qid); schedule(); refreshTotals(card);
    };
    v.addEventListener("input", onField);
    v.addEventListener("change", e => { if (e.target.tagName === "SELECT") onField(e); });
    $("#addQ").onclick = pickType;
    if ($("#impXl")) { $("#impXl").onclick = importExcel; $("#impTpl").onclick = downloadTemplate; }
    $("#wSubmit").onclick = submit;
  }

  // ---------------------------------------------------------------- Excel import
  async function downloadTemplate() {
    const { buildXlsx, downloadBlob } = await import("./xlsx.js?v=1.27.2");
    const { TEMPLATE_HEAD } = await import("./wsimport.js?v=1.27.2");
    const rows = [TEMPLATE_HEAD,
      [1, "MCQ", "Choose the correct answer.", "1 rupee = ____ paise", "10", "100", "80", "", "B", 1, ""],
      [1, "MCQ", "", "The national currency of Pakistan is ____.", "Riyal", "Rupee", "Pound", "", "B", 1, ""],
      [2, "Blanks", "Fill in the blanks.", "July is the ____ month of the year.", "", "", "", "", "seventh", 1, ""],
      [3, "TF", "Write T for true and F for false.", "The sun rises in the west.", "", "", "", "", "F", 1, ""],
      [4, "Match", "Match column A with column B.", "Cat", "Kitten", "", "", "", "", 1, ""],
      [4, "Match", "", "Dog", "Puppy", "", "", "", "", 1, ""],
      [5, "Short", "Answer the following questions.", "What is a calendar?", "", "", "", "", "", 2, 3],
      [6, "Text", "Read the passage.", "Write the passage here…", "", "", "", "", "", 0, ""]];
    downloadBlob(buildXlsx([{ name: "Worksheet", rows, widths: [5, 9, 30, 44, 14, 14, 14, 14, 10, 7, 7] }]), "Worksheet template.xlsx");
    toast("Template downloaded. Fill it in and use Import.", "ok");
  }
  function importExcel() {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    inp.onchange = async () => {
      const f = inp.files?.[0]; if (!f) return;
      if (!/\.xlsx$/i.test(f.name)) return toast("Please choose an Excel .xlsx file (Save As → Excel Workbook).", "err");
      let res;
      try {
        const [{ readXlsx }, { parseImport }] = await Promise.all([import("./xlsxread.js?v=1.27.2"), import("./wsimport.js?v=1.27.2")]);
        res = parseImport(await readXlsx(f), st.settings);
      } catch (e) { console.error(e); return toast("Couldn't read this file: " + e.message, "err"); }
      if (!res.questions.length) return toast("No questions found. Start each question with \"Q # 1\", or use the Excel template.", "err");
      const marksOf = q => QTYPES[q.type]?.each ? (q.items || []).length * (q.marksEach || 0) : q.type === "short" ? (q.items || []).reduce((a, x) => a + (+x.marks || 0), 0) : (+q.marks || 0);
      const useTitle = res.meta.title && !String(ws.doc.title || "").trim();
      const picsOf = q => (q._pics || []).length + (q.items || []).reduce((b, it) => b + Object.keys(it._optPics || {}).length, 0);
      modal(`<h3>Import from Excel</h3>
        <p class="muted">${esc(f.name)}: found <b>${res.questions.length}</b> question${res.questions.length === 1 ? "" : "s"}. They will be added after the questions already in this worksheet. You can change anything afterwards.</p>
        <div class="imp-list">${res.questions.map((q, i) => `<div class="imp-q"><b>Q#${qSorted(ws.doc).length + i + 1}</b> <span class="tag">${esc(QTYPES[q.type]?.label || q.type)}</span> ${esc(q.title || "")}
          <div class="muted sm">${q.items ? `${q.items.length} item${q.items.length === 1 ? "" : "s"} · ` : ""}${marksOf(q)} marks${q.type === "mcq" ? " · tick the right answers later for the answer key" : ""}${picsOf(q) ? ` · ${picsOf(q)} picture${picsOf(q) === 1 ? "" : "s"}` : ""}</div></div>`).join("")}</div>
        ${useTitle ? `<label class="tgl"><input type="checkbox" id="impTitle" checked> Use "${esc(res.meta.title)}" as the chapter / title</label>` : ""}
        <div class="modal-actions"><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-ok>Add ${res.questions.length} question${res.questions.length === 1 ? "" : "s"}</button></div>`, c => {
        c.querySelector("[data-x]").onclick = closeModal;
        c.querySelector("[data-ok]").onclick = async () => {
          await flush();
          const qs = qSorted(ws.doc); let order = (qs[qs.length - 1]?.order || 0);
          const ch = {}, base = Date.now();
          const btn = c.querySelector("[data-ok]"); btn.disabled = true;
          const nPics = res.questions.reduce((a, q) => a + (q._pics || []).length + (q.items || []).reduce((b, it) => b + Object.keys(it._optPics || {}).length, 0), 0);
          let done = 0;
          const up = async blob => { const id2 = await savePicture(blob); btn.textContent = `Adding pictures… ${++done}/${nPics}`; return id2; };
          try {
            for (const q of res.questions) {
              const picIds = [];
              for (const b of (q._pics || [])) picIds.push(await up(b));
              if (q.type === "picture" || q.type === "text") { if (picIds.length) q.content = (q.content || "") + picIds.map(x => `<p><img data-img="${x}" data-size="m"></p>`).join(""); }
              else if (picIds.length) q.pics = picIds;
              for (const it of (q.items || [])) {
                if (it._optPics) { const arr = []; for (const [oi, b] of Object.entries(it._optPics)) arr[+oi] = await up(b); it.optImgs = Array.from({ length: Math.max(arr.length, (it.opts || []).length) }, (_, k) => arr[k] || ""); }
                delete it._optPics;
              }
              delete q._pics;
            }
          } catch (e) { btn.disabled = false; btn.textContent = "Try again"; return toast("Couldn't add a picture: " + e.message, "err"); }
          res.questions.forEach((q, i) => { const { _note, ...clean } = q; ch[`questions.q${(base + i).toString(36)}`] = { ...clean, order: ++order }; });
          if (useTitle && c.querySelector("#impTitle")?.checked) ch.title = res.meta.title;
          try { await S.updateBatch(ws.id, ch, COLL); closeModal(); toast(`${res.questions.length} question${res.questions.length === 1 ? "" : "s"} added ✓`, "ok"); }
          catch (e) { toast("Couldn't add: " + e.message, "err"); }
        };
      });
    };
    inp.click();
  }

  function pickType() {
    modal(`<h3>Add a question</h3><p class="muted">Choose the type of question.</p>
      <div class="qtype-grid">${Object.entries(QTYPES).map(([k, t]) => `<button type="button" class="qtype" data-t="${k}"><b>${esc(t.label)}</b><span>${esc(t.hint)}</span></button>`).join("")}</div>
      <div class="modal-actions"><button class="btn ghost" data-x>Cancel</button></div>`, c => {
      c.querySelector("[data-x]").onclick = closeModal;
      c.querySelectorAll("[data-t]").forEach(b => b.onclick = async () => { closeModal(); await addQ(b.dataset.t); });
    });
  }
  async function addQ(type) {
    await flush();
    const qs = qSorted(ws.doc), last = qs[qs.length - 1];
    const qid = "q" + Date.now().toString(36);
    const t = QTYPES[type];
    const q = { order: (last?.order || 0) + 1, type, title: t.title };
    if (t.each) { q.marksEach = 1; q.items = [blankItem(type), blankItem(type), blankItem(type)]; }
    if (type === "short") q.items = [blankItem("short"), blankItem("short")];
    if (type === "picture") { q.marks = 3; q.lines = 4; q.content = ""; }
    if (type === "text") { q.marks = 0; q.content = ""; }
    const open = $$(".q-card.open").map(x => x.dataset.qid).concat(qid);
    sessionStorage.setItem("wopen_" + ws.id, JSON.stringify(open));
    await S.updateBatch(ws.id, { [`questions.${qid}`]: q }, COLL);
    setTimeout(() => { const el = document.querySelector(`[data-qid="${qid}"]`); el && el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 300);
  }
  async function moveQ(qid, dir) {
    const qs = qSorted(ws.doc); const i = qs.findIndex(q => q.id === qid), j = i + dir;
    if (j < 0 || j >= qs.length) return;
    const a = qs[i], b = qs[j];
    await S.updateBatch(ws.id, { [`questions.${a.id}.order`]: b.order ?? j, [`questions.${b.id}.order`]: (a.order ?? i) === (b.order ?? j) ? (a.order ?? i) - dir : a.order ?? i }, COLL);
  }

  function setSave(t, c = "") { const e = $("#wSave"); if (e) { e.textContent = t; e.className = "save-state " + c; } }
  // typing is kept on this device at once; sent to the database on leaving or at most once a minute
  function draftNow() {
    const ch = { ...ws.top };
    for (const qid of ws.dirty) {
      const q = ws.doc?.questions?.[qid]; if (!q) continue;
      try { if (ws.editors[qid]) q.content = ws.editors[qid].getHTML(); } catch {}
      ch[`questions.${qid}`] = JSON.parse(JSON.stringify(q));
    }
    S.draftSave(COLL, ws.id, ch);
  }
  function schedule() {
    setSave("Saved on this device", "busy");
    clearTimeout(ws.dtimer); ws.dtimer = setTimeout(draftNow, 1500);
    if (!ws.timer) ws.timer = setTimeout(flush, 60000);
  }
  async function flush() {
    clearTimeout(ws.timer); ws.timer = null;
    if (!ws.id || (!ws.dirty.size && !Object.keys(ws.top).length)) return;
    if (ws.saving) { await new Promise(r => setTimeout(r, 250)); return flush(); }
    if (Object.values(ws.editors).some(e => e.busy())) { ws.timer = setTimeout(flush, 800); return; }
    const ids = [...ws.dirty], top = ws.top; ws.dirty = new Set(); ws.top = {};
    const ch = { ...top };
    for (const qid of ids) {
      const q = ws.doc.questions[qid]; if (!q) continue;
      if (ws.editors[qid]) q.content = ws.editors[qid].getHTML();
      ch[`questions.${qid}`] = JSON.parse(JSON.stringify(q));
    }
    Object.assign(ws.doc, top);
    ws.saving = true;
    try {
      await S.updateBatch(ws.id, ch, COLL);
      if (!ws.dirty.size && !Object.keys(ws.top).length) S.draftClear(COLL, ws.id);
      if (!hasUnsaved() || (!ws.dirty.size && !Object.keys(ws.top).length)) setSave(navigator.onLine ? "All changes saved ✓" : "Saved offline, will sync", "ok");
    } catch (e) {
      console.error(e);
      ids.forEach(i => ws.dirty.add(i)); ws.top = { ...top, ...ws.top };
      setSave("Save failed, retrying", "err");
      toast(e.code === "permission-denied" ? "You don't have permission to change this worksheet" : "Couldn't save. Retrying…", "err");
      if (e.code !== "permission-denied") ws.timer = setTimeout(flush, 30000); else { ws.dirty = new Set(); ws.top = {}; }
    } finally { ws.saving = false; }
  }

  async function submit() {
    const name = ($("#wTeacher").value || "").trim();
    if (!name) { $("#wTeacher").focus(); return toast("Please enter the teacher's name before submitting", "err"); }
    const n = Object.keys(ws.doc.questions || {}).length;
    if (!(await confirmBox("Submit worksheet?", `<b>${esc(ws.doc.title || "")}</b> · ${esc(ws.doc.cls)} · ${esc(ws.doc.subject)}<br>${n} question${n === 1 ? "" : "s"}, ${totalMarks(ws.doc)} marks.<br><br>You can still edit and print it after submitting.`, "Submit"))) return;
    ws.top.teacherName = name;
    await flush();
    await S.updateBatch(ws.id, { status: "submitted", teacherName: name, submittedAt: S.getMode() === "local" ? Date.now() : new Date() }, COLL);
    toast("Worksheet submitted ✓", "ok");
    go("wlist");
  }

  // ================================================================ print
  // Pages are A5 (half of A4). By default two pages are printed side by side on
  // A4 landscape (page 1 | page 2), with a wider margin in the middle for binding.
  const LAYOUTS = {
    book: { label: "A4 landscape · 2 pages per sheet (book)", land: true },
    copies: { label: "A4 landscape · 2 copies per sheet", land: true },
    a5: { label: "A5 paper · 1 page per sheet", land: false }
  };
  async function printWorksheet(d, id) {
    if (!d) return;
    let layout = localStorage.getItem("ws_layout") || "book";
    if (!LAYOUTS[layout]) layout = "book";
    modal(`<div class="pv-head"><h3>Print Preview</h3>
      <div class="pv-actions">
        <select id="wpLay" title="Paper and layout">${Object.entries(LAYOUTS).map(([k, v]) => `<option value="${k}" ${k === layout ? "selected" : ""}>${v.label}</option>`).join("")}</select>
        <label class="tgl" title="Shows the correct answers, for checking"><input type="checkbox" id="wpKey"> Answer key</label>
        <button class="btn ghost" data-x>Close</button>
        <button class="btn primary" id="wpPrint" disabled>🖨 Print / Save PDF</button>
      </div></div>
      <p class="hint" id="wpHint" style="margin:0 0 .6rem"></p>
      <div class="pv-wrap wpv"><div class="loading">Preparing…</div></div>`, async c => {
      c.classList.add("wide");
      c.querySelector("[data-x]").onclick = () => { c.classList.remove("wide"); closeModal(); };
      const build = await buildWorksheetHTML(d, id);
      await new Promise(res => { const im = new Image(); im.onload = im.onerror = res; im.src = "icons/school-logo.jpg"; });   // logo ready before printing
      try {
        const f = [document.fonts.load('400 12px "SOS Print"'), document.fonts.load('700 12px "SOS Print"')];
        if (/[\u0600-\u06FF]/.test(JSON.stringify(d.questions || {}) + (d.title || ""))) f.push(document.fonts.load('400 12px "SOS Print"', "اردو"), document.fonts.load('700 12px "SOS Print"', "اردو"));
        await Promise.all(f);
      } catch {}
      const wrap = c.querySelector(".wpv"); if (!wrap) return;
      let html = "";
      const draw = async () => {
        layout = $("#wpLay").value; localStorage.setItem("ws_layout", layout);
        $("#wpHint").innerHTML = LAYOUTS[layout].land ? `In the print window choose paper <b>A4</b> and layout <b>Landscape</b>, margins <b>None</b>.` : `In the print window choose paper size <b>A5</b>.`;
        const pages = await paginate(build($("#wpKey").checked));
        html = sheetsHTML(pages, layout);
        wrap.innerHTML = `<div class="ws-zoom">${html}</div>`;
        const z = wrap.querySelector(".ws-zoom"), sheetW = LAYOUTS[layout].land ? 1123 : 560;
        z.style.zoom = Math.min(1, (wrap.clientWidth - 24) / sheetW);
      };
      await draw();
      $("#wpKey").onchange = draw; $("#wpLay").onchange = draw;
      $("#wpPrint").disabled = false;
      $("#wpPrint").onclick = () => {
        const root = $("#printRoot");
        root.className = "wsp";
        root.innerHTML = html;
        document.title = `Worksheet - ${d.cls} - ${d.subject} - ${d.title || ""}`;
        const done = () => { root.className = ""; document.title = "SOS Work Sheet — The Royal School Gojra"; window.removeEventListener("afterprint", done); };
        window.addEventListener("afterprint", done);
        setTimeout(() => window.print(), 80);
      };
    });
  }

  // Fill A5 pages one block at a time (a question heading stays with its first item)
  async function paginate(units) {
    const box = document.createElement("div");
    box.className = "wsdoc a5 ws-measure";
    document.body.appendChild(box);
    try {
      await Promise.all([...new DOMParser().parseFromString(units.map(u => u.h).join(""), "text/html").images].map(im => new Promise(r => { const i = new Image(); i.onload = i.onerror = r; i.src = im.src; })));
    } catch {}
    const pages = []; let cur = [];
    const fits = () => box.scrollHeight <= box.clientHeight + 1;
    for (const u of units) {
      box.insertAdjacentHTML("beforeend", u.h);
      if (fits() || !cur.length) { cur.push(u); continue; }
      // does not fit: start a new page (bring a heading along with its first item)
      box.lastElementChild.remove();
      let carry = [];
      while (cur.length > 1 && cur[cur.length - 1].kn) { carry.unshift(cur.pop()); }
      pages.push(cur);
      cur = [...carry, u];
      box.innerHTML = cur.map(x => x.h).join("");
    }
    if (cur.length) pages.push(cur);
    box.remove();
    return pages.map(p => p.map(u => u.h).join(""));
  }
  function sheetsHTML(pages, layout) {
    const n = pages.length;
    const pg = (h, i, side) => `<div class="ws-pg ${side}"><div class="ws-in wsdoc a5">${h}</div>${n > 1 ? `<div class="ws-pno">Page ${i + 1} of ${n}</div>` : ""}</div>`;
    const out = [];
    if (layout === "a5") pages.forEach((h, i) => out.push(`<div class="ws-sheet single">${pg(h, i, "s")}</div>`));
    else if (layout === "copies") pages.forEach((h, i) => out.push(`<div class="ws-sheet land">${pg(h, i, "l")}${pg(h, i, "r")}</div>`));
    else for (let i = 0; i < n; i += 2) out.push(`<div class="ws-sheet land">${pg(pages[i], i, "l")}${i + 1 < n ? pg(pages[i + 1], i + 1, "r") : `<div class="ws-pg r"></div>`}</div>`);
    return out.join("");
  }

  const isUrdu = t => { for (const ch of String(t || "")) { if (/[\u0600-\u06FF]/.test(ch)) return true; if (/[A-Za-z0-9]/.test(ch)) return false; } return false; };
  async function buildWorksheetHTML(d, id) {
    const s = st.settings, wsSet = s.worksheet || {};
    const qs = qSorted(d);
    const rich = {};
    for (const q of qs) if (q.content) {
      const tmp = document.createElement("div"); tmp.innerHTML = sanitize(q.content);
      await Promise.all([...tmp.querySelectorAll("img[data-img]")].map(async im => { const u = await S.getImage(id, im.getAttribute("data-img"), COLL); if (u) im.src = u; else im.remove(); }));
      // each paragraph / picture is its own block so long passages can go on to the next page
      rich[q.id] = [...tmp.childNodes].map(n => n.nodeType === 1 ? n.outerHTML : String(n.textContent || "").trim() ? `<p>${esc(n.textContent)}</p>` : "").filter(Boolean);
    }
    // pictures of questions and MCQ options
    const pic = {};
    const ids = new Set();
    qs.forEach(q => { (q.pics || []).forEach(x => x && ids.add(x)); (q.items || []).forEach(it => (it.optImgs || []).forEach(x => x && ids.add(x))); });
    await Promise.all([...ids].map(async x => { const u = await S.getImage(id, x, COLL); if (u) pic[x] = u; }));
    const total = totalMarks(d);
    const blanks = t => esc(t).replace(/_{2,}/g, '<span class="w-blank"></span>');
    const lines = n => Array.from({ length: Math.max(0, +n || 0) }, () => `<div class="w-line"></div>`).join("");
    return key => {
      const units = [];
      const add = (h, kn = false) => units.push({ h, kn });
      add(`<div class="w-head">
            <div class="w-hr w-hr1"><span class="w-brand"><img class="w-logo" src="icons/school-logo.jpg" alt="${esc(s.schoolName || "")}"></span><span><b>Total Marks</b> <span class="w-tm"></span> /${total}</span></div>
            <div class="w-hr"><span class="w-cls"><b>CLASS</b> ${esc(d.cls)}</span><span class="w-subj"><b>SUBJECT</b> ${esc(d.subject)}${d.title ? " · " + esc(d.title) : ""}</span></div>
            <div class="w-hr"><span class="w-name"><b>Name</b> <span class="w-dots"></span></span>${wsSet.showRoll ? `<span><b>Roll No.</b> <span class="w-dots s"></span></span>` : ""}${wsSet.showDate ? `<span><b>Date</b> <span class="w-dots s"></span></span>` : ""}</div>
            ${key ? `<div class="w-keyhead">ANSWER KEY</div>` : ""}
          </div>`);
      if (!qs.length) add(`<p class="muted">No questions yet.</p>`);
      qs.forEach((q, qi) => {
        const m = qMarks(q), items = filledItems(q);
        add(`<div class="w-qh"><b>Q#${qi + 1}. ${esc(q.title || "")}</b>${m && q.type !== "short" ? `<span class="w-m">/${m}</span>` : ""}</div>`, true);
        (q.pics || []).filter(x => pic[x]).forEach(x => add(`<div class="w-qpic"><img src="${pic[x]}" alt=""></div>`, true));
        if (q.type === "mcq") items.forEach((it, i) => {
          const opts = (it.opts || []).map((o, oi) => ({ o: String(o ?? "").trim(), oi, im: pic[(it.optImgs || [])[oi]] || "" })).filter(x => x.o || x.im);
          const longest = Math.max(0, ...opts.map(x => x.o.length));
          // options spread out evenly so a tick on one is never confused with the next
          const cols = opts.some(x => x.im) ? Math.min(4, opts.length || 1) : longest <= 14 ? Math.min(4, opts.length || 1) : longest <= 32 ? 2 : 1;
          const rtl = isUrdu(it.q) || opts.some(x => isUrdu(x.o));
          add(`<div class="w-it"><div class="w-q"><b>${i + 1}. ${esc(it.q)}</b></div><div class="w-opts c${cols}"${rtl ? ' dir="rtl"' : ""}>${opts.map(x => `<span class="w-op${key && String(it.ans) === String(x.oi) ? " w-key" : ""}${x.im ? " has-img" : ""}"><b>${L[x.oi]})</b>${x.im ? ` <img class="w-oimg" src="${x.im}" alt="">` : ""} ${esc(x.o)}</span>`).join("")}</div></div>`);
        });
        if (q.type === "blanks") items.forEach((it, i) => {
          let t = blanks(it.q || ""); if (!/w-blank/.test(t)) t += ' <span class="w-blank"></span>';
          if (key && it.ans) t = t.replace('<span class="w-blank"></span>', `<span class="w-blank w-key-b">${esc(it.ans)}</span>`);
          add(`<div class="w-it"><span class="w-n">${i + 1}.</span> ${t}</div>`);
        });
        if (q.type === "tf") items.forEach((it, i) => add(`<div class="w-it w-tf"><span><span class="w-n">${i + 1}.</span> ${esc(it.q)}</span><span class="w-tfbox">${key && it.ans ? `<b class="w-key">${it.ans}</b>` : "T / F"}</span></div>`));
        if (q.type === "match") {
          // Column B is shown jumbled (stable order based on the text) unless printing the key
          const order = matchOrder(items);
          const pos = i => String.fromCharCode(97 + order.findIndex(o => o.i === i));
          let inner = `<table class="w-match"><thead><tr><th></th><th>Column A</th><th></th><th>Column B</th>${key ? "<th>Answer</th>" : ""}</tr></thead><tbody>${items.map((it, i) =>
            `<tr><td>${i + 1}.</td><td>${esc(it.a)}</td><td>${String.fromCharCode(97 + i)})</td><td>${esc(order[i]?.t || "")}</td>${key ? `<td class="w-key">${i + 1} → ${pos(i)}</td>` : ""}</tr>`).join("")}</tbody></table>`;
          if (!key) inner += `<div class="w-it"><b>Answers:</b> ${items.map((_, i) => `${i + 1} → ____`).join("&nbsp;&nbsp; ")}</div>`;
          add(`<div class="w-keep">${inner}</div>`);
        }
        if (q.type === "short") items.forEach((it, i) => add(`<div class="w-it w-short"><div class="w-qrow"><b>${i + 1}. ${esc(it.q)}</b>${+it.marks ? `<span class="w-m">/${it.marks}</span>` : ""}</div>${lines(it.lines)}</div>`));
        if (q.type === "picture" || q.type === "text") (rich[q.id] || []).forEach(h => add(`<div class="m-rich w-rich">${h}</div>`));
        if (q.type === "picture" && +q.lines) add(`<div class="w-it">${lines(q.lines)}</div>`);
        if (units.length && units[units.length - 1].kn) units[units.length - 1].kn = false;   // empty question
        units[units.length - 1].h = units[units.length - 1].h.replace(/^<div class="/, '<div class="w-end ');
      });
      return units;
    };
  }

  async function wordExport(d, id) {
    if (!d) return;
    toast("Preparing Word file…");
    try {
      const { buildWorksheetDocx } = await import("./docx.js?v=1.27.2");
      const blob = await buildWorksheetDocx(d, st.settings, imgId => S.getImage(id, imgId, COLL), { qSorted, qMarks, totalMarks, matchOrder, filledItems, L });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `Worksheet - ${d.cls} - ${d.subject} - ${(d.title || "").replace(/[\\/:*?"<>|#]/g, " ")}.docx`;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      toast("Word file downloaded ✓", "ok");
    } catch (e) { console.error(e); toast("Couldn't create the Word file: " + e.message, "err"); }
  }

  return { renderNew, renderList, openWorksheet, cleanup, flush, hasUnsaved };
}
