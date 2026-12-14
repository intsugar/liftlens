// LiftLens UI controller
import { EXERCISES } from "./exercises.js?v=30";
import { analyze } from "./analysis.js?v=30";
import { trackVideo, loadModel } from "./pose.js?v=30";
import { timeline, tempoChart, romChart, speedChart, progressChart, barChart, COLORS } from "./charts.js?v=30";
import { analyzeJumps } from "./jumps.js?v=30";
import { drawFrame, drawBare, drawSummary, exportVideo, exportSnapshot, canvasSize, pickLayout, MAX_TALL, PANEL_BELOW, ensureFonts } from "./overlay.js?v=30";

const $ = (id) => document.getElementById(id);
const STORE = "liftlens.sessions.v1", PREFS = "liftlens.prefs.v1";
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
const state = { file: null, url: null, track: null, result: null, abort: null, saved: false };

// ---------- setup ----------
const exSel = $("exercise"), hEx = $("h-exercise");
for (const [k, e] of Object.entries(EXERCISES)) exSel.add(new Option(e.name, k));
const prefs = store.get(PREFS, {});
exSel.value = prefs.exercise || "dips"; $("unit").value = prefs.unit || "lb"; $("ecc").value = prefs.ecc || 2.5;
$("fast").checked = prefs.fast ?? /Android|iPhone|iPad/i.test(navigator.userAgent);   // default on for phones
const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
$("date").value = localDate(new Date());
$("year").textContent = new Date().getFullYear();

$("ff-note").hidden = !/Firefox/i.test(navigator.userAgent) || !/Android|Mobile/i.test(navigator.userAgent);
const isJump = (k) => EXERCISES[k]?.type === "jump";
const syncForm = () => { $("ecc-wrap").hidden = isJump(exSel.value); $("other-wrap").hidden = exSel.value !== "other"; };
exSel.addEventListener("change", syncForm); syncForm();

// ---------- small dropdowns (speed, lb/kg) ----------
// Replace the phone's full-screen option sheet with a compact menu; the hidden <select> keeps the value.
function closeMiniMenus(except) { document.querySelectorAll(".mini-menu").forEach((m) => { if (m !== except) m.hidden = true; }); }
function miniSelect(sel, { up = false } = {}) {
  const wrap = document.createElement("div"); wrap.className = "mini-sel" + (up ? " up" : "");
  sel.after(wrap); wrap.appendChild(sel); sel.classList.add("mini-native"); sel.tabIndex = -1; sel.setAttribute("aria-hidden", "true");
  const btn = document.createElement("button"); btn.type = "button"; btn.className = "mini-btn"; btn.setAttribute("aria-haspopup", "listbox");
  btn.setAttribute("aria-label", sel.getAttribute("aria-label") || "Choose");
  const menu = document.createElement("div"); menu.className = "mini-menu"; menu.hidden = true; menu.setAttribute("role", "listbox");
  for (const o of sel.options) {
    const b = document.createElement("button"); b.type = "button"; b.className = "mini-opt"; b.dataset.v = o.value; b.textContent = o.text;
    menu.appendChild(b);
  }
  wrap.append(btn, menu);
  const sync = () => {
    btn.replaceChildren(document.createTextNode(sel.options[sel.selectedIndex]?.text || ""), Object.assign(document.createElement("span"), { className: "mini-chev", textContent: "⌄" }));
    for (const o of menu.children) o.classList.toggle("on", o.dataset.v === sel.value);
  };
  btn.addEventListener("click", (e) => { e.stopPropagation(); closeMiniMenus(menu); menu.hidden = !menu.hidden; btn.setAttribute("aria-expanded", !menu.hidden); });
  menu.addEventListener("click", (e) => {
    const b = e.target.closest(".mini-opt"); if (!b) return;
    sel.value = b.dataset.v; sel.dispatchEvent(new Event("change")); menu.hidden = true; btn.setAttribute("aria-expanded", false); sync();
  });
  sel.addEventListener("change", sync);
  sync();
  return sync;
}
document.addEventListener("click", (e) => { if (!e.target.closest(".mini-sel")) closeMiniMenus(); });
miniSelect($("unit"));
miniSelect($("rate"), { up: true });   // the speed control sits low on the screen: open upward

// ---------- compact exercise picker ----------
const EX_GROUPS = [["Push", ["dips", "pushups", "bench", "ohp", "skullcrushers"]], ["Pull", ["pullups", "rows", "barbellrows", "curls"]],
  ["Legs", ["squats", "sumosquats", "deadlifts", "legcurls", "nordics", "calfraises"]], ["Jump", ["boxjumps"]], ["", ["other"]]];
