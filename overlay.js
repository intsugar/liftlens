// Draws the analysis overlay (skeleton, angle arc, header, glass stats panel, live graph)
// on a canvas over the video, and the end-of-set summary card. Also exports the result as a video.
import { EXERCISES } from "./exercises.js?v=30";

const C = { green: "#34d359", blue: "#409fff", yellow: "#ffcc00", purple: "#bf78ff", orange: "#ff9f0a", red: "#ff5046", grey: "#a0a0a8", white: "#fff" };
const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
// coach panel: heavy condensed title and big numbers, condensed headers and values (loaded in index.html)
const TITLE = "Anton, Impact, 'Arial Narrow', sans-serif";
const COND = "'Roboto Condensed', 'Arial Narrow', sans-serif";
export const ensureFonts = () => document.fonts ? Promise.all([document.fonts.load(`40px ${TITLE}`), document.fonts.load(`700 40px ${COND}`), document.fonts.load(`500 40px ${COND}`)]).catch(() => {}) : Promise.resolve();
const supportsFilter = (() => { try { const c = document.createElement("canvas").getContext("2d"); return "filter" in c; } catch { return false; } })();

// Two canvas layouts, picked to fill the screen:
//  "below": video on top, stats panel in a full-width strip underneath (phones, landscape videos)
//  "side":  video on the left, a tall coach panel on the right (wide screens with portrait videos)
const PANEL_RATIO = 0.3125;   // side panel width as a share of the canvas height (600 px at 1920, like the hand-made coach panel)
// boxAspect: width/height of the space the canvas is shown in; the side panel widens to fill it
// Tallest video shape shown in the phone layout (height / width): 3:5. Taller video is cropped top/bottom,
// keeping the lifter (head to feet) in view.
const MAX_TALL = 5 / 3;
// Vertical crop for the phone layout, in analysis pixels: fixed for the whole video (no panning),
// placed so the feet are always in, then centred on the body when there's room.
function cropTop(result, win, padB = 0) {
  const Hf = result.meta.height;
  if (win >= Hf - 1) return 0;
  result.__crop ??= {};
  const key = `${Math.round(win)}|${Math.round(padB)}`;
  if (result.__crop[key] != null) return result.__crop[key];
  const s0 = result.meta.setStart, s1 = result.meta.setEnd;
  const tops = [], bots = [];
  result.points.forEach((p, i) => {
    const t = result.series[i]?.t ?? 0;
    if (t < s0 - 1 || t > s1 + 1) return;
    const up = ["shoulder", "elbow", "wrist", "left_shoulder", "right_shoulder"].map((n) => p[n]?.[1]).filter(Number.isFinite);
    const dn = ["foot", "heel", "ankle", "left_foot", "right_foot", "left_ankle", "right_ankle"].map((n) => p[n]?.[1]).filter(Number.isFinite);
    const torso = p.hip && p.shoulder ? Math.abs(p.hip[1] - p.shoulder[1]) : 0;
    if (up.length) tops.push(Math.min(...up) - 0.55 * torso);   // leave room for the head
    if (dn.length) bots.push(Math.max(...dn));
  });
  const q = (arr, f) => { const v = arr.slice().sort((x, y) => x - y); return v.length ? v[Math.min(v.length - 1, Math.floor(f * v.length))] : NaN; };
  const top = q(tops, 0.05), bot = q(bots, 0.95) + 0.03 * Hf + padB;   // feet stay clear of the controls bar
  let y0 = Number.isFinite(top) && Number.isFinite(bot)
    ? (bot - top <= win ? (top + bot) / 2 - win / 2 : bot - win)     // body fits: centre it; else keep the feet
    : (Hf - win) / 2;
  y0 = Math.max(0, Math.min(Hf - win, y0));
  return (result.__crop[key] = y0);
}

export const PANEL_BELOW = 660 / 1080;   // stats panel height under the video, as a share of the width
export { MAX_TALL };
export function canvasSize(videoW, videoH, layout = "below", boxAspect = 0, tall = MAX_TALL) {
  if (layout === "side") {
    const vh = Math.max(1280, Math.min(1920, Math.round(videoH / 2) * 2));
    const vw = Math.round((videoW * vh) / videoH / 2) * 2;
    const want = boxAspect ? Math.round(vh * boxAspect) - vw : vh * PANEL_RATIO;
    const pw = Math.round(Math.max(vh * PANEL_RATIO, Math.min(vh * 1.0, want)) / 2) * 2;
    return { w: vw + pw, h: vh, vw, vh, layout };
  }
  const scale = Math.min(1080 / Math.min(videoW, videoH), Math.max(1, 720 / videoW));
  const w = Math.round((videoW * scale) / 2) * 2;
  const vh = Math.round(Math.min(videoH * scale, w * tall) / 2) * 2;   // tall phone video is cropped (3:5 by default)
  return { w, h: vh + Math.round((660 * w) / 1080 / 2) * 2, vw: w, vh, layout };
}
// which layout fits a player box best
export function pickLayout(videoW, videoH, boxW, boxH) {
  const portraitish = videoW / videoH < 1.2;
  if (!portraitish) return "below";
  const side = canvasSize(videoW, videoH, "side", boxW / boxH), below = canvasSize(videoW, videoH, "below");
  const fit = (c) => Math.min(boxW / c.w, boxH / c.h) * Math.min(boxW / c.w, boxH / c.h) * c.w * c.h / (boxW * boxH);   // share of the box filled
  return fit(side) > fit(below) * 1.05 ? "side" : "below";
}

function idxAt(series, t) {
  let lo = 0, hi = series.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (series[m].t < t) lo = m + 1; else hi = m; }
  return lo > 0 && Math.abs(series[lo - 1].t - t) < Math.abs(series[lo].t - t) ? lo - 1 : lo;
}

function tabsFor(type, startsBottom) {
  if (startsBottom) return [["concentric", "Press", C.green], ["open", "Lockout", "#8a8a90"], ["eccentric", "Lower", C.blue], ["closed", "Rack", C.yellow]];
  if (type === "jump") return [["dip", "Dip", C.blue], ["drive", "Drive", C.green], ["air", "Air", C.yellow], ["land", "Land", C.purple]];
  return type === "push"
    ? [["eccentric", "Lower", C.blue], ["closed", "Bottom", C.yellow], ["concentric", "Drive", C.green], ["open", "Lockout", "#8a8a90"]]
    : [["concentric", "Pull", C.green], ["closed", "Squeeze", C.yellow], ["eccentric", "Lower", C.blue], ["open", "Stretch", "#8a8a90"]];
}

function glass(ctx, src, x, y, w, h, r, alpha = 0.78) {
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.clip();
  if (supportsFilter && src) {
    ctx.filter = `blur(${Math.round(h * 0.05 + 8)}px)`;
    if (ctx.__crop && src.videoWidth) ctx.drawImage(src, 0, ctx.__crop[0], src.videoWidth, ctx.__crop[1], 0, 0, ctx.__vw, ctx.__vh);
    else ctx.drawImage(src, 0, 0, ctx.__vw || ctx.canvas.width, ctx.__vh || ctx.canvas.height);
    ctx.filter = "none";
  }
  ctx.fillStyle = `rgba(18,18,20,${supportsFilter ? alpha : Math.min(0.9, alpha + 0.1)})`;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.strokeStyle = "rgba(255,255,255,.16)"; ctx.lineWidth = Math.max(1, r * 0.04); ctx.stroke(); ctx.restore();
}

const font = (w, px) => `${w} ${px}px ${FONT}`;
const tfont = (px) => `${px}px ${TITLE}`;
const cfont = (w, px) => `${w} ${px}px ${COND}`;
function text(ctx, s, x, y, f, color, align = "left", base = "alphabetic") {
  ctx.font = f; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = base; ctx.fillText(s, x, y);
}
function ring(ctx, cx, cy, r, th, frac, color) {
  ctx.lineCap = "round"; ctx.lineWidth = th;
  ctx.strokeStyle = "rgba(255,255,255,.15)"; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  if (frac > 0.003) { ctx.strokeStyle = color; ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, frac)); ctx.stroke(); }
}

