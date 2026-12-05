// Breakdown: for each class, subject and month the teacher writes the Book
// part (what is covered from the book) and the Project, then submits.
import * as S from "./store.js?v=1.18.0";
import { printedOn } from "./print.js?v=1.18.0";

const COLL = "breakdowns";

export function initBreakdowns(ctx) {
  const { $, $$, esc, toast, modal, closeModal, confirmBox, go, st, isAdmin, isStaff, canDelete, canAssign, assignFlow, statusBadge, visible } = ctx;
  const bd = { id: null, doc: null, unsub: null, unsubList: null, dirty: {}, timer: null, saving: false };
  const canEdit = d => !!d && (isAdmin() || (d.createdBy === st.user.uid && st.user.role !== "coordinator"));

  function cleanup() {
    [bd.unsub, bd.unsubList].forEach(f => f && f());
    bd.unsub = bd.unsubList = null; bd.id = null; bd.doc = null;
  }
  const hasUnsaved = () => Object.keys(bd.dirty).length > 0 || bd.saving;
  async function flush() {
    clearTimeout(bd.timer);
    if (!bd.id || !Object.keys(bd.dirty).length) return;
    const ch = bd.dirty; bd.dirty = {}; bd.saving = true; setSaveState("Saving…");
    try { await S.updateBatch(bd.id, ch, COLL); setSaveState("Saved ✓"); }
    catch (e) { bd.dirty = { ...ch, ...bd.dirty }; setSaveState("Not saved"); toast("Could not save: " + e.message, "err"); }
    bd.saving = false;
  }
  const setSaveState = t => { const el = $("#bdSave"); if (el) el.textContent = t; };
  const schedule = () => { setSaveState("Typing…"); clearTimeout(bd.timer); bd.timer = setTimeout(flush, 900); };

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
        <p class="muted">Choose the class, subject and month. Then write what will be covered from the book and the project, and submit.</p></div>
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

  async function tryOpen() {
    const v = Object.fromEntries(new FormData($("#bdSel")));
    if (!v.session || !v.cls || !v.subject || !v.month) return;
    const id = S.batchId(v);
    if (id === bd.id) return;
    await flush();
    if (bd.unsub) { bd.unsub(); bd.unsub = null; }
    bd.id = id; bd.doc = null;
    $("#bdBody").innerHTML = `<div class="loading">Opening…</div>`;
    try {
      const r = await S.ensureBatch(id, { session: v.session, month: v.month, cls: v.cls, subject: v.subject }, COLL);
      if (bd.id !== id) return;
      if (r === "taken") {
        bd.id = null;
        $("#bdBody").innerHTML = `<div class="card notice">A breakdown for <b>${esc(v.cls)} · ${esc(v.subject)} · ${esc(v.month)}</b> has already been made by another teacher. Please check your selection, or contact the Admin.</div>`;
        return;
      }
    } catch (err) { $("#bdBody").innerHTML = `<div class="card">Could not open: ${esc(err.message || err)}</div>`; return; }
    let first = true;
    bd.unsub = S.watchBatch(id, d => {
      if (bd.id !== id) return;
      if (!d) { $("#bdBody").innerHTML = `<div class="card">This breakdown was not found.</div>`; return; }
      bd.doc = d;
      if (first) { first = false; drawForm(); return; }
      // someone else changed it: update fields that are not being typed in
      ["book", "project", "teacherName"].forEach(k => {
        const el = $(`[data-bk="${k}"]`);
        if (el && document.activeElement !== el && !(k in bd.dirty) && el.value !== (d[k] || "")) { el.value = d[k] || ""; grow(el); }
      });
      const sb = $("#bdStatus"); if (sb) sb.innerHTML = statusBadge(d.status);
    }, COLL);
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
          <button class="btn ghost" id="bdPrint" type="button">🖨 Print</button>
        </div>
        ${!ed ? `<div class="notice">You can view and print this breakdown.</div>` : ""}
        <div class="bd-part">
          <div class="bd-head"><span class="bd-ic">📘</span><div><b>Book</b><div class="muted sm">Chapters, units, pages and topics from the book for this month.</div></div></div>
          <textarea data-bk="book" placeholder="e.g. Unit 11 (Senses), pages 85–91. Exercise questions, diagrams…" ${ed ? "" : "readonly"}>${esc(d.book || "")}</textarea>
        </div>
        <div class="bd-part">
          <div class="bd-head"><span class="bd-ic">🧪</span><div><b>Project</b><div class="muted sm">The project or activity for this month.</div></div></div>
          <textarea data-bk="project" placeholder="e.g. Draw and colour the sense organs and write their names." ${ed ? "" : "readonly"}>${esc(d.project || "")}</textarea>
        </div>
        <label>Teacher Name<input data-bk="teacherName" value="${esc(teacher)}" ${ed && (isAdmin() || !st.user.name) ? "" : "readonly"} placeholder="Teacher's full name"></label>
        <p class="hint">Tip: tap a box and use 🎤 Voice to speak instead of typing. Everything saves automatically.</p>
        ${ed ? `<div class="row gap wrap bd-actions"><button class="btn primary lg" id="bdSubmit" type="button">Submit Breakdown ✓</button></div>` : ""}
        ${d.submittedAt ? `<p class="muted sm">Last submitted by <b>${esc(d.teacherName || "—")}</b> on ${esc(new Date(S.tsToMs(d.submittedAt)).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }))}</p>` : ""}
      </div>`;
    if (ed && !d.teacherName && teacher) bd.dirty.teacherName = teacher, schedule();
    $$("[data-bk]").forEach(el => {
      grow(el);
      el.addEventListener("input", () => { if (!ed) return; bd.dirty[el.dataset.bk] = el.value; grow(el); schedule(); });
    });
    $("#bdPrint").onclick = async () => { await flush(); printBreakdown({ ...bd.doc, ...bd.dirty }); };
    const sb = $("#bdSubmit");
    if (sb) sb.onclick = async () => {
      const cur = { ...bd.doc, ...bd.dirty };
      const name = (cur.teacherName || "").trim();
      if (!String(cur.book || "").trim() && !String(cur.project || "").trim()) return toast("Please write the Book part or the Project first", "err");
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
            ${b.book ? `<div class="bd-snip"><b>Book:</b> ${esc(short(b.book))}</div>` : ""}
            ${b.project ? `<div class="bd-snip"><b>Project:</b> ${esc(short(b.project))}</div>` : ""}
          </div>
          <div class="bi-actions">
            <button class="btn sm primary" data-open>Open</button>
            <button class="btn sm ghost" data-print>Print</button>
            <button class="btn sm ghost" data-year title="All months of this class and subject on one page">Year Print</button>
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
      if (e.target.closest("[data-year]")) {
        const same = all.filter(x => x.cls === b.cls && x.subject === b.subject && (isStaff() ? (x.ownerEmail || "") === (b.ownerEmail || "") : true))
          .sort((x, y) => mo.indexOf(x.month) - mo.indexOf(y.month));
        return printYear(b, same);
      }
      if (e.target.closest("[data-assign]")) return assignFlow(COLL, id, b);
      if (e.target.closest("[data-del]")) {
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
  const sigs = () => `<div class="b-sigs">${["Teacher", "Coordinator", "Principal"].map(x => `<div class="b-sig"><div class="line"></div>${x}</div>`).join("")}</div>`;
  const frame = inner => `<div class="bdoc"><table class="b-pg"><thead><tr><td><div class="b-sp"></div></td></tr></thead><tfoot><tr><td><div class="b-sp"></div></td></tr></tfoot><tbody><tr><td>${inner}</td></tr></tbody></table></div>`;
  const header = (title, rows) => `
    <div class="b-top">
      <div class="b-school">${school()}</div>
      <div class="b-title">${title}</div>
    </div>
    <table class="b-info"><tr>${rows.map(([k, v]) => `<td><span>${k}</span><b>${esc(v || "")}</b></td>`).join("")}</tr></table>`;

  function breakdownHTML(d) {
    return frame(`
      ${header("Monthly Breakdown", [["Session", d.session], ["Class", d.cls], ["Subject", d.subject], ["Month", d.month]])}
      <section class="b-box"><div class="b-bh"><span class="b-tag">Book</span><span class="b-sub">Chapters, pages and topics</span></div><div class="b-txt">${para(d.book)}</div></section>
      <section class="b-box"><div class="b-bh"><span class="b-tag">Project</span><span class="b-sub">Project / activity</span></div><div class="b-txt">${para(d.project)}</div></section>
      ${d.teacherName ? `<p class="b-by">Prepared by: <b>${esc(d.teacherName)}</b></p>` : ""}
      ${sigs()}
      <div class="b-stamp">Printed on ${esc(printedOn())}</div>`);
  }
  function yearHTML(b, list) {
    const teacher = list.find(x => x.teacherName)?.teacherName || "";
    return frame(`
      ${header("Breakdown", [["Session", b.session], ["Class", b.cls], ["Subject", b.subject], ["Teacher", teacher]])}
      <table class="b-year">
        <thead><tr><th class="c-m">Month</th><th>Book</th><th>Project</th></tr></thead>
        <tbody>${list.map(x => `<tr><td class="c-m">${esc(x.month)}</td><td>${para(x.book)}</td><td>${para(x.project)}</td></tr>`).join("")}</tbody>
      </table>
      ${sigs()}
      <div class="b-stamp">Printed on ${esc(printedOn())}</div>`);
  }
  function preview(html, title) {
    modal(`<div class="pv-head"><h3>Print Preview <span class="muted">· A4</span></h3>
      <div class="pv-actions"><button class="btn ghost" data-x>Close</button><button class="btn primary" id="bpPrint">🖨 Print / Save PDF</button></div></div>
      <div class="pv-wrap"><div class="bdoc-screen">${html}</div></div>`, async c => {
      c.classList.add("wide");
      c.querySelector("[data-x]").onclick = () => { c.classList.remove("wide"); closeModal(); };
      try { await Promise.all([document.fonts.load('400 12px "SOS Print"'), document.fonts.load('700 12px "SOS Print"')]); } catch {}
      $("#bpPrint").onclick = () => {
        const root = $("#printRoot");
        root.className = "bdp"; root.innerHTML = html;
        document.title = title;
        const done = () => { root.className = ""; root.innerHTML = ""; document.title = "SOS Work Sheet — The Royal School Gojra"; window.removeEventListener("afterprint", done); };
        window.addEventListener("afterprint", done);
        setTimeout(() => window.print(), 80);
      };
    });
  }
  const printBreakdown = d => preview(breakdownHTML(d), `Breakdown - ${d.cls} - ${d.subject} - ${d.month} ${d.session}`);
  const printYear = (b, list) => preview(yearHTML(b, list), `Breakdown - ${b.cls} - ${b.subject} ${b.session}`);

  return { renderNew, renderList, cleanup, flush, hasUnsaved };
}
