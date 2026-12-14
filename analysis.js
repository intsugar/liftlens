// Turns per-frame pose landmarks into reps, phases, angles, speeds, scores and coach notes.
// Pure functions: no DOM. Works in the browser and in Node (for testing).
import { EXERCISES, LM } from "./exercises.js?v=13";

const BAND = 0.07;      // within 7% of a rep's range counts as "at the end" of that range
const MIN_VIS = 0.45;   // landmark visibility below this is treated as missing
const DEPTH_PAIR = { dips: ["shoulder", "elbow"], squats: ["hip", "knee"], sumosquats: ["hip", "knee"] };
const KNEE_EX = new Set(["squats", "sumosquats", "deadlifts"]);

// ---------- math helpers ----------
const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const norm = (a) => Math.sqrt(dot(a, a));
export function angleAt(a, b, c) {
  if (!a || !b || !c) return NaN;
  const v1 = sub(a, b), v2 = sub(c, b);
  const cos = dot(v1, v2) / (norm(v1) * norm(v2) + 1e-9);
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
}
const mean = (xs) => { const v = xs.filter(Number.isFinite); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN; };
const median = (xs) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : NaN; };
const quantile = (xs, q) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.floor(q * v.length))] : NaN; };
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);

// fill NaN gaps by linear interpolation (edges held)
export function interp(xs) {
  const out = xs.slice(); const n = out.length;
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(out[i])) {
      if (last === -1) for (let k = 0; k < i; k++) out[k] = out[i];
      else for (let k = last + 1; k < i; k++) out[k] = out[last] + ((out[i] - out[last]) * (k - last)) / (i - last);
      last = i;
    }
  }
  if (last >= 0) for (let k = last + 1; k < n; k++) out[k] = out[last];
  return out;
}

// Savitzky–Golay quadratic smoothing, window 2m+1, mirrored edges
export function savgol(xs, m) {
  if (m < 1) return xs.slice();
  const n = xs.length, w = [];
  const den = (2 * m + 1) * (4 * m * m + 4 * m - 3);
  for (let i = -m; i <= m; i++) w.push((3 * (3 * m * m + 3 * m - 1) - 15 * i * i) / den);
  const at = (i) => xs[i < 0 ? -i : i >= n ? 2 * n - 2 - i : i];
  return xs.map((_, i) => { let s = 0; for (let k = -m; k <= m; k++) s += w[k + m] * at(Math.max(-(n - 1), Math.min(2 * n - 2, i + k))); return s; });
}

function gradient(ys, ts) {
  const n = ys.length, g = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    g[i] = (ys[b] - ys[a]) / Math.max(1e-6, ts[b] - ts[a]);
  }
  return g;
}

// local minima with prominence and min distance (in samples)
export function findMinima(a, prominence, distance, lo = 0, hi = a.length - 1) {
  const cands = [];
  for (let i = Math.max(lo, 1); i < Math.min(hi, a.length - 1); i++) {
    if (!(a[i] < a[i - 1] && a[i] <= a[i + 1])) continue;
    let lmax = a[i], j = i - 1;
    while (j >= lo && a[j] >= a[i]) { lmax = Math.max(lmax, a[j]); j--; }
    let rmax = a[i]; j = i + 1;
    while (j <= hi && a[j] >= a[i]) { rmax = Math.max(rmax, a[j]); j++; }
    const prom = Math.min(lmax, rmax) - a[i];
    if (prom >= prominence) cands.push({ i, prom });
  }
  cands.sort((x, y) => y.prom - x.prom);
  const kept = [];
  for (const c of cands) if (kept.every((k) => Math.abs(k.i - c.i) >= distance)) kept.push(c);
  return kept.map((k) => k.i).sort((x, y) => x - y);
}

const argmin = (a, lo, hi) => { let b = lo; for (let i = lo; i <= hi; i++) if (a[i] < a[b]) b = i; return b; };
const argmax = (a, lo, hi) => { let b = lo; for (let i = lo; i <= hi; i++) if (a[i] > a[b]) b = i; return b; };

// Which way the camera faces the body, from the 3D shoulder and hip lines:
// ~0° = straight-on front/back, ~90° = side, in between = angled (treated like side).
export function cameraView(frames, W, H) {
  const ang = [], ratio = [];
  for (const f of frames) {
    if (!f.lm || !f.wlm) continue;
    const L = f.wlm, dx = Math.abs(L[11][0] - L[12][0]) + Math.abs(L[23][0] - L[24][0]), dz = Math.abs(L[11][2] - L[12][2]) + Math.abs(L[23][2] - L[24][2]);
    ang.push((Math.atan2(dz, dx) * 180) / Math.PI);
    const sw = Math.abs(f.lm[11][0] - f.lm[12][0]) * W, th = Math.abs((f.lm[11][1] + f.lm[12][1]) / 2 - (f.lm[23][1] + f.lm[24][1]) / 2) * H;
    ratio.push(sw / Math.max(1, th));
  }
  return median(ang) < 25 && median(ratio) > 0.45 ? "front" : "side";
}