/** draw one frame. video: HTMLVideoElement (already at time t), result: analysis output */
// Video only (overlay switched off), same size and crop as drawFrame
export function drawBare(ctx, video, result) {
  const side = ctx.canvas.dataset.layout === "side";
  const CW = ctx.canvas.width, CH = ctx.canvas.height, ar = result.meta.height / result.meta.width;
  const W = side ? Math.round(CH / ar) : CW, H = side ? CH : Math.round(Math.min(CW * ar, +ctx.canvas.dataset.vh || CW * MAX_TALL));
  const k = W / result.meta.width, cy = side ? 0 : cropTop(result, H / k, (+ctx.canvas.dataset.padb || 0) / k);
  ctx.fillStyle = "#0d0d10"; ctx.fillRect(0, 0, CW, CH);
  ctx.drawImage(video, 0, (cy / result.meta.height) * video.videoHeight, video.videoWidth, (H / k / result.meta.height) * video.videoHeight, 0, 0, W, H);
}

export function drawFrame(ctx, video, result, t, info) {
  const side = ctx.canvas.dataset.layout === "side";
  const CW = ctx.canvas.width, CH = ctx.canvas.height, ar = result.meta.height / result.meta.width;
  const W = side ? Math.round(CH / ar) : CW;          // video area
  const H = side ? CH : Math.round(Math.min(CW * ar, +ctx.canvas.dataset.vh || CW * MAX_TALL));
  const k = W / result.meta.width;                    // analysis px -> canvas px
  const cy = side ? 0 : cropTop(result, H / k, (+ctx.canvas.dataset.padb || 0) / k);   // analysis px cropped off the top
  ctx.__vw = W; ctx.__vh = H;
  ctx.__crop = cy || H < CW * ar - 1 ? [(cy / result.meta.height) * video.videoHeight, (H / k / result.meta.height) * video.videoHeight] : null;
  ctx.fillStyle = "#0d0d10"; ctx.fillRect(0, 0, CW, CH);
  if (ctx.__crop) ctx.drawImage(video, 0, ctx.__crop[0], video.videoWidth, ctx.__crop[1], 0, 0, W, H);
  else ctx.drawImage(video, 0, 0, W, H);
  const u = Math.min(W / 1080, H / 1920) * (W > H ? 1.25 : 1);   // layout unit on the video
  const ex = EXERCISES[result.meta.exercise];
  const s = result.series, i = idxAt(s, t), cur = s[i];
  const pts = result.points[i];
  const inSet = t >= result.meta.setStart - 0.05 && t <= result.meta.setEnd + 0.05;
  const reps = result.reps;
  const curRep = reps.filter((r) => t >= r.tStart - 0.02).length;
  const jump = result.meta.mode === "jump";

  // ---- skeleton + coach marks ----
  // Whole body in white; the 2 bones of the measured angle and the torso are coloured by how the current phase is
  // going (lime good, orange/pink fix this); numbered callouts point at the joints listed in the panel's "Live" rows;
  // a dashed reference line and a dotted bar path show drift.
  const P = (n) => (pts[n] ? [pts[n][0] * k, (pts[n][1] - cy) * k] : null);
  let [ja, jb, jc] = ex.joints;
  if (jump) [ja, jb, jc] = ["left_hip", "left_knee", "left_ankle"];
  const B = P(jb);
  const lw = Math.max(2, 7 * u);
  const mk = coachMarks(result, ex, jump, cur, curRep ? reps[curRep - 1] : reps[0], t, inSet);
  // dashed reference line
  if (mk.ref && !jump) {
    ctx.save(); ctx.setLineDash([12 * u, 14 * u]); ctx.strokeStyle = "rgba(235,235,235,.9)"; ctx.lineWidth = Math.max(1.5, 2.5 * u);
    ctx.beginPath();
    if (mk.ref.kind === "vertical") { const x = mk.ref.x != null ? mk.ref.x * k : P(mk.ref.at)?.[0]; if (x != null) { ctx.moveTo(x, 0); ctx.lineTo(x, H); } }
    else { const h0 = P("hip"); if (h0) { const L = 40 * 16 * u; ctx.moveTo(h0[0] - mk.ref.dx * L * 0.15, h0[1] - mk.ref.dy * L * 0.15); ctx.lineTo(h0[0] + mk.ref.dx * L, h0[1] + mk.ref.dy * L); } }
    ctx.stroke(); ctx.restore();
  }
  // dotted bar path (last ~1.3 s)
  const j0 = Math.max(0, i - Math.round(result.meta.fps * 1.3));
  ctx.fillStyle = "rgba(235,235,235,.92)";
  for (let j = j0; j <= i; j += 2) {
    const p = result.points[j][ex.track]; if (!p) continue;
    ctx.beginPath(); ctx.arc(p[0] * k, (p[1] - cy) * k, Math.max(2, 5 * u), 0, 7); ctx.fill();
  }
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const key = new Set([[ja, jb], [jb, jc]].map((b) => b.slice().sort().join("|")));
  let bones = [["shoulder", "elbow"], ["elbow", "wrist"], ["shoulder", "hip"], ["hip", "knee"], ["knee", "ankle"],
               ["ankle", "heel"], ["heel", "foot"], ["ankle", "foot"]];
  if (jump) {
    bones = [["left_shoulder", "right_shoulder"], ["left_hip", "right_hip"], ["left_shoulder", "left_hip"], ["right_shoulder", "right_hip"]];
    for (const s of ["left", "right"]) bones.push([`${s}_hip`, `${s}_knee`], [`${s}_knee`, `${s}_ankle`], [`${s}_ankle`, `${s}_heel`], [`${s}_heel`, `${s}_foot`], [`${s}_ankle`, `${s}_foot`]);
  }
  const caving = jump && result.meta.view === "frontal" && (cur.phase === "land" || cur.phase === "dip" || cur.phase === "drive") && cur.kneeRatio < 0.9;
  // white bones first, coloured ones on top
  const order = bones.slice().sort((a, b) => (key.has(a.slice().sort().join("|")) || a.join() === "shoulder,hip") - (key.has(b.slice().sort().join("|")) || b.join() === "shoulder,hip"));
  for (const [p, q] of order) {
    const a = P(p), b = P(q); if (!a || !b) continue;
    const isKey = key.has([p, q].sort().join("|")), isTorso = p === "shoulder" && q === "hip";
    const col = caving && /knee/.test(p + q) ? C.orange : isKey && !jump ? mk.armCol : isTorso && mk.torsoCol ? mk.torsoCol : "rgba(235,235,235,.95)";
    ctx.lineWidth = isKey || (isTorso && mk.torsoCol) ? Math.max(3, 9 * u) : Math.max(2, 5 * u);
    ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
  }
  for (const n of new Set(bones.flat())) {
    const p = P(n); if (!p) continue;
    const r = /heel|foot/.test(n) ? 0.65 : 1;
    ctx.fillStyle = "rgba(20,20,20,.95)"; ctx.beginPath(); ctx.arc(p[0], p[1], 12 * u * r, 0, 7); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(p[0], p[1], 8 * u * r, 0, 7); ctx.fill();
  }
  // ring around the tracked point (the bar / hands)
  const tpt = P(ex.track);
  if (tpt && !jump) { ctx.strokeStyle = K.cyan; ctx.lineWidth = Math.max(2, 4 * u); ctx.beginPath(); ctx.arc(tpt[0], tpt[1], 26 * u, 0, 7); ctx.stroke(); }
  // numbered callouts, placed behind the lifter
  if (!jump && mk.callouts) {
    const away = -mk.face, sh = P("shoulder"), hp = P("hip");
    const spots = [[1, B, mk.armCol, 120], [2, mk.upper ? sh : null, C.purple, 130], [3, sh && hp ? [(sh[0] + hp[0]) / 2, (sh[1] + hp[1]) / 2] : null, mk.torsoCol || K.lime, 130]];
    const placed = [];
    for (const [n, p, col, dx] of spots) {
      if (!p) continue;
      const q = [Math.max(30 * u, Math.min(W - 30 * u, p[0] + dx * u * away)), Math.max(30 * u, Math.min(H - 30 * u, p[1]))];
      for (let tries = 0; tries < 4 && placed.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < 62 * u); tries++) q[1] += 64 * u;
      placed.push(q);
      ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.5, 3 * u); ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke();
      ctx.fillStyle = "#141414"; ctx.beginPath(); ctx.arc(q[0], q[1], 24 * u, 0, 7); ctx.fill();
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(q[0], q[1], 21 * u, 0, 7); ctx.fill();
      text(ctx, String(n), q[0], q[1] + 1 * u, font(700, 24 * u), "#0f0f14", "center", "middle");
    }
  }

  // ---- speed chip by the tracked point ----
  const tp = P(ex.track);
  if (inSet && tp && cur.speed > 0.06 && !side) {
    const down = cur.vy > 0, col = down ? C.blue : C.green;
    const label = cur.speed.toFixed(2);
    ctx.font = font(600, 44 * u); const tw = ctx.measureText(label).width; ctx.font = font(500, 30 * u); const uw = ctx.measureText("m/s").width;
    const w = 70 * u + tw + 12 * u + uw + 26 * u, h = 76 * u;
    const x = Math.min(W - w - 20 * u, Math.max(20 * u, tp[0] + 50 * u)), y = Math.min(H - h - 20 * u, Math.max(200 * u, tp[1] - 130 * u));
    glass(ctx, video, x, y, w, h, h / 2, 0.7);
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x + 38 * u, y + h / 2, 26 * u, 0, 7); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.beginPath(); const cx = x + 38 * u, cy = y + h / 2, a = 12 * u;
    if (down) { ctx.moveTo(cx - a, cy - 1 * u); ctx.lineTo(cx + a, cy - 1 * u); ctx.lineTo(cx, cy + a + 2 * u); } else { ctx.moveTo(cx - a, cy + 1 * u); ctx.lineTo(cx + a, cy + 1 * u); ctx.lineTo(cx, cy - a - 2 * u); }
    ctx.fill(); ctx.fillRect(cx - 4 * u, down ? cy - 14 * u : cy, 8 * u, 14 * u);
    text(ctx, label, x + 76 * u, y + h / 2, font(600, 44 * u), "#fff", "left", "middle");
    text(ctx, "m/s", x + 82 * u + tw, y + h / 2 + 4 * u, font(500, 30 * u), C.grey, "left", "middle");
  }

  const st = { t, i, cur, s, reps, curRep, rep: curRep ? reps[curRep - 1] : null, inSet, jump, ex, info, result };
  if (side) {
    st.video = video; st.mk = mk;
    drawCoachPanel(ctx, W, CW - W, CH, st);
    return;
  }

  // ---- header ----
  const hx = 30 * u, hy = 30 * u, hw = Math.min(W - 60 * u, 1020 * u), hh = 124 * u;
  glass(ctx, video, hx, hy, hw, hh, hh / 2);
  ring(ctx, hx + 66 * u, hy + hh / 2, 30 * u, 9 * u, reps.length ? curRep / reps.length : 0, C.green);
  text(ctx, info.title || ex.name, hx + 124 * u, hy + 56 * u, font(600, 44 * u), "#fff");
  const el = Math.max(0, t - result.meta.setStart);
  const sub = [info.loadText, `${Math.floor(el / 60)}:${String(Math.floor(el % 60)).padStart(2, "0")}`].filter(Boolean).join("  ·  ");
  text(ctx, sub, hx + 124 * u, hy + 98 * u, font(400, 30 * u), C.grey);
  ctx.font = font(500, 40 * u); const dw = ctx.measureText(`/${reps.length}`).width;
  text(ctx, `/${reps.length}`, hx + hw - 36 * u, hy + hh / 2 + 16 * u, font(500, 40 * u), C.grey, "right");
  text(ctx, String(curRep), hx + hw - 40 * u - dw, hy + hh / 2 + 22 * u, font(700, 68 * u), C.green, "right");
  const lab = `${Math.round(cur.angle)}°`; ctx.font = font(600, 50 * u); const bw = ctx.measureText(lab).width + 56 * u;
  glass(ctx, video, 56 * u, hy + hh + 40 * u, bw, 86 * u, 43 * u, 0.7);
  text(ctx, lab, 56 * u + bw / 2, hy + hh + 83 * u, font(600, 50 * u), "#fff", "center", "middle");
  st.mk = mk;
  drawBottomPanel(ctx, H + (+ctx.canvas.dataset.gap || 0), CW, st);
}