const exBtn = $("ex-btn"), exMenu = $("ex-menu");
function buildExMenu() {
  exMenu.replaceChildren();
  const listed = new Set(EX_GROUPS.flatMap(([, ks]) => ks));
  const groups = EX_GROUPS.map(([g, ks]) => [g, ks.filter((k) => EXERCISES[k])]);
  const rest = Object.keys(EXERCISES).filter((k) => !listed.has(k));
  if (rest.length) groups.splice(groups.length - 1, 0, ["More", rest]);
  for (const [g, ks] of groups) {
    if (!ks.length) continue;
    if (g) { const h = document.createElement("div"); h.className = "ex-group"; h.textContent = g; exMenu.appendChild(h); }
    for (const k of ks) {
      const b = document.createElement("button"); b.type = "button"; b.className = "ex-opt"; b.dataset.k = k; b.role = "option";
      b.textContent = EXERCISES[k].name; exMenu.appendChild(b);
    }
  }
}
function syncExBtn() {
  $("ex-btn-label").textContent = EXERCISES[exSel.value]?.name || "Choose exercise";
  for (const b of exMenu.querySelectorAll(".ex-opt")) b.classList.toggle("on", b.dataset.k === exSel.value);
}
const openExMenu = (open) => {
  exMenu.hidden = !open; exBtn.setAttribute("aria-expanded", open);
  if (open) exMenu.querySelector(".ex-opt.on")?.scrollIntoView({ block: "nearest" });
};
buildExMenu(); syncExBtn();
exBtn.addEventListener("click", (e) => { e.stopPropagation(); openExMenu(exMenu.hidden); });
exMenu.addEventListener("click", (e) => {
  const b = e.target.closest(".ex-opt"); if (!b) return;
  exSel.value = b.dataset.k; exSel.dispatchEvent(new Event("change")); openExMenu(false);
});
document.addEventListener("click", (e) => { if (!exMenu.hidden && !e.target.closest(".ex-pick")) openExMenu(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") openExMenu(false); });
exSel.addEventListener("change", syncExBtn);
const DEFAULT_HTML = Object.fromEntries(["tl-desc", "c2-title", "c2-desc", "c3-title", "c3-desc", "c4-title", "c4-desc", "checks-legend"].map((id) => [id, $(id).innerHTML]));
const setHTML = (id, html) => { $(id).innerHTML = html; };   // static strings only

document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => showView(b.dataset.view)));
function showView(v) {
  document.querySelectorAll(".tab").forEach((b) => { b.classList.toggle("on", b.dataset.view === v); b.setAttribute("aria-selected", b.dataset.view === v); });
  $("view-analyze").hidden = v !== "analyze"; $("view-history").hidden = v !== "history";
  if (v === "history") renderHistory();
}

const drop = $("drop");
$("file").addEventListener("change", (e) => setFile(e.target.files[0]));
["dragover", "dragenter"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("over")));
drop.addEventListener("drop", (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]); });

function setFile(f) {
  if (!f) return;
  state.file = f;
  if (state.url) URL.revokeObjectURL(state.url);
  state.url = URL.createObjectURL(f);
  drop.classList.add("has");
  $("drop-text").textContent = `${f.name} · ${(f.size / 1e6).toFixed(0)} MB`;
  if (f.lastModified) $("date").value = localDate(new Date(f.lastModified));
  $("go").disabled = false;
  loadModel("full").catch(() => {});   // warm up the model while they fill in the form
}

function loadInfo() {
  const load = parseFloat($("load").value), unit = $("unit").value;
  return { load: Number.isFinite(load) ? load : 0, unit, loadText: Number.isFinite(load) && load > 0 ? `+${load} ${unit}` : "bodyweight" };
}

// ---------- run ----------
const video = $("video");
$("go").addEventListener("click", run);
$("cancel").addEventListener("click", () => { state.abort?.abort(); keepAwake(false); });

async function run() {
  Object.assign(prefs, { exercise: exSel.value, unit: $("unit").value, ecc: $("ecc").value, fast: $("fast").checked });
  store.set(PREFS, prefs);
  const fast = $("fast").checked;
  prepareDoneAlert();   // must start inside the tap so phones allow the sound later
  await keepAwake(true);
  showError("");
  $("setup").hidden = true; $("results").hidden = true; $("progress").hidden = false;
  setProgress(0, "Loading video…");
  state.abort = new AbortController(); state.saved = false;
  try {
    video.src = state.url;
    await new Promise((res, rej) => {
      video.onloadeddata = res;
      video.onerror = () => rej(new Error("This browser can't play that video format. On iPhone, set Camera › Formats to “Most Compatible”, or try Chrome / Safari."));
    });
    if (video.duration > 180) throw new Error("Please trim the video to one set (under 3 minutes).");
    setProgress(0.02, "Loading the pose model (first time only, ~10 MB)…");
    await loadModel("full");
    const fps = fast || video.duration > 90 ? 15 : 30;
    const t0 = performance.now();
    state.track = await trackVideo(video, {
      fps, fast, signal: state.abort.signal, container: $("track-view"), file: state.file,
      onProgress: (p, n, msg) => {
        if (msg) return setProgress(0.03, msg);
        const el = (performance.now() - t0) / 1000, left = p > 0.03 ? el / p - el : NaN;
        setProgress(0.03 + p * 0.95, `Tracking your movement… ${Math.round(p * 100)}%${Number.isFinite(left) ? ` · about ${Math.ceil(left)} s left` : ""} · keep this tab open`);
      },
    });
    runAnalysis();
    doneAlert(true);
  } catch (e) {
    if (e.name !== "AbortError") doneAlert(false);
    $("progress").hidden = true; $("setup").hidden = false;
    if (e.name !== "AbortError") {
      console.error(e);
      const raw = e.message || String(e);
      const friendly = /Graph|Calculator|INTERNAL|INVALID_ARGUMENT|RET_CHECK/.test(raw)
        ? "The pose tracker hit an error on this video. Reload the page and try again. If it keeps happening, re-export the video as a 1080p H.264 MP4 (most phone editors can) or try another browser."
        : raw;
      showError(friendly);
    }
  }
}