// ---------- main ----------
/**
 * frames: [{t, lm: [[x,y,z,vis]x33] | null, wlm: [[x,y,z]x33] | null}]  (lm normalized 0..1)
 * opts: {exercise, width, height, eccTarget=2.5, start, end, angleMode: "3d"|"2d"}
 */
// "Other": choose the joint with the biggest range, and push vs pull from how the moving body part
// travels as that joint closes (load goes down as it closes = push, e.g. squat; goes up = pull, e.g. curl).
const OTHER_CHAINS = {
  Elbow: { joints: ["shoulder", "elbow", "wrist"], ruler: ["shoulder", "elbow"] },
  Shoulder: { joints: ["elbow", "shoulder", "hip"], ruler: ["shoulder", "elbow"] },
  Knee: { joints: ["hip", "knee", "ankle"], ruler: ["hip", "knee"] },
  Hip: { joints: ["shoulder", "hip", "knee"], ruler: ["hip", "knee"] },
};
function resolveOther(frames, W, H, name) {
  const ex = EXERCISES.other;
  const vis = (side, j) => mean(frames.map((f) => (f.lm ? f.lm[LM[side][j]][3] : NaN)));
  const side = ["left", "right"].reduce((a, b) => (mean(["shoulder", "elbow", "hip", "knee"].map((j) => vis(b, j))) > mean(["shoulder", "elbow", "hip", "knee"].map((j) => vis(a, j))) ? b : a));
  const pt = (j) => {
    const ok = (f) => f.lm && f.lm[LM[side][j]][3] >= MIN_VIS;
    const xs = interp(frames.map((f) => (ok(f) ? f.lm[LM[side][j]][0] * W : NaN)));
    const ys = interp(frames.map((f) => (ok(f) ? f.lm[LM[side][j]][1] * H : NaN)));
    return xs.map((x, i) => [x, ys[i]]);
  };
  const cache = {}; const P = (j) => (cache[j] ??= pt(j));
  // the body part that moves most up and down is the "load"
  const cands = ["wrist", "hip", "shoulder", "ankle"].filter((j) => vis(side, j) >= 0.5)
    .map((j) => { const y = P(j).map((p) => p[1]); return { j, y, r: quantile(y, 0.95) - quantile(y, 0.05) }; });
  const load = cands.reduce((a, b) => (b.r > a.r ? b : a));
  const corr = (a, b) => {
    const ma = mean(a), mb = mean(b); let c = 0, va = 0, vb = 0;
    a.forEach((v, i) => { if (Number.isFinite(v) && Number.isFinite(b[i])) { c += (v - ma) * (b[i] - mb); va += (v - ma) ** 2; vb += (b[i] - mb) ** 2; } });
    return c / Math.sqrt(va * vb || 1);
  };
  // the joint that drives the movement: big range AND moving in step with the load
  let best = null;
  for (const [angleName, c] of Object.entries(OTHER_CHAINS)) {
    if (c.joints.some((j) => vis(side, j) < 0.5)) continue;
    const [a, b, cc] = c.joints.map(P);
    const ang = savgol(interp(a.map((_, i) => angleAt(a[i], b[i], cc[i]))), 4);
    const range = quantile(ang, 0.95) - quantile(ang, 0.05), k = corr(ang, load.y);
    const score = range * Math.abs(k);
    if (!best || score > best.score) best = { angleName, c, ang, range, k, score };
  }
  if (!best) throw new Error("Couldn't see enough of your body to work out the exercise. Film from the side with your whole body in frame.");
  const cov = best.k;
  const push = cov < 0;   // image y grows downward: angle closing while the load goes down -> push
  const lo = quantile(best.ang, 0.05), hi = quantile(best.ang, 0.95);
  // a push lift that starts at the bottom (like a press from the shoulders) counts press-then-lower
  const firstBand = best.ang.find((v) => v <= lo + 0.25 * (hi - lo) || v >= hi - 0.25 * (hi - lo));
  const upper = best.angleName === "Elbow" || best.angleName === "Shoulder";
  const startsBottom = upper && push && firstBand !== undefined && firstBand <= lo + 0.25 * (hi - lo);
  Object.assign(ex, {
    startsBottom, sideAngle: startsBottom ? "2d" : undefined,   // presses from the shoulders go overhead: 2D reads that better
    name: name || "Other exercise", joints: best.c.joints, ruler: best.c.ruler, angleName: best.angleName,
    type: push ? "push" : "pull", track: load.j, closed: Math.round(lo + 5), open: Math.round(hi - 8),
    closedLabel: push ? "Bottom" : "Squeeze", openLabel: push ? "Top" : "Stretch",
  });
  return ex;
}