// ---------- full-width stats strip under the video ----------
function drawBottomPanel(ctx, top, CW, st) {
  const { cur, s, i, rep, inSet, jump, ex, result, t } = st;
  const u = CW / 1080;                                  // panel spans the full canvas width
  const px = 24 * u, pw = CW - 48 * u, py = top + 30 * u, ph = 600 * u;
  glass(ctx, null, px, py, pw, ph, 56 * u, 0.6);
  const tabs = tabsFor(result.meta.type, EXERCISES[result.meta.exercise]?.startsBottom);
  const tx0 = px + 32 * u, tw = (pw - 64 * u) / 4;
  ctx.fillStyle = "rgba(255,255,255,.08)"; ctx.beginPath(); ctx.roundRect(tx0, py + 30 * u, pw - 64 * u, 82 * u, 28 * u); ctx.fill();
  const ph_ = inSet ? cur.phase : "open";
  tabs.forEach(([key, name, col], j) => {
    const bx = tx0 + j * tw, on = key === ph_;
    if (on) {
      ctx.fillStyle = "rgba(255,255,255,.2)"; ctx.beginPath(); ctx.roundRect(bx + 6 * u, py + 36 * u, tw - 12 * u, 70 * u, 24 * u); ctx.fill();
      ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(bx + tw / 2 - 26 * u, py + 95 * u, 52 * u, 6 * u, 3 * u); ctx.fill();
    }
    text(ctx, name, bx + tw / 2, py + 71 * u, font(500, 32 * u), on ? "#fff" : C.grey, "center", "middle");
  });
  const rcx = px + pw * 0.17, rcy = py + 290 * u;
  ring(ctx, rcx, rcy, 112 * u, 22 * u, cur.angle / 180, C.green);
  text(ctx, `${Math.round(cur.angle)}°`, rcx, rcy - 6 * u, font(600, 66 * u), "#fff", "center", "middle");
  text(ctx, `${ex.angleName} angle`, rcx, rcy + 48 * u, font(400, 26 * u), C.grey, "center", "middle");
  const stats = liveStats(st);
  stats.forEach(([l, v, un, col], j) => {
    const sx = px + pw * (j % 2 ? 0.68 : 0.36), sy = py + 160 * u + Math.floor(j / 2) * 150 * u;
    text(ctx, l, sx, sy + 26 * u, font(400, 30 * u), C.grey);
    text(ctx, String(v), sx, sy + 104 * u, font(600, 72 * u), "#fff");
    ctx.font = font(600, 72 * u); const vw = ctx.measureText(String(v)).width;
    text(ctx, un, sx + vw + 8 * u, sy + 104 * u, font(500, 32 * u), col);
  });
  const g = graphSetup(st);
  const gx0 = px + 32 * u, gx1 = px + pw - 100 * u, gy0 = py + 470 * u, gy1 = py + ph - 32 * u;
  for (const v of g.ticks) {
    const yy = gy1 - ((gy1 - gy0) * (v - g.y0)) / (g.y1 - g.y0);
    ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.lineWidth = Math.max(1, 2 * u); ctx.beginPath(); ctx.moveTo(gx0, yy); ctx.lineTo(gx1, yy); ctx.stroke();
    text(ctx, g.fmt(v), px + pw - 36 * u, yy, font(400, 22 * u), C.grey, "right", "middle");
  }
  const X = (tt) => gx0 + ((gx1 - gx0) * (tt - g.t0)) / (g.t1 - g.t0 || 1), Y = (a) => gy1 - ((gy1 - gy0) * (Math.max(g.y0, Math.min(g.y1, a ?? 0)) - g.y0)) / (g.y1 - g.y0);
  ctx.beginPath(); ctx.moveTo(X(s[0].t), gy1);
  for (let j = 0; j <= i; j++) ctx.lineTo(X(s[j].t), Y(s[j][g.key]));
  ctx.lineTo(X(s[i].t), gy1); ctx.closePath(); ctx.fillStyle = "rgba(52,211,89,.18)"; ctx.fill();
  ctx.beginPath(); for (let j = 0; j <= i; j++) j ? ctx.lineTo(X(s[j].t), Y(s[j][g.key])) : ctx.moveTo(X(s[j].t), Y(s[j][g.key]));
  ctx.strokeStyle = C.green; ctx.lineWidth = Math.max(2, 5 * u); ctx.stroke();
  ctx.fillStyle = "#fff"; ctx.strokeStyle = C.green; ctx.lineWidth = Math.max(2, 5 * u);
  ctx.beginPath(); ctx.arc(X(s[i].t), Y(s[i][g.key]), 11 * u, 0, 7); ctx.fill(); ctx.stroke();
}

