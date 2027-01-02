import * as S from "./store.js?v=1.27.4";
import { APP_VERSION } from "./version.js?v=1.27.4";
import { renderSheet, fitSheet, printedOn } from "./print.js?v=1.27.4";
import { buildXlsx, downloadBlob } from "./xlsx.js?v=1.27.4";
import { initModules } from "./module.js?v=1.27.4";
import { initWorksheets } from "./ws.js?v=1.27.4";
import { initBreakdowns } from "./breakdown.js?v=1.27.4";
import { initVoice } from "./voice.js?v=1.27.4";
import { SUPER_EMAIL, PERMISSIONS } from "./config.js?v=1.27.4";

// ------------------------------------------------------------------ state
const st = {
  user: null,
  settings: null,
  settingsExists: false,
  view: "home",
  batchId: null,
  batch: null,
  unsubBatch: null,
  unsubList: null,
  unsubRoles: null,
  dirty: {},          // path -> value (not saved yet)
  saving: false,
  saveTimer: null,
  lastSel: JSON.parse(localStorage.getItem("sos_last_sel") || "{}"),
  listFilter: JSON.parse(localStorage.getItem("sos_list_filter") || "{}")
};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Roles: one Super Admin (everything), Admins (only what the Super Admin allows),
// Coordinators (view/print all) and Teachers (own work only).
const can = p => S.can(st.user, p);
const isSuper = () => S.isSuper(st.user);
const isStaff = () => S.seesAll(st.user);            // sees everyone's work
const isAdmin = () => can("editAll");                // may edit anyone's work
const canDelete = () => can("deleteWork");
const canAssign = () => isSuper() || (can("editAll") && can("users"));   // give work to another user
const SET_TABS = [["general", "General", "formSettings"], ["lists", "Class / Subject / Month", "lists"], ["columns", "Form Columns", "formSettings"], ["sigs", "Signatures", "formSettings"], ["module", "Class Module", "formSettings"], ["worksheet", "Worksheet", "formSettings"], ["breakdown", "Breakdown", "formSettings"], ["users", "Users", "users"], ["backup", "Backup", "backup"], ["log", "Delete Log", "super"]];
const myTabs = () => SET_TABS.filter(t => t[2] === "super" ? isSuper() : can(t[2]));
const ROLE_LABEL = { superadmin: "Super Admin", admin: "Admin", coordinator: "Coordinator", teacher: "Teacher" };
const visible = list => (list || []).filter(x => !x.hidden).map(x => x.name);
const pad = n => String(n).padStart(2, "0");
const weekLabel = w => "Week " + pad(w);
const rk = (w, u) => `w${w}u${u}`;

function toast(msg, type = "") {
  const t = $("#toast");
  t.textContent = msg; t.className = "toast show " + type;
  clearTimeout(t._t); t._t = setTimeout(() => t.className = "toast", 2600);
}
function modal(html, onMount) {
  $("#modalCard").innerHTML = html;
  // opened from a card's "PDF" button: the same preview, set up for saving a PDF
  if (st.pdfNext) {
    st.pdfNext = false;
    const h = $("#modalCard .pv-head h3"), btn = $("#modalCard .pv-actions .btn.primary");
    if (h && btn) {
      h.firstChild.textContent = "Save as PDF ";
      btn.textContent = "⬇ Save as PDF";
      h.closest(".pv-head").insertAdjacentHTML("afterend", `<p class="hint pdf-hint">Choose the options above, then click <b>Save as PDF</b>. In the window that opens set <b>Destination</b> to <b>Save as PDF</b> (on a phone: <b>Save as PDF</b> / <b>Download PDF</b>) and click <b>Save</b>.</p>`);
    }
  }
  $("#modal").hidden = false;
  document.body.classList.add("no-scroll");
  onMount && onMount($("#modalCard"));
}
function closeModal() {
  $("#modal").hidden = true; $("#modalCard").innerHTML = "";
  document.body.classList.remove("no-scroll");
}
$("#modal").addEventListener("click", e => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#modal").hidden) closeModal(); });

function confirmBox(title, text, okLabel = "Yes", danger = false) {
  return new Promise(res => {
    modal(`<h3>${esc(title)}</h3><p class="muted">${text}</p>
      <div class="modal-actions"><button class="btn ghost" data-x>Cancel</button>
      <button class="btn ${danger ? "danger" : "primary"}" data-ok>${esc(okLabel)}</button></div>`, c => {
      c.querySelector("[data-x]").onclick = () => { closeModal(); res(false); };
      c.querySelector("[data-ok]").onclick = () => { closeModal(); res(true); };
    });
  });
}

// Super Admin: fix the session / month / class / subject of a saved form
async function changeDetails(coll, id, d) {
  if (!isSuper()) return;
  const s = st.settings;
  const sel = (name, list, val) => {
    const names = list.map(x => x.name); if (val && !names.includes(val)) names.push(val);
    return `<label>${{ session: "Session", month: "Month", cls: "Class", subject: "Subject" }[name]}<select name="${name}">${names.map(n => `<option ${n === val ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>`;
  };
  const what = { sos: "SOS", modules: "class module", worksheets: "worksheet", breakdowns: "breakdown" }[coll];
  modal(`<h3>Change class / subject / month</h3>
    <p class="muted">Fix the details of this ${what}. Everything written in it stays the same.</p>
    <form id="chgForm" class="grid-2">${sel("session", s.sessions, d.session)}${sel("month", s.months, d.month)}${sel("cls", s.classes, d.cls)}${sel("subject", s.subjects, d.subject)}</form>
    <div class="modal-actions"><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-ok>Save changes</button></div>`, c => {
    c.querySelector("[data-x]").onclick = closeModal;
    c.querySelector("[data-ok]").onclick = async () => {
      const meta = Object.fromEntries(new FormData(c.querySelector("#chgForm")));
      if (["session", "month", "cls", "subject"].every(k => meta[k] === d[k])) return closeModal();
      const btn = c.querySelector("[data-ok]"); btn.disabled = true; btn.textContent = "Saving…";
      try {
        if (coll === "sos") await flushSave();
        if (coll === "modules") await M().flush();
        if (coll === "worksheets") await W().flush();
        if (coll === "breakdowns") await B().flush();
        const newId = await S.moveBatch(coll, id, meta);
        closeModal(); toast("Details changed ✓", "ok");
        if (coll === "sos") openBatch(newId);
        else if (coll === "modules") M().openModule(newId);
        else if (coll === "worksheets") W().openWorksheet(newId);
        else { st.bdOpen = meta; go("bnew"); }
      } catch (e) { btn.disabled = false; btn.textContent = "Save changes"; toast(e.message, "err"); }
    };
  });
}

// Duplicate an SOS / class module for another month or class.
// Month and class must be chosen again (they start empty), and the copy is
// refused if a form already exists for the new details.
// Only the Super Admin and teachers (their own work) can duplicate; Admins and Coordinators can't.
function canDuplicate(b) {
  if (!b) return false;
  if (isSuper()) return true;
  if (st.user.role !== "teacher") return false;
  return !b.createdBy || b.createdBy === st.user.uid;
}
function duplicateFlow(coll, id, d) {
  if (!canDuplicate(d)) return;
  const s = st.settings;
  const what = coll === "sos" ? "SOS" : "module", a = coll === "sos" ? "An" : "A";
  const sel = (name, label, list, val, req) => {
    const names = visible(list); if (val && !names.includes(val)) names.push(val);
    return `<label><span>${label}${req ? ' <span class="req">*</span>' : ""}</span><select name="${name}" required>
      <option value="" disabled ${val ? "" : "selected"}>Select ${label.toLowerCase()}</option>
      ${names.map(n => `<option ${n === val ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>`;
  };
  modal(`<h3>Duplicate ${what}</h3>
    <p class="muted">Make a copy of <b>${esc(d.cls)} · ${esc(d.subject)} · ${esc(d.month)}</b> with everything written in it. Choose the new month and class, then update what is different.</p>
    <form id="dupForm" class="grid-2">
      ${sel("session", "Session", s.sessions, d.session)}
      ${sel("subject", coll === "sos" ? "Subject" : "Module (subject)", s.subjects, d.subject)}
      ${sel("month", "Month", s.months, "", true)}
      ${sel("cls", "Class", s.classes, "", true)}
    </form>
    <p class="dup-msg" id="dupMsg" hidden></p>
    <div class="modal-actions"><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-ok>Duplicate</button></div>`, c => {
    const msg = t => { const m = c.querySelector("#dupMsg"); m.innerHTML = t; m.hidden = !t; };
    c.querySelector("[data-x]").onclick = closeModal;
    c.querySelectorAll("select").forEach(el => el.onchange = () => msg(""));
    c.querySelector("[data-ok]").onclick = async () => {
      const meta = Object.fromEntries(new FormData(c.querySelector("#dupForm")));
      if (!meta.session || !meta.subject || !meta.month || !meta.cls) return msg("Please select the month and class for the copy.");
      if (["session", "month", "cls", "subject"].every(k => meta[k] === d[k]))
        return msg(`This is the same month and class as the original. Please choose a different month or class.`);
      const btn = c.querySelector("[data-ok]"); btn.disabled = true; btn.textContent = "Copying…";
      try {
        if (coll === "sos" && st.batchId === id) await flushSave();
        if (coll === "modules") await M().flush();
        const keepOwner = isSuper() && d.createdBy && d.createdBy !== st.user.uid;
        const newId = await S.copyBatch(coll, id, meta, keepOwner);
        closeModal();
        toast("Copy created ✓ Please update it for " + meta.month, "ok");
        if (coll === "sos") openBatch(newId); else M().openModule(newId);
      } catch (e) {
        btn.disabled = false; btn.textContent = "Duplicate";
        const lbl = `<b>${esc(meta.cls)} · ${esc(meta.subject)} · ${esc(meta.month)} ${esc(meta.session)}</b>`;
        if (e.code === "same") return msg(esc(e.message));
        if (e.code === "taken") return msg(`${a} ${what} for ${lbl} has already been created by another teacher. Please choose a different month or class, or contact the Admin.`);
        if (e.code === "exists") return msg(`${a} ${what} for ${lbl} already exists. Open that one from the Saved list, or choose a different month or class.`);
        console.error(e); msg("Could not copy: " + esc(e.message || e));
      }
    };
  });
}

// Super Admin: give one SOS / module / worksheet to another user
function oneShotRoles() {
  return new Promise(res => { let done = false; const un = S.watchRoles(l => { if (done) return; done = true; setTimeout(() => un && un(), 0); res(l); }); });
}
const ROLE_SHORT = { superadmin: "Super Admin", admin: "Admin", coordinator: "Coordinator", teacher: "Teacher" };
const userItem = r => ({ value: r.email, label: r.name || S.usernameOf(r), sub: `${S.usernameOf(r)} · ${ROLE_SHORT[r.role] || r.role || ""}` });
// Searchable list to pick one item: type to filter, tap to choose
function picker(host, items, { placeholder = "Search name or username…", onChange } = {}) {
  host.innerHTML = `<div class="upick"><input type="search" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false"><div class="upick-list" role="listbox"></div></div>`;
  const inp = host.querySelector("input"), list = host.querySelector(".upick-list");
  let sel = "";
  const draw = () => {
    const q = inp.value.trim().toLowerCase();
    const shown = items.filter(it => !q || (it.label + " " + (it.sub || "")).toLowerCase().includes(q));
    list.innerHTML = shown.length ? shown.slice(0, 200).map(it => `<button type="button" class="upick-it ${it.value === sel ? "on" : ""}" data-v="${esc(it.value)}"><b>${esc(it.label)}</b>${it.sub ? `<span>${esc(it.sub)}</span>` : ""}</button>`).join("")
      : `<div class="muted upick-none">No match</div>`;
  };
  inp.addEventListener("input", draw);
  list.addEventListener("click", e => {
    const b = e.target.closest("[data-v]"); if (!b) return;
    sel = b.dataset.v; draw(); onChange && onChange(sel);
  });
  draw();
  return {
    get value() { return sel; },
    setItems(next) { items = next; if (!items.some(i => i.value === sel)) sel = ""; draw(); },
    clear() { sel = ""; inp.value = ""; draw(); }
  };
}
async function assignFlow(coll, id, b) {
  const users = (await oneShotRoles()).filter(r => r.email !== b.ownerEmail).sort((x, y) => (x.name || x.email).localeCompare(y.name || y.email));
  const what = { sos: "SOS", modules: "class module", worksheets: "worksheet", breakdowns: "breakdown" }[coll];
  modal(`<h3>Give this ${what} to another user</h3>
    <p class="muted"><b>${esc([b.cls, b.subject, b.title, b.month].filter(Boolean).join(" · "))}</b><br>Now with: <b>${esc(b.teacherName || b.ownerEmail || "—")}</b></p>
    <label>Give to</label><div id="asTo"></div>
    <p class="hint">It will appear in their Saved list right away.</p>
    <div class="modal-actions"><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-ok>Give</button></div>`, c => {
    const pk = picker(c.querySelector("#asTo"), users.map(userItem));
    setTimeout(() => c.querySelector("#asTo input").focus(), 50);
    c.querySelector("[data-x]").onclick = closeModal;
    c.querySelector("[data-ok]").onclick = async () => {
      const to = users.find(r => r.email === pk.value);
      if (!to) return toast("Choose a user", "err");
      try { await S.assignDoc(coll, id, to); closeModal(); toast(`Given to ${to.name || S.usernameOf(to)} ✓`, "ok"); }
      catch (err) { toast(err.message, "err"); }
    };
  });
}

// ---------------------------------------------------------------- saving less often
// Typing is kept on this device at once; it goes to the database when leaving the
// form, switching tab/app, closing, printing or submitting, or at most once a minute.
function flushAll() {
  try { flushSave(); } catch {}
  try { _M && _M.flush(); } catch {}
  try { _W && _W.flush(); } catch {}
  try { _B && _B.flush(); } catch {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushAll(); });
window.addEventListener("pagehide", flushAll);

// Sync status: changes kept on this device until the server confirms them
{
  let since = 0, timer = null;
  const bar = document.createElement("div");
  bar.id = "syncBar"; bar.hidden = true; document.body.appendChild(bar);
  const show = (html, cls) => { bar.className = "sync-bar " + cls; bar.innerHTML = html; bar.hidden = false; };
  S.onSync(({ pending, error }) => {
    clearTimeout(timer);
    if (error === "quota") {
      return show(`<b>Database daily limit reached.</b> Your typing is kept safely on this device and will be sent automatically after 1 PM (Pakistan time). Please keep using this same browser and don't clear its history or data.`, "err");
    }
    if (pending > 0) {
      since = since || Date.now();
      timer = setTimeout(() => show("⏳ Saved on this device · sending to the server…", "wait"), Math.max(0, 5000 - (Date.now() - since)));
      return;
    }
    since = 0; bar.hidden = true;
  });
}

// Printing waits until the print fonts (and the Urdu font, when there is Urdu) are ready
{
  const nativePrint = window.print.bind(window);
  window.print = async () => {
    try {
      const root = document.getElementById("printRoot");
      const loads = [document.fonts.load('400 12px "SOS Print"'), document.fonts.load('700 12px "SOS Print"')];
      if (/[\u0600-\u06FF]/.test(root?.textContent || "")) loads.push(document.fonts.load('400 12px "SOS Print"', "اردو"), document.fonts.load('700 12px "SOS Print"', "اردو"));
      await Promise.race([Promise.all(loads), new Promise(r => setTimeout(r, 15000))]);
      await document.fonts.ready;
    } catch {}
    nativePrint();
  };
}

// ------------------------------------------------------------------ class modules
let _M = null;
const M = () => _M || (_M = initModules({ $, $$, esc, toast, modal, closeModal, confirmBox, go, st, isAdmin, isStaff, isSuper, canDelete, canAssign, assignFlow, changeDetails, duplicateFlow, canDuplicate, statusBadge, visible }));
let _W = null;
const W = () => _W || (_W = initWorksheets({ $, $$, esc, toast, modal, closeModal, confirmBox, go, st, isAdmin, isStaff, isSuper, canDelete, canAssign, assignFlow, changeDetails, statusBadge, visible }));
let _B = null;
const B = () => _B || (_B = initBreakdowns({ $, $$, esc, toast, modal, closeModal, confirmBox, go, st, isAdmin, isStaff, isSuper, canDelete, canAssign, assignFlow, changeDetails, statusBadge, visible }));

// Sections and their New / Saved tabs
const SECTIONS = {
  sos: { views: ["home", "list", "editor"], tabs: [["home", "＋ New SOS"], ["list", "Saved SOS"]] },
  mod: { views: ["modules", "mlist", "meditor"], tabs: [["modules", "＋ New Module"], ["mlist", "Saved Modules"]] },
  ws: { views: ["wnew", "wlist", "weditor"], tabs: [["wnew", "＋ New Worksheet"], ["wlist", "Saved Worksheets"]] },
  bd: { views: ["bnew", "blist", "breport"], tabs: [["bnew", "＋ New Breakdown"], ["blist", "Saved Breakdowns"], ["breport", "📅 Year Report"]] },
  settings: { views: ["settings"], tabs: [] }
};
const sectionOf = v => Object.keys(SECTIONS).find(k => SECTIONS[k].views.includes(v)) || "sos";

// ------------------------------------------------------------------ update check
function safeReload() {
  try { flushAll(); } catch {}
  setTimeout(() => location.reload(), 600);
}
// Browsers cache files; when a new version is published, offer a refresh.
async function checkForUpdate() {
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return;
    const { version } = await r.json();
    if (version && version !== APP_VERSION && !document.getElementById("updBar")) {
      // Everyone should run the newest version (older ones saved far too often).
      // The page refreshes by itself at the next safe moment: when the app is in the
      // background, or when moving to another page of the app.
      st.updatePending = true;
      if (document.hidden) return safeReload();
      const bar = document.createElement("div");
      bar.id = "updBar"; bar.className = "upd-bar";
      bar.innerHTML = `<span>A new version of the app is available.</span><button class="btn sm primary">Refresh now</button>`;
      bar.querySelector("button").onclick = async () => { await flushSave(); location.reload(); };
      document.body.appendChild(bar);
    }
  } catch {}
}
setTimeout(checkForUpdate, 3000);
setInterval(checkForUpdate, 5 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkForUpdate(); else if (st.updatePending) safeReload(); });

// ------------------------------------------------------------------ boot
initVoice({ toast });

// ------------------------------------------------------------------ install as an app (PWA)
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let installEvt = null;
if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; refreshInstallUI(); });
addEventListener("appinstalled", () => { installEvt = null; refreshInstallUI(); toast("App installed ✓ Open it from your home screen.", "ok"); });
const canOfferInstall = () => !isStandalone() && (installEvt || isIOS());
function refreshInstallUI() {
  $$(".install-btn").forEach(b => b.hidden = !canOfferInstall());
  const bar = $("#installBar");
  if (bar) bar.hidden = !(canOfferInstall() && st.user && !localStorage.getItem("install_dismissed") && matchMedia("(max-width: 900px)").matches);
}
async function installApp() {
  if (installEvt) {
    installEvt.prompt();
    const { outcome } = await installEvt.userChoice.catch(() => ({}));
    if (outcome === "accepted") installEvt = null;
    refreshInstallUI();
    return;
  }
  if (isIOS()) {
    modal(`<h3>Install on iPhone / iPad</h3>
      <ol class="ios-steps">
        <li>Open this page in <b>Safari</b>.</li>
        <li>Tap the <b>Share</b> button <span class="ios-share">⬆︎</span> at the bottom of the screen.</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
        <li>Tap <b>Add</b>. The <b>TRS SOS</b> icon appears on your home screen.</li>
      </ol>
      <div class="modal-actions"><button class="btn primary" data-x>OK</button></div>`, c => c.querySelector("[data-x]").onclick = closeModal);
    return;
  }
  modal(`<h3>Install the app</h3>
    <p class="muted">Open the browser menu <b>⋮</b> and tap <b>Install app</b> or <b>Add to Home screen</b>.</p>
    <div class="modal-actions"><button class="btn primary" data-x>OK</button></div>`, c => c.querySelector("[data-x]").onclick = closeModal);
}
document.addEventListener("click", e => {
  if (e.target.closest(".install-btn")) installApp();
  if (e.target.closest("#installNow")) installApp();
  if (e.target.closest("#installLater")) { localStorage.setItem("install_dismissed", "1"); refreshInstallUI(); }
});