// ---------- keep the screen on while tracking, and signal when done ----------
let wakeLock = null, audioCtx = null, titleTimer = null;
async function keepAwake(on) {
  try {
    if (on && "wakeLock" in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => (wakeLock = null)); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (_) { /* not supported or not allowed: fine */ }
}
// the lock drops when the page is hidden; take it again when the person comes back mid-analysis
document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("progress").hidden) keepAwake(true); });
function prepareDoneAlert() {
  try { audioCtx ??= new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === "suspended") audioCtx.resume(); } catch (_) { audioCtx = null; }
}
function chime(ok) {
  if (!audioCtx) return;
  const notes = ok ? [880, 1175] : [440, 330];
  notes.forEach((f, i) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t0 = audioCtx.currentTime + i * 0.18;
    o.frequency.value = f; o.type = "sine";
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
    o.connect(g).connect(audioCtx.destination); o.start(t0); o.stop(t0 + 0.32);
  });
}
function doneAlert(ok) {
  keepAwake(false);
  try { navigator.vibrate?.(ok ? [180, 90, 180] : [400]); } catch (_) { /* iPhone has no vibration for web pages */ }
  chime(ok);
  // flash the tab title until they look
  const base = "LiftLens · workout video analysis", msg = ok ? "✓ Analysis ready" : "⚠ Analysis stopped";
  clearInterval(titleTimer);
  if (document.hidden) {
    let on = false; titleTimer = setInterval(() => { document.title = (on = !on) ? msg : base; }, 1000);
    document.addEventListener("visibilitychange", function back() { if (!document.hidden) { clearInterval(titleTimer); document.title = base; document.removeEventListener("visibilitychange", back); } });
  }
}

function showError(msg) { const el = $("err"); el.textContent = msg; el.hidden = !msg; }
function setProgress(p, msg) { $("prog-bar").style.width = `${Math.round(p * 100)}%`; $("prog-text").textContent = msg; }

function runAnalysis(trim = {}) {
  const tr = state.track;
  const opts = { exercise: exSel.value, width: tr.width, height: tr.height, eccTarget: parseFloat($("ecc").value) || 2.5, name: $("other-name").value.trim(), ...trim };
  let res;
  if (isJump(exSel.value)) {
    const fr = tr.frames.filter((f) => (!Number.isFinite(trim.start) || f.t >= trim.start) && (!Number.isFinite(trim.end) || f.t <= trim.end));
    res = analyzeJumps(fr.length > 10 ? fr : tr.frames, opts);
    res.frameOffset = tr.frames.indexOf(fr.length > 10 ? fr[0] : tr.frames[0]);
  } else res = analyze(tr.frames, opts);
  state.result = res;
  $("progress").hidden = true; $("results").hidden = false;
  if (!trim.start && !trim.end) { $("trim-start").value = res.meta.setStart ? Math.max(0, res.meta.setStart - 0.5).toFixed(1) : ""; $("trim-end").value = res.meta.setEnd ? (res.meta.setEnd + 0.5).toFixed(1) : ""; }
  renderResults();
}

$("reanalyze").addEventListener("click", () => {
  if (!state.track) return;
  runAnalysis({ start: parseFloat($("trim-start").value), end: parseFloat($("trim-end").value) });
});
$("new").addEventListener("click", () => { $("results").hidden = true; $("setup").hidden = false; window.scrollTo({ top: 0, behavior: "smooth" }); });

// ---------- results ----------
function kpi(label, value, unit, note, color) {
  const d = document.createElement("div"); d.className = "kpi";
  const l = document.createElement("div"); l.className = "l"; l.textContent = label;
  const v = document.createElement("div"); v.className = "v"; v.textContent = value; if (color) v.style.color = color;
  if (unit) { const s = document.createElement("small"); s.textContent = unit; v.appendChild(s); }
  d.append(l, v);
  if (note) { const n = document.createElement("div"); n.className = "n"; n.textContent = note; d.appendChild(n); }
  return d;
}