function liveStats({ cur, rep, inSet, jump, ex, result, t }) {
  const repTime = rep && inSet ? Math.max(0, t - rep.tStart) : 0;
  if (jump) return [
    ["Speed", inSet ? cur.speed.toFixed(2) : "0.00", "m/s", C.blue], ["Hip height", Math.round(cur.hipCm), "cm", C.purple],
    result.meta.view === "frontal" ? ["Knee width", Math.round((cur.kneeRatio || 0) * 100), "%", cur.kneeRatio < 0.9 ? C.orange : C.green]
      : ["Air time", rep ? rep.airTime.toFixed(2) : "0.00", "s", C.yellow],
    ["Jump time", repTime.toFixed(1), "s", C.yellow],
  ];
  const extra = ex.extras.includes("armTorso") ? ["Arm–torso", Math.round(cur.armTorso), "°", C.purple]
    : ex.extras.includes("bodyLine") ? ["Body line", Math.round(cur.bodyLine), "°", C.purple]
    : result.meta.view === "front" ? ["Depth", rep ? Math.round(rep.closedAngle) : 0, "°", C.purple]
    : ["Range", rep ? Math.round(rep.rom) : 0, "°", C.purple];
  return [
    ["Speed", inSet ? cur.speed.toFixed(2) : "0.00", "m/s", C.blue], extra,
    result.meta.kneeTrack ? ["Knee width", Math.round((cur.kneeRatio || 0) * 100), "%", (cur.kneeRatio || 0) < 0.9 ? C.orange : C.green]
      : result.meta.view === "front" ? ["Range", rep ? Math.round(rep.rom) : 0, "°", C.orange]
      : ["Lean", Math.round(cur.lean), "°", C.orange],
    ["Rep time", repTime.toFixed(1), "s", C.yellow],
  ];
}

function graphSetup({ s, jump, result }) {
  const t0 = s[0].t, t1 = s[s.length - 1].t;
  if (jump) {
    const y0 = Math.floor(Math.min(-10, ...s.map((p) => p.hipCm ?? 0)) / 10) * 10, y1 = Math.ceil(Math.max(20, ...s.map((p) => p.hipCm ?? 0)) / 10) * 10;
    return { key: "hipCm", y0, y1, ticks: [y1, 0, y0], fmt: (v) => `${v}cm`, t0, t1 };
  }
  const inset = s.filter((p) => p.t >= result.meta.setStart && p.t <= result.meta.setEnd).map((p) => p.angle);
  const y0 = Math.max(0, Math.floor((Math.min(...(inset.length ? inset : [0])) - 15) / 10) * 10);
  return { key: "angle", y0, y1: 180, ticks: [180, Math.round((180 + y0) / 2 / 10) * 10, y0], fmt: (v) => `${v}°`, t0, t1 };
}

// ---------- tall coach panel to the right of the video ----------
const K = { cyan: "#28c8e6", lime: "#b6f03c", pink: "#ff468c", wait: "#5f5c6e" };
const STAT = { ok: K.lime, warn: C.orange, bad: K.pink, wait: K.wait };

// Coach marks per exercise: reference line, colours for the angle bones and the torso, facing direction.
const HINGE = new Set(["barbellrows", "rows", "deadlifts"]);
const MIDFOOT = new Set(["ohp", "squats", "sumosquats"]);
const HANGING = new Set(["dips", "pullups"]);
function facing(result) {           // +1 = lifter faces right in the image, -1 = left (toe ahead of heel)
  if (result.__face) return result.__face;
  let sum = 0;
  for (const p of result.points) {
    if (p.foot && p.heel) sum += p.foot[0] - p.heel[0];
    else if (p.wrist && p.hip) sum += (p.wrist[0] - p.hip[0]) * 0.2;
  }
  return (result.__face = sum >= 0 ? 1 : -1);
}
function coachMarks(result, ex, jump, cur, r, t, inSet) {
  const key = result.meta.exercise, face = facing(result);
  const upper = ex.joints.includes("elbow") || ex.joints.includes("wrist");
  const chk = (k) => r?.checks?.find((c) => c.key === k);
  // angle bones: status of the check that belongs to the current phase
  let armCol = K.lime;
  if (inSet && r) {
    const ph = cur.phase;
    const c = ph === "eccentric" ? chk("ecc") : ph === "closed" ? chk("closed") : ph === "open" ? chk("open") : null;
    if (c) armCol = STAT[c.status] || K.lime;
  }
  // torso: drift from where it started (hinges) or leaning back (presses from the shoulders)
  let torsoCol = null, ref = null;
  const leanAt = (tt) => { const s = result.series; let lo = 0, hi = s.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (s[m].t < tt) lo = m + 1; else hi = m; } return s[lo]; };
  if (HINGE.has(key) && r) {
    const s0 = leanAt(r.tStart), p0 = result.points[result.series.indexOf(s0)] || {};
    if (p0.shoulder && p0.hip) {
      const dx = p0.shoulder[0] - p0.hip[0], dy = p0.shoulder[1] - p0.hip[1], n = Math.hypot(dx, dy) || 1;
      ref = { kind: "torso", dx: dx / n, dy: dy / n };
    }
    const drift = Math.abs((cur.lean ?? 0) - (s0.lean ?? 0));
    if (inSet) torsoCol = drift > 15 ? K.pink : drift > 8 ? C.orange : K.lime;
  } else if (MIDFOOT.has(key)) {
    ref = { kind: "vertical", at: "ankle" };
    if (ex.startsBottom && inSet) torsoCol = cur.lean > 18 ? K.pink : cur.lean > 12 ? C.orange : K.lime;
  } else if (HANGING.has(key) && r) {
    const s0 = leanAt(r.tStart), p0 = result.points[result.series.indexOf(s0)] || {};
    if (p0.shoulder) ref = { kind: "vertical", at: "shoulder", x: p0.shoulder[0] };
  }
  const front = result.meta.view === "front" || result.meta.view === "frontal";   // marks are for side views
  return { face, upper, armCol, torsoCol: front ? null : torsoCol, ref: front ? null : ref, hinge: HINGE.has(key), bar: ex.track === "wrist", callouts: !front };
}