export function analyze(frames, opts) {
  if (opts.exercise === "other") resolveOther(frames, opts.width, opts.height, opts.name);
  const ex = EXERCISES[opts.exercise];
  if (!ex) throw new Error("Unknown exercise " + opts.exercise);
  const W = opts.width, H = opts.height, eccTarget = opts.eccTarget ?? 2.5;
  const mode = opts.angleMode || "3d";
  const n = frames.length;
  const t = frames.map((f) => f.t);
  const fps = (n - 1) / Math.max(1e-6, t[n - 1] - t[0]);

  // pick the side the camera sees best
  const chainVis = (side) => mean(frames.map((f) => (f.lm ? mean(ex.joints.map((j) => f.lm[LM[side][j]][3])) : NaN)));
  const sideName = chainVis("left") >= chainVis("right") ? "left" : "right";
  const S = LM[sideName];
  const needed = new Set([...ex.joints, ...ex.ruler, ex.track, "shoulder", "elbow", "wrist", "hip", "knee", "ankle"]);

  // per-landmark 2D (px) and 3D (m) tracks with gaps filled
  const P2 = {}, P3 = {}, VIS = {};
  for (const name of needed) {
    const idx = S[name];
    const vis = frames.map((f) => (f.lm ? f.lm[idx][3] : 0));
    const ok = (i) => frames[i].lm && vis[i] >= MIN_VIS;
    const xs = interp(frames.map((f, i) => (ok(i) ? f.lm[idx][0] * W : NaN)));
    const ys = interp(frames.map((f, i) => (ok(i) ? f.lm[idx][1] * H : NaN)));
    const wx = interp(frames.map((f, i) => (ok(i) && f.wlm ? f.wlm[idx][0] : NaN)));
    const wy = interp(frames.map((f, i) => (ok(i) && f.wlm ? f.wlm[idx][1] : NaN)));
    const wz = interp(frames.map((f, i) => (ok(i) && f.wlm ? f.wlm[idx][2] : NaN)));
    P2[name] = xs.map((x, i) => [x, ys[i]]);
    P3[name] = wx.map((x, i) => [x, wy[i], wz[i]]);
    VIS[name] = vis;
  }
  const m = Math.max(1, Math.round((fps * 0.27 - 1) / 2));  // ~0.27 s smoothing window
  const sm = (xs) => savgol(interp(xs), m);
  // both sides, for camera-angle detection and knee tracking
  const both = (name, world) => ["left", "right"].map((sd) => {
    const idx = LM[sd][name];
    const ok = (f) => f.lm && f.lm[idx][3] >= MIN_VIS && (!world || f.wlm);
    const cols = world ? [0, 1, 2] : [0, 1];
    const ser = cols.map((c) => interp(frames.map((f) => (ok(f) ? (world ? f.wlm[idx][c] : f.lm[idx][c] * (c ? H : W)) : NaN))));
    return t.map((_, i) => cols.map((c) => ser[c][i]));
  });
  const view = cameraView(frames, W, H);
  const [ja, jb, jc] = ex.joints;
  let angle;
  if (view === "front") {
    // From the front the 3D model under-reads straight joints and the 2D view over-reads bent ones
    // (the limb points at the camera). Their average is the closest estimate; average both sides too.
    const sides = ["left", "right"].map((sd) => {
      const [a2, b2, c2] = ex.joints.map((j) => both(j)[sd === "left" ? 0 : 1]);
      const [a3, b3, c3] = ex.joints.map((j) => both(j, true)[sd === "left" ? 0 : 1]);
      return t.map((_, i) => (angleAt(a2[i], b2[i], c2[i]) + angleAt(a3[i], b3[i], c3[i])) / 2);
    });
    angle = sm(t.map((_, i) => mean([sides[0][i], sides[1][i]])));
  } else {
    const P = (ex.sideAngle || mode) === "3d" ? P3 : P2;
    angle = sm(t.map((_, i) => angleAt(P[ja][i], P[jb][i], P[jc][i])));
  }
  const P = mode === "3d" ? P3 : P2;
  // knee tracking (front view): knee width relative to ankle width
  const kneeTrack = view === "front" && KNEE_EX.has(opts.exercise);
  let kneeRatio = null, kneeAsym = null;
  if (kneeTrack) {
    const [kL, kR] = both("knee"), [aL, aR] = both("ankle");
    kneeRatio = sm(t.map((_, i) => Math.abs(kL[i][0] - kR[i][0]) / Math.max(1, Math.abs(aL[i][0] - aR[i][0]))));
    const [hL3, hR3] = both("hip", true), [kL3, kR3] = both("knee", true), [aL3, aR3] = both("ankle", true);
    kneeAsym = sm(t.map((_, i) => Math.abs(angleAt(hL3[i], kL3[i], aL3[i]) - angleAt(hR3[i], kR3[i], aR3[i]))));
  }
  const conf = t.map((_, i) => Math.min(...ex.joints.map((j) => VIS[j][i])));

  // extras
  const armTorso = sm(t.map((_, i) => angleAt(P.elbow[i], P.shoulder[i], P.hip[i])));
  const leanRaw = sm(t.map((_, i) => { const d = sub(P2.shoulder[i], P2.hip[i]); return (Math.atan2(Math.abs(d[0]), -d[1]) * 180) / Math.PI; }));
  const lean = view === "front" ? leanRaw.map(() => NaN) : leanRaw;   // forward lean is invisible from the front
  const bodyLine = sm(t.map((_, i) => angleAt(P.shoulder[i], P.hip[i], P.ankle[i])));

  // pixel -> metre scale from a body segment whose real length comes from the 3D landmarks
  const [ra, rb] = ex.ruler;
  const segPx = t.map((_, i) => norm(sub(P2[ra][i], P2[rb][i])));
  const segM = t.map((_, i) => norm(sub(P3[ra][i], P3[rb][i])));
  let mPerPx = median(segM) / median(segPx.filter((v, i) => conf[i] > 0.6).length ? segPx.filter((v, i) => conf[i] > 0.6) : segPx);
  if (!Number.isFinite(mPerPx) || mPerPx <= 0) mPerPx = 0.33 / median(segPx);

  const tx = sm(P2[ex.track].map((p) => p[0])), ty = sm(P2[ex.track].map((p) => p[1]));
  const vx = savgol(gradient(tx, t), m).map((v) => v * mPerPx);
  const vy = savgol(gradient(ty, t), m).map((v) => v * mPerPx);   // + = moving down
  const speed = vx.map((v, i) => Math.hypot(v, vy[i]));
  const dp = DEPTH_PAIR[opts.exercise];
  const depthCm = dp ? sm(t.map((_, i) => (P2[dp[0]][i][1] - P2[dp[1]][i][1]) * mPerPx * 100)) : null;

  // ---------- reps ----------
  let lo = 0, hi = n - 1;
  if (Number.isFinite(opts.start)) while (lo < n - 1 && t[lo] < opts.start) lo++;
  if (Number.isFinite(opts.end)) while (hi > 0 && t[hi] > opts.end) hi--;
  const seg = angle.slice(lo, hi + 1);
  const range = quantile(seg, 0.95) - quantile(seg, 0.05);
  const prom = Math.max(ex.minRom || 20, 0.35 * range);
  const fromBottom = !!ex.startsBottom;   // e.g. overhead press: each rep = press up, then lower
  let reps = [];
  if (fromBottom) {
    const tops = findMinima(angle.map((v) => -v), prom, Math.round(fps * 0.8), lo, hi);
    tops.forEach((p, k) => {
      const a0 = k ? tops[k - 1] : Math.max(lo, p - Math.round(fps * 5));
      const a1 = k + 1 < tops.length ? tops[k + 1] : Math.min(hi, p + Math.round(fps * 5));
      const b0 = argmin(angle, a0, p), b1 = argmin(angle, p, a1);
      reps.push({ p, b0, b1, b: b0, romDown: angle[p] - angle[b1], romUp: angle[p] - angle[b0] });
    });
  } else {
    const bots = findMinima(angle, prom, Math.round(fps * 0.8), lo, hi);
    bots.forEach((b, k) => {
      const a0 = k ? bots[k - 1] : Math.max(lo, b - Math.round(fps * 5));
      const a1 = k + 1 < bots.length ? bots[k + 1] : Math.min(hi, b + Math.round(fps * 5));
      const t0 = argmax(angle, a0, b), t1 = argmax(angle, b, a1);
      reps.push({ b, t0, t1, romDown: angle[t0] - angle[b], romUp: angle[t1] - angle[b] });
    });
  }
  const medRom = median(reps.map((r) => Math.max(r.romDown, r.romUp)));
  reps = reps.filter((r) => Math.max(r.romDown, r.romUp) >= 0.5 * medRom && Math.min(r.romDown, r.romUp) >= 0.25 * medRom);

  const phase = new Array(n).fill(fromBottom ? "closed" : "open");   // between reps: at the rack vs locked out
  const out = reps.map((r, k) => {
    let b = r.b, bot, top0, top1, rom, romU, cs, ce, os, oe, s0, e0, holdT, hitch = 0;
    if (fromBottom) {
      // press: last sample near the start bottom -> first near the top; lower: last near the top -> first near the end bottom
      const { p, b0, b1 } = r, top = angle[p], bot0 = angle[b0], bot1 = angle[b1];
      bot = bot0; top0 = top1 = top; rom = top - bot0; romU = top - bot1;
      const bb0 = bot0 + BAND * rom, bt = top - BAND * Math.min(rom, romU), bb1 = bot1 + BAND * romU;
      os = b0; for (let i = b0; i <= p; i++) if (angle[i] <= bb0) os = i;
      oe = os; while (oe < p && angle[oe] < bt) oe++;
      cs = p; for (let i = p; i <= b1; i++) if (angle[i] >= bt) cs = i;
      ce = cs; while (ce < b1 && angle[ce] > bb1) ce++;
      s0 = os; e0 = ce; holdT = t[cs] - t[oe];
    } else {
      const { t0, t1 } = r;
      bot = angle[b]; top0 = angle[t0]; top1 = angle[t1];
      rom = top0 - bot; romU = top1 - bot;
      const tb0 = top0 - BAND * rom, tb1 = top1 - BAND * romU, bb = bot + BAND * Math.min(rom, romU);
      // closing phase: last sample still near the start top -> first sample near the bottom
      cs = t0; for (let i = t0; i <= b; i++) if (angle[i] >= tb0) cs = i;
      ce = cs; while (ce < b && angle[ce] > bb) ce++;
      // opening phase: last sample near the bottom -> first sample near the end top
      os = b; for (let i = b; i <= t1; i++) if (angle[i] <= bb) os = i + 1;
      os = Math.min(os, t1);
      oe = os; while (oe < t1 && angle[oe] < tb1) oe++;
      s0 = cs; e0 = oe; holdT = t[os] - t[ce];
      for (let i = ce; i <= os; i++) hitch = Math.max(hitch, angle[i] - bot);
    }
    const closeT = t[ce] - t[cs], openT = t[oe] - t[os];
    const push = ex.type === "push";
    const ecc = push ? closeT : openT, con = push ? openT : closeT;
    const [cA, cB] = push ? [os, oe] : [cs, ce];        // concentric sample range
    let path = 0, peak = 0;
    for (let i = cA + 1; i <= cB; i++) path += Math.hypot(tx[i] - tx[i - 1], ty[i] - ty[i - 1]) * mPerPx;
    for (let i = cA; i <= cB; i++) peak = Math.max(peak, speed[i]);
    let armMax = -Infinity; for (let i = s0; i <= e0; i++) armMax = Math.max(armMax, armTorso[i]);
    let lineMin = Infinity; for (let i = s0; i <= e0; i++) lineMin = Math.min(lineMin, bodyLine[i]);
    return {
      rep: k + 1, tStart: r1(t[s0]), tBottom: r2(t[b]), tEnd: r2(t[e0]), tTop: fromBottom ? r2(t[oe]) : undefined,
      closedAngle: r1(bot), openAngle: r1(push ? top1 : Math.max(top0, top1)), startAngle: r1(top0), rom: r1(Math.max(rom, romU)),
      ecc: r2(ecc), hold: r2(holdT), con: r2(con), tut: r2(closeT + holdT + openT),
      hitch: r1(hitch), conSpeed: r2(path / Math.max(con, 1e-3)), peakSpeed: r2(peak),
      armTorso: r1(armMax), lean: r1(fromBottom ? Math.max(...lean.slice(os, cs + 1)) : lean[b]), bodyLine: r1(lineMin),
      depthCm: depthCm ? r1(depthCm[b]) : null,
      conf: r2(mean(conf.slice(s0, e0 + 1))),
      kneeRatio: kneeRatio ? r2(Math.min(...kneeRatio.slice(Math.max(cs, ce - Math.round(fps * 0.3)), Math.min(oe, os + Math.round(fps * 0.3)) + 1))) : null,
      asym: kneeAsym ? r1(kneeAsym[b]) : null,
      _i: { cs, ce, os, oe, b, s: s0, e: e0 },
    };
  });
  // Keep only the working set. Setup moves (walking in, bending to pick up or put down the weight)
  // break the steady rhythm of the set and/or have an odd range or tempo.
  if (out.length >= 4 && !(Number.isFinite(opts.start) || Number.isFinite(opts.end))) {
    const medR = median(out.map((r) => r.rom)), medE = median(out.map((r) => r.ecc)), medC = median(out.map((r) => r.con));
    const typical = (r) => r.rom >= 0.8 * medR && r.rom <= 1.35 * medR && r.ecc <= Math.max(3 * medE, medE + 1.5) && r.con <= Math.max(3 * medC, medC + 1.5);
    const periods = out.slice(1).map((r, k) => t[r._i.b] - t[out[k]._i.b]);
    const P = median(periods);
    const chains = [[out[0]]];
    out.slice(1).forEach((r, k) => (periods[k] < 0.55 * P || periods[k] > 1.8 * P ? chains.push([r]) : chains[chains.length - 1].push(r)));
    let best = chains.reduce((a, b) => (b.length > a.length || (b.length === a.length && b.filter(typical).length > a.filter(typical).length) ? b : a));
    while (best.length > 2 && !typical(best[0])) best = best.slice(1);
    while (best.length > 2 && !typical(best[best.length - 1])) best = best.slice(0, -1);
    if (best.length >= 2) out.splice(0, out.length, ...best);
  }
  out.forEach((r, k) => (r.rep = k + 1));
  for (const r of out) {
    const { cs, ce, os, oe } = r._i, push = ex.type === "push";
    for (let i = cs; i < ce; i++) phase[i] = push ? "eccentric" : "concentric";
    for (let i = ce; i < os; i++) phase[i] = "closed";
    for (let i = oe; i < cs; i++) phase[i] = "open";      // top hold of a press-first rep
    for (let i = os; i < oe; i++) phase[i] = push ? "concentric" : "eccentric";
  }
  out.forEach((r, k) => { r.restAfter = k + 1 < out.length ? r2(t[out[k + 1]._i.s] - t[r._i.e]) : null; });
  const best = Math.max(...out.slice(0, 3).map((r) => r.conSpeed), 0);
  const bestRom = Math.max(...out.map((r) => r.rom), 0);
  const medRomAll = median(out.map((r) => r.rom));
  out.forEach((r) => { r.speedLoss = best ? r1(100 * (1 - r.conSpeed / best)) : 0; });
  out.forEach((r) => { r.tempo = [r.ecc, r.hold, r.con].map((x) => x.toFixed(1)).join("-"); });

  // ---------- per-rep checks & score (100 pts) ----------
  for (const r of out) {
    const push = ex.type === "push";
    const eccFrac = Math.min(1, r.ecc / eccTarget);
    const slack = view === "front" ? 10 : 0;     // angles are rougher from the front, so judge them more loosely
    const closedOk = r.closedAngle <= ex.closed + 5 + slack, closedWarn = r.closedAngle <= ex.closed + 15 + slack;
    const openOk = r.openAngle >= ex.open - slack, openWarn = r.openAngle >= ex.open - 15 - slack;
    const ctrl = push ? r.hitch < 10 : r.hold >= 0.3;
    const romOk = r.rom >= 0.9 * medRomAll;
    r.checks = [
      { key: "ecc", label: "Lowering time", value: `${r.ecc.toFixed(1)} s`, status: eccFrac >= 1 ? "ok" : eccFrac >= 0.6 ? "warn" : "bad", pts: 25 * eccFrac, max: 25 },
      { key: "closed", label: ex.closedLabel, value: `${Math.round(r.closedAngle)}°`, status: closedOk ? "ok" : closedWarn ? "warn" : "bad", pts: closedOk ? 25 : closedWarn ? 15 : 5, max: 25 },
      { key: "open", label: ex.openLabel, value: `${Math.round(r.openAngle)}°`, status: openOk ? "ok" : openWarn ? "warn" : "bad", pts: openOk ? 20 : openWarn ? 12 : 4, max: 20 },
      ex.startsBottom
        ? { key: "ctrl", label: "Torso stays tall", value: `${Math.round(r.lean)}° lean`, status: !(r.lean > 12) ? "ok" : "warn", pts: !(r.lean > 12) ? 15 : 7, max: 15 }
        : push
        ? { key: "ctrl", label: "No bounce", value: `${Math.round(r.hitch)}°`, status: ctrl ? "ok" : "warn", pts: ctrl ? 15 : 7, max: 15 }
        : { key: "ctrl", label: "Squeeze hold", value: `${r.hold.toFixed(1)} s`, status: ctrl ? "ok" : "warn", pts: ctrl ? 15 : 7, max: 15 },
      { key: "rom", label: "Full range kept", value: `${Math.round(r.rom)}°`, status: romOk ? "ok" : "warn", pts: romOk ? 15 : 7, max: 15 },
    ];
    if (kneeTrack && r.kneeRatio != null) {
      // front view: add knee tracking (20 pts) and make room by weighting depth/lockout/range less
      const okR = opts.exercise === "sumosquats" ? 0.9 : 0.85;
      const kr = r.kneeRatio;
      const st = kr >= okR ? "ok" : kr >= okR - 0.15 ? "warn" : "bad";
      const scale = { closed: 20 / 25, open: 10 / 20, rom: 10 / 15 };
      for (const c of r.checks) if (scale[c.key]) { c.pts *= scale[c.key]; c.max = Math.round(c.max * scale[c.key]); }
      r.checks.push({ key: "knees", label: "Knees out over toes", value: `${Math.round(kr * 100)}% of foot width`, status: st, pts: st === "ok" ? 20 : st === "warn" ? 10 : 3, max: 20 });
    }
    r.score = Math.round(r.checks.reduce((s, c) => s + c.pts, 0));
  }

  // ---------- summary ----------
  const avg = (k) => mean(out.map((r) => r[k]));
  const setStart = out.length ? t[out[0]._i.s] : t[lo];
  const setEnd = out.length ? t[out[out.length - 1]._i.e] : t[hi];
  const summary = {
    reps: out.length,
    avgRom: r1(avg("rom")), avgClosed: r1(avg("closedAngle")), avgOpen: r1(avg("openAngle")),
    avgEcc: r2(avg("ecc")), minEcc: r2(Math.min(...out.map((r) => r.ecc))), maxEcc: r2(Math.max(...out.map((r) => r.ecc))),
    avgCon: r2(avg("con")), avgHold: r2(avg("hold")),
    tut: r1(out.reduce((s, r) => s + r.tut, 0)), setTime: r1(setEnd - setStart),
    peakSpeed: r2(Math.max(0, ...out.map((r) => r.peakSpeed))), avgConSpeed: r2(avg("conSpeed")),
    lastSpeedLoss: out.length ? out[out.length - 1].speedLoss : null,
    avgScore: out.length ? Math.round(avg("score")) : null,
    avgLean: r1(avg("lean")), avgArmTorso: r1(avg("armTorso")), avgDepthCm: depthCm ? r1(avg("depthCm")) : null,
    avgBodyLine: r1(avg("bodyLine")),
    view, minKneeRatio: kneeTrack && out.length ? r2(Math.min(...out.map((r) => r.kneeRatio))) : null,
    avgAsym: kneeTrack ? r1(avg("asym")) : null,
  };

  const series = t.map((tt, i) => ({
    t: r2(tt), angle: r1(angle[i]), armTorso: r1(armTorso[i]), lean: r1(lean[i]), bodyLine: r1(bodyLine[i]),
    speed: r2(speed[i]), vy: r2(vy[i]), phase: phase[i], conf: r2(conf[i]), depthCm: depthCm ? r1(depthCm[i]) : null,
    kneeRatio: kneeRatio ? r2(kneeRatio[i]) : null,
  }));
  const points = t.map((_, i) => {
    const o = {};
    for (const k of ["shoulder", "elbow", "wrist", "hip", "knee", "ankle"]) if (P2[k]) o[k] = P2[k][i];
    if (P2.foot) o.foot = P2.foot[i];
    return o;
  });

  return {
    meta: { exercise: opts.exercise, name: ex.name, auto: ex.other ? { joint: ex.angleName, type: ex.type, track: ex.track, startsBottom: ex.startsBottom } : undefined, side: sideName, view, kneeTrack, fps: r1(fps), mPerPx, eccTarget, angleMode: view === "front" ? "blend" : (ex.sideAngle || mode),
            angleName: ex.angleName, type: ex.type, setStart: r2(setStart), setEnd: r2(setEnd), width: W, height: H },
    reps: out, summary, series, points, notes: coachNotes(ex, out, summary, eccTarget, opts.exercise),
  };
}