function renderResults() {
  for (const [id, html] of Object.entries(DEFAULT_HTML)) setHTML(id, html);
  if (state.result.meta.mode === "jump") return renderJumpResults();
  const r = state.result, s = r.summary, ex = EXERCISES[r.meta.exercise], info = loadInfo();
  const score = s.avgScore ?? 0;
  $("score").textContent = s.reps ? score : "–";
  $("score-arc").style.strokeDashoffset = String(327 * (1 - score / 100));
  $("score-arc").style.stroke = score >= 85 ? "var(--green)" : score >= 70 ? "var(--orange)" : "var(--red)";
  $("res-eyebrow").textContent = `${$("date").value} · ${info.loadText}`;
  $("res-title").textContent = `${ex.name}: ${s.reps} rep${s.reps === 1 ? "" : "s"}`;
  const auto = r.meta.auto ? ` · auto-detected: ${r.meta.auto.joint.toLowerCase()} angle, ${r.meta.auto.type === "push" ? "pushing" : "pulling"} movement` : ` · ${ex.muscles}`;
  $("res-sub").textContent = s.reps ? `Average form score ${score}/100${auto}${r.meta.view === "front" ? " · filmed from the front" : ""}` : "No clear reps found. Check the exercise and filming angle.";
  const good = (ok) => (ok ? "var(--green)" : "var(--orange)");
  $("kpis").replaceChildren(...(s.reps ? [
    kpi("Reps", s.reps, "", `${Math.round(s.setTime)} s set`),
    kpi("Avg range", Math.round(s.avgRom), "°", `${Math.round(s.avgClosed)}° → ${Math.round(s.avgOpen)}°`),
    kpi("Avg lowering", s.avgEcc.toFixed(1), "s", `target ${r.meta.eccTarget} s`, good(s.avgEcc >= r.meta.eccTarget * 0.8)),
    kpi("Avg lifting", s.avgCon.toFixed(1), "s", `turnaround ${s.avgHold.toFixed(1)} s`),
    kpi("Time under tension", Math.round(s.tut), "s", "all reps"),
    kpi("Peak speed", s.peakSpeed.toFixed(2), "m/s", `avg ${s.avgConSpeed.toFixed(2)} m/s lifting`),
    kpi("Speed loss, last rep", Math.round(s.lastSpeedLoss), "%", "vs best early rep"),
    ...(s.minKneeRatio != null ? [kpi("Knee tracking", Math.round(s.minKneeRatio * 100), "%", "narrowest knee width vs feet", s.minKneeRatio >= (r.meta.exercise === "sumosquats" ? 0.9 : 0.85) ? "var(--green)" : "var(--orange)")] : []),
  ] : []));
  if (r.meta.kneeTrack) setHTML("checks-legend", 'Checks, in order: lowering time, depth, lockout, control, full range, knees out over toes. <span class="dot ok"></span>good <span class="dot warn"></span>needs work <span class="dot bad"></span>off target. Front view points: 25 / 20 / 10 / 15 / 10 / 20 (depth and lockout are judged loosely from the front).');

  renderNotes(r.notes);
  $("tl-title").textContent = `${ex.angleName} angle through the set`;
  const altKey = ex.extras.includes("armTorso") ? "armTorso" : null;
  const drawCharts = () => {
    const ser = r.series.filter((p) => p.t >= r.meta.setStart - 1.5 && p.t <= r.meta.setEnd + 1.5);
    timeline($("ch-timeline"), ser.length > 5 ? ser : r.series, { altKey, altLabel: "Arm–torso", angleLabel: ex.angleName, onSeek: (t) => { seekTo(t); $("canvas").scrollIntoView({ behavior: "smooth", block: "center" }); } });
    if (r.reps.length) { tempoChart($("ch-tempo"), r.reps, r.meta.eccTarget); romChart($("ch-rom"), r.reps, ex.angleName); speedChart($("ch-speed"), r.reps); }
    else ["ch-tempo", "ch-rom", "ch-speed"].forEach((id) => ($(id).textContent = "No reps found."));
  };
  finishResults(drawCharts);
}

function renderNotes(notes) {
  const icon = { bad: ["!", "var(--red)"], warn: ["!", "var(--orange)"], ok: ["✓", "var(--green)"], info: ["i", "var(--blue)"] };
  $("notes").replaceChildren(...notes.map((n) => {
    const li = document.createElement("li");
    const ic = document.createElement("span"); ic.className = "ic"; [ic.textContent, ic.style.background] = icon[n.level] || icon.info;
    const box = document.createElement("div");
    const t = document.createElement("div"); t.className = "t"; t.textContent = n.title;
    const b = document.createElement("div"); b.className = "b"; b.textContent = n.body;
    box.append(t, b); li.append(ic, box); return li;
  }));
}