function repNumbers(r, ex, jump, t) {
  if (!r) return [];
  const after = (tt) => t >= tt - 0.01;
  if (jump) return [
    ["Dip knee", `${Math.round(r.dipKnee)}°`, after(r.tTakeoff)], ["Takeoff", `${r.takeoffSpeed.toFixed(2)} m/s`, after(r.tTakeoff)],
    ["Air time", `${r.airTime.toFixed(2)} s`, after(r.tLand)], ["Hip rise", `${Math.round(r.jumpCm)} cm`, after(r.tLand)],
    ["Landing knee", `${Math.round(r.landKnee)}°`, after(r.tEnd)], ["Stick", `${r.stabilize.toFixed(1)} s`, after(r.tEnd)],
  ];
  const push = ex.type === "push", sp = `${r.speedLoss > 0 ? "−" : "+"}${Math.abs(Math.round(r.speedLoss))}%`;
  if (ex.startsBottom) return [
    ["Press time", `${r.con.toFixed(1)} s`, after(r.tTop ?? r.tEnd)], ["Lockout angle", `${Math.round(r.openAngle)}°`, after(r.tTop ?? r.tEnd)],
    ["Lockout hold", `${r.hold.toFixed(1)} s`, after(r.tEnd)], ["Lowering time", `${r.ecc.toFixed(1)} s`, after(r.tEnd)],
    ["Range", `${Math.round(r.rom)}°`, after(r.tEnd)], ["Press speed vs best", sp, after(r.tEnd)]];
  if (push) return [
    ["Lowering time", `${r.ecc.toFixed(1)} s`, after(r.tBottom)], [ex.closedLabel, `${Math.round(r.closedAngle)}°`, after(r.tBottom)],
    ["Bottom pause", `${r.hold.toFixed(1)} s`, after(r.tEnd)], ["Lifting time", `${r.con.toFixed(1)} s`, after(r.tEnd)],
    ["Range", `${Math.round(r.rom)}°`, after(r.tEnd)], ["Speed vs best", sp, after(r.tEnd)]];
  return [
    ["Pull time", `${r.con.toFixed(1)} s`, after(r.tBottom)], [`${ex.angleName} at top`, `${Math.round(r.closedAngle)}°`, after(r.tBottom)],
    ["Squeeze hold", `${r.hold.toFixed(1)} s`, after(r.tEnd)], ["Lowering time", `${r.ecc.toFixed(1)} s`, after(r.tEnd)],
    ["Range", `${Math.round(r.rom)}°`, after(r.tEnd)], ["Pull speed vs best", sp, after(r.tEnd)]];
}
function checkKnown(c, r, ex, jump, t) {
  if (!r) return false;
  if (jump) return t >= (["power", "dip"].includes(c.key) ? r.tTakeoff : r.tEnd) - 0.01;
  if (ex.startsBottom) return t >= (c.key === "closed" ? r.tStart : r.tEnd) - 0.01;   // press first, then lower
  if (ex.type === "push" && ["ecc", "closed"].includes(c.key)) return t >= r.tBottom - 0.01;
  return t >= r.tEnd - 0.01;
}
function cueFor(st) {
  const { cur, rep: r, inSet, jump, ex, result } = st;
  if (!inSet || !r) return ["Get set", "rgba(255,255,255,.18)", "#fff"];
  const ph = cur.phase, target = result.meta.eccTarget;
  const chk = (k) => r.checks?.find((c) => c.key === k)?.status;
  if (jump) {
    if (ph === "dip") return ["Hips back, arms back: load it", K.cyan];
    if (ph === "drive") return ["Explode up!", K.lime];
    if (ph === "air") return ["Pull your knees up", K.lime];
    if (ph === "land") {
      if (result.meta.view === "frontal" && cur.kneeRatio < 0.9) return ["Knees out over your toes!", K.pink];
      if (r.landKnee > 150) return ["Land soft: bend your knees", C.orange];
      return ["Stick the landing", K.lime];
    }
    return ["Step down, reset, go again", K.cyan];
  }
  const push = ex.type === "push";
  const lowering = ph === "eccentric", lifting = ph === "concentric";
  if (lowering) return chk("ecc") === "ok" ? ["Controlled lowering", K.lime] : [`Slow it down: ${target} s+ on the way down`, K.pink];
  if (ph === "closed") {
    if (ex.startsBottom) return ["Reset at the shoulders, brace", K.cyan];
    if (push) return r.hitch >= 10 ? ["Hold still at the bottom, no bounce", C.orange] : ["Own the stretch", K.lime];
    return r.hold < 0.3 ? ["Squeeze and hold for a beat", C.orange] : ["Squeeze!", K.lime];
  }
  if (lifting) {
    if (result.meta.kneeTrack && (cur.kneeRatio ?? 1) < 0.9) return ["Knees out over your toes", C.orange];
    if (ex.startsBottom && (cur.lean ?? 0) > 12) return ["Ribs down: don't lean back", C.orange];
    return [push ? "Drive up hard" : "Pull hard", K.lime];
  }
  if (ex.startsBottom) return chk("open") === "ok" ? ["Stacked: bar over mid-foot", K.lime] : ["Lock it out: biceps by your ears", C.orange];
  return [push ? "Full lockout, then lower slowly" : "Full stretch, then pull", K.cyan];
}