(async function boot() {
  const mode = await S.init();
  $("#demoBanner").hidden = mode !== "local";
  S.onAuth((u, reason) => {
    st.user = u;
    if (!u) { cleanupWatchers(); renderLogin(); if (reason === "no-role") toast("This account has not been given access yet. Please contact the Admin.", "err"); return; }
    startApp();
  });
})();

let unsubSettings = null;
function startApp() {
  setTimeout(refreshInstallUI, 1500);
  $("#topbar").hidden = false;
  $("#roleChip").textContent = ROLE_LABEL[st.user.role] || "Teacher";
  $("#roleChip").className = "role-chip " + st.user.role;
  $("#roleChip").title = "App version " + APP_VERSION;
  $$(".staff-admin").forEach(b => b.hidden = !myTabs().length);
  if (unsubSettings) unsubSettings();
  let first = true;
  let lastJSON = "";
  unsubSettings = S.watchSettings(async (s, exists) => {
    const j = JSON.stringify(s);
    if (!first && j === lastJSON) return;      // same settings (e.g. cached then live): don't re-draw
    lastJSON = j;
    st.settings = s; st.settingsExists = exists;
    $("#brandSchool").textContent = s.schoolName;
    if (!exists && isSuper()) { try { await S.saveSettings(s); } catch (e) { console.warn(e); } }
    if (first) {
      first = false;
      // Every login / app start opens the New SOS page (after an automatic update: the page they were going to)
      const after = sessionStorage.getItem("after_update_view"); sessionStorage.removeItem("after_update_view");
      go(["home", "list", "modules", "mlist", "wnew", "wlist", "bnew", "blist", "breport", "settings"].includes(after) ? after : "home");
    } else if (st.view === "editor" && st.batch) {
      renderEditor(true);
    } else if (st.view === "home") renderHome();
    else if (st.view === "modules") M().renderNew();
    else if (st.view === "mlist") M().renderList();
    else if (st.view === "wnew") W().renderNew();
    else if (st.view === "wlist") W().renderList();
    else if (st.view === "blist") B().renderList();
    else if (st.view === "breport") B().renderReport();
  });
}
function cleanupWatchers() {
  [st.unsubBatch, st.unsubList, st.unsubRoles, unsubSettings].forEach(f => f && f());
  st.unsubBatch = st.unsubList = st.unsubRoles = unsubSettings = null;
  $("#topbar").hidden = true;
}

$("#logoutBtn").onclick = async () => {
  if (Object.keys(st.dirty).length) await flushSave();
  await M().flush();
  await W().flush();
  if (_B) await _B.flush();
  await S.signOut();
};
$("#subnav").addEventListener("click", async e => {
  const b = e.target.closest("[data-view]"); if (!b) return;
  go(b.dataset.view);
});
$("#nav").addEventListener("click", async e => {
  const b = e.target.closest("[data-view]"); if (!b) return;
  if (Object.keys(st.dirty).length) await flushSave();
  await M().flush();
  await W().flush();
  if (_B) await _B.flush();
  go(b.dataset.view);
});
window.addEventListener("beforeunload", e => {
  if (Object.keys(st.dirty).length || st.saving || (_M && _M.hasUnsaved()) || (_W && _W.hasUnsaved()) || (_B && _B.hasUnsaved())) { e.preventDefault(); e.returnValue = ""; }
});

function go(view) {
  if (st.updatePending && st.user) { st.updatePending = false; flushAll(); sessionStorage.setItem("after_update_view", view); return setTimeout(() => location.reload(), 600); }
  // leaving a form: send its changes to the database now
  if (view !== "editor" && st.batchId && Object.keys(st.dirty || {}).length) flushSave();
  if (_M && view !== st.view && ["modules", "mlist", "meditor"].includes(st.view)) _M.flush();
  if (_W && view !== st.view && ["wnew", "wlist", "weditor"].includes(st.view)) _W.flush();
  if (view !== "editor") {
    if (st.unsubBatch) { st.unsubBatch(); st.unsubBatch = null; }
    st.batch = null; st.batchId = null;
  }
  if (view !== "list" && st.unsubList) { st.unsubList(); st.unsubList = null; }
  if (view !== "settings" && st.unsubRoles) { st.unsubRoles(); st.unsubRoles = null; }
  if (_M && view !== st.view && ["modules", "mlist", "meditor"].includes(st.view)) _M.cleanup();
  if (_W && view !== st.view && ["wnew", "wlist", "weditor"].includes(st.view)) _W.cleanup();
  if (_B && ["bnew", "blist", "breport"].includes(st.view)) { _B.flush(); _B.cleanup(); }
  st.view = view;
  const sec = sectionOf(view);
  $$(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.sec === sec));
  const sub = $("#subnav"), tabs = SECTIONS[sec].tabs, inEditor = ["editor", "meditor", "weditor"].includes(view);
  sub.hidden = !tabs.length || inEditor;
  sub.innerHTML = tabs.map(([v, l]) => `<button data-view="${v}" class="${v === view ? "on" : ""}">${l}</button>`).join("");
  if (!inEditor) history.replaceState(null, "", "#" + view);
  document.body.dataset.view = view;
  window.scrollTo(0, 0);
  ({ home: renderHome, list: renderList, settings: renderSettings, modules: () => M().renderNew(), mlist: () => M().renderList(), wnew: () => W().renderNew(), wlist: () => W().renderList(), bnew: () => { const o = st.bdOpen; st.bdOpen = null; B().renderNew(o); }, blist: () => B().renderList(), breport: () => B().renderReport() })[view]?.();
}