function finishResults(drawCharts) {
  const r = state.result;
  drawCharts();
  state.redraw = drawCharts;
  renderTable();
  setupPlayer();
  $("save").disabled = !r.reps.length; $("save-status").textContent = "";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderJumpResults() {
  const r = state.result, s = r.summary, info = loadInfo();
  const score = s.avgScore ?? 0;
  $("score").textContent = s.reps ? score : "–";
  $("score-arc").style.strokeDashoffset = String(327 * (1 - score / 100));
  $("score-arc").style.stroke = score >= 85 ? "var(--green)" : score >= 70 ? "var(--orange)" : "var(--red)";
  $("res-eyebrow").textContent = `${$("date").value} · ${info.load > 0 ? info.loadText : "bodyweight"} · ${s.view === "frontal" ? "filmed front/behind" : "filmed from the side"}`;
  $("res-title").textContent = `Box jumps: ${s.reps} jump${s.reps === 1 ? "" : "s"}`;
  $("res-sub").textContent = s.reps ? `Average jump score ${score}/100 · glutes, quads, calves: explosive power` : "No jumps found. Keep your feet and the box in frame.";
  const f0 = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : "–");
  const kneeOk = s.minKneeRatio == null ? null : s.minKneeRatio >= 0.9;
  $("kpis").replaceChildren(...(s.reps ? [
    kpi("Jumps", s.reps, "", `${Math.round(s.setTime)} s set · ${f0(s.avgRest, 1)} s rest avg`),
    kpi("Best hip rise", f0(s.bestJumpCm), "cm", `avg ${f0(s.avgJumpCm)} cm`),
    kpi("Box height", f0(s.boxCm), "cm", "estimated"),
    kpi("Takeoff speed", f0(s.peakSpeed, 2), "m/s", `avg ${f0(s.avgTakeoff, 2)} m/s`),
    kpi("Air time", f0(s.avgAir, 2), "s", "takeoff to landing"),
    kpi("Landing knee", f0(s.avgLandKnee), "°", "90–150° = soft", s.avgLandKnee > 150 ? "var(--orange)" : null),
    kpi("Dip knee", f0(s.avgDipKnee), "°", `hips drop ${f0(s.avgDipCm)} cm`),
    s.minKneeRatio != null ? kpi("Knee alignment", f0(s.minKneeRatio * 100), "%", "narrowest knee width vs feet", kneeOk ? "var(--green)" : "var(--orange)")
      : kpi("Stick time", f0(s.avgStabilize, 1), "s", "landing to still"),
  ] : []));
  renderNotes(r.notes);
  $("tl-title").textContent = "Hip height through the set";
  setHTML("tl-desc", 'Hip height vs standing, cm. Shading: <i class="sw" style="background:#409fff"></i>dip <i class="sw" style="background:#34d359"></i>drive <i class="sw" style="background:#ffcc00"></i>air <i class="sw" style="background:#bf78ff"></i>landing. Tap to jump the video there.');
  setHTML("c2-title", "Hip rise per jump"); setHTML("c2-desc", "How high your hips rose above standing, cm. Dashed line = estimated box height.");
  setHTML("c3-title", "Landing knee angle per jump"); setHTML("c3-desc", "Lowest knee angle after touchdown. 90–150° = soft landing. Higher = stiff, lower = box may be too high.");
  setHTML("c4-title", "Takeoff speed per jump"); setHTML("c4-desc", "Peak upward hip speed at takeoff, m/s. Red = 15%+ slower than your best early jump.");
  setHTML("checks-legend", s.view === "frontal"
    ? 'Checks, in order: soft landing, stuck the landing, takeoff power, loaded dip, knees over toes. <span class="dot ok"></span>good <span class="dot warn"></span>needs work <span class="dot bad"></span>off target. Points: 25 / 15 / 20 / 15 / 25.'
    : 'Checks, in order: soft landing, stuck the landing, takeoff power, loaded dip, even landing. <span class="dot ok"></span>good <span class="dot warn"></span>needs work <span class="dot bad"></span>off target. Points: 25 / 15 / 20 / 15 / 25.');
  const drawCharts = () => {
    const ser = r.series.filter((p) => p.t >= r.meta.setStart - 1.5 && p.t <= r.meta.setEnd + 1.5);
    const sr = ser.length > 5 ? ser : r.series;
    const lo = Math.min(-10, ...sr.map((p) => p.hipCm)), hi = Math.max(20, ...sr.map((p) => p.hipCm));
    const y0 = Math.floor(lo / 10) * 10, y1 = Math.ceil(hi / 10) * 10;
    const step = Math.max(10, Math.ceil((y1 - y0) / 4 / 10) * 10), ticks = []; for (let v = y0; v <= y1; v += step) ticks.push(v);
    timeline($("ch-timeline"), sr, { key: "hipCm", y0, y1, ticks, fmt: (v) => v + " cm", unit: " cm", angleLabel: "Hip height",
      phaseColors: { dip: COLORS.ecc, drive: COLORS.con, air: COLORS.closed, land: COLORS.alt }, phaseNames: { dip: "dip", drive: "drive", air: "air", land: "landing", idle: "between jumps" },
      onSeek: (t) => { seekTo(t); $("canvas").scrollIntoView({ behavior: "smooth", block: "center" }); } });
    if (!r.reps.length) { ["ch-tempo", "ch-rom", "ch-speed"].forEach((id) => ($(id).textContent = "No jumps found.")); return; }
    barChart($("ch-tempo"), r.reps, { key: "jumpCm", fmt: (v) => Math.round(v) + "", label: "Hip rise per jump", ref: Number.isFinite(s.boxCm) ? { value: s.boxCm, label: `box ~${Math.round(s.boxCm)} cm` } : null,
      tip: (j) => [`Jump ${j.rep}`, `Hip rise ${Math.round(j.jumpCm)} cm`, `Air time ${j.airTime.toFixed(2)} s`, `Score ${j.score}`] });
    barChart($("ch-rom"), r.reps, { key: "landKnee", fmt: (v) => Math.round(v) + "°", label: "Landing knee angle per jump", y0: 0,
      color: (j) => (j.landKnee > 150 ? COLORS.bad : j.landKnee < 80 ? COLORS.warn : COLORS.con), ref: { value: 150, label: "150° = stiff above" },
      tip: (j) => [`Jump ${j.rep}`, `Landing knee ${Math.round(j.landKnee)}°`, `Hips sank ${Math.round(j.landCm)} cm`, `Stuck in ${j.stabilize.toFixed(1)} s`] });
    barChart($("ch-speed"), r.reps, { key: "takeoffSpeed", fmt: (v) => v.toFixed(2), label: "Takeoff speed per jump",
      color: (j) => (j.speedLoss >= 15 ? COLORS.bad : COLORS.ecc), top: (j) => (j.speedLoss > 0 ? `−${Math.round(j.speedLoss)}%` : ""),
      tip: (j) => [`Jump ${j.rep}`, `${j.takeoffSpeed.toFixed(2)} m/s`, `${j.speedLoss}% slower than best early jump`] });
  };
  finishResults(drawCharts);
}