function drawCoachPanel(ctx, x0, PW, CH, st) {
  const { t, i, cur, s, reps, curRep, rep, inSet, jump, ex, info, result } = st;
  const u = Math.min(PW / 600, CH / 1920);
  const X = x0 + 34 * u, XR = x0 + PW - 34 * u;
  // backdrop: the edge of the video next to the panel, blurred and tinted
  ctx.save(); ctx.beginPath(); ctx.rect(x0, 0, PW, CH); ctx.clip();
  const vid = st.video;
  if (supportsFilter && vid && vid.videoWidth) {
    ctx.filter = "blur(30px)";
    const sw = Math.min(vid.videoWidth, vid.videoWidth * (PW / x0));
    ctx.drawImage(vid, vid.videoWidth - sw, 0, sw, vid.videoHeight, x0 - 40 * u, -40 * u, PW + 80 * u, CH + 80 * u);
    ctx.filter = "none";
    ctx.fillStyle = "rgba(38,34,52,.78)";
  } else ctx.fillStyle = "#1f1c2a";
  ctx.fillRect(x0, 0, PW, CH); ctx.restore();
  ctx.save(); ctx.translate(0, 26 * u);    // same vertical rhythm as the hand-made panel
  const started = curRep > 0;
  const ri = Math.max(0, curRep - 1), r = reps[ri];
  const word = jump ? "jump" : "rep";
  // title + score
  ctx.save(); ctx.font = tfont(54 * u);
  const title = (info.title || ex.name).toUpperCase();
  let fs = 54; while (fs > 28 && ctx.measureText(title).width > PW - 190 * u) { fs -= 2; ctx.font = tfont(fs * u); }
  ctx.restore();
  text(ctx, title, X, 80 * u, tfont(fs * u), "#fff");
  const done = r && t >= r.tEnd - 0.01;
  text(ctx, "/100", XR, 76 * u, font(500, 20 * u), K.cyan, "right");
  ctx.font = font(800, 58 * u);
  text(ctx, done ? String(r.score) : "–", XR - 50 * u, 82 * u, tfont(62 * u), "#fff", "right");
  const viewTxt = result.meta.view === "front" || result.meta.view === "frontal" ? "front view" : "side view";
  text(ctx, `${viewTxt}  ·  ${word} ${started ? curRep : 0} of ${reps.length}  ·  ${info.loadText || ""}`, X, 118 * u, font(400, 21 * u), C.grey);
  // phase tabs
  let y = 146 * u;
  const tabs = tabsFor(result.meta.type, EXERCISES[result.meta.exercise]?.startsBottom), tw = (XR - X - 18 * u) / 4;
  tabs.forEach(([key, name], j) => {
    const bx = X + j * (tw + 6 * u), on = inSet && key === cur.phase;
    ctx.fillStyle = on ? K.cyan : "rgba(255,255,255,.08)"; ctx.fillRect(bx, y, tw, 46 * u);
    text(ctx, name.toLowerCase(), bx + tw / 2, y + 24 * u, cfont(500, 25 * u), on ? "#0a141c" : "#fff", "center", "middle");
  });
  // rep score cards
  y = 214 * u; const cw = (XR - X - 16 * u) / 3;
  [ri - 1, ri, ri + 1].forEach((idx, j) => {
    const bx = X + j * (cw + 8 * u), live = idx === ri && started;
    ctx.fillStyle = "rgba(255,255,255,.06)"; ctx.fillRect(bx, y, cw, 88 * u);
    if (live) { ctx.strokeStyle = K.cyan; ctx.lineWidth = 3 * u; ctx.strokeRect(bx, y, cw, 88 * u); }
    const rr = reps[idx]; if (!rr) return;
    text(ctx, `${word} ${idx + 1}`, bx + 12 * u, y + 26 * u, font(400, 19 * u), C.grey);
    text(ctx, t >= rr.tEnd - 0.01 ? String(rr.score) : "–", bx + cw - 12 * u, y + 58 * u, font(800, 36 * u), "#fff", "right");
    const n = rr.checks.length, segw = (cw - 24 * u) / n;
    rr.checks.forEach((c, ci) => { ctx.fillStyle = checkKnown(c, rr, ex, jump, t) ? STAT[c.status] : STAT.wait; ctx.fillRect(bx + 12 * u + ci * segw, y + 72 * u, segw - 4 * u, 6 * u); });
  });
  // graph: main angle (or hip height) over the set, with rep markers and a speed strip
  y = 342 * u;
  const g = graphSetup(st);
  text(ctx, jump ? "Hip height" : `${ex.angleName} angle`, X, y, cfont(700, 30 * u), "#fff");
  text(ctx, `${Math.max(0, t - result.meta.setStart).toFixed(1)} of ${Math.round(result.meta.setEnd - result.meta.setStart)} s`, XR, y, font(400, 19 * u), C.grey, "right");
  const gx0 = X + 46 * u, gx1 = XR, gy0 = y + 26 * u, gy1 = y + 186 * u, vy0 = gy1 + 12 * u, vy1 = gy1 + 70 * u;
  const T0 = Math.max(g.t0, result.meta.setStart - 1), T1 = Math.min(g.t1, result.meta.setEnd + 1);
  const GX = (tt) => gx0 + ((gx1 - gx0) * (tt - T0)) / (T1 - T0 || 1), GY = (a) => gy1 - ((gy1 - gy0) * (Math.max(g.y0, Math.min(g.y1, a ?? 0)) - g.y0)) / (g.y1 - g.y0);
  for (const v of g.ticks) { ctx.strokeStyle = "rgba(255,255,255,.1)"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(gx0, GY(v)); ctx.lineTo(gx1, GY(v)); ctx.stroke(); text(ctx, g.fmt(v), X, GY(v), font(400, 17 * u), C.grey, "left", "middle"); }
  reps.forEach((rr, j) => { const xx = GX(rr.tStart); if (xx < gx0 || xx > gx1) return; ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.beginPath(); ctx.moveTo(xx, gy0); ctx.lineTo(xx, vy1); ctx.stroke(); text(ctx, String(j + 1), xx + 4 * u, gy0 + 16 * u, font(500, 16 * u), "#fff"); });
  const inWin = s.map((p, j) => [p, j]).filter(([p]) => p.t >= T0 && p.t <= T1);
  ctx.beginPath(); inWin.forEach(([p], j) => (j ? ctx.lineTo(GX(p.t), GY(p[g.key])) : ctx.moveTo(GX(p.t), GY(p[g.key])))); ctx.strokeStyle = "rgba(160,160,170,.7)"; ctx.lineWidth = 2 * u; ctx.stroke();
  const past = inWin.filter(([, j]) => j <= i);
  if (past.length > 1) {
    ctx.beginPath(); ctx.moveTo(GX(past[0][0].t), gy1); past.forEach(([p]) => ctx.lineTo(GX(p.t), GY(p[g.key]))); ctx.lineTo(GX(past[past.length - 1][0].t), gy1); ctx.closePath();
    ctx.fillStyle = "rgba(40,200,230,.35)"; ctx.fill();
    ctx.beginPath(); past.forEach(([p], j) => (j ? ctx.lineTo(GX(p.t), GY(p[g.key])) : ctx.moveTo(GX(p.t), GY(p[g.key])))); ctx.strokeStyle = K.cyan; ctx.lineWidth = 3.5 * u; ctx.stroke();
  }
  const vmid = vy0 + (vy1 - vy0) * 0.55, vmax = Math.max(0.6, ...inWin.map(([p]) => p.speed || 0));
  text(ctx, "m/s", X, vmid, font(400, 16 * u), C.grey, "left", "middle");
  past.forEach(([p], j) => {
    if (j % 2) return;
    const up = jump ? (p.vy || 0) > 0 : p.phase === "concentric", h = (Math.min(vmax, p.speed || 0) / vmax) * (up ? vmid - vy0 : vy1 - vmid);
    ctx.strokeStyle = up ? K.pink : "rgba(200,200,210,.55)"; ctx.lineWidth = 2.5 * u;
    ctx.beginPath(); ctx.moveTo(GX(p.t), vmid); ctx.lineTo(GX(p.t), up ? vmid - h : vmid + h); ctx.stroke();
  });
  if (inSet) { const cx = GX(cur.t); ctx.strokeStyle = "#fff"; ctx.lineWidth = 2 * u; ctx.beginPath(); ctx.moveTo(cx, gy0); ctx.lineTo(cx, vy1); ctx.stroke(); ctx.fillStyle = K.cyan; ctx.beginPath(); ctx.arc(cx, GY(cur[g.key]), 8 * u, 0, 7); ctx.fill(); ctx.strokeStyle = "#fff"; ctx.stroke(); }
  // big speed
  y = 650 * u;
  const v = inSet ? cur.speed || 0 : 0, rising = jump ? (cur.vy || 0) > 0 : cur.phase === "concentric";
  const sp = v.toFixed(2);
  text(ctx, sp, X, y + 120 * u, tfont(120 * u), "#fff");
  ctx.font = tfont(120 * u); const spw = ctx.measureText(sp).width;
  text(ctx, "m/s", X + spw + 12 * u, y + 120 * u, font(500, 22 * u), "#fff");
  const state = v < 0.08 ? "holding" : rising ? (jump ? "going up" : "lifting") : (jump ? "coming down" : "lowering");
  text(ctx, (st.mk || {}).bar ? "bar speed now" : "speed now", X + spw + 80 * u, y + 56 * u, font(400, 19 * u), C.grey);
  text(ctx, state, X + spw + 80 * u, y + 90 * u, cfont(700, 30 * u), K.cyan);
  // rep numbers
  y = 820 * u;
  text(ctx, `${word[0].toUpperCase() + word.slice(1)} ${started ? curRep : 1} numbers`, X, y, cfont(700, 30 * u), "#fff");
  ctx.fillStyle = "rgba(255,255,255,.18)"; ctx.fillRect(X, y + 16 * u, XR - X, 2 * u);
  const ncol = XR - X > 900 * u ? 3 : 2;
  repNumbers(started ? r : null, ex, jump, t).forEach(([lab, val, known], j) => {
    const cx = X + (j % ncol) * ((XR - X) / ncol), cy = y + 56 * u + Math.floor(j / ncol) * 72 * u;
    text(ctx, lab, cx, cy, font(400, 21 * u), C.grey);
    text(ctx, known ? val : "...", cx, cy + 40 * u, cfont(700, 40 * u), "#fff");
  });
  // live values
  y = 1110 * u;
  text(ctx, "Live", X, y, cfont(700, 30 * u), "#fff"); text(ctx, "now", XR, y, font(400, 19 * u), C.grey, "right");
  ctx.fillStyle = "rgba(255,255,255,.18)"; ctx.fillRect(X, y + 16 * u, XR - X, 2 * u);
  const mk = st.mk || {};
  const live = jump || !mk.callouts
    ? jump ? [[0, "Knee angle", `${Math.round(cur.angle)}°`, C.green], ...liveStats(st).slice(1, 3).map(([l, val, un, col]) => [0, l, `${val}${un === "°" ? "°" : " " + un}`, col]), [0, "Speed", `${v.toFixed(2)} m/s`, C.blue]]
      : [[0, `${ex.angleName} angle`, `${Math.round(cur.angle)}°`, C.green], ...liveStats(st).slice(1, 3).map(([l, val, un, col]) => [0, l, `${val}${un === "°" ? "°" : " " + un}`, col]), [0, mk.bar ? "Bar speed" : "Speed", `${v.toFixed(2)} m/s`, K.cyan]]
    : [[1, `${ex.angleName}`, `${Math.round(cur.angle)}°`, mk.armCol || K.lime],
       mk.upper ? [2, "Upper arm vs torso", `${Math.round(cur.armTorso)}°`, C.purple] : [0, "Range", `${r && started ? Math.round(r.rom) : 0}°`, C.purple],
       mk.hinge ? [3, "Torso angle (from floor)", `${Math.round(90 - (cur.lean || 0))}°`, mk.torsoCol || K.lime]
         : [3, "Torso lean", Number.isFinite(cur.lean) ? `${Math.round(cur.lean)}°` : "–", mk.torsoCol || K.lime],
       [0, mk.bar ? "Bar speed" : "Speed", `${v.toFixed(2)} m/s`, K.cyan]];
  live.forEach(([n, lab, val, col], j) => {
    const yy = y + 54 * u + j * 40 * u;
    if (n) {
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X + 14 * u, yy - 8 * u, 14 * u, 0, 7); ctx.fill();
      text(ctx, String(n), X + 14 * u, yy - 7 * u, font(700, 17 * u), "#141414", "center", "middle");
    } else { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X + 14 * u, yy - 8 * u, 7 * u, 0, 7); ctx.fill(); }
    text(ctx, lab, X + 44 * u, yy, font(400, 22 * u), "#fff");
    text(ctx, val, XR, yy, cfont(700, 29 * u), col, "right");
  });
  // checks
  y = 1330 * u;
  text(ctx, `${word[0].toUpperCase() + word.slice(1)} ${started ? curRep : 1} checks`, X, y, cfont(700, 30 * u), "#fff"); text(ctx, "scored", XR, y, font(400, 19 * u), C.grey, "right");
  ctx.fillStyle = "rgba(255,255,255,.18)"; ctx.fillRect(X, y + 16 * u, XR - X, 2 * u);
  (r?.checks || []).forEach((c, j) => {
    const yy = y + 54 * u + j * 42 * u, known = started && checkKnown(c, r, ex, jump, t);
    ctx.fillStyle = known ? STAT[c.status] : STAT.wait; ctx.fillRect(X, yy - 18 * u, 18 * u, 18 * u);
    text(ctx, c.label, X + 32 * u, yy, font(400, 22 * u), known ? "#fff" : C.grey);
    text(ctx, known ? c.value : "waiting", XR, yy, known ? cfont(700, 28 * u) : font(400, 19 * u), known ? STAT[c.status] : C.grey, "right");
  });
  // set average + cue banner
  if (result.summary.avgScore != null) {
    const lost = {};
    for (const rr of reps) for (const c of rr.checks || []) lost[c.label] = (lost[c.label] || 0) + (c.max - c.pts);
    const worst = Object.entries(lost).sort((a, b) => b[1] - a[1])[0];
    text(ctx, `Set average ${result.summary.avgScore}/100${worst && worst[1] > 0 ? `  ·  most points lost: ${worst[0].toLowerCase()}` : ""}`, X, CH - 320 * u, font(400, 20 * u), C.grey);
  }
  const [cue, bg, fg = "#0e0e14"] = cueFor(st);
  ctx.fillStyle = bg; ctx.fillRect(X, CH - 292 * u, XR - X, 72 * u);
  ctx.save(); ctx.font = cfont(700, 31 * u); let cs = 31; while (cs > 16 && ctx.measureText(cue).width > XR - X - 36 * u) { cs -= 1; ctx.font = cfont(700, cs * u); } ctx.restore();
  text(ctx, cue, X + 18 * u, CH - 255 * u, cfont(700, cs * u), fg, "left", "middle");
  // legend
  const refTxt = !mk.ref ? "" : mk.ref.kind === "torso" ? " · dashed line = start torso angle" : mk.ref.at === "ankle" ? " · dashed line = mid-foot" : " · dashed line = start shoulder";
  [jump ? "Lines: white = body, orange = knees caving" : "Lines: lime = good, orange/pink = fix this phase",
   jump ? "Hip height and speed from the body landmarks" : `Dotted trail = ${mk.bar ? "bar" : ex.track} path${refTxt}`,
   `Angles ±5° (${result.meta.view === "front" || result.meta.view === "frontal" ? "front" : "side"} view)${mk.bar ? "; bar = wrist position" : ""}`]
    .forEach((ln, j) => text(ctx, ln, X, CH - 162 * u + j * 32 * u, font(400, 20 * u), C.grey));
  ctx.restore();
}