// ------------------------------------------------------------------ login
function renderLogin() {
  $("#topbar").hidden = true;
  document.body.dataset.view = "login";
  $("#view").innerHTML = `
  <section class="login">
    <div class="login-hero">
      <div class="logo big">SOS</div>
      <h1>${esc(st.settings?.schoolName || "The Royal School Gojra")}</h1>
      <p>Scheme of Studies — Monthly Work Sheet</p>
    </div>
    <div class="card login-card">
      <h2>Login</h2>
      <p class="muted">Teachers, coordinators and admins: sign in with your username and password.</p>
      <form id="loginForm" class="stack">
        <label>Username<input name="user" required autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="e.g. sana"></label>
        <label>Password<input type="password" name="password" required autocomplete="current-password" placeholder="••••••••"></label>
        <button class="btn primary block lg" type="submit">Login →</button>
        <button type="button" class="btn ghost block install-btn" hidden>📲 Install app on this phone</button>
        ${S.getMode() === "local" ? `<p class="hint">Demo mode: use username <b>admin</b> for Admin, any other name for Teacher. Any password works.</p>` : `<p class="hint">Don't have a username? Ask the school Admin.</p>`}
      </form>
    </div>
  </section>`;
  refreshInstallUI();
  $("#loginForm").onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = e.target.querySelector("button"); btn.disabled = true; btn.textContent = "Logging in…";
    try { await S.signIn(f.get("user"), f.get("password")); }
    catch (err) { toast(authError(err), "err"); btn.disabled = false; btn.textContent = "Login →"; }
  };
}
function authError(e) {
  const c = e?.code || "";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found")) return "Incorrect username or password";
  if (c.includes("operation-not-allowed")) return "Email/Password sign-in is not enabled in Firebase (see README)";
  if (c.includes("too-many-requests")) return "Too many failed attempts. Please try again later.";
  if (c.includes("network")) return "Please check your internet connection";
  return e?.message || "Login failed";
}

// ------------------------------------------------------------------ home (select)
function renderHome() {
  const s = st.settings; if (!s) return;
  const sessions = visible(s.sessions);
  // Month, class and subject always start empty so teachers must choose them.
  const opt = (list, val, ph) => `<option value="" disabled ${val ? "" : "selected"}>${ph}</option>` +
    list.map(v => `<option ${v === val ? "selected" : ""}>${esc(v)}</option>`).join("");
  $("#view").innerHTML = `
  <section class="container narrow">
    <div class="page-head">
      <h1>New / Open SOS</h1>
      <p class="muted">Select the session, class, subject and month. If an SOS already exists for this combination, it will open instead of creating a duplicate.</p>
    </div>
    <form class="card stack" id="selForm">
      <div class="grid-2">
        <label>Session<select name="session" required>${opt(sessions, sessions.length === 1 ? sessions[0] : "", "Select session")}</select></label>
        <label><span>Month <span class="req">*</span></span><select name="month" required>${opt(visible(s.months), "", "Select month")}</select></label>
        <label><span>Class <span class="req">*</span></span><select name="cls" required>${opt(visible(s.classes), "", "Select class")}</select></label>
        <label><span>Subject <span class="req">*</span></span><select name="subject" required>${opt(visible(s.subjects), "", "Select subject")}</select></label>
      </div>
      <button class="btn primary block lg" type="submit">Open SOS Sheet →</button>
    </form>
    <div class="tips card soft">
      <b>How it works</b>
      <ol>
        <li>Select the class, subject and month above.</li>
        <li>Enter the class work and homework for each unit. Your work is saved automatically as you type.</li>
        <li>When you're done, enter your name and click <b>Submit</b>.</li>
        <li>To make changes later, open it again from <b>Saved SOS</b>. Use <b>Print</b> to print it on A4.</li>
      </ol>
    </div>
  </section>`;
  $("#selForm").onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    if (!f.session || !f.month || !f.cls || !f.subject) return toast("Please select the session, month, class and subject", "err");
    const id = S.batchId(f);
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true; btn.textContent = "Opening…";
    try {
      const r = await S.ensureBatch(id, { session: f.session, month: f.month, cls: f.cls, subject: f.subject });
      if (r === "taken") {
        btn.disabled = false; btn.textContent = "Open SOS Sheet →";
        return modal(`<h3>Already created by another teacher</h3><p class="muted">An SOS for <b>${esc(f.cls)} · ${esc(f.subject)} · ${esc(f.month)} ${esc(f.session)}</b> has already been created by another teacher, so you can't open it. Please check your selection, or contact the Admin.</p><div class="modal-actions"><button class="btn primary" onclick="document.getElementById('modal').click()">OK</button></div>`);
      }
      openBatch(id);
    } catch (err) {
      console.error(err); toast("Could not open: " + (err.message || err), "err");
      btn.disabled = false; btn.textContent = "Open SOS Sheet →";
    }
  };
}

// ------------------------------------------------------------------ editor
function openBatch(id) {
  go("editor");
  st.batchId = id; st.batch = null; st.dirty = {};
  history.replaceState(null, "", "#sos/" + encodeURIComponent(id));
  $("#view").innerHTML = `<div class="container"><div class="loading">Loading SOS…</div></div>`;
  if (st.unsubBatch) st.unsubBatch();
  let first = true;
  st.unsubBatch = S.watchBatch(id, (b, pending, err) => {
    if (err) {
      const denied = err.code === "permission-denied";
      $("#view").innerHTML = `<div class="container narrow"><div class="card"><h3>${denied ? "You don't have access to this SOS" : "Could not load this SOS"}</h3><p class="muted">${denied ? "Teachers can only open their own SOS sheets." : esc(err.message)}</p><button class="btn primary" id="errBack">Back to Saved SOS</button></div></div>`;
      $("#errBack").onclick = () => go("list");
      return;
    }
    if (b && !isStaff() && b.createdBy && b.createdBy !== st.user.uid) {
      $("#view").innerHTML = `<div class="container narrow"><div class="card"><h3>You don't have access to this SOS</h3><p class="muted">Teachers can only open their own SOS sheets.</p><button class="btn primary" id="errBack">Back to Saved SOS</button></div></div>`;
      $("#errBack").onclick = () => go("list");
      return;
    }
    if (!b) {
      if (first) $("#view").innerHTML = `<div class="container narrow"><div class="card"><h3>SOS not found</h3><p class="muted">It may have been deleted.</p><button class="btn primary" onclick="location.hash='home';location.reload()">Back</button></div></div>`;
      else { toast("This SOS has been deleted", "err"); go("list"); }
      return;
    }
    st.batch = b;
    if (first) {
      first = false; renderEditor();
      if (!b.teacherName && st.user.role === "teacher" && b.createdBy === st.user.uid && st.user.name && canEdit(b)) markDirty("teacherName", st.user.name);
    }
    else applyRemote(b);
  });
}

// Admin: edit anything. Coordinator: view and print only.
// Teacher: own SOS, any time (printing does not lock it).
function canEdit(b = st.batch) {
  if (!b) return false;
  if (isAdmin()) return true;
  if (st.user.role === "coordinator") return false;
  if (b.createdBy && b.createdBy !== st.user.uid) return false;
  if (b.status === "submitted" && !st.settings.teacherCanEditSubmitted) return false;
  return true;
}
function getVal(path) {
  if (path in st.dirty) return st.dirty[path];
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), st.batch) ?? "";
}
function textCols() { return st.settings.columns.filter(c => c.show && !["date", "week", "unit"].includes(c.key)); }

function statusBadge(s) {
  const m = { draft: ["Draft", "draft"], submitted: ["Submitted", "submitted"], locked: ["Submitted", "submitted"] };
  const [l, c] = m[s] || m.draft;
  return `<span class="badge ${c}">${l}</span>`;
}

function renderEditor(keepScroll) {
  const b = st.batch, s = st.settings; if (!b) return;
  st.renderedStatus = b.status;
  const y = window.scrollY;
  const editable = canEdit();
  const cols = textCols();
  const open = JSON.parse(sessionStorage.getItem("open_" + st.batchId) || "null") || [1];

  let weeksHtml = "";
  for (let w = 1; w <= s.weeks; w++) {
    let filled = 0, units = "";
    for (let u = 1; u <= s.unitsPerWeek; u++) {
      const key = rk(w, u);
      const any = cols.some(c => String(getVal(`rows.${key}.${c.key}`)).trim());
      if (any) filled++;
      units += `
        <div class="unit ${any ? "filled" : ""}" data-unit="${key}">
          <div class="unit-head">
            <span class="unit-no">Unit ${u}</span>
          </div>
          <div class="unit-fields cols-${Math.min(cols.length, 3)}">
            ${cols.map(c => `
              <label class="fld"><span>${esc(c.label)}</span>
                <textarea rows="2" data-path="rows.${key}.${c.key}" placeholder="${esc(c.label)}…" ${editable ? "" : "disabled"}>${esc(getVal(`rows.${key}.${c.key}`))}</textarea>
              </label>`).join("")}
          </div>
        </div>`;
    }
    const isOpen = open.includes(w);
    weeksHtml += `
      <section class="week ${isOpen ? "open" : ""}" data-week="${w}">
        <button class="week-head" type="button">
          <span class="week-title">${weekLabel(w)}</span>
          <span class="week-meta"><span class="prog" data-prog="${w}">${filled}/${s.unitsPerWeek} units</span><span class="chev">▾</span></span>
        </button>
        <div class="week-body">${units}</div>
      </section>`;
  }

  $("#view").innerHTML = `
  <section class="container editor">
    <div class="ed-head card">
      <div class="ed-title">
        <div>
          <div class="crumbs"><a href="#list" data-go="list">Saved SOS</a> / ${esc(b.session)}</div>
          <h1>${esc(b.cls)} · ${esc(b.subject)} · ${esc(b.month)}</h1>
          ${isSuper() ? `<button type="button" class="btn sm ghost chg-btn" id="chgDetails">✎ Change class / subject / month</button>` : ""}
        </div>
        <div class="ed-status">${statusBadge(b.status)}<span class="save-state" id="saveState">${S.getMode() === "local" ? "Saved locally" : "All changes saved"}</span></div>
      </div>
      <div class="chips">
        <span class="chip"><b>Session</b> ${esc(b.session)}</span>
        <span class="chip"><b>Class</b> ${esc(b.cls)}</span>
        <span class="chip"><b>Subject</b> ${esc(b.subject)}</span>
        <span class="chip"><b>Month</b> ${esc(b.month)}</span>
        ${b.teacherName ? `<span class="chip"><b>Teacher</b> ${esc(b.teacherName)}</span>` : ""}
      </div>
      ${!editable && st.user.role === "teacher" ? `<div class="notice">Changes are not allowed after submission. Please contact the Admin.</div>` : ""}
      <p class="hint">Fill in Day &amp; Date by hand on the printed sheet.</p>
      <div class="ed-tools">
        <button class="btn ghost sm" id="expandAll">Expand all</button>
        <button class="btn ghost sm" id="collapseAll">Collapse all</button>
      </div>
    </div>

    <div class="weeks">${weeksHtml}</div>

    <div class="card submit-card">
      <div class="grid-2">
        <label><span>Teacher Name <span class="req">*</span></span>
          <input id="teacherName" placeholder="Teacher's full name" value="${esc(getVal("teacherName") || (st.user.role === "teacher" && b.createdBy === st.user.uid ? st.user.name : "") || "")}" ${editable && (isAdmin() || !st.user.name) ? "" : "readonly"} ${editable ? "" : "disabled"}>
        </label>
        <div class="submit-info muted">${b.submittedAt || b.status !== "draft" ? `Last submitted by <b>${esc(b.teacherName || "—")}</b>${b.submittedAt ? " on " + new Date(S.tsToMs(b.submittedAt)).toLocaleString() : ""}` : "When you're done, click Submit. You can still edit and print it any time."}</div>
      </div>
    </div>
  </section>

  <div class="actionbar">
    <div class="ab-inner">
      <button class="btn ghost" id="backBtn">← Back</button>
      <div class="ab-right">
        <button class="btn ghost" id="previewBtn">🖨 Print</button>
        ${editable ? `<button class="btn primary" id="submitBtn">${b.status === "draft" ? "Submit" : "Re-submit"}</button>` : ""}
      </div>
    </div>
  </div>`;

  if (keepScroll) window.scrollTo(0, y);
  bindEditor();
}