function renderTable() {
  const r = state.result, ex = EXERCISES[r.meta.exercise];
  const cols = r.meta.mode === "jump" ? [["rep", "Jump"], ["score", "Score"], ["jumpCm", "Hip rise cm"], ["boxCm", "Box cm"], ["takeoffSpeed", "Takeoff m/s"], ["speedLoss", "Speed loss %"], ["airTime", "Air s"], ["dipKnee", "Dip knee °"], ["landKnee", "Landing knee °"], ["stabilize", "Stick s"], ...(r.meta.view === "frontal" ? [["kneeRatioLand", "Knee width land"], ["kneeRatioDip", "Knee width dip"]] : [["asymDeg", "L/R diff °"]]), ["restBefore", "Rest before s"]] : [["rep", "Rep"], ["score", "Score"], ["tempo", "Tempo (L-T-U)"], ["rom", "Range °"], ["closedAngle", `${ex.closedLabel} °`], ["openAngle", `${ex.openLabel} °`], ["tut", "TUT s"], ["conSpeed", "Speed m/s"], ["speedLoss", "Speed loss %"]];
  if (r.meta.mode !== "jump") {
  if (ex.extras.includes("armTorso")) cols.push(["armTorso", "Arm–torso °"]);
  if (ex.extras.includes("lean") && r.meta.view !== "front") cols.push(["lean", "Lean °"]);
  if (r.meta.kneeTrack) cols.push(["kneeRatio", "Knee width"], ["asym", "L/R diff °"]);
  if (["dips", "squats", "sumosquats"].includes(r.meta.exercise)) cols.push(["depthCm", "Depth cm"]);
  if (ex.type === "push") cols.push(["hitch", "Bounce °"]);
  }
  const t = $("rep-table"); t.replaceChildren();
  const thead = t.createTHead().insertRow();
  const heads = cols.map(([, h]) => h); heads.splice(2, 0, "Checks");
  for (const h of heads) { const th = document.createElement("th"); th.textContent = h; thead.appendChild(th); }
  const tb = t.createTBody();
  for (const rep of r.reps) {
    const tr = tb.insertRow();
    cols.forEach(([k], ci) => {
      if (ci === 2) { const td = tr.insertCell(); for (const c of rep.checks) { const d = document.createElement("span"); d.className = `dot ${c.status}`; d.title = `${c.label}: ${c.value}`; td.appendChild(d); } }
      const td = tr.insertCell(); const v = rep[k]; td.textContent = v == null ? "–" : typeof v === "number" ? String(Math.round(v * 100) / 100) : v;
    });
    tr.style.cursor = "pointer"; tr.addEventListener("click", () => { seekTo(rep.tStart); $("canvas").scrollIntoView({ behavior: "smooth", block: "center" }); });
  }
}