// ---------- coach notes ----------
export function coachNotes(ex, reps, s, eccTarget, key) {
  const notes = [];
  if (!reps.length) {
    notes.push({ level: "info", title: "No reps found", body: "I couldn't find clear reps. Film side-on with your whole body in frame, and pick the right exercise." });
    return notes;
  }
  const push = ex.type === "push";
  const slack = s.view === "front" ? 10 : 0;   // looser angle judgement from the front
  const lowerWord = push ? "lowering" : "lowering (return)";
  // tempo
  if (s.avgEcc < eccTarget * 0.8) {
    const est = Math.max(1, Math.round(s.reps * Math.min(1, (s.avgEcc + s.avgCon + s.avgHold) / (eccTarget + s.avgCon + s.avgHold))));
    notes.push({ level: "bad", title: `Slow the ${lowerWord} down`,
      body: `Your ${lowerWord} averaged ${s.avgEcc.toFixed(1)} s (range ${s.minEcc.toFixed(1)}–${s.maxEcc.toFixed(1)} s) vs your ${eccTarget} s target. Count ${Math.ceil(eccTarget)} on the way ${push ? "down" : "back"}. Expect around ${est}–${Math.min(s.reps, est + 2)} reps at the same load; that's fine, each rep will do more work.` });
  } else {
    notes.push({ level: "ok", title: "Controlled lowering", body: `You averaged ${s.avgEcc.toFixed(1)} s on the ${lowerWord}, at or near your ${eccTarget} s target. Keep it.` });
  }
  // closed end
  if (s.avgClosed > ex.closed + 5 + slack) {
    notes.push({ level: "warn", title: push ? "Go a bit deeper" : "Finish the squeeze",
      body: push
        ? `Your ${ex.angleName.toLowerCase()} bottomed out around ${Math.round(s.avgClosed)}°. Aim for about ${ex.closed}° if your joints feel good, and get there with a slower descent, not by dropping.`
        : `You reached about ${Math.round(s.avgClosed)}° at the top of each rep. Aim for ${ex.closed}° or tighter and pause there.` });
  } else {
    notes.push({ level: "ok", title: push ? "Good depth" : "Full squeeze", body: `Average ${Math.round(s.avgClosed)}° at the ${push ? "bottom" : "top"} (target ${ex.closed}°).` });
  }
  // open end
  if (s.avgOpen < ex.open - 5 - slack) {
    notes.push({ level: "warn", title: push ? "Lock out fully" : "Get the full stretch",
      body: push ? `You stopped around ${Math.round(s.avgOpen)}°. Finish each rep closer to ${ex.open}°.` : `You only opened to about ${Math.round(s.avgOpen)}°. Let the ${ex.angleName.toLowerCase()} straighten to ~${ex.open}° for the full stretch.` });
  }
  // bounce / squeeze
  if (push) {
    const bounce = reps.filter((r) => r.hitch >= 10).map((r) => r.rep);
    if (bounce.length) notes.push({ level: "warn", title: `Bounce at the bottom on rep${bounce.length > 1 ? "s" : ""} ${bounce.join(", ")}`,
      body: "The joint re-opened before the press, so the stretch reflex did part of the work. Hold the bottom still for half a second, then drive." });
  } else if (s.avgHold < 0.3) {
    notes.push({ level: "warn", title: "Pause at the squeeze", body: `You held the top for only ${s.avgHold.toFixed(1)} s on average. Hold about half a second before lowering.` });
  }
  // ROM consistency
  const medRom = median(reps.map((r) => r.rom));
  const short = reps.filter((r) => r.rom < 0.9 * medRom).map((r) => r.rep);
  if (short.length) notes.push({ level: "warn", title: `Range shrank on rep${short.length > 1 ? "s" : ""} ${short.join(", ")}`, body: "Those reps were more than 10% shorter than your typical rep. Stop the set when the range starts shrinking, or lighten the load." });
  else notes.push({ level: "ok", title: "Consistent range", body: `Every rep stayed within 10% of your typical ${Math.round(medRom)}° range.` });
  // effort
  const loss = s.lastSpeedLoss ?? 0;
  if (loss >= 40) notes.push({ level: "info", title: "Close to failure", body: `Your speed fell ${Math.round(loss)}% by the last rep: about 0–1 reps left in the tank. Right effort for growth.` });
  else if (loss >= 20) notes.push({ level: "info", title: "Solid effort", body: `Your speed fell ${Math.round(loss)}% by the last rep: probably 1–3 reps in reserve. Good for most sets; push the last set closer to failure.` });
  else notes.push({ level: "info", title: "You had more in the tank", body: `Speed only fell ${Math.round(loss)}% by the last rep. Add reps or load next time.` });
  // exercise-specific
  if (s.view === "front") {
    notes.push({ level: "info", title: "Filmed from the front", body: "Rep count and tempo are exact. Depth and lockout angles are estimates (about ±15°), so those checks are scored loosely. Film from the side when you want to check depth and lockout precisely." });
    if (s.minKneeRatio != null) {
      const okR = key === "sumosquats" ? 0.9 : 0.85;
      const caved = reps.filter((r) => r.kneeRatio < okR).map((r) => r.rep);
      if (caved.length) notes.push({ level: "warn", title: `Knees drifted in on rep${caved.length > 1 ? "s" : ""} ${caved.join(", ")}`, body: `At their narrowest your knees were ${Math.round(s.minKneeRatio * 100)}% of your foot width. Push your knees out over your toes, especially on the way up${key === "sumosquats" ? ". In a sumo stance they should track wide, in line with your toes" : ""}.` });
      else notes.push({ level: "ok", title: "Knees tracked out over your toes", body: `Your knees stayed at least ${Math.round(s.minKneeRatio * 100)}% of your foot width at the bottom of every rep. Good knee control.` });
      if (s.avgAsym > 15) notes.push({ level: "warn", title: "Uneven depth left vs right", body: `Your left and right knees differed by about ${Math.round(s.avgAsym)}° at the bottom. You may be shifting toward one side; check that your weight is even across both feet.` });
    }
  }
  if (ex.cues?.lean && Number.isFinite(s.avgLean)) notes.push({ level: "info", title: `Lean averaged ${Math.round(s.avgLean)}°`, body: ex.cues.lean });
  if (key === "pushups" && s.avgBodyLine < 160) notes.push({ level: "warn", title: "Hips sagging or piking", body: `Your shoulder–hip–ankle line bent to ${Math.round(s.avgBodyLine)}°. Brace your core and squeeze your glutes to keep it near 180°.` });
  // progression
  notes.push({ level: "info", title: "How to progress", body: s.avgScore >= 90 ? "Clean set. Add 5–10 lb (2.5–5 kg) next session." : `Keep this load until you score 90+ on every rep, mostly by hitting the ${eccTarget} s lowering. Then add 5–10 lb (2.5–5 kg).` });
  return notes;
}