function bindEditor() {
  const v = $("#view");
  v.querySelector("[data-go=list]").onclick = async e => { e.preventDefault(); await flushSave(); go("list"); };
  $$(".week-head", v).forEach(h => h.onclick = () => {
    h.parentElement.classList.toggle("open"); rememberOpen();
  });
  $("#expandAll").onclick = () => { $$(".week", v).forEach(w => w.classList.add("open")); rememberOpen(); };
  $("#collapseAll").onclick = () => { $$(".week", v).forEach(w => w.classList.remove("open")); rememberOpen(); };

  v.addEventListener("input", e => {
    const el = e.target;
    if (el.id === "teacherName") return markDirty("teacherName", el.value);
    if (el.dataset.path) {
      markDirty(el.dataset.path, el.value);
      if (el.tagName === "TEXTAREA") autoGrow(el);
      refreshUnitState(el.closest(".unit"));
    }
  });
  $$("textarea", v).forEach(autoGrow);

  $("#backBtn").onclick = async () => { await flushSave(); go("list"); };
  if ($("#chgDetails")) $("#chgDetails").onclick = () => changeDetails("sos", st.batchId, st.batch);
  if ($("#dupBtn")) $("#dupBtn").onclick = () => duplicateFlow("sos", st.batchId, st.batch);
  $("#previewBtn").onclick = async () => { await flushSave(); openPreview(st.batch, st.batchId); };
  $("#submitBtn") && ($("#submitBtn").onclick = submitFlow);
}
function rememberOpen() {
  const open = $$(".week.open").map(w => +w.dataset.week);
  sessionStorage.setItem("open_" + st.batchId, JSON.stringify(open));
}
function autoGrow(t) { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight + 2, 260) + "px"; }
function refreshUnitState(unitEl) {
  if (!unitEl) return;
  const any = $$("textarea", unitEl).some(t => t.value.trim());
  unitEl.classList.toggle("filled", any);
  const wEl = unitEl.closest(".week");
  const n = $$(".unit.filled", wEl).length;
  wEl.querySelector(".prog").textContent = `${n}/${st.settings.unitsPerWeek} units`;
}

function setSaveState(txt, cls = "") {
  const e = $("#saveState"); if (e) { e.textContent = txt; e.className = "save-state " + cls; }
}
function markDirty(path, val) {
  st.dirty[path] = val;
  setSaveState("Saved on this device", "busy");
  clearTimeout(st.draftTimer);
  st.draftTimer = setTimeout(() => S.draftSave("sos", st.batchId, st.dirty), 800);
  if (!st.saveTimer) st.saveTimer = setTimeout(flushSave, 60000);   // at most once a minute while typing
}
function scheduleSave(ms) {
  clearTimeout(st.saveTimer);
  st.saveTimer = setTimeout(flushSave, ms);
}
async function flushSave() {
  clearTimeout(st.saveTimer); st.saveTimer = null;
  if (!st.batchId || !Object.keys(st.dirty).length) return;
  if (st.saving) { await new Promise(r => setTimeout(r, 200)); return flushSave(); }
  const changes = { ...st.dirty };
  st.saving = true;
  try {
    await S.updateBatch(st.batchId, changes);
    for (const [k, v] of Object.entries(changes)) if (st.dirty[k] === v) delete st.dirty[k];
    S.draftClear("sos", st.batchId, Object.keys(changes).filter(k => !(k in st.dirty)));
    if (!Object.keys(st.dirty).length) setSaveState(navigator.onLine ? "All changes saved ✓" : "Saved offline — will sync", "ok");
  } catch (e) {
    console.error(e);
    setSaveState("Save failed — retrying", "err");
    toast(e.code === "permission-denied" ? "You don't have permission to change this SOS" : "Couldn't save. Retrying…", "err");
    if (e.code !== "permission-denied") setTimeout(flushSave, 30000);
    else st.dirty = {};
  } finally { st.saving = false; }
}

// Show live changes from other teachers/devices without touching the field being edited
function applyRemote(b) {
  if (st.renderedStatus !== b.status) return renderEditor(true);
  const active = document.activeElement;
  $$("[data-path]").forEach(el => {
    const p = el.dataset.path;
    if (p in st.dirty || el === active) return;
    const val = p.split(".").reduce((o, k) => (o == null ? undefined : o[k]), b) ?? "";
    if (el.value !== val) {
      el.value = val;
      if (el.tagName === "TEXTAREA") { autoGrow(el); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1200); }
      refreshUnitState(el.closest(".unit"));
    }
  });
  const tn = $("#teacherName");
  if (tn && tn !== active && !("teacherName" in st.dirty) && tn.value !== (b.teacherName || "")) tn.value = b.teacherName || "";
}