// ---------- player ----------
const canvas = $("canvas"), ctx = canvas.getContext("2d");
let playing = false, showSummary = false;
// Player sizing. Phones get a choice (saved): "stacked" = video with the stats panel under it, sized so
// both fit on the screen at once; "coach" = video left, coach panel right (like the download).
// Wider screens pick the layout that fills the space best. The play controls float over the video's bottom edge.
function sizeCanvas() {
  const box = canvas.parentElement;
  const bw = box.clientWidth || window.innerWidth;
  const headerH = document.querySelector("header.top")?.offsetHeight || 0;
  const availH = Math.max(320, window.innerHeight - headerH - 16);    // screen space under the sticky header
  const phone = window.innerWidth < 700;
  const pref = prefs.layout || "stacked";
  let layout, sz, cssW;
  if (phone && pref === "coach") {
    layout = "side";
    sz = canvasSize(video.videoWidth, video.videoHeight, "side", bw / availH);
    cssW = Math.min(bw, (availH * sz.w) / sz.h);
  } else if (phone) {
    layout = "below";
    const full = video.videoHeight / video.videoWidth;
    const tall = Math.min(full, MAX_TALL);
    // keep 3:5 and the full body; narrow the player only as much as needed to fit the screen
    cssW = Math.min(bw, (availH - CONTROLS_H) / (tall + PANEL_BELOW));   // controls bar sits between video and stats
    sz = canvasSize(video.videoWidth, video.videoHeight, "below", 0, tall);
  } else {
    const bh = window.innerHeight * 0.8;
    layout = pickLayout(video.videoWidth, video.videoHeight, bw, bh);
    sz = canvasSize(video.videoWidth, video.videoHeight, layout, bw / bh);
    cssW = Math.min(bw, (bh * sz.w) / sz.h);
  }
  // stacked: leave a band under the video for the controls bar (on screen only; downloads have no band)
  const gap = layout === "below" ? Math.round((CONTROLS_H * sz.w) / cssW) : 0;
  canvas.width = sz.w; canvas.height = sz.h + gap; canvas.dataset.layout = layout; canvas.dataset.gap = gap;
  canvas.dataset.vh = sz.vh; canvas.dataset.vw = sz.vw; canvas.dataset.padb = 0;
  canvas.style.width = `${Math.floor(cssW)}px`; canvas.style.height = "auto";
  placeControls();
}
const CONTROLS_H = 30;   // CSS px, the thin controls bar under the video
function scrollToPlayer() {
  const headerH = document.querySelector("header.top")?.offsetHeight || 0;
  const y = canvas.getBoundingClientRect().top + window.scrollY - headerH - 8;
  window.scrollTo({ top: Math.max(0, y), behavior: "instant" });
}
function syncLayoutSwitch() {
  const sw = $("layout-switch"); if (!sw) return;
  sw.hidden = window.innerWidth >= 700;
  for (const b of sw.querySelectorAll("button")) b.classList.toggle("on", b.dataset.layout === (prefs.layout || "stacked"));
}
// Stacked: the bar sits in the band right under the video, above the stats. Other layouts: under the player.
function placeControls() {
  const ctr = $("controls"), box = canvas.parentElement;
  ctr.classList.add("thin"); ctr.classList.remove("narrow");
  if (canvas.dataset.layout === "below") {
    if (ctr.parentElement !== box) box.appendChild(ctr);
    ctr.classList.add("float");
    const k = canvas.clientWidth / canvas.width;                    // canvas px -> CSS px
    ctr.style.left = `${canvas.offsetLeft}px`; ctr.style.width = `${canvas.clientWidth}px`;
    ctr.style.top = `${canvas.offsetTop + (+canvas.dataset.vh) * k}px`;
  } else {
    if (ctr.parentElement === box) box.after(ctr);
    ctr.classList.remove("float"); ctr.style.left = ctr.style.width = ctr.style.top = "";
  }
}
function paint() {
  if (!state.result) return;
  if (showSummary) { drawSummary(ctx, video, state.result, { ...loadInfo(), title: EXERCISES[state.result.meta.exercise].name }); return; }
  if ($("overlay").checked) drawFrame(ctx, video, state.result, video.currentTime, { ...loadInfo(), title: EXERCISES[state.result.meta.exercise].name });
  else drawBare(ctx, video, state.result);
  $("scrub").value = String(Math.round((video.currentTime / video.duration) * 1000));
}
function loop() { paint(); if (playing) video.requestVideoFrameCallback ? video.requestVideoFrameCallback(loop) : requestAnimationFrame(loop); }
function setupPlayer() {
  sizeCanvas(); showSummary = false;
  syncLayoutSwitch();
  requestAnimationFrame(() => { placeControls(); scrollToPlayer(); });
  seekTo(Math.max(0, state.result.meta.setStart - 1));
}
function seekTo(t) {
  showSummary = false;
  video.currentTime = t;
  video.addEventListener("seeked", paint, { once: true });
}
$("play").addEventListener("click", async () => {
  if (playing) { video.pause(); return; }
  if (showSummary || video.ended) seekTo(Math.max(0, state.result.meta.setStart - 1));
  video.playbackRate = parseFloat($("rate").value);
  await video.play();
});
video.addEventListener("play", () => { playing = true; $("play").textContent = "❚❚"; loop(); });
video.addEventListener("pause", () => { playing = false; $("play").textContent = "▶"; paint(); });
video.addEventListener("ended", () => { playing = false; $("play").textContent = "▶"; showSummary = true; paint(); });
$("scrub").addEventListener("input", (e) => seekTo((e.target.value / 1000) * video.duration));
$("rate").addEventListener("change", (e) => (video.playbackRate = parseFloat(e.target.value)));
$("overlay").addEventListener("change", paint);
let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => {
  state.redraw?.();
  if (state.result && !$("results").hidden && video.videoWidth) { sizeCanvas(); syncLayoutSwitch(); paint(); requestAnimationFrame(placeControls); }
}, 150); });

$("export").addEventListener("click", async () => {
  const btn = $("export"), st = $("export-status");
  btn.disabled = true; video.pause();
  try {
    const info = { ...loadInfo(), title: EXERCISES[state.result.meta.exercise].name };
    // always the coach-panel layout (video left, panel right), whatever the screen, ending on the summary card
    const blob = await exportVideo(video, state.result, info, { layout: "side", onProgress: (p) => (st.textContent = `Recording… ${Math.round(p * 100)}% (plays in real time)`) });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${state.result.meta.exercise}-${$("date").value}-analysis.${blob.type.includes("mp4") ? "mp4" : "webm"}`;
    document.body.appendChild(a); a.click(); a.remove();
    st.textContent = "Saved to your downloads.";
  } catch (e) { st.textContent = e.message || String(e); }
  btn.disabled = false; seekTo(Math.max(0, state.result.meta.setStart - 1));
});

$("snapshot").addEventListener("click", async () => {
  const st = $("export-status");
  try {
    const was = video.currentTime;
    await new Promise((r) => { video.addEventListener("seeked", r, { once: true }); video.currentTime = (state.result.meta.setStart + state.result.meta.setEnd) / 2; });
    const blob = await exportSnapshot(video, state.result, { ...loadInfo(), title: EXERCISES[state.result.meta.exercise].name });
    seekTo(was);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${state.result.meta.exercise}-${$("date").value}-summary.png`;
    document.body.appendChild(a); a.click(); a.remove();
    st.textContent = "Summary image saved to your downloads.";
  } catch (e) { st.textContent = e.message || String(e); }
});

$("layout-switch").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-layout]"); if (!b) return;
  prefs.layout = b.dataset.layout; store.set(PREFS, prefs);
  sizeCanvas(); syncLayoutSwitch(); paint(); requestAnimationFrame(() => { placeControls(); scrollToPlayer(); });
});

