// LiftLens UI controller
import { EXERCISES } from "./exercises.js?v=3";
import { analyze } from "./analysis.js?v=3";
import { trackVideo, loadModel } from "./pose.js?v=3";
import { timeline, tempoChart, romChart, speedChart, progressChart } from "./charts.js?v=3";
import { drawFrame, drawSummary, exportVideo } from "./overlay.js?v=3";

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
const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
$("date").value = localDate(new Date());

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
  loadModel().catch(() => {});   // warm up the model while they fill in the form
}

function loadInfo() {
  const load = parseFloat($("load").value), unit = $("unit").value;
  return { load: Number.isFinite(load) ? load : 0, unit, loadText: Number.isFinite(load) && load > 0 ? `+${load} ${unit}` : "bodyweight" };
}

// ---------- run ----------
const video = $("video");
$("go").addEventListener("click", run);
$("cancel").addEventListener("click", () => state.abort?.abort());

async function run() {
  store.set(PREFS, { exercise: exSel.value, unit: $("unit").value, ecc: $("ecc").value });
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
    await loadModel();
    const fps = video.duration > 90 ? 15 : 30;
    const t0 = performance.now();
    state.track = await trackVideo(video, {
      fps, signal: state.abort.signal,
      onProgress: (p, n) => {
        const el = (performance.now() - t0) / 1000, left = p > 0.03 ? el / p - el : NaN;
        setProgress(0.03 + p * 0.95, `Tracking frame ${n} of ~${Math.round(video.duration * fps)}${Number.isFinite(left) ? ` · about ${Math.ceil(left)} s left` : ""}`);
      },
    });
    runAnalysis();
  } catch (e) {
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

function showError(msg) { const el = $("err"); el.textContent = msg; el.hidden = !msg; }
function setProgress(p, msg) { $("prog-bar").style.width = `${Math.round(p * 100)}%`; $("prog-text").textContent = msg; }

function runAnalysis(trim = {}) {
  const tr = state.track;
  const res = analyze(tr.frames, { exercise: exSel.value, width: tr.width, height: tr.height, eccTarget: parseFloat($("ecc").value) || 2.5, ...trim });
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
  const r = state.result, s = r.summary, ex = EXERCISES[r.meta.exercise], info = loadInfo();
  const score = s.avgScore ?? 0;
  $("score").textContent = s.reps ? score : "–";
  $("score-arc").style.strokeDashoffset = String(327 * (1 - score / 100));
  $("score-arc").style.stroke = score >= 85 ? "var(--green)" : score >= 70 ? "var(--orange)" : "var(--red)";
  $("res-eyebrow").textContent = `${$("date").value} · ${info.loadText}`;
  $("res-title").textContent = `${ex.name}: ${s.reps} rep${s.reps === 1 ? "" : "s"}`;
  $("res-sub").textContent = s.reps ? `Average form score ${score}/100 · ${ex.muscles}` : "No clear reps found. Check the exercise and filming angle.";
  const good = (ok) => (ok ? "var(--green)" : "var(--orange)");
  $("kpis").replaceChildren(...(s.reps ? [
    kpi("Reps", s.reps, "", `${Math.round(s.setTime)} s set`),
    kpi("Avg range", Math.round(s.avgRom), "°", `${Math.round(s.avgClosed)}° → ${Math.round(s.avgOpen)}°`),
    kpi("Avg lowering", s.avgEcc.toFixed(1), "s", `target ${r.meta.eccTarget} s`, good(s.avgEcc >= r.meta.eccTarget * 0.8)),
    kpi("Avg lifting", s.avgCon.toFixed(1), "s", `turnaround ${s.avgHold.toFixed(1)} s`),
    kpi("Time under tension", Math.round(s.tut), "s", "all reps"),
    kpi("Peak speed", s.peakSpeed.toFixed(2), "m/s", `avg ${s.avgConSpeed.toFixed(2)} m/s lifting`),
    kpi("Speed loss, last rep", Math.round(s.lastSpeedLoss), "%", "vs best early rep"),
  ] : []));

  const icon = { bad: ["!", "var(--red)"], warn: ["!", "var(--orange)"], ok: ["✓", "var(--green)"], info: ["i", "var(--blue)"] };
  $("notes").replaceChildren(...r.notes.map((n) => {
    const li = document.createElement("li");
    const ic = document.createElement("span"); ic.className = "ic"; [ic.textContent, ic.style.background] = icon[n.level] || icon.info;
    const box = document.createElement("div");
    const t = document.createElement("div"); t.className = "t"; t.textContent = n.title;
    const b = document.createElement("div"); b.className = "b"; b.textContent = n.body;
    box.append(t, b); li.append(ic, box); return li;
  }));

  $("tl-title").textContent = `${ex.angleName} angle through the set`;
  const altKey = ex.extras.includes("armTorso") ? "armTorso" : null;
  const drawCharts = () => {
    const ser = r.series.filter((p) => p.t >= r.meta.setStart - 1.5 && p.t <= r.meta.setEnd + 1.5);
    timeline($("ch-timeline"), ser.length > 5 ? ser : r.series, { altKey, altLabel: "Arm–torso", angleLabel: ex.angleName, onSeek: (t) => { seekTo(t); $("canvas").scrollIntoView({ behavior: "smooth", block: "center" }); } });
    if (r.reps.length) { tempoChart($("ch-tempo"), r.reps, r.meta.eccTarget); romChart($("ch-rom"), r.reps, ex.angleName); speedChart($("ch-speed"), r.reps); }
    else ["ch-tempo", "ch-rom", "ch-speed"].forEach((id) => ($(id).textContent = "No reps found."));
  };
  drawCharts();
  state.redraw = drawCharts;
  renderTable();
  setupPlayer();
  $("save").disabled = !r.reps.length; $("save-status").textContent = "";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderTable() {
  const r = state.result, ex = EXERCISES[r.meta.exercise];
  const cols = [["rep", "Rep"], ["score", "Score"], ["tempo", "Tempo (L-T-U)"], ["rom", "Range °"], ["closedAngle", `${ex.closedLabel} °`], ["openAngle", `${ex.openLabel} °`], ["tut", "TUT s"], ["conSpeed", "Speed m/s"], ["speedLoss", "Speed loss %"]];
  if (ex.extras.includes("armTorso")) cols.push(["armTorso", "Arm–torso °"]);
  if (ex.extras.includes("lean")) cols.push(["lean", "Lean °"]);
  if (r.meta.exercise === "dips" || r.meta.exercise === "squats") cols.push(["depthCm", "Depth cm"]);
  if (ex.type === "push") cols.push(["hitch", "Bounce °"]);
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
function sizeCanvas() {
  const scale = Math.min(1, 1080 / Math.min(video.videoWidth, video.videoHeight));
  canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
}
function paint() {
  if (!state.result) return;
  if (showSummary) { drawSummary(ctx, video, state.result, { ...loadInfo(), title: EXERCISES[state.result.meta.exercise].name }); return; }
  if ($("overlay").checked) drawFrame(ctx, video, state.result, video.currentTime, { ...loadInfo(), title: EXERCISES[state.result.meta.exercise].name });
  else ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  $("scrub").value = String(Math.round((video.currentTime / video.duration) * 1000));
}
function loop() { paint(); if (playing) video.requestVideoFrameCallback ? video.requestVideoFrameCallback(loop) : requestAnimationFrame(loop); }
function setupPlayer() {
  sizeCanvas(); showSummary = false;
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
let rz; window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => state.redraw?.(), 150); });

$("export").addEventListener("click", async () => {
  const btn = $("export"), st = $("export-status");
  btn.disabled = true; video.pause();
  try {
    const info = { ...loadInfo(), title: EXERCISES[state.result.meta.exercise].name };
    const blob = await exportVideo(video, state.result, info, { onProgress: (p) => (st.textContent = `Recording… ${Math.round(p * 100)}% (plays in real time)`) });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${state.result.meta.exercise}-${$("date").value}-analysis.${blob.type.includes("mp4") ? "mp4" : "webm"}`;
    document.body.appendChild(a); a.click(); a.remove();
    st.textContent = "Saved to your downloads.";
  } catch (e) { st.textContent = e.message || String(e); }
  btn.disabled = false; seekTo(Math.max(0, state.result.meta.setStart - 1));
});

// ---------- save / history ----------
$("save").addEventListener("click", () => {
  const r = state.result, info = loadInfo();
  const sessions = store.get(STORE, []);
  const sess = {
    id: Date.now().toString(36), date: $("date").value, exercise: r.meta.exercise, load: info.load, unit: info.unit,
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
    for (const v of [s.date, EXERCISES[s.exercise]?.name || s.exercise, s.load ? `${s.load} ${s.unit}` : "BW", s.reps, s.avgScore, Math.round(s.avgRom), s.avgEcc?.toFixed(1), Math.round(s.tut)]) tr.insertCell().textContent = v ?? "–";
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

// test hook
window.__liftlens = { state, analyze, runAnalysis };