/** summary card drawn over a blurred copy of `bg` (a canvas or video) */
export function drawSummary(ctx, bg, result, info) {
  ctx.__vh = 0; ctx.__crop = null;
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const u = Math.min(W / 1080, H / 1920) * (W > H ? 1.25 : 1);
  ctx.save();
  if (supportsFilter) ctx.filter = "blur(30px)";
  ctx.drawImage(bg, 0, 0, W, H); ctx.filter = "none";
  ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.fillRect(0, 0, W, H); ctx.restore();
  const pw = Math.min(W - 60 * u, 1020 * u), x0 = (W - pw) / 2, y0 = Math.max(40 * u, (H - 1760 * u) / 2), ph = Math.min(H - 2 * y0, 1760 * u);
  glass(ctx, null, x0, y0, pw, ph, 56 * u, 0.9);
  const s = result.summary, reps = result.reps, X = x0 + 40 * u, XR = x0 + pw - 40 * u;
  const jump = result.meta.mode === "jump";
  text(ctx, "SUMMARY", X, y0 + 80 * u, font(500, 28 * u), C.grey);
  text(ctx, info.title || result.meta.name, X, y0 + 160 * u, font(700, 66 * u), "#fff");
  text(ctx, [jump && !(info.load > 0) ? "bodyweight" : info.loadText, `${s.reps} ${jump ? "jumps" : "reps"}`, `${Math.round(s.setTime)}s set`, `score ${s.avgScore}/100`].filter(Boolean).join("  ·  "), X, y0 + 215 * u, font(400, 32 * u), C.grey);
  const f = (v, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : "–");
  const tiles = jump ? [["Jumps", s.reps, "", C.green], ["Best hip rise", f(s.bestJumpCm), "cm", C.green],
    ["Takeoff speed", f(s.peakSpeed, 2), "m/s", C.blue], ["Box height", f(s.boxCm), "cm (est.)", C.yellow],
    ["Landing knee", f(s.avgLandKnee), "°", s.avgLandKnee > 150 ? C.orange : C.green],
    s.minKneeRatio != null ? ["Knee alignment", f(s.minKneeRatio * 100), "%", s.minKneeRatio >= 0.9 ? C.green : C.orange] : ["Air time", f(s.avgAir, 2), "s", "#fff"]]
  : [["Reps", s.reps, "", C.green], ["Avg range", Math.round(s.avgRom), "°", C.green],
    ["Peak speed", s.peakSpeed.toFixed(2), "m/s", C.blue], ["Time under tension", Math.round(s.tut), "s", C.yellow],
    ["Avg lowering", s.avgEcc.toFixed(1), `s (goal ${result.meta.eccTarget})`, s.avgEcc >= result.meta.eccTarget * 0.8 ? C.green : C.red],
    ["Speed loss, last rep", Math.round(s.lastSpeedLoss), "%", "#fff"]];
  const tw = (pw - 80 * u - 20 * u) / 2, th = 128 * u;
  tiles.forEach(([l, v, un, col], j) => {
    const x = X + (j % 2) * (tw + 20 * u), y = y0 + 260 * u + Math.floor(j / 2) * (th + 16 * u);
    ctx.fillStyle = "rgba(255,255,255,.07)"; ctx.beginPath(); ctx.roundRect(x, y, tw, th, 26 * u); ctx.fill();
    text(ctx, l, x + 26 * u, y + 44 * u, font(400, 28 * u), C.grey);
    text(ctx, String(v), x + 26 * u, y + 108 * u, font(600, 56 * u), col);
    ctx.font = font(600, 56 * u); const vw = ctx.measureText(String(v)).width;
    text(ctx, un, x + 32 * u + vw, y + 106 * u, font(500, 28 * u), col);
  });
  // ROM bars
  const cy0 = y0 + 260 * u + 3 * (th + 16 * u);
  ctx.fillStyle = "rgba(255,255,255,.07)"; ctx.beginPath(); ctx.roundRect(X, cy0, XR - X, 320 * u, 26 * u); ctx.fill();
  text(ctx, jump ? "Hip rise" : "Form score", X + 26 * u, cy0 + 56 * u, font(600, 34 * u), "#fff");
  text(ctx, jump ? "cm per jump" : "out of 100, per rep", XR - 26 * u, cy0 + 56 * u, font(400, 24 * u), C.grey, "right");
  if (reps.length) {
    const roms = reps.map((r) => (jump ? r.jumpCm : r.score)), lo = Math.min(...roms) - 15, hi = Math.max(...roms) + 4, avg = roms.reduce((a, b) => a + b, 0) / roms.length;
    const bx0 = X + 30 * u, bx1 = XR - 30 * u, by0 = cy0 + 96 * u, by1 = cy0 + 262 * u, bw = (bx1 - bx0) / roms.length;
    const Y = (v) => by1 - ((by1 - by0) * (v - lo)) / (hi - lo);
    ctx.setLineDash([9 * u, 9 * u]); ctx.strokeStyle = "rgba(255,255,255,.45)"; ctx.lineWidth = Math.max(1, 2 * u);
    ctx.beginPath(); ctx.moveTo(bx0, Y(avg)); ctx.lineTo(bx1, Y(avg)); ctx.stroke(); ctx.setLineDash([]);
    roms.forEach((v, j) => {
      const x = bx0 + j * bw + bw * 0.15;
      ctx.fillStyle = v >= avg - 1 ? C.green : C.orange; ctx.beginPath(); ctx.roundRect(x, Y(v), bw * 0.7, by1 - Y(v), 8 * u); ctx.fill();
      text(ctx, String(Math.round(v)), x + bw * 0.35, Y(v) - 8 * u, font(400, 22 * u), C.grey, "center");
      text(ctx, String(j + 1), x + bw * 0.35, by1 + 32 * u, font(400, 24 * u), C.grey, "center");
    });
  }
  // coach notes
  const ny = cy0 + 340 * u;
  ctx.fillStyle = "rgba(255,255,255,.07)"; ctx.beginPath(); ctx.roundRect(X, ny, XR - X, y0 + ph - 40 * u - ny, 26 * u); ctx.fill();
  text(ctx, "Coach notes", X + 26 * u, ny + 56 * u, font(600, 34 * u), "#fff");
  let yy = ny + 100 * u;
  const icon = { bad: ["!", C.orange], warn: ["!", C.orange], ok: ["✓", C.green], info: ["i", C.blue] };
  for (const n of result.notes.slice(0, 5)) {
    if (yy > y0 + ph - 140 * u) break;
    const [ic, col] = icon[n.level] || icon.info;
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X + 48 * u, yy + 22 * u, 22 * u, 0, 7); ctx.fill();
    text(ctx, ic, X + 48 * u, yy + 23 * u, font(700, 28 * u), "#fff", "center", "middle");
    text(ctx, n.title, X + 90 * u, yy + 32 * u, font(600, 30 * u), "#fff");
    ctx.font = font(400, 25 * u);
    const words = n.body.split(" "); let line = "", lines = [];
    for (const w of words) { if (ctx.measureText(line + " " + w).width > XR - X - 120 * u) { lines.push(line); line = w; } else line = (line + " " + w).trim(); }
    lines.push(line); lines = lines.slice(0, 3);
    lines.forEach((l, j) => text(ctx, l, X + 90 * u, yy + 70 * u + j * 32 * u, font(400, 25 * u), C.grey));
    yy += 60 * u + 32 * u * lines.length + 14 * u;
  }
}