// ---------- save / history ----------
$("save").addEventListener("click", () => {
  const r = state.result, info = loadInfo();
  const sessions = store.get(STORE, []);
  const sess = {
    id: Date.now().toString(36), date: $("date").value, exercise: r.meta.exercise, name: r.meta.name, load: info.load, unit: info.unit,
    eccTarget: r.meta.eccTarget, video: state.file?.name || "", ...r.summary,
    reps: r.summary.reps, repData: r.reps.map(({ _i, checks, ...rest }) => ({ ...rest, checks: checks.map((c) => c.status) })),
  };
  sessions.push(sess); sessions.sort((a, b) => a.date.localeCompare(b.date));
  $("save-status").textContent = store.set(STORE, sessions) ? "Saved. See it under History." : "Couldn't save (browser storage is full or blocked).";
  $("save").disabled = true;
});
$("dl-csv").addEventListener("click", () => {
  const r = state.result; if (!r.reps.length) return;
  const keys = Object.keys(r.reps[0]).filter((k) => !["_i", "checks"].includes(k));
  const rows = [keys.join(","), ...r.reps.map((x) => keys.map((k) => JSON.stringify(x[k] ?? "")).join(","))];
  download(new Blob([rows.join("\n")], { type: "text/csv" }), `${r.meta.exercise}-${$("date").value}-reps.csv`);
});
function download(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }

const METRICS = {
  avgScore: ["Form score", (v) => Math.round(v) + ""], load: ["Load", (v) => +v.toFixed(1) + ""], reps: ["Reps", (v) => Math.round(v) + ""],
  volume: ["Volume", (v) => Math.round(v) + ""], avgRom: ["Avg range", (v) => Math.round(v) + "°"], avgEcc: ["Avg lowering", (v) => v.toFixed(1) + " s"],
  tut: ["Time under tension", (v) => Math.round(v) + " s"], peakSpeed: ["Peak speed", (v) => v.toFixed(2) + " m/s"],
  bestJumpCm: ["Best hip rise (jumps)", (v) => Math.round(v) + " cm"], avgLandKnee: ["Landing knee (jumps)", (v) => Math.round(v) + "°"],
};
hEx.addEventListener("change", renderHistory); $("h-metric").addEventListener("change", renderHistory);
function renderHistory() {
  const sessions = store.get(STORE, []);
  const exs = [...new Set(sessions.map((s) => s.exercise))];
  const prev = hEx.value;
  hEx.replaceChildren(...exs.map((k) => new Option(EXERCISES[k]?.name || k, k)));
  if (exs.includes(prev)) hEx.value = prev;
  $("h-empty").hidden = sessions.length > 0;
  const sel = sessions.filter((s) => s.exercise === hEx.value);
  const mk = $("h-metric").value, [mLabel, fmt] = METRICS[mk];
  const pts = sel.map((s) => ({ date: s.date, value: mk === "volume" ? s.load * s.reps : s[mk], label: `${s.load ? s.load + " " + s.unit : "bodyweight"} × ${s.reps}` })).filter((p) => Number.isFinite(p.value));
  if (pts.length) progressChart($("ch-progress"), pts, fmt, mLabel); else $("ch-progress").replaceChildren();
  const t = $("h-table"); t.replaceChildren();
  const head = t.createTHead().insertRow();
  for (const h of ["Date", "Exercise", "Load", "Reps", "Score", "Range °", "Lowering s", "TUT s", ""]) { const th = document.createElement("th"); th.textContent = h; head.appendChild(th); }
  const tb = t.createTBody();
  for (const s of [...sessions].reverse()) {
    const tr = tb.insertRow();
    const fx = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : "–");
    for (const v of [s.date, (s.exercise === "other" && s.name) || EXERCISES[s.exercise]?.name || s.exercise, s.load ? `${s.load} ${s.unit}` : "BW", s.reps, s.avgScore, fx(s.avgRom), fx(s.avgEcc, 1), fx(s.tut)]) tr.insertCell().textContent = v ?? "–";
    const del = document.createElement("button"); del.className = "del"; del.textContent = "✕"; del.title = "Delete session";
    del.addEventListener("click", () => { if (!del.dataset.armed) { del.dataset.armed = 1; del.textContent = "Delete?"; return; } store.set(STORE, store.get(STORE, []).filter((x) => x.id !== s.id)); renderHistory(); });
    tr.insertCell().appendChild(del);
  }
}
$("h-export").addEventListener("click", () => download(new Blob([JSON.stringify(store.get(STORE, []), null, 1)], { type: "application/json" }), `liftlens-backup-${localDate(new Date())}.json`));
$("h-import").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const incoming = JSON.parse(await f.text());
    if (!Array.isArray(incoming)) throw new Error("Not a LiftLens backup file.");
    const cur = store.get(STORE, []), ids = new Set(cur.map((s) => s.id));
    const merged = [...cur, ...incoming.filter((s) => s && s.id && s.exercise && !ids.has(s.id))].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    store.set(STORE, merged); renderHistory();
  } catch (err) { alert(err.message); }
  e.target.value = "";
});

// redraw once the coach-panel fonts arrive
ensureFonts().then(() => { if (state.result) paint(); });

// test hook
window.__liftlens = { state, analyze, runAnalysis };