async function submitFlow() {
  const tn = $("#teacherName");
  const name = tn.value.trim();
  if (!name) {
    tn.focus(); tn.classList.add("invalid"); setTimeout(() => tn.classList.remove("invalid"), 1500);
    toast("Please enter your name before submitting", "err");
    tn.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const cols = textCols();
  let filled = 0;
  for (let w = 1; w <= st.settings.weeks; w++) for (let u = 1; u <= st.settings.unitsPerWeek; u++)
    if (cols.some(c => String(getVal(`rows.${rk(w, u)}.${c.key}`)).trim())) filled++;
  const ok = await confirmBox("Submit SOS?",
    `<b>${esc(st.batch.cls)} · ${esc(st.batch.subject)} · ${esc(st.batch.month)}</b><br>Teacher: <b>${esc(name)}</b><br>${filled} units filled.<br><br>You can still open it from Saved SOS and make changes after submitting${st.settings.teacherCanEditSubmitted ? "" : " (if the admin allows it)"}.`, "Submit");
  if (!ok) return;
  st.dirty.teacherName = name;
  await flushSave();
  try {
    await S.updateBatch(st.batchId, {
      status: "submitted", teacherName: name,
      submittedAt: S.getMode() === "local" ? Date.now() : new Date()
    });
    toast("SOS submitted ✓", "ok");
    go("list");
  } catch (e) { toast("Submit failed: " + e.message, "err"); }
}

// ------------------------------------------------------------------ excel export
const STATUS_LABEL = { draft: "Draft", submitted: "Submitted", locked: "Submitted" };
function fmtTime(t) { const ms = S.tsToMs(t); return ms ? new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : ""; }
function sortBatches(list) {
  const s = st.settings, ord = a => (a || []).map(x => x.name);
  const se = ord(s.sessions), mo = ord(s.months), co = ord(s.classes), so = ord(s.subjects);
  const ix = (arr, v) => { const i = arr.indexOf(v); return i < 0 ? 999 : i; };
  return [...list].sort((a, b) => (ix(se, a.session) - ix(se, b.session)) || (ix(mo, a.month) - ix(mo, b.month)) ||
    (ix(co, a.cls) - ix(co, b.cls)) || (ix(so, a.subject) - ix(so, b.subject)));
}
function exportExcel(list, filename) {
  const s = st.settings;
  const cols = textCols();
  const batches = sortBatches(list);
  if (!batches.length) return toast("Nothing to export", "err");
  const total = s.weeks * s.unitsPerWeek;
  const summary = [["Session", "Month", "Class", "Subject", "Teacher", "Status", "Units filled", "Total units", "Last updated", "Submitted on"]];
  const data = [["Session", "Month", "Class", "Subject", "Teacher", "Status", "Week", "Unit", ...cols.map(c => c.label)]];
  for (const b of batches) {
    let n = 0;
    for (let w = 1; w <= s.weeks; w++) for (let u = 1; u <= s.unitsPerWeek; u++) {
      const r = b.rows?.[rk(w, u)] || {};
      const vals = cols.map(c => String(r[c.key] || "").trim());
      if (vals.some(Boolean)) {
        n++;
        data.push([b.session, b.month, b.cls, b.subject, b.teacherName || "", STATUS_LABEL[b.status] || "Draft", weekLabel(w), u, ...vals]);
      }
    }
    summary.push([b.session, b.month, b.cls, b.subject, b.teacherName || "", STATUS_LABEL[b.status] || "Draft", n, total, fmtTime(b.updatedAt), fmtTime(b.submittedAt)]);
  }
  const blob = buildXlsx([
    { name: "Summary", rows: summary, widths: [11, 12, 12, 18, 22, 18, 12, 11, 20, 20] },
    { name: "SOS Data", rows: data, widths: [11, 12, 12, 18, 22, 18, 10, 7, ...cols.map(() => 45)] }
  ]);
  downloadBlob(blob, filename);
  toast(`Excel downloaded: ${batches.length} SOS ✓`, "ok");
}

// ------------------------------------------------------------------ list
function renderList() {
  const s = st.settings; if (!s) return;
  const f = st.listFilter;
  const sessions = s.sessions.map(x => x.name);
  if (!f.session || !sessions.includes(f.session)) f.session = visible(s.sessions)[0] || sessions[0];
  const opt = (list, val, all) => `<option value="">${all}</option>` + list.map(v => `<option ${v === val ? "selected" : ""}>${esc(v)}</option>`).join("");
  $("#view").innerHTML = `
  <section class="container">
    <div class="page-head row">
      <div><h1>Saved SOS</h1><p class="muted">${isStaff() ? "All teachers' SOS sheets. Open, edit or print them." : "Your SOS sheets. Open, edit or print them."}</p></div>
      <div class="head-actions">
        <button class="btn ghost" data-xlsx>⬇ Export Excel</button>
        <button class="btn primary" data-new>＋ New SOS</button>
      </div>
    </div>
    <div class="card filters">
      <select data-f="session">${sessions.map(v => `<option ${v === f.session ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>
      <select data-f="month">${opt(s.months.map(x => x.name), f.month, "All months")}</select>
      <select data-f="cls">${opt(s.classes.map(x => x.name), f.cls, "All classes")}</select>
      <select data-f="subject">${opt(s.subjects.map(x => x.name), f.subject, "All subjects")}</select>
      <select data-f="status">${opt(["draft", "submitted"], f.status, "All status")}</select>
      ${isStaff() ? `<input data-f="q" type="search" placeholder="Search teacher…" value="${esc(f.q || "")}">` : ""}
    </div>
    <div class="stats" id="stats"></div>
    <div id="listBody"><div class="loading">Loading…</div></div>
  </section>`;
  $("[data-new]").onclick = () => go("home");
  let all = [], shown = [];
  $("[data-xlsx]").onclick = () => exportExcel(shown, `SOS ${f.session}${f.month ? " " + f.month : ""}${f.cls ? " " + f.cls : ""}${f.subject ? " " + f.subject : ""}.xlsx`);
  const draw = () => {
    const ord = arr => (arr || []).map(x => x.name);
    const mo = ord(s.months), co = ord(s.classes), so = ord(s.subjects);
    const q = (f.q || "").toLowerCase();
    const rows = all.filter(b =>
      (!f.month || b.month === f.month) && (!f.cls || b.cls === f.cls) &&
      (!f.subject || b.subject === f.subject) && (!f.status || (b.status === "locked" ? "submitted" : b.status || "draft") === f.status) &&
      (!q || (b.teacherName || "").toLowerCase().includes(q)))
      .sort((a, b) => (mo.indexOf(a.month) - mo.indexOf(b.month)) || (co.indexOf(a.cls) - co.indexOf(b.cls)) || (so.indexOf(a.subject) - so.indexOf(b.subject)));
    shown = rows;
    const cnt = st2 => all.filter(b => ((b.status === "locked" ? "submitted" : b.status) || "draft") === st2).length;
    $("#stats").innerHTML = `
      <div class="stat"><b>${all.length}</b><span>Total</span></div>
      <div class="stat"><b>${cnt("draft")}</b><span>Draft</span></div>
      <div class="stat"><b>${cnt("submitted")}</b><span>Submitted</span></div>
      <div class="stat"><b>${all.filter(b => b.printedAt).length}</b><span>Printed</span></div>`;
    if (!rows.length) { $("#listBody").innerHTML = `<div class="empty card">No SOS found. Try changing the filters, or create a new SOS.</div>`; return; }
    $("#listBody").innerHTML = `<div class="blist">` + rows.map(b => {
      const t = S.tsToMs(b.updatedAt);
      const cols = textCols();
      let n = 0; const tot = s.weeks * s.unitsPerWeek;
      for (let w = 1; w <= s.weeks; w++) for (let u = 1; u <= s.unitsPerWeek; u++)
        if (cols.some(c => String(b.rows?.[rk(w, u)]?.[c.key] || "").trim())) n++;
      return `
      <div class="bitem card" data-id="${esc(b.id)}">
        <div class="bi-main" data-open>
          <div class="bi-title">${esc(b.cls)} · ${esc(b.subject)}</div>
          <div class="bi-sub">${esc(b.month)} · ${esc(b.session)}${b.teacherName ? " · " + esc(b.teacherName) : ""}</div>
          <div class="bi-meta">${statusBadge(b.status)}<span class="muted">${n}/${tot} units</span>${t ? `<span class="muted">· ${timeAgo(t)}</span>` : ""}</div>
          <div class="pbar"><i style="width:${Math.round(n / tot * 100)}%"></i></div>
        </div>
        <div class="bi-actions">
          <button class="btn sm primary" data-open>Open</button>
          <button class="btn sm ghost" data-print>Print</button>
          <button class="btn sm ghost" data-pdf title="Save as a PDF file">⬇ PDF</button>
          ${canDuplicate(b) ? `<button class="btn sm ghost" data-dup title="Copy this SOS to another month or class">⧉ Duplicate</button>` : ""}
          ${canAssign() ? `<button class="btn sm ghost" data-assign title="Give to another user">⇄ Assign</button>` : ""}
          ${canDelete() ? `<button class="btn sm ghost danger-t" data-del>Delete</button>` : ""}
        </div>
      </div>`;
    }).join("") + `</div>`;
  };
  const sub = () => {
    if (st.unsubList) st.unsubList();
    st.unsubList = S.watchBatches(f.session, (list, err) => {
      if (err) { $("#listBody").innerHTML = `<div class="card">Load error: ${esc(err.message)}</div>`; return; }
      all = list; draw();
    }, isStaff() ? null : st.user.uid);
  };
  sub();
  $$("[data-f]").forEach(el => el.addEventListener(el.tagName === "INPUT" ? "input" : "change", () => {
    f[el.dataset.f] = el.value;
    localStorage.setItem("sos_list_filter", JSON.stringify(f));
    if (el.dataset.f === "session") sub(); else draw();
  }));
  $("#listBody").onclick = async e => {
    const item = e.target.closest(".bitem"); if (!item) return;
    const id = item.dataset.id;
    const b = all.find(x => x.id === id);
    if (e.target.closest("[data-print]")) return openPreview(b, id);
    if (e.target.closest("[data-dup]")) return duplicateFlow("sos", id, b);
    if (e.target.closest("[data-pdf]")) { st.pdfNext = true; return openPreview(b, id); }
    if (e.target.closest("[data-assign]")) return assignFlow("sos", id, b);
    if (e.target.closest("[data-del]")) {
        if (!canDelete()) return;
      if (await confirmBox("Delete SOS?", `<b>${esc(b.cls)} · ${esc(b.subject)} · ${esc(b.month)}</b> will be permanently deleted. This cannot be undone.`, "Delete", true)) {
        await S.deleteBatch(id); toast("Deleted", "ok");
      }
      return;
    }
    if (e.target.closest("[data-open]")) openBatch(id);
  };
}
function timeAgo(ms) {
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return "just now";
  if (d < 3600) return Math.floor(d / 60) + " min ago";
  if (d < 86400) return Math.floor(d / 3600) + " hr ago";
  return new Date(ms).toLocaleDateString();
}

// ------------------------------------------------------------------ print preview
function openPreview(b, id) {
  if (!b) return;
  const html = renderSheet(b, st.settings);
  modal(`
    <div class="pv-head">
      <h3>Print Preview <span class="muted">— A4</span></h3>
      <div class="pv-actions">
        <label class="tgl"><input type="checkbox" id="pvEmpty" ${st.settings.printEmptyRows ? "checked" : ""}> Empty rows</label>
        <button class="btn ghost" data-x>Close</button>
        <button class="btn primary" id="doPrint">🖨 Print / Save PDF</button>
      </div>
    </div>
    <div class="pv-wrap"><div class="pv-scale" id="pvScale">${html}</div></div>`, c => {
    c.classList.add("wide");
    const draw = async () => {
      const opts = { printEmptyRows: $("#pvEmpty").checked };
      try {
        // fonts first (and the Urdu font when there is Urdu), so the cells are measured with the real letters
        const f = [document.fonts.load('400 12px "SOS Print"'), document.fonts.load('700 12px "SOS Print"')];
        if (/[\u0600-\u06FF]/.test(JSON.stringify(b.rows || {}))) f.push(document.fonts.load('400 12px "SOS Print"', "اردو"), document.fonts.load('700 12px "SOS Print"', "اردو"));
        await Promise.all(f); await document.fonts.ready;
      } catch {}
      if (!$("#pvScale")) return;
      $("#pvScale").innerHTML = renderSheet(b, st.settings, opts);
      fitSheet($("#pvScale .a4"));
      scalePreview();
    };
    const scalePreview = () => {
      const wrap = c.querySelector(".pv-wrap"), sc = $("#pvScale");
      if (!wrap || !sc || !sc.firstElementChild) return;
      const pageW = sc.firstElementChild.offsetWidth;
      const k = Math.min(1, (wrap.clientWidth - 16) / pageW);
      sc.style.transform = `scale(${k})`;
      sc.style.height = sc.firstElementChild.offsetHeight * k + "px";
      sc.style.width = pageW * k + "px";
    };
    requestAnimationFrame(() => $("#pvScale") && draw());
    $("#pvEmpty").onchange = draw;
    c.querySelector("[data-x]").onclick = () => { c.classList.remove("wide"); closeModal(); };
    $("#doPrint").onclick = async () => {
      if (canEdit(b) && id) {
        try { await S.updateBatch(id, { printedAt: S.getMode() === "local" ? Date.now() : new Date() }); } catch {}
      }
      const page = $("#pvScale .a4");
      const t = page.querySelector(".p-time"); if (t) t.textContent = "Printed on: " + printedOn();
      $("#printRoot").innerHTML = page.outerHTML;
      document.title = `SOS - ${b.cls} - ${b.subject} - ${b.month} ${b.session}`;
      setTimeout(async () => { await window.print(); document.title = "SOS Work Sheet — The Royal School Gojra"; }, 50);
    };
    window.addEventListener("resize", scalePreview, { once: true });
  });
}

// ------------------------------------------------------------------ passwords
function pwFields(prefix) {
  return `<label>New password<input type="password" id="${prefix}New" minlength="6" autocomplete="new-password" placeholder="At least 6 characters"></label>
    <label>Type it again<input type="password" id="${prefix}Again" minlength="6" autocomplete="new-password"></label>
    <label class="tgl"><input type="checkbox" id="${prefix}Show"> Show password</label>`;
}
function bindShow(c, prefix) {
  c.querySelector(`#${prefix}Show`).onchange = e => c.querySelectorAll("input[type=password], input[data-pw]").forEach(i => { i.dataset.pw = 1; i.type = e.target.checked ? "text" : "password"; });
}
function checkNew(c, prefix) {
  const a = c.querySelector(`#${prefix}New`).value, b = c.querySelector(`#${prefix}Again`).value;
  if (a.length < 6) { toast("The password must be at least 6 characters", "err"); return null; }
  if (a !== b) { toast("The two passwords don't match", "err"); return null; }
  return a;
}
function pwError(e) {
  const c = e?.code || "";
  if (c.includes("wrong-password") || c.includes("invalid-credential")) return "Your current password is not correct";
  if (c.includes("weak-password")) return "Please choose a stronger password (at least 6 characters)";
  if (c.includes("too-many-requests")) return "Too many attempts. Please try again later.";
  if (c.includes("network")) return "Please check your internet connection";
  return e?.message || "Something went wrong";
}

// Admin sets a new password for another user
function resetPasswordFlow(r) {
  modal(`<h3>Reset password</h3>
    <p class="muted">Set a new password for <b>${esc(r.name || S.usernameOf(r))}</b> (username <b>${esc(S.usernameOf(r))}</b>). Their SOS sheets, modules and worksheets stay with them. The old password stops working.</p>
    <div class="stack">${pwFields("rp")}</div>
    <div class="modal-actions"><button class="btn ghost" data-x>Cancel</button><button class="btn primary" data-ok>Set new password</button></div>`, c => {
    bindShow(c, "rp");
    c.querySelector("[data-x]").onclick = closeModal;
    c.querySelector("[data-ok]").onclick = async e => {
      const pw = checkNew(c, "rp"); if (!pw) return;
      e.target.disabled = true; e.target.textContent = "Saving…";
      try {
        const { moved } = await S.resetUserPassword(r, pw);
        closeModal();
        modal(`<h3>Password changed ✓</h3><p>Give these details to <b>${esc(r.name || S.usernameOf(r))}</b>:</p>
          <div class="cred"><div>Username: <b>${esc(S.usernameOf(r))}</b></div><div>Password: <b>${esc(pw)}</b></div></div>
          <p class="muted sm">${moved} item${moved === 1 ? "" : "s"} of their work moved to the new login.</p>
          <div class="modal-actions"><button class="btn primary" data-x>Done</button></div>`, c2 => c2.querySelector("[data-x]").onclick = closeModal);
      } catch (err) { console.error(err); toast(pwError(err), "err"); e.target.disabled = false; e.target.textContent = "Set new password"; }
    };
  });
}

// Any user changes their own password
function openAccount() {
  if (!st.user) return;
  modal(`<h3>My account</h3>
    <p class="muted"><b>${esc(st.user.name || S.toUsername(st.user.email))}</b> · ${esc(st.user.role)}</p>
    <button type="button" class="btn ghost block install-btn" ${canOfferInstall() ? "" : "hidden"}>📲 Install app on this phone</button>
    <h4 style="margin:.8rem 0 .4rem">Change my password</h4>
    <div class="stack">
      <label>Current password<input type="password" id="apCur" autocomplete="current-password"></label>
      ${pwFields("ap")}
    </div>
    <div class="modal-actions"><button class="btn ghost" data-x>Close</button><button class="btn primary" data-ok>Change password</button></div>`, c => {
    bindShow(c, "ap");
    c.querySelector("[data-x]").onclick = closeModal;
    c.querySelector("[data-ok]").onclick = async e => {
      const cur = c.querySelector("#apCur").value;
      if (!cur) return toast("Please type your current password", "err");
      const pw = checkNew(c, "ap"); if (!pw) return;
      e.target.disabled = true;
      try { await S.changeOwnPassword(cur, pw); closeModal(); toast("Your password has been changed ✓", "ok"); }
      catch (err) { console.error(err); toast(pwError(err), "err"); e.target.disabled = false; }
    };
  });
}
$("#accountBtn").onclick = openAccount;

// ------------------------------------------------------------------ settings (admin)
function renderSettings() {
  const tabs = myTabs();
  if (!tabs.length) return go("home");
  const s = JSON.parse(JSON.stringify(st.settings));
  let tab = sessionStorage.getItem("set_tab") || tabs[0][0];
  if (!tabs.some(t => t[0] === tab)) tab = tabs[0][0];
  const removed = [];   // list items deleted, logged when settings are saved
  const savesSettings = can("lists") || can("formSettings");
  $("#view").innerHTML = `
  <section class="container">
    <div class="page-head row">
      <div><h1>Settings</h1><p class="muted">${isSuper() ? "Manage lists, form columns, signatures, users and the delete log." : "The parts of the settings the Super Admin has allowed you to manage."}</p></div>
      ${savesSettings ? `<button class="btn primary" id="saveSet">Save Settings</button>` : ""}
    </div>
    <div class="tabs" id="tabs">
      ${tabs.map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? "active" : ""}">${l}</button>`).join("")}
    </div>
    <div id="tabBody"></div>
  </section>`;
  const body = $("#tabBody");
  let unsaved = false;
  const markUnsaved = () => { unsaved = true; $("#saveSet")?.classList.add("pulse"); };

  const listEditor = (key, title) => `
    <div class="card">
      <div class="le-head"><h3>${title}</h3><span class="muted">${s[key].length} items</span></div>
      <div class="le" data-list="${key}">
        ${s[key].map((it, i) => `
          <div class="le-row ${it.hidden ? "is-hidden" : ""}" data-i="${i}">
            <input value="${esc(it.name)}" data-act="rename">
            <button class="icon" data-act="up" title="Move up">↑</button>
            <button class="icon" data-act="down" title="Move down">↓</button>
            <button class="icon ${it.hidden ? "off" : ""}" data-act="hide" title="${it.hidden ? "Show" : "Hide"}">${it.hidden ? "🚫" : "👁"}</button>
            <button class="icon danger-t" data-act="del" title="Delete">✕</button>
          </div>`).join("")}
      </div>
      <form class="le-add" data-add="${key}"><input placeholder="Add new…" required><button class="btn sm dark">Add</button></form>
      <p class="hint">Hidden items don't appear in teachers' dropdowns, but existing SOS sheets keep them.</p>
    </div>`;

  const draw = t => {
    sessionStorage.setItem("set_tab", t);
    $$("#tabs button").forEach(b => b.classList.toggle("active", b.dataset.tab === t));
    if (!tabs.some(x => x[0] === t)) return;
    if (st.unsubRoles && t !== "users") { st.unsubRoles(); st.unsubRoles = null; }
    if (st.unsubLogs && t !== "log") { st.unsubLogs(); st.unsubLogs = null; }
    if (t === "log") return drawLog();
    if (t === "general") body.innerHTML = `
      <div class="card stack">
        <div class="grid-2">
          <label>School name (shown at the top of the print)<input data-k="schoolName" value="${esc(s.schoolName)}"></label>
          <label>Weeks per month<input type="number" min="1" max="6" data-k="weeks" value="${s.weeks}"></label>
          <label>Units per week<input type="number" min="1" max="12" data-k="unitsPerWeek" value="${s.unitsPerWeek}"></label>
          <label>Class Module: time for each new lesson<input data-k="moduleLessonTime" value="${esc(s.moduleLessonTime || "35 minutes")}" placeholder="e.g. 40 minutes"><small class="hint">Used for new lessons only. Lessons already saved keep their time.</small></label>
        </div>
        <label class="tgl"><input type="checkbox" data-k="printEmptyRows" ${s.printEmptyRows ? "checked" : ""}> Show empty units in the print (as in the standard format)</label>
        <label class="tgl"><input type="checkbox" data-k="printTeacherName" ${s.printTeacherName ? "checked" : ""}> Show the teacher's name on the print</label>
        <label class="tgl"><input type="checkbox" data-k="teacherCanEditSubmitted" ${s.teacherCanEditSubmitted ? "checked" : ""}> Allow teachers to edit after submitting</label>
      </div>`;
    if (t === "lists") body.innerHTML = `<div class="grid-2 top">${listEditor("sessions", "Sessions")}${listEditor("months", "Months")}${listEditor("classes", "Classes")}${listEditor("subjects", "Subjects")}</div>`;
    if (t === "columns") body.innerHTML = `
      <div class="card">
        <div class="le-head"><h3>Form & Print Columns</h3></div>
        <div class="le" data-cols>
          ${s.columns.map((c, i) => `
            <div class="le-row ${c.show ? "" : "is-hidden"}" data-i="${i}">
              <input value="${esc(c.label)}" data-act="rename">
              <span class="tag">${c.builtin ? "built-in" : "custom"}</span>
              <button class="icon" data-act="up">↑</button>
              <button class="icon" data-act="down">↓</button>
              <button class="icon ${c.show ? "" : "off"}" data-act="hide" title="${c.show ? "Hide" : "Show"}">${c.show ? "👁" : "🚫"}</button>
              ${c.builtin ? `<span class="icon ph"></span>` : `<button class="icon danger-t" data-act="del">✕</button>`}
            </div>`).join("")}
        </div>
        <form class="le-add" data-addcol><input placeholder="New column (e.g. Activity, Resources)" required><button class="btn sm dark">Add Column</button></form>
        <p class="hint">New columns appear in both the form and the print. Hiding a column does not delete its data.</p>
      </div>`;
    if (t === "sigs") body.innerHTML = `
      <div class="card">
        <div class="le-head"><h3>Print Signatures</h3></div>
        <div class="le" data-sigs>
          ${s.signatures.map((g, i) => `
            <div class="le-row ${g.show ? "" : "is-hidden"}" data-i="${i}">
              <input value="${esc(g.label)}" data-act="rename">
              <button class="icon" data-act="up">↑</button>
              <button class="icon" data-act="down">↓</button>
              <button class="icon ${g.show ? "" : "off"}" data-act="hide">${g.show ? "👁" : "🚫"}</button>
              <button class="icon danger-t" data-act="del">✕</button>
            </div>`).join("")}
        </div>
        <form class="le-add" data-addsig><input placeholder="e.g. Head of Department Signature" required><button class="btn sm dark">Add</button></form>
      </div>`;
    if (t === "users") drawUsers();
    if (t === "module") {
      const cv = s.moduleCover;
      body.innerHTML = `
      <div class="grid-2 top">
        <div class="card stack">
          <h3>Cover page &amp; header/footer</h3>
          <p class="muted">The cover page, header and footer are the same for every teacher. The year comes from the session.</p>
          <label>Header name<input data-mk="moduleHeaderName" value="${esc(s.moduleHeaderName)}"></label>
          <label>Focus title<input data-mc="focusTitle" value="${esc(cv.focusTitle)}"></label>
          <label>Focus intro<textarea data-mc="focusIntro" rows="2">${esc(cv.focusIntro)}</textarea></label>
          ${cv.cards.map((k, i) => `<div class="grid-2"><label>Box ${i + 1} title<input data-card="${i}" data-ck="title" value="${esc(k.title)}"></label><label>Box ${i + 1} text<textarea data-card="${i}" data-ck="text" rows="2">${esc(k.text)}</textarea></label></div>`).join("")}
          <label>Curriculum line (year is added)<input data-mc="aligned" value="${esc(cv.aligned)}"></label>
          <div class="grid-2">
            <label>Footer line 1 (year is added)<input data-mc="resolution" value="${esc(cv.resolution)}"></label>
            <label>Footer line 2<input data-mc="motto" value="${esc(cv.motto)}"></label>
          </div>
        </div>
        <div class="stack">
          <div class="card">
            <div class="le-head"><h3>Lesson main heads</h3></div>
            <div class="le" data-msecs>
              ${s.moduleSections.map((c, i) => `
                <div class="le-row ${c.show ? "" : "is-hidden"}" data-i="${i}">
                  <input value="${esc(c.label)}" data-act="rename">
                  <span class="tag">${c.type === "rich" ? "editor" : "one line"}</span>
                  <button class="icon" data-act="up">↑</button>
                  <button class="icon" data-act="down">↓</button>
                  <button class="icon ${c.show ? "" : "off"}" data-act="hide" title="${c.show ? "Hide" : "Show"}">${c.show ? "👁" : "🚫"}</button>
                  ${c.builtin ? `<span class="icon ph"></span>` : `<button class="icon danger-t" data-act="del">✕</button>`}
                </div>`).join("")}
            </div>
            <form class="le-add" data-addmsec><input placeholder="New main head (e.g. Assessment)" required><button class="btn sm dark">Add</button></form>
            <p class="hint">New heads get a full editor (text, lists, pictures). Hiding a head does not delete what teachers wrote.</p>
          </div>
          <div class="card">
            <div class="le-head"><h3>Cover signatures</h3></div>
            <div class="le" data-msigs>
              ${s.moduleSignatures.map((g, i) => `
                <div class="le-row ${g.show ? "" : "is-hidden"}" data-i="${i}">
                  <input value="${esc(g.label)}" data-act="rename">
                  <button class="icon" data-act="up">↑</button>
                  <button class="icon" data-act="down">↓</button>
                  <button class="icon ${g.show ? "" : "off"}" data-act="hide">${g.show ? "👁" : "🚫"}</button>
                  <button class="icon danger-t" data-act="del">✕</button>
                </div>`).join("")}
            </div>
            <form class="le-add" data-addmsig><input placeholder="e.g. Coordinator" required><button class="btn sm dark">Add</button></form>
            <p class="hint">The teacher's name is printed above the first signature.</p>
          </div>
        </div>
      </div>`;
    }
    if (t === "breakdown") {
      const b = s.breakdown;
      const sigBlock = (k, title) => `
          <div class="card">
            <div class="le-head"><h3>${title}</h3></div>
            <div class="le" data-bsig="${k}">
              ${b[k].map((g, i) => `
                <div class="le-row ${g.show !== false ? "" : "is-hidden"}" data-i="${i}">
                  <input value="${esc(g.label)}" data-act="rename">
                  <button class="icon" data-act="up">↑</button>
                  <button class="icon" data-act="down">↓</button>
                  <button class="icon ${g.show !== false ? "" : "off"}" data-act="hide">${g.show !== false ? "👁" : "🚫"}</button>
                  <button class="icon danger-t" data-act="del">✕</button>
                </div>`).join("")}
            </div>
            <form class="le-add" data-addbsig="${k}"><input placeholder="New signature (e.g. Vice Principal)" required><button class="btn sm dark">Add</button></form>
          </div>`;
      body.innerHTML = `
      <div class="grid-2 top">
        <div class="stack">
          <div class="card">
            <div class="le-head"><h3>Breakdown heads</h3></div>
            <p class="muted">The boxes teachers fill for each month (e.g. Book, Project). Rename them, add new ones, hide or change the order. They show the same way in the form, the prints, the Year Report and Excel.</p>
            <div class="le" data-bsecs>
              ${b.sections.map((c, i) => `
                <div class="le-row bsec-row ${c.show !== false ? "" : "is-hidden"}" data-i="${i}">
                  <div class="grow stack-xs">
                    <input value="${esc(c.label)}" data-act="rename" placeholder="Head name">
                    <input value="${esc(c.hint || "")}" data-hint="${i}" class="sm-in" placeholder="Short help for teachers (optional)">
                  </div>
                  <button class="icon" data-act="up">↑</button>
                  <button class="icon" data-act="down">↓</button>
                  <button class="icon ${c.show !== false ? "" : "off"}" data-act="hide" title="${c.show !== false ? "Hide" : "Show"}">${c.show !== false ? "👁" : "🚫"}</button>
                  ${c.builtin ? `<span class="icon ph"></span>` : `<button class="icon danger-t" data-act="del">✕</button>`}
                </div>`).join("")}
            </div>
            <form class="le-add" data-addbsec><input placeholder="New head (e.g. Worksheet, Test, Activity)" required><button class="btn sm dark">Add</button></form>
            <p class="hint">Hiding a head does not delete what teachers already wrote; showing it again brings it back. Book and Project can be renamed or hidden but not deleted.</p>
          </div>
          <div class="card stack">
            <h3>Print titles</h3>
            <label>Monthly print title<input data-bk2="monthTitle" value="${esc(b.monthTitle || "")}"></label>
            <label>Year Report print title<input data-bk2="yearTitle" value="${esc(b.yearTitle || "")}"></label>
          </div>
        </div>
        <div class="stack">
          ${sigBlock("monthSignatures", "Monthly print signatures")}
          ${sigBlock("yearSignatures", "Year Report signatures")}
        </div>
      </div>`;
      return bindTab(t);
    }
    if (t === "worksheet") {
      const w = s.worksheet = s.worksheet || { showDate: false, showRoll: false, defaultLayout: "landscape" };
      body.innerHTML = `
      <div class="card stack">
        <h3>Worksheet header</h3>
        <p class="muted">The top of every worksheet shows the school name, Total Marks, Class, Subject and a Name line.</p>
        <label class="tgl"><input type="checkbox" data-wk="showRoll" ${w.showRoll ? "checked" : ""}> Add a Roll No. line</label>
        <label class="tgl"><input type="checkbox" data-wk="showDate" ${w.showDate ? "checked" : ""}> Add a Date line</label>
        <p class="hint">Worksheets print on A5 portrait paper.</p>
      </div>`;
    }
    if (t === "backup") body.innerHTML = `
      <div class="grid-2 top">
        <div class="card stack">
          <h3>Export to Excel</h3>
          <p class="muted">Download SOS sheets as an Excel file. It has two sheets: <b>Summary</b> (one row per SOS) and <b>SOS Data</b> (every filled unit with its class work and homework).</p>
          <label>Session<select id="xlSession"><option value="">All sessions</option>${s.sessions.map(x => `<option>${esc(x.name)}</option>`).join("")}</select></label>
          <label>Month<select id="xlMonth"><option value="">All months</option>${s.months.map(x => `<option>${esc(x.name)}</option>`).join("")}</select></label>
          <div><button class="btn primary" id="dlExcel">⬇ Download Excel (.xlsx)</button></div>
        </div>
        <div class="card stack">
          <h3>Full backup</h3>
          <p class="muted">Download every SOS and all settings as a JSON file. Keep it somewhere safe as a complete backup.</p>
          <div><button class="btn dark" id="dlBackup">⬇ Download Backup (.json)</button></div>
        </div>
      </div>`;
    bindTab(t);
  };

  function drawUsers() {
    const fbMode = S.getMode() === "firebase";
    const sup = isSuper();
    body.innerHTML = `
      <div class="grid-2 top">
        <div class="card stack">
          <h3 id="ufTitle">Add user</h3>
          <p class="muted">Only people with an account here can use the app. Create a username and password for each person.</p>
          <form id="roleForm" class="stack">
            <label>Full name<input name="name" required placeholder="e.g. Ms. Sana Iqbal"></label>
            <label>Username<input name="email" required autocapitalize="none" spellcheck="false" placeholder="e.g. sana (lowercase letters and numbers)"></label>
            <label>Role<select name="role" id="ufRole">
              <option value="teacher">Teacher: own SOS, modules and worksheets only</option>
              <option value="coordinator">Coordinator: view and print everyone's work</option>
              ${sup ? `<option value="admin">Admin: only the permissions you tick below</option>` : ""}</select></label>
            ${sup ? `<fieldset class="perms" id="ufPerms" hidden>
              <legend>What can this Admin do?</legend>
              ${PERMISSIONS.map(([k, l]) => `<label class="tgl"><input type="checkbox" name="p_${k}"> ${esc(l)}</label>`).join("")}
              <p class="hint">Only you (Super Admin) can see the Delete Log and manage Admins.</p>
            </fieldset>` : ""}
            ${fbMode ? `<label>Password (at least 6 characters)<input name="password" type="text" minlength="6" placeholder="Required for new users"></label>
            <p class="hint">To change only the role, name or permissions of an existing user, leave the password blank. To change a password, use 🔑 in the users list.</p>` : ""}
            <div class="row gap"><button class="btn primary" id="ufSave">Save User</button><button type="button" class="btn ghost" id="ufCancel" hidden>Cancel</button></div>
          </form>
          ${canAssign() ? `<hr class="sep">
          <h3>Move work to another user</h3>
          <p class="muted">Gives all SOS, modules, worksheets and breakdowns of one person to another user, for example after a user was removed and made again with a new username. It then shows in their Saved lists.</p>
          <div class="stack" id="mvBox">
            <label>From (whose work)</label><div id="mvFrom"><div class="loading">Loading…</div></div>
            <label>To (user)</label><div id="mvTo"></div>
            <div class="row gap wrap">
              <label class="tgl"><input type="checkbox" id="mvSos" checked> SOS</label>
              <label class="tgl"><input type="checkbox" id="mvMod" checked> Modules</label>
              <label class="tgl"><input type="checkbox" id="mvWs" checked> Worksheets</label>
              <label class="tgl"><input type="checkbox" id="mvBd" checked> Breakdowns</label>
            </div>
            <div><button class="btn dark" id="mvGo">⇄ Move work</button></div>
            <p class="hint">To give just one form, use ⇄ Assign on it in the Saved list.</p>
          </div>` : ""}
        </div>
        <div class="card">
          <div class="row between wrap gap"><h3>Users <span class="muted sm" id="roleCount"></span></h3></div>
          <input type="search" id="roleSearch" placeholder="Search name, username or role…" autocomplete="off" class="role-search">
          <div id="roleList" class="le"><div class="loading">Loading…</div></div>
          <p class="hint">✎ edits name, username, role and permissions. 🔑 sets a new password (their work stays with them). ✕ removes access immediately.</p>
          <table class="perm">
            <tr><th>Permission</th><th>Teacher</th><th>Coord.</th><th>Admin</th><th>Super</th></tr>
            <tr><td>Create, edit and print own work</td><td>✓</td><td>—</td><td>✓</td><td>✓</td></tr>
            <tr><td>See everyone's work</td><td>—</td><td>✓</td><td>If ticked</td><td>✓</td></tr>
            <tr><td>Edit other teachers' work</td><td>—</td><td>—</td><td>If ticked</td><td>✓</td></tr>
            <tr><td>Delete SOS, modules, worksheets</td><td>—</td><td>—</td><td>If ticked</td><td>✓</td></tr>
            <tr><td>Sessions, classes, subjects, months</td><td>—</td><td>—</td><td>If ticked</td><td>✓</td></tr>
            <tr><td>Other settings</td><td>—</td><td>—</td><td>If ticked</td><td>✓</td></tr>
            <tr><td>Add teachers, reset passwords</td><td>—</td><td>—</td><td>If ticked</td><td>✓</td></tr>
            <tr><td>Manage Admins, Delete Log</td><td>—</td><td>—</td><td>—</td><td>✓</td></tr>
          </table>
        </div>
      </div>`;
    const form = $("#roleForm"), roleSel = $("#ufRole"), permBox = $("#ufPerms");
    const syncPerms = () => { if (permBox) permBox.hidden = roleSel.value !== "admin"; };
    roleSel.onchange = syncPerms;
    let editing = null;   // the user being edited
    let roles = [], owners = null, pkFrom = null, pkTo = null;
    const resetForm = () => {
      editing = null; form.reset(); $("#ufTitle").textContent = "Add user"; $("#ufCancel").hidden = true; syncPerms();
    };
    $("#ufCancel").onclick = resetForm;
    const editUser = r => {
      editing = r;
      form.name.value = r.name || ""; form.email.value = S.usernameOf(r);
      roleSel.value = r.role;
      PERMISSIONS.forEach(([k]) => { const c = form["p_" + k]; if (c) c.checked = !!r.perms?.[k]; });
      $("#ufTitle").textContent = "Edit " + (r.name || S.usernameOf(r)); $("#ufCancel").hidden = false; syncPerms();
      if (form.password) form.password.placeholder = "Leave blank (use 🔑 to change the password)";
      form.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    if (st.unsubRoles) st.unsubRoles();
    const filterRoles = () => {
      const q = ($("#roleSearch")?.value || "").trim().toLowerCase();
      let n = 0;
      $$("#roleList .le-row").forEach(row => { const ok = !q || row.dataset.q.includes(q); row.hidden = !ok; if (ok) n++; });
      const none = $("#roleNone");
      if (q && !n) { if (!none) $("#roleList").insertAdjacentHTML("beforeend", `<p class="muted" id="roleNone">No user matches "${esc(q)}".</p>`); }
      else none?.remove();
    };
    $("#roleSearch").addEventListener("input", () => { $("#roleNone")?.remove(); filterRoles(); });
    st.unsubRoles = S.watchRoles(list => {
      const el = $("#roleList"); if (!el) return;
      list.forEach(r => { if (r.email === SUPER_EMAIL) r.role = "superadmin"; });
      roles = list; fillMove();
      const ord = { superadmin: -1, admin: 0, coordinator: 1, teacher: 2 };
      list.sort((a, b) => ((ord[a.role] ?? 3) - (ord[b.role] ?? 3)) || (a.name || a.email).localeCompare(b.name || b.email));
      const me = (st.user.email || "").toLowerCase();
      const manageable = r => r.role === "superadmin" ? false : r.role === "admin" ? sup : true;
      const permText = r => r.role === "admin" ? PERMISSIONS.filter(([k]) => r.perms?.[k]).map(([k]) => ({ viewAll: "view all", editAll: "edit all", deleteWork: "delete", lists: "lists", formSettings: "settings", users: "users", backup: "backup" }[k])).join(", ") || "no permissions yet" : "";
      el.innerHTML = list.length ? list.map((r, i) => `
        <div class="le-row" data-q="${esc([r.name, S.usernameOf(r), ROLE_LABEL[r.role] || r.role].join(" ").toLowerCase())}"><div class="grow"><b>${esc(r.name || S.usernameOf(r))}</b><div class="muted sm">${esc(S.usernameOf(r))}${permText(r) ? " · " + esc(permText(r)) : ""}</div></div>
        <span class="tag ${r.role}">${esc(ROLE_LABEL[r.role] || r.role)}</span>
        ${r.email === me ? `<button class="icon" data-mypw title="Change my password">🔑</button><span class="icon ph"></span><span class="icon ph"></span>`
          : manageable(r) ? `<button class="icon" data-ed="${i}" title="Edit name, username, role">✎</button><button class="icon" data-reset="${i}" title="Reset password">🔑</button><button class="icon danger-t" data-rm="${i}" title="Remove access">✕</button>`
          : `<span class="icon ph"></span><span class="icon ph"></span><span class="icon ph"></span>`}</div>`).join("")
        : `<p class="muted">No users yet.</p>`;
      $("#roleCount").textContent = `(${list.length})`;
      filterRoles();
      $$("[data-mypw]", el).forEach(b => b.onclick = openAccount);
      $$("[data-ed]", el).forEach(b => b.onclick = () => editUser(list[+b.dataset.ed]));
      $$("[data-reset]", el).forEach(b => b.onclick = () => resetPasswordFlow(list[+b.dataset.reset]));
      $$("[data-rm]", el).forEach(b => b.onclick = async () => {
        const r = list[+b.dataset.rm];
        if (await confirmBox("Remove access?", `<b>${esc(r.name || S.usernameOf(r))}</b> will no longer be able to sign in. Their work will be kept.`, "Remove", true)) {
          try { await S.removeRole(r.email, S.usernameOf(r)); toast("Access removed", "ok"); } catch (err) { toast(err.message, "err"); }
        }
      });
    });
    form.onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      f.email = form.email.value.trim();
      if (!f.email.includes("@") && !/^[a-z0-9._-]{3,}$/i.test(f.email)) return toast("Username must be at least 3 characters: a-z, 0-9, . _ -", "err");
      if (S.toEmail(f.email) === SUPER_EMAIL) return toast("This is the Super Admin account and can't be changed here.", "err");
      if (f.role === "admin" && !sup) return toast("Only the Super Admin can add Admins.", "err");
      const perms = {};
      if (f.role === "admin") PERMISSIONS.forEach(([k]) => { perms[k] = !!form["p_" + k]?.checked; });
      const btn = $("#ufSave"); btn.disabled = true;
      if (editing) {
        try {
          const nu = f.email.toLowerCase();
          if (nu !== S.usernameOf(editing)) await S.renameUser(editing, nu);
          await S.setRole(nu, f.role, f.name, perms);
          toast(`Saved ✓  Username: ${nu}`, "ok"); resetForm();
        } catch (err) { toast(err.message, "err"); }
        btn.disabled = false; return;
      }
      try {
        if (f.password) {
          try { await S.createStaffAccount(f.email, f.password); }
          catch (err) {
            if (String(err.code).includes("email-already-in-use")) toast("This username already exists. Only the role and name were updated; the password is unchanged.", "");
            else throw err;
          }
        } else if (fbMode && !(await confirmBox("No password?", "A password is required for new users. Do you only want to update an existing user's role and name?", "Yes, update"))) { btn.disabled = false; return; }
        await S.setRole(f.email, f.role, f.name, perms);
        resetForm(); toast(`User saved ✓  Username: ${S.toUsername(S.toEmail(f.email))}`, "ok");
      } catch (err) { toast(err.message, "err"); }
      btn.disabled = false;
    };
    syncPerms();

    // ---- move work between users
    function fillMove() {
      if (!$("#mvTo")) return;
      const toItems = roles.filter(r => r.role !== "superadmin").sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email)).map(userItem);
      if (!pkTo) pkTo = picker($("#mvTo"), toItems); else pkTo.setItems(toItems);
      if (!owners) return;
      const known = new Map(roles.map(r => [r.email, r]));
      const fromItems = owners.sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email)).map(o => {
        const r = known.get(o.email);
        return { value: o.email, label: r?.name || o.name || "—", sub: `${r ? S.usernameOf(r) : S.toUsername(o.email) + " (removed user)"} · ${o.sos} SOS, ${o.modules} modules, ${o.worksheets} worksheets, ${o.breakdowns} breakdowns` };
      });
      if (!pkFrom) pkFrom = picker($("#mvFrom"), fromItems, { placeholder: "Search whose work…" }); else pkFrom.setItems(fromItems);
    }
    const loadOwners = async () => { try { owners = await S.workOwners(); fillMove(); } catch (err) { const el = $("#mvFrom"); if (el) el.innerHTML = `<p class="muted">Couldn't load: ${esc(err.message)}</p>`; } };
    if ($("#mvGo")) {
      loadOwners();
      $("#mvGo").onclick = async () => {
        const from = pkFrom?.value, to = roles.find(r => r.email === pkTo?.value);
        const colls = [["#mvSos", "sos"], ["#mvMod", "modules"], ["#mvWs", "worksheets"], ["#mvBd", "breakdowns"]].filter(([q]) => $(q).checked).map(x => x[1]);
        if (!from || !to) return toast("Choose both From and To", "err");
        if (from === to.email) return toast("From and To are the same user", "err");
        if (!colls.length) return toast("Tick SOS, Modules or Worksheets", "err");
        const o = owners.find(x => x.email === from);
        if (!(await confirmBox("Move work?", `All ${colls.map(c => ({ sos: "SOS", modules: "modules", worksheets: "worksheets", breakdowns: "breakdowns" }[c])).join(", ")} of <b>${esc(o?.name || from)}</b> will be given to <b>${esc(to.name || S.usernameOf(to))}</b>.`, "Move"))) return;
        const btn = $("#mvGo"); btn.disabled = true;
        try { const n = await S.transferWork(from, to, colls); toast(`${n} item${n === 1 ? "" : "s"} moved to ${to.name || S.usernameOf(to)} ✓`, "ok"); await loadOwners(); }
        catch (err) { toast(err.message, "err"); }
        btn.disabled = false;
      };
    }
  }

  // Super Admin only: who deleted what, and when
  function drawLog() {
    const lf = JSON.parse(sessionStorage.getItem("log_f") || "{}");
    const KIND = { sos: "SOS", modules: "Class Module", worksheets: "Worksheet", breakdowns: "Breakdown", lesson: "Lesson", question: "Question", user: "User", setting: "Setting" };
    body.innerHTML = `
      <div class="card stack">
        <div class="row between wrap gap">
          <div><h3>Delete Log</h3><p class="muted">Every deletion: who deleted it, when, and what it was. Only you (Super Admin) can see this.</p></div>
          <button class="btn dark" id="logXl">⬇ Excel</button>
        </div>
        <div class="filters">
          <select data-lf="kind"><option value="">All types</option>${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${lf.kind === k ? "selected" : ""}>${l}</option>`).join("")}</select>
          <select data-lf="by"><option value="">Everyone</option></select>
          <input data-lf="from" type="date" value="${esc(lf.from || "")}" title="From">
          <input data-lf="to" type="date" value="${esc(lf.to || "")}" title="To">
          <input data-lf="q" type="search" placeholder="Search…" value="${esc(lf.q || "")}">
        </div>
        <div class="tbl-wrap"><table class="log">
          <thead><tr><th>When</th><th>Deleted by</th><th>Type</th><th>What</th><th>Teacher</th><th></th></tr></thead>
          <tbody id="logRows"><tr><td colspan="6" class="loading">Loading…</td></tr></tbody>
        </table></div>
        <p class="hint">↺ Restore puts a deleted SOS, module, worksheet, lesson, question or user back. 🗑 removes an entry from this log.</p>
      </div>`;
    let all = [];
    const whoName = l => l.byName || (l.byEmail ? S.toUsername(l.byEmail) : "—");
    const filtered = () => {
      const from = lf.from ? new Date(lf.from + "T00:00").getTime() : 0, to = lf.to ? new Date(lf.to + "T23:59:59").getTime() : Infinity, q = (lf.q || "").toLowerCase();
      return all.filter(l => {
        const t = S.tsToMs(l.at) || 0;
        return (!lf.kind || l.kind === lf.kind) && (!lf.by || l.byEmail === lf.by) && t >= from && t <= to
          && (!q || [l.summary, l.ownerName, whoName(l)].join(" ").toLowerCase().includes(q));
      });
    };
    const paint = () => {
      const tb = $("#logRows"); if (!tb) return;
      const bySel = $('[data-lf="by"]', body);
      const people = [...new Map(all.map(l => [l.byEmail, whoName(l)])).entries()].filter(([e]) => e);
      bySel.innerHTML = `<option value="">Everyone</option>` + people.map(([e, n]) => `<option value="${esc(e)}" ${lf.by === e ? "selected" : ""}>${esc(n)}</option>`).join("");
      const rows = filtered();
      tb.innerHTML = rows.length ? rows.map(l => `
        <tr data-id="${esc(l.id)}">
          <td class="nowrap">${esc(fmtTime(l.at) || "just now")}</td>
          <td><b>${esc(whoName(l))}</b><div class="muted sm">${esc(ROLE_LABEL[l.byRole] || "")}</div></td>
          <td><span class="tag">${esc(KIND[l.kind] || l.kind)}</span></td>
          <td>${esc(l.summary || "")}</td>
          <td>${esc(l.ownerName || "")}</td>
          <td class="nowrap">${["sos", "modules", "worksheets", "breakdowns", "lesson", "question", "user"].includes(l.kind) && l.data ? `<button class="btn sm ghost" data-restore title="Put it back">↺ Restore</button>` : ""}<button class="icon danger-t" data-rmlog title="Remove from log">🗑</button></td>
        </tr>`).join("") : `<tr><td colspan="6" class="muted">Nothing has been deleted${lf.kind || lf.by || lf.q || lf.from || lf.to ? " matching these filters" : " yet"}.</td></tr>`;
    };
    $$("[data-lf]", body).forEach(el => el.addEventListener(el.tagName === "INPUT" && el.type === "search" ? "input" : "change", () => {
      lf[el.dataset.lf] = el.value; sessionStorage.setItem("log_f", JSON.stringify(lf)); paint();
    }));
    $("#logRows").onclick = async e => {
      const tr = e.target.closest("tr[data-id]"); if (!tr) return;
      const l = all.find(x => x.id === tr.dataset.id); if (!l) return;
      if (e.target.closest("[data-restore]")) {
        if (!(await confirmBox("Restore?", `<b>${esc(l.summary || "")}</b> will be put back${l.ownerName ? ` and will show again for <b>${esc(l.ownerName)}</b>` : ""}.`, "Restore"))) return;
        try { await S.restoreFromLog(l); toast("Restored ✓", "ok"); } catch (err) { toast(err.message, "err"); }
      }
      if (e.target.closest("[data-rmlog]")) {
        if (!(await confirmBox("Remove log entry?", "This entry will be removed from the Delete Log for good.", "Remove", true))) return;
        try { await S.deleteLog(l.id); } catch (err) { toast(err.message, "err"); }
      }
    };
    $("#logXl").onclick = () => {
      const rows = filtered();
      if (!rows.length) return toast("Nothing to export", "err");
      const data = [["When", "Deleted by", "Username", "Role", "Type", "What", "Teacher"]];
      rows.forEach(l => data.push([fmtTime(l.at), whoName(l), l.byEmail ? S.toUsername(l.byEmail) : "", ROLE_LABEL[l.byRole] || "", KIND[l.kind] || l.kind, l.summary || "", l.ownerName || ""]));
      downloadBlob(buildXlsx([{ name: "Delete Log", rows: data, widths: [20, 22, 16, 13, 13, 60, 22] }]), `Delete log ${new Date().toISOString().slice(0, 10)}.xlsx`);
    };
    if (st.unsubLogs) st.unsubLogs();
    st.unsubLogs = S.watchLogs((list, err) => {
      if (err) { const tb = $("#logRows"); if (tb) tb.innerHTML = `<tr><td colspan="6" class="muted">Couldn't load the log: ${esc(err.message)}</td></tr>`; return; }
      all = list; paint();
    });
  }

  function bindTab(t) {
    $$("[data-k]", body).forEach(el => el.addEventListener("input", () => {
      const k = el.dataset.k;
      s[k] = el.type === "checkbox" ? el.checked : el.type === "number" ? Math.max(1, +el.value || 1) : el.value;
      markUnsaved();
    }));
    const rowOps = (arr, container, labelKey, hideKey, invert) => {
      container.addEventListener("input", e => {
        if (e.target.dataset.act !== "rename") return;
        const i = +e.target.closest(".le-row").dataset.i;
        arr[i][labelKey] = e.target.value; markUnsaved();
      });
      container.addEventListener("click", async e => {
        const b = e.target.closest("button[data-act]"); if (!b) return;
        const i = +b.closest(".le-row").dataset.i;
        const a = b.dataset.act;
        if (a === "up" && i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
        else if (a === "down" && i < arr.length - 1) [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
        else if (a === "hide") arr[i][hideKey] = hideKey === "show" ? arr[i][hideKey] === false : !arr[i][hideKey];
        else if (a === "del") {
          if (!(await confirmBox("Delete?", `"${esc(arr[i][labelKey])}" will be removed from the list.`, "Delete", true))) return;
          removed.push({ list: container.dataset.list || (container.hasAttribute("data-cols") ? "columns" : container.hasAttribute("data-sigs") ? "signatures" : container.hasAttribute("data-msecs") ? "module sections" : container.hasAttribute("data-msigs") ? "module signatures" : container.hasAttribute("data-bsecs") ? "breakdown heads" : container.hasAttribute("data-bsig") ? "breakdown signatures" : "list"), item: arr[i] });
          arr.splice(i, 1);
        } else return;
        markUnsaved(); draw(t);
      });
    };
    $$("[data-list]", body).forEach(c => rowOps(s[c.dataset.list], c, "name", "hidden"));
    $$("[data-add]", body).forEach(f => f.onsubmit = e => {
      e.preventDefault();
      const v = f.querySelector("input").value.trim(); if (!v) return;
      const arr = s[f.dataset.add];
      if (arr.some(x => x.name.toLowerCase() === v.toLowerCase())) return toast("This item already exists", "err");
      arr.push({ name: v, hidden: false }); markUnsaved(); draw(t);
    });
    const cc = $("[data-cols]", body);
    if (cc) {
      rowOps(s.columns, cc, "label", "show");
      $("[data-addcol]").onsubmit = e => {
        e.preventDefault();
        const v = e.target.querySelector("input").value.trim(); if (!v) return;
        s.columns.push({ key: "c_" + Date.now().toString(36), label: v, show: true, builtin: false });
        markUnsaved(); draw(t);
      };
    }
    const sc = $("[data-sigs]", body);
    if (sc) {
      rowOps(s.signatures, sc, "label", "show");
      $("[data-addsig]").onsubmit = e => {
        e.preventDefault();
        const v = e.target.querySelector("input").value.trim(); if (!v) return;
        s.signatures.push({ label: v, show: true }); markUnsaved(); draw(t);
      };
    }
    $$("[data-wk]", body).forEach(el => el.addEventListener(el.type === "checkbox" ? "change" : "input", () => { s.worksheet[el.dataset.wk] = el.type === "checkbox" ? el.checked : el.value; markUnsaved(); }));
    $$("[data-mk]", body).forEach(el => el.addEventListener("input", () => { s[el.dataset.mk] = el.value; markUnsaved(); }));
    $$("[data-mc]", body).forEach(el => el.addEventListener("input", () => { s.moduleCover[el.dataset.mc] = el.value; markUnsaved(); }));
    $$("[data-card]", body).forEach(el => el.addEventListener("input", () => { s.moduleCover.cards[+el.dataset.card][el.dataset.ck] = el.value; markUnsaved(); }));
    const msc = $("[data-msecs]", body);
    if (msc) {
      rowOps(s.moduleSections, msc, "label", "show");
      $("[data-addmsec]").onsubmit = e => {
        e.preventDefault();
        const v = e.target.querySelector("input").value.trim(); if (!v) return;
        s.moduleSections.push({ key: "x" + Date.now().toString(36), label: v, type: "rich", show: true, builtin: false });
        markUnsaved(); draw(t);
      };
    }
    const bsc = $("[data-bsecs]", body);
    if (bsc) {
      rowOps(s.breakdown.sections, bsc, "label", "show");
      $$("[data-hint]", body).forEach(el => el.addEventListener("input", () => { s.breakdown.sections[+el.dataset.hint].hint = el.value; markUnsaved(); }));
      $("[data-addbsec]").onsubmit = e => {
        e.preventDefault();
        const v = e.target.querySelector("input").value.trim(); if (!v) return;
        if (s.breakdown.sections.some(x => x.label.toLowerCase() === v.toLowerCase())) return toast("This head already exists", "err");
        s.breakdown.sections.push({ key: "x" + Date.now().toString(36), label: v, hint: "", show: true, builtin: false });
        markUnsaved(); draw(t);
      };
      $$("[data-bk2]", body).forEach(el => el.addEventListener("input", () => { s.breakdown[el.dataset.bk2] = el.value; markUnsaved(); }));
      $$("[data-bsig]", body).forEach(c => rowOps(s.breakdown[c.dataset.bsig], c, "label", "show"));
      $$("[data-addbsig]", body).forEach(f => f.onsubmit = e => {
        e.preventDefault();
        const v = f.querySelector("input").value.trim(); if (!v) return;
        s.breakdown[f.dataset.addbsig].push({ label: v, show: true }); markUnsaved(); draw(t);
      });
    }
    const msg = $("[data-msigs]", body);
    if (msg) {
      rowOps(s.moduleSignatures, msg, "label", "show");
      $("[data-addmsig]").onsubmit = e => {
        e.preventDefault();
        const v = e.target.querySelector("input").value.trim(); if (!v) return;
        s.moduleSignatures.push({ label: v, show: true }); markUnsaved(); draw(t);
      };
    }
    const withAll = fn => {
      let done = false;
      const unsub = S.watchBatches(null, list => {
        if (done) return; done = true;
        setTimeout(() => unsub && unsub(), 0);
        fn(list);
      });
    };
    const dl = $("#dlBackup");
    if (dl) dl.onclick = () => withAll(async list => {
      const blob = new Blob([await S.exportAll(list, st.settings)], { type: "application/json" });
      downloadBlob(blob, `sos-backup-${new Date().toISOString().slice(0, 10)}.json`);
    });
    const dx = $("#dlExcel");
    if (dx) dx.onclick = () => withAll(list => {
      const se = $("#xlSession").value, mo = $("#xlMonth").value;
      const sel = list.filter(b => (!se || b.session === se) && (!mo || b.month === mo));
      exportExcel(sel, `SOS ${se || "All sessions"}${mo ? " " + mo : ""} ${new Date().toISOString().slice(0, 10)}.xlsx`);
    });
  }

  $("#tabs").onclick = e => { const b = e.target.closest("[data-tab]"); if (b) draw(b.dataset.tab); };
  if ($("#saveSet")) $("#saveSet").onclick = async () => {
    const btn = $("#saveSet"); btn.disabled = true;
    try {
      if (!s.sessions.length || !s.classes.length || !s.subjects.length || !s.months.length) throw new Error("Each list must have at least one item");
      // An Admin saves only the parts they are allowed to change
      if (isSuper()) await S.saveSettings(s);
      else {
        const LIST_KEYS = ["sessions", "classes", "subjects", "months"], changes = {};
        Object.keys(s).forEach(k => {
          if (k === "updatedAt" || !(LIST_KEYS.includes(k) ? can("lists") : can("formSettings"))) return;
          if (JSON.stringify(s[k]) !== JSON.stringify(st.settings[k])) changes[k] = s[k];
        });
        if (Object.keys(changes).length) await S.updateSettings(changes);
      } unsaved = false; btn.classList.remove("pulse"); toast("Settings saved ✓", "ok");
      removed.splice(0).forEach(r => S.logEvent({ kind: "setting", summary: `Removed "${r.item.name || r.item.label || ""}" from ${r.list}`, data: r.item }));
    } catch (e) { toast(e.message, "err"); }
    btn.disabled = false;
  };
  draw(tab);
}
