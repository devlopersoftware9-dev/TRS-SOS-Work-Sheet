// Voice typing for every text box (SOS cells, module heads and editors).
// Uses the browser's speech recognition (Chrome, Edge, Android, newer Safari).
// A small mic button appears while a text box is active; tap it and speak.

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = !!SR;

const LANGS = [["en-IN", "English"], ["ur-PK", "اردو"]];

export function initVoice({ toast, root = document }) {
  if (!SR) return;
  let field = null, range = null, rec = null, listening = false, interimEl;
  let lang = localStorage.getItem("voice_lang") || "en-IN";

  const bar = document.createElement("div");
  bar.className = "voice";
  bar.hidden = true;
  bar.innerHTML = `
    <button type="button" class="voice-mic" title="Voice typing: tap and speak"><span class="dot"></span><span class="vlbl">Voice</span></button>
    <div class="voice-lang">${LANGS.map(([c, l]) => `<button type="button" data-lang="${c}" class="${c === lang ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="voice-live" hidden></div>`;
  document.body.appendChild(bar);
  const mic = bar.querySelector(".voice-mic"), live = bar.querySelector(".voice-live"), lbl = bar.querySelector(".vlbl");
  interimEl = live;

  const editable = el => el && el.closest && el.closest("#view") && !el.disabled && !el.readOnly && (
    (el.tagName === "TEXTAREA") ||
    (el.tagName === "INPUT" && /^(text|search|)$/i.test(el.type) && !["user", "password"].includes(el.name)) ||
    el.isContentEditable);

  // keep track of the active text box and caret
  document.addEventListener("focusin", e => {
    const el = e.target.isContentEditable ? e.target.closest("[contenteditable=true]") : e.target;
    if (editable(el)) { if (field !== el && listening) stop(); field = el; bar.hidden = false; }
  });
  document.addEventListener("focusout", () => setTimeout(() => {
    if (!listening && !bar.contains(document.activeElement) && !editable(document.activeElement)) bar.hidden = true;
  }, 250));
  document.addEventListener("selectionchange", () => {
    if (field && field.isContentEditable) {
      const s = getSelection();
      if (s.rangeCount && field.contains(s.anchorNode)) range = s.getRangeAt(0).cloneRange();
    }
  });
  // tapping the bar must not take focus away from the text box
  bar.addEventListener("pointerdown", e => e.preventDefault());
  bar.addEventListener("mousedown", e => e.preventDefault());

  function insert(text) {
    if (!field || !text) return;
    if (!document.contains(field)) { stop(); return; }
    if (field.isContentEditable) {
      field.focus();
      if (range) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); }
      const s = getSelection();
      const before = s.rangeCount ? (s.anchorNode.textContent || "").slice(0, s.anchorOffset) : "";
      document.execCommand("insertText", false, (before && !/\s$/.test(before) ? " " : "") + text);
      if (s.rangeCount) range = s.getRangeAt(0).cloneRange();
    } else {
      const st = field.selectionStart ?? field.value.length, en = field.selectionEnd ?? st;
      const before = field.value.slice(0, st);
      const t = (before && !/\s$/.test(before) ? " " : "") + text;
      field.setRangeText(t, st, en, "end");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function start() {
    if (!field) return toast("Tap a text box first, then the mic", "err");
    rec = new SR();
    rec.lang = lang; rec.continuous = true; rec.interimResults = true;
    rec.onresult = e => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) insert(r[0].transcript.trim()); else interim += r[0].transcript;
      }
      live.textContent = interim; live.hidden = !interim;
    };
    rec.onerror = e => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") toast("Microphone permission is blocked. Allow the microphone for this site in the browser settings.", "err");
      else if (e.error === "network") toast("Voice typing needs an internet connection", "err");
      else if (e.error !== "no-speech" && e.error !== "aborted") toast("Voice typing stopped: " + e.error, "err");
    };
    rec.onend = () => { if (listening) { try { rec.start(); } catch { setState(false); } } };   // keep listening until tapped again
    try { rec.start(); setState(true); } catch (err) { toast("Couldn't start voice typing", "err"); }
  }
  function stop() { setState(false); try { rec && rec.stop(); } catch {} rec = null; live.hidden = true; }
  function setState(on) { listening = on; bar.classList.toggle("on", on); lbl.textContent = on ? "Listening… tap to stop" : "Voice"; }

  mic.addEventListener("click", () => listening ? stop() : start());
  bar.querySelector(".voice-lang").addEventListener("click", e => {
    const b = e.target.closest("[data-lang]"); if (!b) return;
    lang = b.dataset.lang; localStorage.setItem("voice_lang", lang);
    bar.querySelectorAll("[data-lang]").forEach(x => x.classList.toggle("on", x === b));
    if (listening) { stop(); start(); }
  });
  window.addEventListener("hashchange", stop);
}
