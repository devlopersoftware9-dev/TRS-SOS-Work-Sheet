// Breakdown: for each class, subject and month the teacher fills the heads
// set by the Super Admin (Settings > Breakdown; default Book and Project), then submits.
import * as S from "./store.js?v=1.27.2";
import { printedOn } from "./print.js?v=1.27.2";
import { buildXlsx, downloadBlob } from "./xlsx.js?v=1.27.2";

const COLL = "breakdowns";
const BUILTIN = ["book", "project"];
// Book and Project are stored at the top level; heads added later in fields.<key>
export const bdVal = (d, k) => String((BUILTIN.includes(k) ? d?.[k] : d?.fields?.[k]) || "");
const bdPath = k => BUILTIN.includes(k) ? k : `fields.${k}`;

export function initBreakdowns(ctx) {
  const { $, $$, esc, toast, modal, closeModal, confirmBox, go, st, isAdmin, isStaff, isSuper, canDelete, canAssign, assignFlow, changeDetails, statusBadge, visible } = ctx;
  const bd = { id: null, doc: null, unsub: null, unsubList: null, dirty: {}, timer: null, saving: false };
  const cfg = () => st.settings.breakdown || {};
  const secs = () => (cfg().sections || []).filter(x => x.show !== false);
  const sigList = k => (cfg()[k] || []).filter(x => x.show !== false).map(x => x.label);
  const canEdit = d => !!d && (isAdmin() || (d.createdBy === st.user.uid && st.user.role !== "coordinator"));

  function cleanup() {
    [bd.unsub, bd.unsubList].forEach(f => f && f());
    bd.unsub = bd.unsubList = null; bd.id = null; bd.doc = null;
  }
  const hasUnsaved = () => Object.keys(bd.dirty).length > 0 || bd.saving;
  async function flush() {
    clearTimeout(bd.timer); bd.timer = null;
    if (!bd.id || !Object.keys(bd.dirty).length) return;
    const id = bd.id, ready = bd.ready, ch = bd.dirty;
    bd.dirty = {}; bd.saving = true; setSaveState("Saving…");
    try {
      if (ready && !(await ready)) { if (bd.id === id) bd.dirty = { ...ch, ...bd.dirty }; return; }   // wait until it exists
      await S.updateBatch(id, ch, COLL);
      S.draftClear(COLL, id, Object.keys(ch).filter(k => !(bd.id === id && k in bd.dirty)));
      if (bd.id === id) setSaveState("Saved ✓");
    } catch (e) {
      if (bd.id === id) { bd.dirty = { ...ch, ...bd.dirty }; setSaveState("Not saved"); }
      toast("Could not save: " + e.message, "err");
    } finally { bd.saving = false; }
  }
  const setSaveState = t => { const el = $("#bdSave"); if (el) el.textContent = t; };
  // typing is kept on this device at once; sent to the database on leaving or at most once a minute
  const schedule = () => {
    setSaveState("Saved on this device");
    clearTimeout(bd.dtimer); bd.dtimer = setTimeout(() => S.draftSave(COLL, bd.id, bd.dirty), 800);
    if (!bd.timer) bd.timer = setTimeout(flush, 60000);
  };

  // ================================================================ the form
  // sel: { session, cls, subject, month } to open an existing breakdown
  function renderNew(sel) {
    const s = st.settings; if (!s) return;
    cleanup();
    const sessions = visible(s.sessions);
    const v = sel || { session: sessions.length === 1 ? sessions[0] : "" };
    const opt = (list, val, ph) => `<option value="" ${val ? "" : "selected"} disabled>${ph}</option>` + list.map(x => `<option ${x === val ? "selected" : ""}>${esc(x)}</option>`).join("");
    const withVal = (list, val) => val && !list.includes(val) ? [...list, val] : list;
    $("#view").innerHTML = `
    <section class="container">
      <div class="page-head"><h1>Breakdown</h1>
        <p class="muted">Choose the class, subject and month. Then fill in ${esc(secs().map(x => x.label).join(", ").replace(/, ([^,]*)$/, " and $1"))}, and submit.</p></div>
      <form class="card stack" id="bdSel">
        <div class="bd-sel">
          ${sessions.length > 1 || (v.session && !sessions.includes(v.session)) ? `<label>Session<select name="session" required>${opt(withVal(sessions, v.session), v.session, "Select session")}</select></label>` : `<input type="hidden" name="session" value="${esc(v.session || sessions[0] || "")}">`}
          <label><span>1. Class <span class="req">*</span></span><select name="cls" required>${opt(withVal(visible(s.classes), v.cls), v.cls, "Select class")}</select></label>
          <label><span>2. Subject <span class="req">*</span></span><select name="subject" required>${opt(withVal(visible(s.subjects), v.subject), v.subject, "Select subject")}</select></label>
          <label><span>3. Month <span class="req">*</span></span><select name="month" required>${opt(withVal(visible(s.months), v.month), v.month, "Select month")}</select></label>
        </div>
      </form>
      <div id="bdBody">${sel ? `<div class="loading">Loading…</div>` : `<div class="card soft muted bd-wait">Select the class, subject and month to start.</div>`}</div>
    </section>`;
    const form = $("#bdSel");
    form.onchange = () => { flush(); tryOpen(); };
    tryOpen();
  }

  // Opens at once: the form is shown straight away (from this device's copy
  // when there is one) while the breakdown is checked/created in the background.
  async function tryOpen() {
    const v = Object.fromEntries(new FormData($("#bdSel")));
    if (!v.session || !v.cls || !v.subject || !v.month) return;
    const id = S.batchId(v);
    if (id === bd.id) return;
    flush();   // save the previous one in the background
    if (bd.unsub) { bd.unsub(); bd.unsub = null; }
    bd.id = id; bd.dirty = {};
    const meta = { session: v.session, month: v.month, cls: v.cls, subject: v.subject };
    // a blank breakdown to type into until the real one arrives
    bd.doc = { ...meta, status: "draft", createdBy: st.user.uid, ownerEmail: st.user.email, teacherName: st.user.role === "teacher" ? st.user.name || "" : "", _temp: true };
    let real = false, ready;
    bd.ready = new Promise(r => ready = r);
    const taken = () => {
      if (bd.id !== id) return;
      bd.id = null; bd.dirty = {}; if (bd.unsub) { bd.unsub(); bd.unsub = null; }
      $("#bdBody").innerHTML = `<div class="card notice">A breakdown for <b>${esc(v.cls)} · ${esc(v.subject)} · ${esc(v.month)}</b> has already been made by another teacher. Please check your selection, or contact the Admin.</div>`;
    };
    bd.unsub = S.watchBatch(id, (d, _p, err) => {
      if (bd.id !== id) return;
      if (err) { if (err.code === "permission-denied") taken(); return; }
      if (!d) return;   // not made yet: keep the blank form
      bd.doc = d;
      if (!real) {
        real = true;
        if (!Object.keys(bd.dirty).length) return drawForm();   // nothing typed yet: show the saved version
      }
      // update the boxes that are not being typed in
      [...secs().map(x => x.key), "teacherName"].forEach(k => {
        const el = $(`[data-bk="${k}"]`), path = k === "teacherName" ? k : bdPath(k), val = k === "teacherName" ? (d.teacherName || "") : bdVal(d, k);
        if (el && document.activeElement !== el && !(path in bd.dirty) && el.value !== val) { el.value = val; grow(el); }
      });
      const sb = $("#bdStatus"); if (sb) sb.innerHTML = statusBadge(d.status);
    }, COLL);
    if (!real) drawForm();
    S.ensureBatch(id, meta, COLL).then(r => {
      if (r === "taken") { ready(false); return taken(); }
      ready(true);
      if (bd.id === id && Object.keys(bd.dirty).length) flush();
    }).catch(err => {
      ready(false);
      if (bd.id === id) $("#bdBody").innerHTML = `<div class="card">Could not open: ${esc(err.message || err)}</div>`;
    });
  }

  const grow = el => { if (el.tagName !== "TEXTAREA") return; el.style.height = "auto"; el.style.height = Math.max(el.scrollHeight + 2, 160) + "px"; };

  function drawForm() {
    const d = bd.doc, ed = canEdit(d);
    const teacher = d.teacherName || (st.user.role === "teacher" && d.createdBy === st.user.uid ? st.user.name : "") || "";
    $("#bdBody").innerHTML = `
      <div class="card stack bd-form">
        <div class="row between wrap gap">
          <div><h3 class="bd-title">${esc(d.cls)} · ${esc(d.subject)} · ${esc(d.month)} <span class="muted sm">${esc(d.session)}</span></h3>
            <div class="bd-meta"><span id="bdStatus">${statusBadge(d.status)}</span><span class="muted sm" id="bdSave"></span></div></div>
          <div class="row gap">${isSuper() && !d._temp ? `<button class="btn ghost" id="chgDetails" type="button">✎ Change details</button>` : ""}<button class="btn ghost" id="bdPrint" type="button">🖨 Print</button></div>
        </div>
        ${!ed ? `<div class="notice">You can view and print this breakdown.</div>` : ""}
        ${secs().map((x, i) => `<div class="bd-part">
          <div class="bd-head"><span class="bd-ic">${i + 1}</span><div><b>${esc(x.label)}</b>${x.hint ? `<div class="muted sm">${esc(x.hint)}</div>` : ""}</div></div>
          <textarea data-bk="${esc(x.key)}" placeholder="Write the ${esc(x.label.toLowerCase())} here…" ${ed ? "" : "readonly"}>${esc(bdVal(d, x.key))}</textarea>
        </div>`).join("")}
        <label>Teacher Name<input data-bk="teacherName" value="${esc(teacher)}" ${ed && (isAdmin() || !st.user.name) ? "" : "readonly"} placeholder="Teacher's full name"></label>
        <p class="hint">Tip: tap a box and use 🎤 Voice to speak instead of typing. Everything saves automatically.</p>
        ${ed ? `<div class="row gap wrap bd-actions"><button class="btn primary lg" id="bdSubmit" type="button">Submit Breakdown ✓</button></div>` : ""}
        ${d.submittedAt ? `<p class="muted sm">Last submitted by <b>${esc(d.teacherName || "—")}</b> on ${esc(new Date(S.tsToMs(d.submittedAt)).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }))}</p>` : ""}
      </div>`;
    if (ed && !d.teacherName && teacher) bd.dirty.teacherName = teacher, schedule();
    $$("[data-bk]").forEach(el => {
      grow(el);
      el.addEventListener("input", () => { if (!ed) return; const k = el.dataset.bk; bd.dirty[k === "teacherName" ? k : bdPath(k)] = el.value; grow(el); schedule(); });
    });
    if ($("#chgDetails")) $("#chgDetails").onclick = () => changeDetails(COLL, bd.id, bd.doc);
    $("#bdPrint").onclick = async () => { await flush(); printBreakdown(bd.doc); };
    const sb = $("#bdSubmit");
    if (sb) sb.onclick = async () => {
      const cur = bd.doc;
      const name = ($('[data-bk="teacherName"]')?.value || "").trim();
      if (!secs().some(x => ($(`[data-bk="${x.key}"]`)?.value || "").trim())) return toast(`Please fill in ${secs()[0]?.label || "the form"} first`, "err");
      if (!name) { toast("Please write the teacher's name", "err"); return $('[data-bk="teacherName"]').focus(); }
      if (!(await confirmBox("Submit breakdown?", `<b>${esc(cur.cls)} · ${esc(cur.subject)} · ${esc(cur.month)}</b><br>Teacher: <b>${esc(name)}</b><br><br>You can still edit and print it after submitting.`, "Submit"))) return;
      bd.dirty.status = "submitted"; bd.dirty.teacherName = name; bd.dirty.submittedAt = S.getMode() === "local" ? Date.now() : new Date();
      await flush();
      toast("Breakdown submitted ✓", "ok");
      go("blist");
    };
  }

  // ================================================================ saved list
  function renderList() {
    const s = st.settings; if (!s) return;
    cleanup();
    const opt = (list, val, ph) => `<option value="">${ph}</option>` + list.map(v => `<option ${v === val ? "selected" : ""}>${esc(v)}</option>`).join("");
    const f = (st.bdFilter = st.bdFilter || {});
    const names = s.sessions.map(x => x.name);
    if (!f.session || !names.includes(f.session)) f.session = visible(s.sessions)[0] || names[0];
    $("#view").innerHTML = `
    <section class="container">
      <div class="page-head row">
        <div><h1>Saved Breakdowns</h1><p class="muted">${isStaff() ? "All teachers' breakdowns. Open or print them." : "Your breakdowns. Open, edit or print them."}</p></div>
        <button class="btn primary" data-newbd>＋ New Breakdown</button>
      </div>
      <div class="card filters">
        <select data-bf="session">${s.sessions.map(x => `<option ${x.name === f.session ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        <select data-bf="cls">${opt(s.classes.map(x => x.name), f.cls, "All classes")}</select>
        <select data-bf="subject">${opt(s.subjects.map(x => x.name), f.subject, "All subjects")}</select>
        <select data-bf="month">${opt(s.months.map(x => x.name), f.month, "All months")}</select>
        ${isStaff() ? `<input data-bf="q" type="search" placeholder="Search teacher…" value="${esc(f.q || "")}">` : ""}
      </div>
      <div class="stats" id="bdStats"></div>
      <div id="bdList"><div class="loading">Loading…</div></div>
    </section>`;
    $("[data-newbd]").onclick = () => go("bnew");
    let all = [];
    const ord = a => (a || []).map(x => x.name);
    const mo = ord(s.months), co = ord(s.classes), so = ord(s.subjects);
    const draw = () => {
      const q = (f.q || "").toLowerCase();
      const rows = all.filter(b => (!f.month || b.month === f.month) && (!f.cls || b.cls === f.cls) && (!f.subject || b.subject === f.subject) && (!q || (b.teacherName || "").toLowerCase().includes(q)))
        .sort((a, b) => (co.indexOf(a.cls) - co.indexOf(b.cls)) || (so.indexOf(a.subject) - so.indexOf(b.subject)) || (mo.indexOf(a.month) - mo.indexOf(b.month)));
      const cnt = k => all.filter(b => (b.status || "draft") === k).length;
      $("#bdStats").innerHTML = `<div class="stat"><b>${all.length}</b><span>Total</span></div><div class="stat"><b>${cnt("draft")}</b><span>Draft</span></div><div class="stat"><b>${cnt("submitted")}</b><span>Submitted</span></div>`;
      if (!rows.length) { $("#bdList").innerHTML = `<div class="empty card">No breakdowns found. Try changing the filters, or create a new breakdown.</div>`; return; }
      const short = t => { t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > 90 ? t.slice(0, 90) + "…" : t; };
      $("#bdList").innerHTML = `<div class="blist">` + rows.map(b => `
        <div class="bitem card" data-id="${esc(b.id)}">
          <div class="bi-main" data-open>
            <div class="bi-title">${esc(b.cls)} · ${esc(b.subject)}</div>
            <div class="bi-sub">${esc(b.month)} · ${esc(b.session)}${b.teacherName ? " · " + esc(b.teacherName) : ""}</div>
            <div class="bi-meta">${statusBadge(b.status)}</div>
            ${secs().slice(0, 3).filter(x => bdVal(b, x.key).trim()).map(x => `<div class="bd-snip"><b>${esc(x.label)}:</b> ${esc(short(bdVal(b, x.key)))}</div>`).join("")}
          </div>
          <div class="bi-actions">
            <button class="btn sm primary" data-open>Open</button>
            <button class="btn sm ghost" data-print>Print</button>
            <button class="btn sm ghost" data-pdf title="Save as a PDF file">⬇ PDF</button>
            <button class="btn sm ghost" data-year title="All months of this class and subject">📅 Year Report</button>
            ${canAssign() ? `<button class="btn sm ghost" data-assign title="Give to another user">⇄ Assign</button>` : ""}
            ${canDelete() ? `<button class="btn sm ghost danger-t" data-del>Delete</button>` : ""}
          </div></div>`).join("") + `</div>`;
    };
    const sub = () => {
      if (bd.unsubList) bd.unsubList();
      bd.unsubList = S.watchBatches(f.session, (list, err) => {
        if (err) { $("#bdList").innerHTML = `<div class="card">Load error: ${esc(err.message)}</div>`; return; }
        all = list; draw();
      }, isStaff() ? null : st.user.uid, COLL);
    };
    sub();
    $$("[data-bf]").forEach(el => el.addEventListener(el.tagName === "INPUT" ? "input" : "change", () => {
      f[el.dataset.bf] = el.value;
      if (el.dataset.bf === "session") sub(); else draw();
    }));
    $("#bdList").onclick = async e => {
      const item = e.target.closest(".bitem"); if (!item) return;
      const id = item.dataset.id, b = all.find(x => x.id === id); if (!b) return;
      if (e.target.closest("[data-print]")) return printBreakdown(b);
      if (e.target.closest("[data-pdf]")) { st.pdfNext = true; return printBreakdown(b); }
      if (e.target.closest("[data-year]")) {
        st.bdReport = { session: b.session, cls: b.cls, subject: b.subject, owner: b.ownerEmail || "" };
        return go("breport");
      }
      if (e.target.closest("[data-assign]")) return assignFlow(COLL, id, b);
      if (e.target.closest("[data-del]")) {
        if (!canDelete()) return;
        if (await confirmBox("Delete breakdown?", `<b>${esc(b.cls)} · ${esc(b.subject)} · ${esc(b.month)}</b> will be deleted.`, "Delete", true)) {
          try { await S.deleteBatch(id, COLL); toast("Deleted", "ok"); } catch (err) { toast(err.message, "err"); }
        }
        return;
      }
      if (e.target.closest("[data-open]")) { st.bdOpen = { session: b.session, cls: b.cls, subject: b.subject, month: b.month }; go("bnew"); }
    };
  }

  // ================================================================ print
  const para = t => esc(String(t || "").trim()).replace(/\n/g, "<br>") || `<span class="b-empty">—</span>`;
  const school = () => esc(st.settings.schoolName || "The Royal School Gojra");
  const sigs = list => list.length ? `<div class="b-sigs" style="grid-template-columns:repeat(${list.length},1fr)">${list.map(x => `<div class="b-sig"><div class="line"></div>${esc(x)}</div>`).join("")}</div>` : "";
  const frame = inner => `<div class="bdoc"><table class="b-pg"><thead><tr><td><div class="b-sp"></div></td></tr></thead><tfoot><tr><td><div class="b-sp"></div></td></tr></tfoot><tbody><tr><td>${inner}</td></tr></tbody></table></div>`;
  const header = (title, rows) => `
    <div class="b-top">
      <div class="b-school">${school()}</div>
      <div class="b-title">${title}</div>
    </div>
    <table class="b-info"><tr>${rows.map(([k, v]) => `<td><span>${k}</span><b>${esc(v || "")}</b></td>`).join("")}</tr></table>`;

  function breakdownHTML(d) {
    return frame(`
      ${header(esc(cfg().monthTitle || "Monthly Breakdown"), [["Session", d.session], ["Class", d.cls], ["Subject", d.subject], ["Month", d.month]])}
      ${secs().map(x => `<section class="b-box"><div class="b-bh"><span class="b-tag">${esc(x.label)}</span></div><div class="b-txt" style="min-height:${secs().length > 2 ? 30 : 45}mm">${para(bdVal(d, x.key))}</div></section>`).join("")}
      ${d.teacherName ? `<p class="b-by">Prepared by: <b>${esc(d.teacherName)}</b></p>` : ""}
      ${sigs(sigList("monthSignatures"))}
      <div class="b-stamp">Printed on ${esc(printedOn())}</div>`);
  }
  // Year report: every month of the session, filled or not
  const STATUS = { submitted: ["Submitted", "ok"], locked: ["Submitted", "ok"], draft: ["Draft", "dr"], none: ["Not filled", "no"] };
  function yearRows(months, list) {
    const by = new Map(list.map(x => [x.month, x]));
    const extra = list.filter(x => !months.includes(x.month)).map(x => x.month);
    return [...months, ...extra].map(m => ({ month: m, d: by.get(m) || null }));
  }
  const filled = d => !!d && secs().some(x => bdVal(d, x.key).trim());
  function yearSummary(rows) {
    const n = rows.length, f = rows.filter(r => filled(r.d)).length;
    const sub = rows.filter(r => r.d && ["submitted", "locked"].includes(r.d.status)).length;
    return { n, f, sub, draft: rows.filter(r => r.d && !["submitted", "locked"].includes(r.d.status)).length, none: n - rows.filter(r => r.d).length };
  }
  function yearHTML(info, rows) {
    // a head nobody filled all year is left out; the others size to their text (like Excel)
    const used = secs().filter(x => rows.some(r => r.d && bdVal(r.d, x.key).trim()));
    const cols = used.length ? used : secs();
    const cell = t => esc(String(t || "").trim()).replace(/\n/g, "<br>");
    return `<div class="bdoc land">${`<table class="b-pg"><thead><tr><td><div class="b-sp sm"></div></td></tr></thead><tfoot><tr><td><div class="b-sp sm"></div></td></tr></tfoot><tbody><tr><td>
      ${header(esc(cfg().yearTitle || "Yearly Breakdown"), [["Session", info.session], ["Class", info.cls], ["Subject", info.subject], ["Teacher", info.teacher]])}
      <table class="y-tbl">
        <thead><tr><th class="y-n">#</th><th class="y-m">Month</th>${cols.map(x => `<th>${esc(x.label)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((r, i) => `<tr class="${r.d && filled(r.d) ? "" : "y-empty"}"><td class="y-n">${i + 1}</td><td class="y-m">${esc(r.month)}</td>${
          r.d && filled(r.d) ? cols.map(x => `<td>${cell(bdVal(r.d, x.key))}</td>`).join("")
            : `<td colspan="${cols.length}" class="y-nf">Not filled yet</td>`}</tr>`).join("")}</tbody>
      </table>
      ${sigs(sigList("yearSignatures"))}
      <div class="b-stamp">Printed on ${esc(printedOn())}</div>
    </td></tr></tbody></table>`}</div>`;
  }

  // ================================================================ year report page
  function renderReport() {
    const s = st.settings; if (!s) return;
    cleanup();
    const pre = st.bdReport || {}; st.bdReport = null;
    const r = (st.bdRep = { ...(st.bdRep || {}), ...pre });
    const names = s.sessions.map(x => x.name);
    if (!r.session || !names.includes(r.session)) r.session = visible(s.sessions)[0] || names[0];
    const opt = (list, val, ph) => `<option value="" ${val ? "" : "selected"} disabled>${ph}</option>` + list.map(v => `<option ${v === val ? "selected" : ""}>${esc(v)}</option>`).join("");
    const withVal = (list, val) => val && !list.includes(val) ? [...list, val] : list;
    $("#view").innerHTML = `
    <section class="container">
      <div class="page-head row">
        <div><h1>Year Report</h1><p class="muted">All months of one class and subject together: every month in one place.</p></div>
        <div class="row gap"><button class="btn ghost" id="yrXl" disabled>⬇ Excel</button><button class="btn primary" id="yrPrint" disabled>🖨 Print</button></div>
      </div>
      <form class="card bd-sel" id="yrSel">
        <label>Session<select name="session">${s.sessions.map(x => `<option ${x.name === r.session ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
        <label><span>Class <span class="req">*</span></span><select name="cls">${opt(withVal(visible(s.classes), r.cls), r.cls, "Select class")}</select></label>
        <label><span>Subject <span class="req">*</span></span><select name="subject">${opt(withVal(visible(s.subjects), r.subject), r.subject, "Select subject")}</select></label>
        <label id="yrTeacherWrap" hidden>Teacher<select name="owner"></select></label>
      </form>
      <div id="yrBody"><div class="card soft muted bd-wait">Select the class and subject to see the year report.</div></div>
    </section>`;
    let all = [], rows = [], info = null;
    const months = () => visible(s.months);
    const draw = () => {
      const body = $("#yrBody");
      $("#yrPrint").disabled = $("#yrXl").disabled = true;
      if (!r.cls || !r.subject) { body.innerHTML = `<div class="card soft muted bd-wait">Select the class and subject to see the year report.</div>`; return; }
      let list = all.filter(x => x.cls === r.cls && x.subject === r.subject);
      // more than one teacher for this class and subject: choose whose
      const owners = [...new Map(list.map(x => [x.ownerEmail || "", x.teacherName || S.toUsername(x.ownerEmail || "") || "—"])).entries()];
      const tw = $("#yrTeacherWrap"), ts = tw.querySelector("select");
      tw.hidden = owners.length < 2;
      if (owners.length && !owners.some(([e]) => e === r.owner)) r.owner = owners[0][0];
      ts.innerHTML = owners.map(([e, n]) => `<option value="${esc(e)}" ${e === r.owner ? "selected" : ""}>${esc(n)}</option>`).join("");
      if (owners.length > 1) list = list.filter(x => (x.ownerEmail || "") === r.owner);
      rows = yearRows(months(), list);
      info = { session: r.session, cls: r.cls, subject: r.subject, teacher: list.find(x => x.teacherName)?.teacherName || "" };
      const sm = yearSummary(rows), pct = sm.n ? Math.round(sm.f / sm.n * 100) : 0;
      if (!list.length) { body.innerHTML = `<div class="card empty">No breakdown has been made yet for <b>${esc(r.cls)} · ${esc(r.subject)}</b> in ${esc(r.session)}.</div>`; return; }
      $("#yrPrint").disabled = $("#yrXl").disabled = false;
      body.innerHTML = `
        <div class="card yr-head">
          <div><h3>${esc(r.cls)} · ${esc(r.subject)} <span class="muted sm">${esc(r.session)}</span></h3>${info.teacher ? `<div class="muted">Teacher: <b>${esc(info.teacher)}</b></div>` : ""}</div>
          <div class="yr-prog"><div class="y-bar"><div style="width:${pct}%"></div></div><span><b>${sm.f}</b> of ${sm.n} months filled</span></div>
          <div class="yr-keys"><span class="y-k ok">Submitted ${sm.sub}</span><span class="y-k dr">Draft ${sm.draft}</span><span class="y-k no">Not filled ${sm.none}</span></div>
        </div>
        <div class="yr-grid">${rows.map((x, i) => {
          const k = x.d ? (STATUS[x.d.status] || STATUS.draft) : STATUS.none;
          return `<div class="yr-card ${x.d ? "" : "yr-empty"}">
            <div class="yr-mh"><span class="yr-no">${i + 1}</span><b>${esc(x.month)}</b><span class="y-k ${k[1]}">${k[0]}</span></div>
            ${x.d ? `${secs().map(sc => `<div class="yr-sec"><div class="yr-lbl">${esc(sc.label)}</div><div class="yr-txt">${para(bdVal(x.d, sc.key))}</div></div>`).join("")}
            <button class="btn sm ghost" data-om="${esc(x.month)}">Open</button>`
            : `<div class="muted yr-none">Not filled yet</div>`}
          </div>`;
        }).join("")}</div>`;
    };
    const sub = () => {
      if (bd.unsubList) bd.unsubList();
      $("#yrBody").innerHTML = `<div class="loading">Loading…</div>`;
      bd.unsubList = S.watchBatches(r.session, (list, err) => {
        if (err) { $("#yrBody").innerHTML = `<div class="card">Load error: ${esc(err.message)}</div>`; return; }
        all = list; draw();
      }, isStaff() ? null : st.user.uid, COLL);
    };
    $("#yrSel").onchange = e => {
      const el = e.target; r[el.name] = el.value;
      if (el.name === "session") sub(); else { if (el.name !== "owner") r.owner = ""; draw(); }
    };
    $("#yrBody").onclick = e => {
      const b = e.target.closest("[data-om]"); if (!b) return;
      st.bdOpen = { session: r.session, cls: r.cls, subject: r.subject, month: b.dataset.om }; go("bnew");
    };
    $("#yrPrint").onclick = () => preview(yearHTML(info, rows), `Year Breakdown - ${r.cls} - ${r.subject} ${r.session}`, true);
    $("#yrXl").onclick = () => {
      const data = [["Session", "Class", "Subject", "Teacher", "Month", ...secs().map(x => x.label), "Status"]];
      rows.forEach(x => data.push([info.session, info.cls, info.subject, info.teacher, x.month, ...secs().map(sc => x.d ? bdVal(x.d, sc.key) : ""), x.d ? (STATUS[x.d.status] || STATUS.draft)[0] : "Not filled"]));
      downloadBlob(buildXlsx([{ name: "Year Breakdown", rows: data, widths: [11, 12, 16, 22, 12, ...secs().map(() => 50), 12] }]), `Year Breakdown ${r.cls} ${r.subject} ${r.session}.xlsx`);
    };
    sub();
  }

  function preview(html, title, land = false) {
    modal(`<div class="pv-head"><h3>Print Preview <span class="muted">· A4${land ? " landscape" : ""}</span></h3>
      <div class="pv-actions"><button class="btn ghost" data-x>Close</button><button class="btn primary" id="bpPrint">🖨 Print / Save PDF</button></div></div>
      <div class="pv-wrap"><div class="bdoc-screen ${land ? "land" : ""}">${html}</div></div>`, async c => {
      c.classList.add("wide");
      c.querySelector("[data-x]").onclick = () => { c.classList.remove("wide"); closeModal(); };
      try { await Promise.all([document.fonts.load('400 12px "SOS Print"'), document.fonts.load('700 12px "SOS Print"')]); } catch {}
      $("#bpPrint").onclick = () => {
        const root = $("#printRoot");
        root.className = "bdp" + (land ? " land" : ""); root.innerHTML = html;
        document.title = title;
        const done = () => { root.className = ""; root.innerHTML = ""; document.title = "SOS Work Sheet — The Royal School Gojra"; window.removeEventListener("afterprint", done); };
        window.addEventListener("afterprint", done);
        setTimeout(() => window.print(), 80);
      };
    });
  }
  const printBreakdown = d => preview(breakdownHTML(d), `Breakdown - ${d.cls} - ${d.subject} - ${d.month} ${d.session}`);

  return { renderNew, renderList, renderReport, cleanup, flush, hasUnsaved };
}