/** Record the overlay video. Returns a Blob. */
export async function exportVideo(video, result, info, { onProgress = () => {}, summarySeconds = 3, layout = "side", aspect = 0 } = {}) {
  const cv = document.createElement("canvas");
  const sz = canvasSize(video.videoWidth, video.videoHeight, layout, aspect);
  cv.width = sz.w; cv.height = sz.h; cv.dataset.layout = sz.layout;
  const ctx = cv.getContext("2d");
  await ensureFonts();
  const types = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"];
  const mimeType = types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  if (!mimeType) throw new Error("This browser can't record video. Try Chrome, Edge or Safari.");
  const stream = cv.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
  const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));
  video.pause(); video.currentTime = Math.max(0, result.meta.setStart - 1.5);
  await new Promise((r) => video.addEventListener("seeked", r, { once: true }));
  const endT = Math.min(video.duration, result.meta.setEnd + 1.5);
  drawFrame(ctx, video, result, video.currentTime, info);
  rec.start(250);
  video.muted = true; video.playbackRate = 1;
  await video.play();
  await new Promise((resolve) => {
    // Stop at the end of the set. The per-frame callback alone can stall: when the set ends at the very end
    // of the file there is no "next frame" to wake it up, so the video's "ended" event and a 250 ms check
    // also finish the recording.
    let done = false, watch = 0;
    const atEnd = () => video.currentTime >= endT - 0.04 || video.ended;
    const finish = () => {
      if (done) return; done = true;
      clearInterval(watch); video.removeEventListener("ended", finish); video.pause();
      drawFrame(ctx, video, result, video.currentTime, info);
      resolve();
    };
    const tick = () => {
      if (done) return;
      drawFrame(ctx, video, result, video.currentTime, info);
      onProgress(Math.min(0.85, (video.currentTime - result.meta.setStart + 1.5) / (endT - result.meta.setStart + 1.5) * 0.85));
      if (atEnd()) return finish();
      video.requestVideoFrameCallback ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
    };
    video.addEventListener("ended", finish);
    watch = setInterval(() => { if (atEnd() || video.paused) finish(); }, 250);
    tick();
  });
  const snap = document.createElement("canvas"); snap.width = cv.width; snap.height = cv.height;
  snap.getContext("2d").drawImage(video, 0, 0, cv.width, cv.height);
  const last = document.createElement("canvas"); last.width = cv.width; last.height = cv.height;
  last.getContext("2d").drawImage(cv, 0, 0);            // the final analysed frame, to fade from
  const card = document.createElement("canvas"); card.width = cv.width; card.height = cv.height;
  drawSummary(card.getContext("2d"), snap, result, info);
  const t0 = performance.now(), FADE = 0.6;
  await new Promise((resolve) => {
    const loop = () => {
      const el = (performance.now() - t0) / 1000;
      ctx.globalAlpha = 1; ctx.drawImage(last, 0, 0);
      ctx.globalAlpha = Math.min(1, el / FADE); ctx.drawImage(card, 0, 0); ctx.globalAlpha = 1;
      onProgress(0.85 + 0.15 * Math.min(1, el / summarySeconds));
      if (el >= summarySeconds) resolve(); else requestAnimationFrame(loop);
    };
    loop();
  });
  rec.stop(); await stopped;
  return new Blob(chunks, { type: mimeType.split(";")[0] });
}

/** Summary snapshot as a PNG Blob (1080x1920), drawn over a blurred frame of the set. */
export async function exportSnapshot(video, result, info) {
  const cv = document.createElement("canvas"); cv.width = 1080; cv.height = 1920;
  const bg = document.createElement("canvas"); bg.width = 1080; bg.height = 1920;
  const g = bg.getContext("2d"), vr = video.videoWidth / video.videoHeight;
  const w = vr > 1080 / 1920 ? 1920 * vr : 1080, h = vr > 1080 / 1920 ? 1920 : 1080 / vr;   // cover, centred
  g.drawImage(video, (1080 - w) / 2, (1920 - h) / 2, w, h);
  drawSummary(cv.getContext("2d"), bg, result, info);
  return new Promise((r) => cv.toBlob(r, "image/png"));
}
