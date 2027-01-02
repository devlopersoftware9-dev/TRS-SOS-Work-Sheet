// Class Module (lesson plans): list, editor and print.
import * as S from "./store.js?v=1.27.4";
import { createEditor, sanitize } from "./richtext.js?v=1.27.4";

const COLL = "modules";
const pad = n => String(n).padStart(2, "0");
const lessonsSorted = m => Object.entries(m?.lessons || {}).map(([id, l]) => ({ id, ...l }))
  .sort((a, b) => (a.order || 0) - (b.order || 0));

export function initModules(ctx) {
  const { $, $$, esc, toast, modal, closeModal, confirmBox, go, st, isAdmin, isStaff, isSuper, canDelete, canAssign, assignFlow, changeDetails, duplicateFlow, canDuplicate, statusBadge, visible } = ctx;
  const ms = { id: null, doc: null, unsub: null, unsubSos: null, unsubList: null, sos: null, dirty: {}, editors: {}, timer: null, saving: false, renderedKeys: "" };
  const sections = () => st.settings.moduleSections.filter(x => x.show);
  const isOwnerOrAdmin = d => isAdmin() || (d && d.createdBy === st.user.uid && st.user.role !== "coordinator");

  function cleanup() {
    [ms.unsub, ms.unsubSos, ms.unsubList].forEach(f => f && f());
    ms.unsub = ms.unsubSos = ms.unsubList = null;
    ms.id = null; ms.doc = null; ms.editors = {}; ms.sos = null;
  }
  const hasUnsaved = () => Object.keys(ms.dirty).length > 0 || ms.saving;

  // ================================================================ home + list
  function renderNew() {
    const s = st.settings; if (!s) return;
    const sessions = visible(s.sessions);
    const opt = (list, val, ph) => `<option value="" disabled ${val ? "" : "selected"}>${ph}</option>` + list.map(v => `<option ${v === val ? "selected" : ""}>${esc(v)}</option>`).join("");
    $("#view").innerHTML = `
    <section class="container">
      <div class="page-head"><h1>Class Modules</h1>
        <p class="muted">Lesson plans for each class and subject. Choose the module, class and month to create one, or open it again if it already exists.</p></div>
      <div class="grid-2 top mod-top">
        <form class="card stack" id="modSel">
          <h3>New / Open Module</h3>
          <div class="grid-2">
            <label>Session<select name="session" required>${opt(sessions, sessions.length === 1 ? sessions[0] : "", "Select session")}</select></label>
            <label><span>Month <span class="req">*</span></span><select name="month" required>${opt(visible(s.months), "", "Select month")}</select></label>
            <label><span>Module (subject) <span class="req">*</span></span><select name="subject" required>${opt(visible(s.subjects), "", "Select subject")}</select></label>
            <label><span>Class <span class="req">*</span></span><select name="cls" required>${opt(visible(s.classes), "", "Select class")}</select></label>
          </div>
          <button class="btn primary block lg" type="submit">Open Module →</button>
        </form>
        <div class="card soft tips">
          <b>How it works</b>
          <ol>
            <li>The cover page is the same for everyone. It shows the module, class and month you choose.</li>
            <li>Add a lesson for each period. Fill in the main heads, and use <b>Fill from SOS</b> to copy the topic and diary from your SOS.</li>
            <li>Paste text or pictures from anywhere, or use <b>🖼 Picture</b> to upload from your computer or phone.</li>
            <li>Everything saves automatically. Click <b>Print</b> for an A4 copy with the school header and footer on every page.</li>
          </ol>
        </div>
      </div>
    </section>`;

    $("#modSel").onsubmit = async e => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.target));
      if (!v.session || !v.month || !v.subject || !v.cls) return toast("Please select the session, month, module and class", "err");
      const id = S.batchId(v);
      const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true; btn.textContent = "Opening…";
      try {
        const r = await S.ensureBatch(id, { session: v.session, month: v.month, cls: v.cls, subject: v.subject }, COLL);
        if (r === "taken") {
          btn.disabled = false; btn.textContent = "Open Module →";
          return modal(`<h3>Already created by another teacher</h3><p class="muted">A module for <b>${esc(v.cls)} · ${esc(v.subject)} · ${esc(v.month)} ${esc(v.session)}</b> has already been created by another teacher. Please check your selection, or contact the Admin.</p><div class="modal-actions"><button class="btn primary" data-close>OK</button></div>`, c => c.querySelector("[data-close]").onclick = closeModal);
        }
        openModule(id);
      } catch (err) { console.error(err); toast("Could not open: " + (err.message || err), "err"); btn.disabled = false; btn.textContent = "Open Module →"; }
    };
  }

  function renderList() {
    const s = st.settings; if (!s) return;
    const opt = (list, val, ph) => `<option value="">${ph}</option>` + list.map(v => `<option ${v === val ? "selected" : ""}>${esc(v)}</option>`).join("");
    const f = (st.modFilter = st.modFilter || {});
    const names = s.sessions.map(x => x.name);
    if (!f.session || !names.includes(f.session)) f.session = visible(s.sessions)[0] || names[0];
    $("#view").innerHTML = `
    <section class="container">
      <div class="page-head row">
        <div><h1>Saved Modules</h1><p class="muted">${isStaff() ? "All teachers' class modules. Open, print or download them." : "Your class modules. Open, edit, print or download them."}</p></div>
        <button class="btn primary" data-newmod>＋ New Module</button>
      </div>
      <div class="card filters">
        <select data-mf="session">${s.sessions.map(x => `<option ${x.name === f.session ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        <select data-mf="month">${opt(s.months.map(x => x.name), f.month, "All months")}</select>
        <select data-mf="cls">${opt(s.classes.map(x => x.name), f.cls, "All classes")}</select>
        <select data-mf="subject">${opt(s.subjects.map(x => x.name), f.subject, "All subjects")}</select>
        ${isStaff() ? `<input data-mf="q" type="search" placeholder="Search teacher…" value="${esc(f.q || "")}">` : ""}
      </div>
      <div class="stats" id="modStats"></div>
      <div id="modList"><div class="loading">Loading…</div></div>
    </section>`;
    $("[data-newmod]").onclick = () => go("modules");

    let all = [];
    const draw = () => {
      const ord = a => (a || []).map(x => x.name);
      const mo = ord(s.months), co = ord(s.classes), so = ord(s.subjects);
      const q = (f.q || "").toLowerCase();
      const rows = all.filter(b => (!f.month || b.month === f.month) && (!f.cls || b.cls === f.cls) && (!f.subject || b.subject === f.subject) &&
        (!q || (b.teacherName || "").toLowerCase().includes(q)))
        .sort((a, b) => (mo.indexOf(a.month) - mo.indexOf(b.month)) || (co.indexOf(a.cls) - co.indexOf(b.cls)) || (so.indexOf(a.subject) - so.indexOf(b.subject)));
      const cnt = k => all.filter(b => (b.status || "draft") === k).length;
      $("#modStats").innerHTML = `<div class="stat"><b>${all.length}</b><span>Total</span></div><div class="stat"><b>${cnt("draft")}</b><span>Draft</span></div><div class="stat"><b>${cnt("submitted")}</b><span>Submitted</span></div><div class="stat"><b>${all.reduce((a, b) => a + Object.keys(b.lessons || {}).length, 0)}</b><span>Lessons</span></div>`;
      if (!rows.length) { $("#modList").innerHTML = `<div class="empty card">No modules found. Try changing the filters, or create a new module.</div>`; return; }
      $("#modList").innerHTML = `<div class="blist">` + rows.map(b => {
        const n = Object.keys(b.lessons || {}).length;
        const t = S.tsToMs(b.updatedAt);
        return `<div class="bitem card" data-id="${esc(b.id)}">
          <div class="bi-main" data-open>
            <div class="bi-title">${esc(b.cls)} · ${esc(b.subject)}</div>
            <div class="bi-sub">${esc(b.month)} · ${esc(b.session)}${b.teacherName ? " · " + esc(b.teacherName) : ""}</div>
            <div class="bi-meta">${statusBadge(b.status)}<span class="muted">${n} lesson${n === 1 ? "" : "s"}</span>${t ? `<span class="muted">· ${new Date(t).toLocaleDateString("en-GB")}</span>` : ""}</div>
          </div>
          <div class="bi-actions">
            <button class="btn sm primary" data-open>Open</button>
            <button class="btn sm ghost" data-print>Print</button>
            <button class="btn sm ghost" data-pdf title="Save as a PDF file">⬇ PDF</button>
            <button class="btn sm ghost" data-word>⬇ Word</button>
            ${canDuplicate(b) ? `<button class="btn sm ghost" data-dup title="Copy this module to another month or class">⧉ Duplicate</button>` : ""}
            ${canAssign() ? `<button class="btn sm ghost" data-assign title="Give to another user">⇄ Assign</button>` : ""}
            ${canDelete() ? `<button class="btn sm ghost danger-t" data-del>Delete</button>` : ""}
          </div></div>`;
      }).join("") + `</div>`;
    };
    const sub = () => {
      if (ms.unsubList) ms.unsubList();
      ms.unsubList = S.watchBatches(f.session, (list, err) => {
        if (err) { $("#modList").innerHTML = `<div class="card">Load error: ${esc(err.message)}</div>`; return; }
        all = list; draw();
      }, isStaff() ? null : st.user.uid, COLL);
    };
    sub();
    $$("[data-mf]").forEach(el => el.addEventListener(el.tagName === "INPUT" ? "input" : "change", () => {
      f[el.dataset.mf] = el.value;
      if (el.dataset.mf === "session") sub(); else draw();
    }));
    $("#modList").onclick = async e => {
      const item = e.target.closest(".bitem"); if (!item) return;
      const id = item.dataset.id, b = all.find(x => x.id === id);
      if (e.target.closest("[data-print]")) return printModule(b, id);
      if (e.target.closest("[data-word]")) return wordExport(b, id);
      if (e.target.closest("[data-pdf]")) { st.pdfNext = true; return printModule(b, id); }
      if (e.target.closest("[data-dup]")) return duplicateFlow(COLL, id, b);
      if (e.target.closest("[data-assign]")) return assignFlow(COLL, id, b);
      if (e.target.closest("[data-del]")) {
        if (!canDelete()) return;
        if (await confirmBox("Delete module?", `<b>${esc(b.cls)} · ${esc(b.subject)} · ${esc(b.month)}</b> and all its lessons will be permanently deleted. This cannot be undone.`, "Delete", true)) {
          await S.deleteBatch(id, COLL); toast("Deleted", "ok");
        }
        return;
      }
      if (e.target.closest("[data-open]")) openModule(id);
    };
  }

  // ================================================================ editor
  function openModule(id) {
    go("meditor");
    cleanup();
    ms.id = id; ms.dirty = {};
    history.replaceState(null, "", "#module");
    $("#view").innerHTML = `<div class="container"><div class="loading">Loading module…</div></div>`;
    let first = true;
    ms.unsub = S.watchBatch(id, (d, pending, err) => {
      if (err || (d && !isStaff() && d.createdBy && d.createdBy !== st.user.uid)) {
        $("#view").innerHTML = `<div class="container narrow"><div class="card"><h3>You don't have access to this module</h3><p class="muted">Teachers can only open their own modules.</p><button class="btn primary" id="mBack">Back</button></div></div>`;
        $("#mBack").onclick = () => go("mlist"); return;
      }
      if (!d) {
        if (!first) { toast("This module has been deleted", "err"); go("mlist"); }
        else $("#view").innerHTML = `<div class="container narrow"><div class="card"><h3>Module not found</h3></div></div>`;
        return;
      }
      ms.doc = d;
      const keys = lessonsSorted(d).map(l => l.id + ":" + l.order).join("|");
      if (first) { first = false; renderEditor(); }
      else if (keys !== ms.renderedKeys && !hasUnsaved()) renderEditor(true);
      if (first === false && !d.teacherName && st.user.role === "teacher" && d.createdBy === st.user.uid && st.user.name && !ms.dirty.teacherName) {
        markDirty("teacherName", st.user.name);
      }
    }, COLL);
    // SOS of the same class/subject/month, for "Fill from SOS"
    ms.unsubSos = S.watchBatch(id, d => { ms.sos = d; refreshSosPickers(); }, "sos");
  }

  function canEditMod() { return isOwnerOrAdmin(ms.doc); }

  function sosOptions() {
    const b = ms.sos; if (!b || !b.rows) return "";
    const s = st.settings; let o = "";
    for (let w = 1; w <= s.weeks; w++) for (let u = 1; u <= s.unitsPerWeek; u++) {
      const r = b.rows[`w${w}u${u}`]; if (!r || !(r.cw || r.hw)) continue;
      o += `<option value="${w}|${u}">Week ${pad(w)} · Unit ${u}: ${esc(String(r.cw || r.hw).slice(0, 60))}</option>`;
    }
    return o;
  }
  function refreshSosPickers() {
    const o = sosOptions();
    $$(".sos-pick").forEach(sel => {
      sel.innerHTML = `<option value="">${o ? "Fill from SOS…" : "No SOS entries for this class/subject/month"}</option>` + o;
      sel.disabled = !o;
    });
  }

  function lessonCard(l, idx, editable, open) {
    const s = st.settings;
    const weeks = Array.from({ length: s.weeks }, (_, i) => i + 1);
    const title = [l.topic ? esc(l.topic) : `<span class="muted">No topic yet</span>`].join("");
    return `
    <section class="week lesson ${open ? "open" : ""}" data-lid="${l.id}">
      <div class="week-head lesson-head">
        <button type="button" class="lh-toggle">
          <span class="lh-no">Lesson ${idx + 1}</span>
          <span class="lh-meta">Week ${pad(l.week || 1)}${l.period ? " · Period " + esc(l.period) : ""}</span>
          <span class="lh-title">${title}</span>
        </button>
        ${editable ? `<span class="lh-actions">
          <button type="button" class="icon" data-mv="-1" title="Move up">↑</button>
          <button type="button" class="icon" data-mv="1" title="Move down">↓</button>
          <button type="button" class="icon danger-t" data-dl title="Delete lesson">✕</button></span>` : ""}
        <span class="chev">▾</span>
      </div>
      <div class="week-body lesson-body">
        <div class="lesson-grid">
          <label>Week<select data-f="week" ${editable ? "" : "disabled"}>${weeks.map(w => `<option value="${w}" ${+l.week === w ? "selected" : ""}>Week ${pad(w)}</option>`).join("")}</select></label>
          <label>Period<input data-f="period" value="${esc(l.period || "")}" placeholder="e.g. 1" ${editable ? "" : "disabled"}></label>
          ${editable ? `<label class="sos-pick-l">Fill from SOS<select class="sos-pick"></select></label>` : ""}
        </div>
        ${sections().map(sec => sec.type === "text"
          ? `<label class="msec">${esc(sec.label)}<input data-f="${sec.key}" value="${esc(l[sec.key] || "")}" placeholder="${esc(sec.label)}" ${editable ? "" : "disabled"}></label>`
          : `<div class="msec"><div class="msec-l">${esc(sec.label)}</div><div class="rte-host" data-rich="${sec.key}"></div></div>`).join("")}
      </div>
    </section>`;
  }

  function renderEditor(keepScroll) {
    const d = ms.doc, s = st.settings; if (!d) return;
    const y = window.scrollY;
    const editable = canEditMod();
    const lessons = lessonsSorted(d);
    ms.renderedKeys = lessons.map(l => l.id + ":" + l.order).join("|");
    const openSet = new Set(JSON.parse(sessionStorage.getItem("mopen_" + ms.id) || "null") || (lessons[0] ? [lessons[0].id] : []));
    ms.editors = {};
    $("#view").innerHTML = `
    <section class="container editor">
      <div class="ed-head card">
        <div class="ed-title">
          <div>
            <div class="crumbs"><a href="#" data-back>Saved Modules</a> / ${esc(d.session)}</div>
            <h1>${esc(d.cls)} · ${esc(d.subject)} · ${esc(d.month)}</h1>
            ${isSuper() ? `<button type="button" class="btn sm ghost chg-btn" id="chgDetails">✎ Change class / subject / month</button>` : ""}
          </div>
          <div class="ed-status">${statusBadge(d.status)}<span class="save-state" id="mSave">All changes saved</span></div>
        </div>
        <div class="chips">
          <span class="chip"><b>Module</b> ${esc(d.subject)}</span>
          <span class="chip"><b>Class</b> ${esc(d.cls)}</span>
          <span class="chip"><b>Month</b> ${esc(d.month)}</span>
          <span class="chip"><b>Year</b> ${esc(d.session)}</span>
          ${d.teacherName ? `<span class="chip"><b>Teacher</b> ${esc(d.teacherName)}</span>` : ""}
        </div>
        <p class="hint">The cover page is the same for every teacher and uses the module, class and month above. Add your lessons below.</p>
        ${!editable ? `<div class="notice">You can view and print this module, but only its teacher or the Admin can edit it.</div>` : ""}
        <div class="ed-tools">
          <button class="btn ghost sm" id="mExpand">Expand all</button>
          <button class="btn ghost sm" id="mCollapse">Collapse all</button>
        </div>
      </div>
      <div class="weeks" id="lessons">
        ${lessons.length ? lessons.map((l, i) => lessonCard(l, i, editable, openSet.has(l.id))).join("") : `<div class="empty card">No lessons yet.${editable ? " Click <b>＋ Add lesson</b> to start." : ""}</div>`}
      </div>
      ${editable ? `<button class="btn ghost block lg add-lesson" id="addLesson">＋ Add lesson</button>` : ""}
      <div class="card submit-card">
        <div class="grid-2">
          <label>Teacher Name (Prepared By)
            <input id="mTeacher" value="${esc(ms.dirty.teacherName ?? d.teacherName ?? "")}" ${editable && (isAdmin() || !st.user.name) ? "" : "readonly"} ${editable ? "" : "disabled"} placeholder="Teacher's full name">
          </label>
          <div class="submit-info muted">${d.submittedAt ? `Last submitted on ${new Date(S.tsToMs(d.submittedAt)).toLocaleString("en-GB")}` : "When you're done, click Submit. You can still edit and print it any time."}</div>
        </div>
      </div>
    </section>
    <div class="actionbar"><div class="ab-inner">
      <button class="btn ghost" id="mBackBtn">← Back</button>
      <div class="ab-right">
        <button class="btn ghost" id="mPrint">🖨 Print</button>
        ${editable ? `<button class="btn primary" id="mSubmit">${d.status === "submitted" ? "Re-submit" : "Submit"}</button>` : ""}
      </div>
    </div></div>`;
    if (keepScroll) window.scrollTo(0, y);
    $$(".lesson.open").forEach(sec => initEditors(sec, editable));
    refreshSosPickers();
    bind(editable);
  }

  function initEditors(secEl, editable) {
    const lid = secEl.dataset.lid; const l = ms.doc.lessons[lid] || {};
    secEl.querySelectorAll(".rte-host").forEach(host => {
      const key = host.dataset.rich, path = `lessons.${lid}.${key}`;
      if (ms.editors[path]) return;
      const html = path in ms.dirty ? (typeof ms.dirty[path] === "function" ? ms.dirty[path]() : ms.dirty[path]) : (l[key] || "");
      if (!editable) { host.classList.add("rte-ro"); host.innerHTML = `<div class="rte-body">${sanitize(html) || '<span class="muted">—</span>'}</div>`; import("./richtext.js?v=1.27.4").then(m => m.hydrateImages(host, id => S.getImage(ms.id, id))); return; }
      const sec = st.settings.moduleSections.find(x => x.key === key);
      const ed = createEditor(host, {
        html, placeholder: `Write or paste the ${sec ? sec.label : ""} here…`,
        getImage: id => S.getImage(ms.id, id),
        putImage: (url, info) => S.putImage(ms.id, url, info),
        onChange: () => markDirty(path, () => ed.getHTML()),
        toast
      });
      ms.editors[path] = ed;
    });
  }

  function bind(editable) {
    const v = $("#view");
    v.querySelector("[data-back]").onclick = async e => { e.preventDefault(); await flush(); go("mlist"); };
    if ($("#chgDetails")) $("#chgDetails").onclick = () => changeDetails(COLL, ms.id, ms.doc);
    if ($("#mDup")) $("#mDup").onclick = () => duplicateFlow(COLL, ms.id, ms.doc);
    $("#mBackBtn").onclick = async () => { await flush(); go("mlist"); };
    $("#mPrint").onclick = async () => { await flush(); printModule(ms.doc, ms.id); };

    const remember = () => sessionStorage.setItem("mopen_" + ms.id, JSON.stringify($$(".lesson.open").map(x => x.dataset.lid)));
    $("#mExpand").onclick = () => { $$(".lesson").forEach(x => { x.classList.add("open"); initEditors(x, editable); }); remember(); };
    $("#mCollapse").onclick = () => { $$(".lesson").forEach(x => x.classList.remove("open")); remember(); };
    v.addEventListener("click", async e => {
      const tg = e.target.closest(".lh-toggle");
      if (tg) { const sec = tg.closest(".lesson"); sec.classList.toggle("open"); if (sec.classList.contains("open")) initEditors(sec, editable); remember(); return; }
      if (!editable) return;
      const mv = e.target.closest("[data-mv]");
      if (mv) { await flush(); return moveLesson(mv.closest(".lesson").dataset.lid, +mv.dataset.mv); }
      if (e.target.closest("[data-dl]")) {
        const lid = e.target.closest(".lesson").dataset.lid;
        const l = ms.doc.lessons[lid] || {};
        if (await confirmBox("Delete lesson?", `${l.topic ? `<b>${esc(l.topic)}</b>` : "This lesson"} will be deleted.`, "Delete", true)) {
          await flush();
          await S.updateBatch(ms.id, { [`lessons.${lid}`]: S.DELETE }, COLL);
          S.logEvent({ kind: "lesson", docId: lid, parent: ms.id, summary: `Lesson${l.topic ? " \"" + String(l.topic).replace(/<[^>]*>/g, "").slice(0, 60) + "\"" : ""} in ${S.docSummary(COLL, ms.doc)}`, ownerName: ms.doc.teacherName, ownerEmail: ms.doc.ownerEmail, data: l });
          toast("Lesson deleted", "ok");
        }
      }
    });
    if (!editable) return;
    v.addEventListener("input", e => {
      const el = e.target;
      if (el.id === "mTeacher") return markDirty("teacherName", el.value);
      if (el.dataset.f) {
        const lid = el.closest(".lesson").dataset.lid;
        markDirty(`lessons.${lid}.${el.dataset.f}`, el.value);
        if (el.dataset.f === "topic") el.closest(".lesson").querySelector(".lh-title").textContent = el.value || "No topic yet";
      }
    });
    v.addEventListener("change", e => {
      const el = e.target;
      if (el.dataset.f === "week") {
        const lid = el.closest(".lesson").dataset.lid;
        markDirty(`lessons.${lid}.week`, +el.value);
        el.closest(".lesson").querySelector(".lh-meta").textContent = `Week ${pad(el.value)}`;
      }
      if (el.classList.contains("sos-pick") && el.value) {
        const [w, u] = el.value.split("|").map(Number);
        const r = ms.sos?.rows?.[`w${w}u${u}`] || {};
        const sec = el.closest(".lesson"), lid = sec.dataset.lid;
        const setF = (k, val) => { const inp = sec.querySelector(`[data-f="${k}"]`); if (inp) { inp.value = val; markDirty(`lessons.${lid}.${k}`, val); } };
        sec.querySelector('[data-f="week"]').value = w; markDirty(`lessons.${lid}.week`, w);
        setF("period", String(u));
        const topicIn = sec.querySelector('[data-f="topic"]');
        if (topicIn && !topicIn.value.trim()) { setF("topic", r.cw || ""); sec.querySelector(".lh-title").textContent = r.cw || ""; }
        setF("diaryCw", r.cw || ""); setF("diaryHw", r.hw || "");
        sec.querySelector(".lh-meta").textContent = `Week ${pad(w)} · Period ${u}`;
        el.value = "";
        toast("Filled from SOS ✓", "ok");
      }
    });
    $("#addLesson").onclick = addLesson;
    $("#mSubmit").onclick = submit;
  }

  async function addLesson() {
    await flush();
    const ls = lessonsSorted(ms.doc);
    const last = ls[ls.length - 1];
    const lid = "L" + Date.now().toString(36);
    const nl = { order: (last?.order || 0) + 1, week: last?.week || 1, period: "", topic: "", time: st.settings.moduleLessonTime || "35 minutes" };
    const open = $$(".lesson.open").map(x => x.dataset.lid).concat(lid);
    sessionStorage.setItem("mopen_" + ms.id, JSON.stringify(open));
    await S.updateBatch(ms.id, { [`lessons.${lid}`]: nl }, COLL);
    setTimeout(() => { const el = document.querySelector(`[data-lid="${lid}"]`); el && el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 300);
  }
  async function moveLesson(lid, dir) {
    const ls = lessonsSorted(ms.doc);
    const i = ls.findIndex(l => l.id === lid), j = i + dir;
    if (j < 0 || j >= ls.length) return;
    const a = ls[i], b = ls[j];
    const oa = a.order ?? i, ob = b.order ?? j;
    await S.updateBatch(ms.id, { [`lessons.${a.id}.order`]: ob === oa ? ob + dir : ob, [`lessons.${b.id}.order`]: oa }, COLL);
  }

  // ---- saving
  function setSave(t, c = "") { const e = $("#mSave"); if (e) { e.textContent = t; e.className = "save-state " + c; } }
  // typing is kept on this device at once; sent to the database on leaving or at most once a minute
  function draftNow() {
    const ch = {};
    for (const [k, v] of Object.entries(ms.dirty)) { try { ch[k] = typeof v === "function" ? v() : v; } catch {} }
    S.draftSave(COLL, ms.id, ch);
  }
  function markDirty(path, val) {
    ms.dirty[path] = val; setSave("Saved on this device", "busy");
    clearTimeout(ms.dtimer); ms.dtimer = setTimeout(draftNow, 1500);
    if (!ms.timer) ms.timer = setTimeout(flush, 60000);
  }
  async function flush() {
    clearTimeout(ms.timer); ms.timer = null;
    if (!ms.id || !Object.keys(ms.dirty).length) return;
    if (ms.saving) { await new Promise(r => setTimeout(r, 250)); return flush(); }
    if (Object.values(ms.editors).some(ed => ed.busy())) { ms.timer = setTimeout(flush, 800); return; }
    const snap = ms.dirty; ms.dirty = {};
    const changes = {};
    for (const [k, v] of Object.entries(snap)) changes[k] = typeof v === "function" ? v() : v;
    const size = JSON.stringify({ ...ms.doc, ...changes }).length;
    if (size > 900000) toast("This module is getting very large. Split long lessons into a new month's module if possible.", "err");
    ms.saving = true;
    try {
      await S.updateBatch(ms.id, changes, COLL);
      S.draftClear(COLL, ms.id, Object.keys(changes).filter(k => !(k in ms.dirty)));
      // keep local copy in step so re-renders use the latest text
      for (const [k, v] of Object.entries(changes)) {
        const p = k.split("."); let o = ms.doc;
        for (let i = 0; i < p.length - 1; i++) o = o[p[i]] = o[p[i]] || {};
        o[p[p.length - 1]] = v;
      }
      if (!Object.keys(ms.dirty).length) setSave(navigator.onLine ? "All changes saved ✓" : "Saved offline, will sync", "ok");
    } catch (e) {
      console.error(e);
      ms.dirty = { ...snap, ...ms.dirty };
      setSave("Save failed, retrying", "err");
      toast(e.code === "permission-denied" ? "You don't have permission to change this module" : "Couldn't save. Retrying…", "err");
      if (e.code !== "permission-denied") ms.timer = setTimeout(flush, 30000); else ms.dirty = {};
    } finally { ms.saving = false; }
  }

  async function submit() {
    const name = ($("#mTeacher").value || "").trim();
    if (!name) { $("#mTeacher").focus(); return toast("Please enter the teacher's name before submitting", "err"); }
    const n = Object.keys(ms.doc.lessons || {}).length;
    if (!(await confirmBox("Submit module?", `<b>${esc(ms.doc.cls)} · ${esc(ms.doc.subject)} · ${esc(ms.doc.month)}</b><br>Teacher: <b>${esc(name)}</b><br>${n} lesson${n === 1 ? "" : "s"}.<br><br>You can still edit and print it after submitting.`, "Submit"))) return;
    ms.dirty.teacherName = name;
    await flush();
    await S.updateBatch(ms.id, { status: "submitted", teacherName: name, submittedAt: S.getMode() === "local" ? Date.now() : new Date() }, COLL);
    toast("Module submitted ✓", "ok");
    go("mlist");
  }

  // ================================================================ print
  async function printModule(d, id) {
    if (!d) return;
    modal(`<div class="pv-head"><h3>Print Preview <span class="muted">· A4</span></h3>
      <div class="pv-actions">
        <label class="tgl" title="Leaves the back of the cover page blank when printing on both sides"><input type="checkbox" id="mpBlank"> Blank back for cover</label>
        <button class="btn ghost" data-x>Close</button>
        <button class="btn primary" id="mpPrint" disabled>🖨 Print / Save PDF</button>
      </div></div>
      <p class="hint" style="margin:0 0 .6rem">In the print window choose paper <b>A4</b> and margins <b>None</b>. For double-sided printing choose <b>Print on both sides</b>.</p>
      <div class="pv-wrap mpv"><div class="loading">Preparing pictures…</div></div>`, async c => {
      c.classList.add("wide");
      c.querySelector("[data-x]").onclick = () => { c.classList.remove("wide"); closeModal(); };
      try {
        const f = [document.fonts.load('400 12px "SOS Print"'), document.fonts.load('700 12px "SOS Print"')];
        if (/[\u0600-\u06FF]/.test(JSON.stringify(d.lessons || {}))) f.push(document.fonts.load('400 12px "SOS Print"', "اردو"), document.fonts.load('700 12px "SOS Print"', "اردو"));
        await Promise.all(f);
      } catch {}
      const html = await buildModuleHTML(d, id);
      const wrap = c.querySelector(".mpv"); if (!wrap) return;
      const draw = () => {
        wrap.innerHTML = `<div class="m-zoom">${html($("#mpBlank").checked)}</div>`;
        wrap.firstElementChild.style.zoom = Math.min(1, (wrap.clientWidth - 24) / 794);
      };
      draw();
      $("#mpBlank").onchange = draw;
      $("#mpPrint").disabled = false;
      $("#mpPrint").onclick = () => {
        const root = $("#printRoot");
        root.className = "mod";
        root.innerHTML = html($("#mpBlank").checked);
        document.title = `Module - ${d.cls} - ${d.subject} - ${d.month} ${d.session}`;
        const done = () => { root.className = ""; document.title = "SOS Work Sheet — The Royal School Gojra"; window.removeEventListener("afterprint", done); };
        window.addEventListener("afterprint", done);
        setTimeout(() => window.print(), 80);
      };
    });
  }

  async function buildModuleHTML(d, id) {
    const s = st.settings, cv = s.moduleCover;
    const lessons = lessonsSorted(d);
    const secs = s.moduleSections.filter(x => x.show);
    // load all pictures first
    const tmp = document.createElement("div");
    const richOut = {};
    for (const l of lessons) for (const sec of secs) if (sec.type === "rich" && l[sec.key]) {
      tmp.innerHTML = sanitize(l[sec.key]);
      await Promise.all([...tmp.querySelectorAll("img[data-img]")].map(async im => {
        const u = await S.getImage(id, im.getAttribute("data-img")); if (u) im.setAttribute("src", u); else im.remove();
      }));
      richOut[l.id + "." + sec.key] = tmp.innerHTML;
    }
    const year = esc(d.session);
    const sigs = s.moduleSignatures.filter(x => x.show);
    const textVal = (l, key) => String(l[key] || "").trim();
    // The lessons as small blocks, so pages can be filled exactly (a heading never ends a page)
    const units = [];
    const add = (h, kn = false) => units.push({ h, kn });
    const blocksOf = html => { const t = document.createElement("div"); t.innerHTML = html; return [...t.childNodes].map(n => n.nodeType === 1 ? n.outerHTML : String(n.textContent || "").trim() ? `<p>${esc(n.textContent)}</p>` : "").filter(Boolean); };
    lessons.forEach((l, i) => {
      const lbl = k => esc((secs.find(x => x.key === k) || {}).label || k);
      const cw = secs.some(x => x.key === "diaryCw") ? textVal(l, "diaryCw") : "", hw = secs.some(x => x.key === "diaryHw") ? textVal(l, "diaryHw") : "";
      const time = secs.some(x => x.key === "time") ? textVal(l, "time") : "";
      add(`<div class="m-lbar"><span>Week: <b>${pad(l.week || 1)}</b></span><span>Lesson ${i + 1}</span><span>Period: <b>${esc(l.period || "—")}</b></span></div>`, true);
      if (secs.some(x => x.key === "topic")) add(`<div class="m-topic"><span class="m-h">${lbl("topic")}:</span> ${esc(textVal(l, "topic") || "—")}</div>`, true);
      if (time) add(`<div class="m-sec m-sec-t"><span class="m-h">${lbl("time")}:</span> ${esc(time)}</div>`);
      secs.filter(sec => !["topic", "time", "diaryCw", "diaryHw"].includes(sec.key)).forEach(sec => {
        if (sec.type === "text") { const v = textVal(l, sec.key); if (v) add(`<div class="m-sec m-sec-t"><span class="m-h">${esc(sec.label)}:</span> ${esc(v)}</div>`); return; }
        const h = richOut[l.id + "." + sec.key]; if (!h) return;
        add(`<div class="m-sec m-sec-h"><div class="m-h">${esc(sec.label)}</div></div>`, true);
        blocksOf(h).forEach(b => add(`<div class="m-rich">${b}</div>`));
      });
      if (cw || hw) add(`<div class="m-diary"><div class="m-h">Diary</div>${cw ? `<div><b>CW:</b> ${esc(cw)}</div>` : ""}${hw ? `<div><b>HW:</b> ${esc(hw)}</div>` : ""}</div>`);
      units[units.length - 1].kn = false;
      units[units.length - 1].h = units[units.length - 1].h.replace(/^<div class="/, '<div class="m-lend ');
    });
    if (!units.length) add(`<p class="muted">No lessons yet.</p>`);

    const cover = `<section class="m-cover">
      <table class="m-cmeta">
        <tr><th>MODULES</th><td>${esc(d.subject)}</td></tr>
        <tr><th>CLASS</th><td>${esc(d.cls)}</td></tr>
        <tr><th>MONTH</th><td>${esc(d.month)}</td></tr>
      </table>
      <div class="m-focus">
        <div class="m-eyebrow">OUR FOCUS FOR ${year}</div>
        <h2>${esc(cv.focusTitle)}</h2>
        <p>${esc(cv.focusIntro)}</p>
        <div class="m-cards">${cv.cards.map(k => `<div class="m-card"><h3>${esc(k.title)}</h3><p>${esc(k.text)}</p></div>`).join("")}</div>
        <div class="m-aligned">${esc(cv.aligned)} ${year}</div>
      </div>
      <div class="m-csigs" style="grid-template-columns:repeat(${Math.max(1, sigs.length)},1fr)">
        ${sigs.map((g, i) => `<div class="m-csig"><div class="m-name">${i === 0 && d.teacherName ? esc(d.teacherName) : "&nbsp;"}</div><div class="line"></div><div>${esc(g.label)}</div></div>`).join("")}
      </div>
    </section>`;

    // Every page is drawn complete with its own header and footer bars, and the text
    // area is filled block by block, so text can never run under the footer.
    const hdr = `<div class="m-hdr"><span>${esc(s.moduleHeaderName || s.schoolName)}</span><span>Year ${year}</span></div>`;
    const ftr = `<div class="m-ftr"><b>${esc(cv.resolution)} ${year}</b><span>${esc(cv.motto)}</span></div>`;
    const page = (inner, no, n) => `<div class="m-page">${hdr}<div class="m-pc">${inner}</div>${ftr}${no ? `<div class="m-pno">Page ${no} of ${n}</div>` : ""}</div>`;
    const pages = await paginateBlocks(units);
    return blankBack => {
      const off = blankBack ? 2 : 1, n = pages.length + off;
      return `<div class="mdoc mdoc-pages">${page(cover, 1, n)}${blankBack ? page("", 0, n) : ""}${pages.map((p, i) => page(p, i + 1 + off, n)).join("")}</div>`;
    };
  }

  async function paginateBlocks(units) {
    const box = document.createElement("div");
    box.className = "mdoc m-measure";
    box.innerHTML = `<div class="m-pc"></div>`;
    document.body.appendChild(box);
    const pc = box.firstElementChild;
    try { await Promise.all([...pc.ownerDocument.fonts].length ? [document.fonts.ready] : []); } catch {}
    const imgs = units.flatMap(u => [...u.h.matchAll(/<img[^>]+src="([^"]+)"/g)].map(m => m[1]));
    await Promise.all(imgs.map(src => new Promise(r => { const i = new Image(); i.onload = i.onerror = r; i.src = src; })));
    const pages = []; let cur = [];
    const fits = () => pc.scrollHeight <= pc.clientHeight + 1;
    for (const u of units) {
      pc.insertAdjacentHTML("beforeend", u.h);
      if (fits() || !cur.length) { cur.push(u); continue; }
      pc.lastElementChild.remove();
      const carry = [];
      while (cur.length > 1 && cur[cur.length - 1].kn) carry.unshift(cur.pop());
      pages.push(cur);
      cur = [...carry, u];
      pc.innerHTML = cur.map(x => x.h).join("");
    }
    if (cur.length) pages.push(cur);
    box.remove();
    return pages.map(p => p.map(u => u.h).join(""));
  }

  async function wordExport(d, id) {
    if (!d) return;
    toast("Preparing Word file…");
    try {
      const { buildModuleDocx } = await import("./docx.js?v=1.27.4");
      const blob = await buildModuleDocx(d, st.settings, imgId => S.getImage(id, imgId));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `Module - ${d.cls} - ${d.subject} - ${d.month} ${d.session}.docx`;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      toast("Word file downloaded ✓", "ok");
    } catch (e) { console.error(e); toast("Couldn't create the Word file: " + e.message, "err"); }
  }

  return { renderNew, renderList, openModule, cleanup, flush, hasUnsaved, printModule };
}
