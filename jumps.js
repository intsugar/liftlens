// Box-jump analysis: finds each jump onto the box and measures the dip, takeoff, air time,
// landing and (when filmed from the front or behind) whether the knees cave in.
import { LM } from "./exercises.js?v=14";
import { angleAt, interp, savgol, cameraView } from "./analysis.js?v=14";

const MIN_VIS = 0.4;
const mean = (xs) => { const v = xs.filter(Number.isFinite); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN; };
const median = (xs) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : NaN; };
const quantile = (xs, q) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.floor(q * v.length))] : NaN; };
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], (a[2] ?? 0) - (b[2] ?? 0));

function gradient(ys, ts) {
  return ys.map((_, i) => { const a = Math.max(0, i - 1), b = Math.min(ys.length - 1, i + 1); return (ys[b] - ys[a]) / Math.max(1e-6, ts[b] - ts[a]); });
}

export function analyzeJumps(frames, opts) {
  const W = opts.width, H = opts.height, n = frames.length, t = frames.map((f) => f.t);
  const fps = (n - 1) / Math.max(1e-6, t[n - 1] - t[0]);
  const m = Math.max(1, Math.round((fps * 0.15 - 1) / 2));       // lighter smoothing: jumps are fast
  const sm = (xs) => savgol(interp(xs), m);
  const track = (side, name, world = false) => {
    const idx = LM[side][name];
    const ok = (f) => f.lm && f.lm[idx][3] >= MIN_VIS && (!world || f.wlm);
    const cols = world ? [0, 1, 2] : [0, 1];
    const series = cols.map((c) => sm(frames.map((f) => (ok(f) ? (world ? f.wlm[idx][c] : f.lm[idx][c] * (c ? H : W)) : NaN))));
    return t.map((_, i) => cols.map((c) => series[c][i]));
  };
  const P = {}, P3 = {};
  for (const s of ["left", "right"]) for (const j of ["shoulder", "hip", "knee", "ankle", "heel", "foot"]) { P[`${s}_${j}`] = track(s, j); P3[`${s}_${j}`] = track(s, j, true); }
  const mid = (j, i) => [(P[`left_${j}`][i][0] + P[`right_${j}`][i][0]) / 2, (P[`left_${j}`][i][1] + P[`right_${j}`][i][1]) / 2];

  // which way the camera faces: front/behind shows shoulder width, side view hides it
  const shW = median(t.map((_, i) => Math.abs(P.left_shoulder[i][0] - P.right_shoulder[i][0])));
  const torso = median(t.map((_, i) => Math.abs(mid("shoulder", i)[1] - mid("hip", i)[1])));
  const view = cameraView(frames, W, H) === "front" ? "frontal" : "side";

  // metres per pixel from the 3D thigh+shin length
  const legPx = median(t.map((_, i) => (dist(P.left_hip[i], P.left_knee[i]) + dist(P.left_knee[i], P.left_ankle[i]) + dist(P.right_hip[i], P.right_knee[i]) + dist(P.right_knee[i], P.right_ankle[i])) / 2));
  const legM = median(t.map((_, i) => (dist(P3.left_hip[i], P3.left_knee[i]) + dist(P3.left_knee[i], P3.left_ankle[i]) + dist(P3.right_hip[i], P3.right_knee[i]) + dist(P3.right_knee[i], P3.right_ankle[i])) / 2));
  let mPerPx = legM / legPx;
  if (!Number.isFinite(mPerPx) || mPerPx <= 0) mPerPx = 0.85 / legPx;

  const hipY = t.map((_, i) => mid("hip", i)[1]);
  const ankY = t.map((_, i) => mid("ankle", i)[1]);
  const hipV = savgol(gradient(hipY, t), m).map((v) => -v * mPerPx);   // + = moving up, m/s
  const ankV = savgol(gradient(ankY, t), m).map((v) => -v * mPerPx);
  // knee angle (3D, average of both legs) and knee-over-foot alignment (2D, frontal view)
  const kneeL = t.map((_, i) => angleAt(P3.left_hip[i], P3.left_knee[i], P3.left_ankle[i]));
  const kneeR = t.map((_, i) => angleAt(P3.right_hip[i], P3.right_knee[i], P3.right_ankle[i]));
  const knee = sm(t.map((_, i) => mean([kneeL[i], kneeR[i]])));
  const kneeRatio = sm(t.map((_, i) => Math.abs(P.left_knee[i][0] - P.right_knee[i][0]) / Math.max(1, Math.abs(P.left_ankle[i][0] - P.right_ankle[i][0]))));

  // floor level = where the feet spend most low time; feet well above it = in the air or on the box
  const floorY = quantile(ankY, 0.85);
  const up = ankY.map((y) => y < floorY - 0.15 * legPx);
  const minRun = Math.round(fps * 0.25);
  const rises = [];
  for (let i = 1; i < n; i++) {
    if (up[i] && !up[i - 1]) {
      let k = i; while (k < n && up[k]) k++;
      if (k - i >= minRun) rises.push(i);
      i = k;
    }
  }

  const standHip = (i0, i1) => median(hipY.slice(Math.max(0, i0), Math.max(i0 + 1, i1)));
  const jumps = [];
  rises.forEach((iu, k) => {
    const prevEnd = jumps.length ? jumps[jumps.length - 1]._i.stable : 0;
    // takeoff: last frame before the rise with feet still on the floor
    let to = iu; while (to > prevEnd && ankY[to] < floorY - 0.04 * legPx) to--;
    const lo = Math.max(prevEnd, to - Math.round(fps * 1.6));
    // dip bottom: lowest hip before takeoff; dip start: last moment standing tall before it
    let bot = lo; for (let i = lo; i <= to; i++) if (hipY[i] > hipY[bot]) bot = i;
    const stand = standHip(lo, Math.max(lo + 3, bot - Math.round(fps * 0.4)));
    let ds = bot; while (ds > lo && hipY[ds] > stand + 0.03 * legPx) ds--;
    // landing: feet stop rising and settle at box height
    let land = iu; while (land < n - 2 && !(ankV[land] < 0.15 && ankY[land] < floorY - 0.15 * legPx && ankV[land + 1] < 0.15 && land > iu + 1)) land++;
    const boxAnk = median(ankY.slice(land, Math.min(n, land + Math.round(fps * 0.6))));
    // landing absorption: lowest hip within 1 s after touchdown, then stabilisation
    const hiL = Math.min(n - 1, land + Math.round(fps * 1.0));
    let lb = land; for (let i = land; i <= hiL; i++) if (hipY[i] > hipY[lb]) lb = i;
    let stable = lb, still = 0;
    for (let i = lb; i < Math.min(n, lb + Math.round(fps * 2.5)); i++) {
      if (Math.abs(hipV[i]) < 0.12) { still++; if (still >= Math.round(fps * 0.2)) { stable = i - still + 1; break; } } else still = 0;
      stable = i;
    }
    let peak = to; for (let i = to; i <= land; i++) if (hipY[i] < hipY[peak]) peak = i;
    let vmax = 0; for (let i = bot; i <= Math.min(n - 1, to + Math.round(fps * 0.1)); i++) vmax = Math.max(vmax, hipV[i]);
    const kMin = (a, b) => { let x = Infinity; for (let i = a; i <= b; i++) if (Number.isFinite(knee[i])) x = Math.min(x, knee[i]); return x; };
    const rMin = (a, b) => { let x = Infinity; for (let i = a; i <= b; i++) if (Number.isFinite(kneeRatio[i])) x = Math.min(x, kneeRatio[i]); return x; };
    const asym = mean(t.slice(land, Math.min(n, land + Math.round(fps * 0.4))).map((_, j) => Math.abs(kneeL[land + j] - kneeR[land + j])));
    jumps.push({
      rep: jumps.length + 1,
      tStart: r2(t[ds]), tBottom: r2(t[bot]), tTakeoff: r2(t[to]), tLand: r2(t[land]), tEnd: r2(t[stable]),
      dipKnee: r1(kMin(ds, to)), dipCm: r1((hipY[bot] - stand) * mPerPx * 100),
      dipTime: r2(t[bot] - t[ds]), driveTime: r2(t[to] - t[bot]),
      takeoffSpeed: r2(vmax), jumpCm: r1((stand - hipY[peak]) * mPerPx * 100),
      boxCm: r1((floorY - boxAnk) * mPerPx * 100), airTime: r2(t[land] - t[to]),
      landKnee: r1(kMin(land, Math.min(n - 1, land + Math.round(fps * 0.6)))),
      landCm: r1((hipY[lb] - hipY[land]) * mPerPx * 100), stabilize: r2(t[stable] - t[land]),
      kneeRatioLand: view === "frontal" ? r2(rMin(land, Math.min(n - 1, land + Math.round(fps * 0.4)))) : null,
      kneeRatioDip: view === "frontal" ? r2(rMin(bot, to)) : null,
      asymDeg: r1(asym),
      _i: { ds, bot, to, land, lb, stable, peak, cs: ds, oe: stable },
    });
  });
  const best = Math.max(0, ...jumps.slice(0, 3).map((j) => j.takeoffSpeed));
  for (const j of jumps) {
    j.speedLoss = best ? r1(100 * (1 - j.takeoffSpeed / best)) : 0;
    const soft = j.landKnee <= 150 && j.landKnee >= 80, deep = j.landKnee < 80;
    const checks = [
      { key: "land", label: "Soft landing", value: `${Math.round(j.landKnee)}° knee`, status: soft ? "ok" : deep ? "warn" : "bad", pts: soft ? 25 : deep ? 15 : 5, max: 25 },
      { key: "stick", label: "Stuck the landing", value: `${j.stabilize.toFixed(1)} s`, status: j.stabilize <= 0.6 ? "ok" : j.stabilize <= 1.0 ? "warn" : "bad", pts: j.stabilize <= 0.6 ? 15 : j.stabilize <= 1.0 ? 9 : 3, max: 15 },
      { key: "power", label: "Takeoff power", value: `${j.takeoffSpeed.toFixed(2)} m/s`, status: j.speedLoss <= 10 ? "ok" : j.speedLoss <= 20 ? "warn" : "bad", pts: j.speedLoss <= 10 ? 20 : j.speedLoss <= 20 ? 12 : 5, max: 20 },
      { key: "dip", label: "Loaded dip", value: `${Math.round(j.dipKnee)}° knee`, status: j.dipKnee <= 140 && j.dipKnee >= 85 ? "ok" : "warn", pts: j.dipKnee <= 140 && j.dipKnee >= 85 ? 15 : 8, max: 15 },
    ];
    if (view === "frontal") {
      const r = Math.min(j.kneeRatioLand, j.kneeRatioDip);
      checks.push({ key: "knees", label: "Knees over toes (no cave)", value: `${Math.round(r * 100)}% of foot width`, status: r >= 0.9 ? "ok" : r >= 0.75 ? "warn" : "bad", pts: r >= 0.9 ? 25 : r >= 0.75 ? 13 : 3, max: 25 });
    } else {
      checks.push({ key: "even", label: "Even landing", value: `${Math.round(j.asymDeg)}° L/R diff`, status: j.asymDeg <= 15 ? "ok" : "warn", pts: j.asymDeg <= 15 ? 25 : 13, max: 25 });
    }
    j.checks = checks;
    j.score = Math.round(checks.reduce((s, c) => s + c.pts, 0));
    j.tempo = `${j.dipTime.toFixed(1)}-${j.driveTime.toFixed(1)}-${j.airTime.toFixed(1)}`;
  }
  for (let k = 0; k < jumps.length; k++) jumps[k].restBefore = k ? r1(jumps[k].tStart - jumps[k - 1].tEnd) : null;

  const avg = (k) => r1(mean(jumps.map((j) => j[k])));
  const setStart = jumps.length ? jumps[0].tStart : t[0], setEnd = jumps.length ? jumps[jumps.length - 1].tEnd : t[n - 1];
  const summary = {
    reps: jumps.length, avgScore: jumps.length ? Math.round(mean(jumps.map((j) => j.score))) : null,
    bestJumpCm: r1(Math.max(0, ...jumps.map((j) => j.jumpCm))), avgJumpCm: avg("jumpCm"), boxCm: r1(median(jumps.map((j) => j.boxCm))),
    avgAir: r2(mean(jumps.map((j) => j.airTime))), avgLandKnee: avg("landKnee"), avgDipKnee: avg("dipKnee"), avgDipCm: avg("dipCm"),
    peakSpeed: r2(Math.max(0, ...jumps.map((j) => j.takeoffSpeed))), avgTakeoff: r2(mean(jumps.map((j) => j.takeoffSpeed))),
    avgStabilize: r2(mean(jumps.map((j) => j.stabilize))), lastSpeedLoss: jumps.length ? jumps[jumps.length - 1].speedLoss : null,
    minKneeRatio: view === "frontal" && jumps.length ? r2(Math.min(...jumps.map((j) => Math.min(j.kneeRatioLand, j.kneeRatioDip)))) : null,
    avgRest: r1(mean(jumps.map((j) => j.restBefore))), setTime: r1(setEnd - setStart), view,
  };

  const phase = new Array(n).fill("idle");
  for (const j of jumps) {
    const { ds, bot, to, land, stable } = j._i;
    for (let i = ds; i < bot; i++) phase[i] = "dip";
    for (let i = bot; i < to; i++) phase[i] = "drive";
    for (let i = to; i < land; i++) phase[i] = "air";
    for (let i = land; i <= stable; i++) phase[i] = "land";
  }
  const stand0 = jumps.length ? standHip(Math.max(0, jumps[0]._i.ds - Math.round(fps)), jumps[0]._i.ds) : median(hipY);
  const series = t.map((tt, i) => ({
    t: r2(tt), hipCm: r1((stand0 - hipY[i]) * mPerPx * 100), speed: r2(Math.abs(hipV[i])), vy: r2(-hipV[i]),
    angle: r1(knee[i]), kneeRatio: r2(kneeRatio[i]), phase: phase[i], lean: 0, armTorso: 0, bodyLine: 0,
  }));
  const points = t.map((_, i) => {
    const o = {};
    for (const s of ["left", "right"]) for (const j of ["shoulder", "hip", "knee", "ankle", "heel", "foot"]) o[`${s}_${j}`] = P[`${s}_${j}`][i];
    o.hip = mid("hip", i); o.knee = P.left_knee[i]; o.ankle = P.left_ankle[i]; o.shoulder = P.left_shoulder[i];
    return o;
  });
  return {
    meta: { mode: "jump", exercise: "boxjumps", name: "Box jumps", view, fps: r1(fps), mPerPx, width: W, height: H,
            setStart, setEnd, angleName: "Knee", type: "jump", eccTarget: opts.eccTarget ?? 2.5 },
    reps: jumps, summary, series, points, notes: jumpNotes(jumps, summary, view),
  };
}

function jumpNotes(jumps, s, view) {
  const notes = [];
  if (!jumps.length) {
    notes.push({ level: "info", title: "No jumps found", body: "I couldn't find a jump onto a box. Keep your feet and the box in frame the whole time, and film from the side, front or behind." });
    return notes;
  }
  if (view === "frontal") {
    const caved = jumps.filter((j) => Math.min(j.kneeRatioLand, j.kneeRatioDip) < 0.9).map((j) => j.rep);
    if (caved.length) notes.push({ level: "bad", title: `Knees caved in on jump${caved.length > 1 ? "s" : ""} ${caved.join(", ")}`,
      body: `At their narrowest your knees were ${Math.round(s.minKneeRatio * 100)}% of your foot width. Push your knees out over your toes on both the dip and the landing. Caving in under impact is the main ACL/knee-injury risk in plyometrics.` });
    else notes.push({ level: "ok", title: "Knees tracked over your toes", body: "No knee cave on the dip or the landing. Keep it that way as the box gets higher." });
  } else {
    notes.push({ level: "info", title: "Filmed from the side", body: "Depth and timing are most accurate from this angle. To check whether your knees cave in, film one set from the front or behind." });
  }
  const stiff = jumps.filter((j) => j.landKnee > 150).map((j) => j.rep);
  const deep = jumps.filter((j) => j.landKnee < 80).map((j) => j.rep);
  if (stiff.length) notes.push({ level: "warn", title: `Stiff landing on jump${stiff.length > 1 ? "s" : ""} ${stiff.join(", ")}`, body: "You landed with almost straight knees. Land quietly with your hips back and knees bent, like the top of a quarter squat, to absorb the impact." });
  else if (deep.length) notes.push({ level: "warn", title: "Landing in a deep squat", body: `Your knees bent to ${Math.round(Math.min(...jumps.map((j) => j.landKnee)))}° on landing. Landing that deep usually means the box is too high: you're pulling your feet up instead of jumping up. Use a lower box and land in a quarter squat.` });
  else notes.push({ level: "ok", title: "Soft, athletic landings", body: `Average landing knee angle ${Math.round(s.avgLandKnee)}°: bent enough to absorb, not so deep that the box is too high.` });
  if (s.avgStabilize > 0.8) notes.push({ level: "warn", title: "Stick each landing", body: `It took ${s.avgStabilize.toFixed(1)} s on average to settle on the box. Freeze for a one-count on every landing before you stand up.` });
  if (s.avgDipKnee > 145) notes.push({ level: "warn", title: "Load the dip more", body: `Your knees only bent to ${Math.round(s.avgDipKnee)}° before takeoff. Swing your arms back and drop into a quarter squat (knees ~110–130°) for more power.` });
  const loss = s.lastSpeedLoss ?? 0;
  if (loss >= 15) notes.push({ level: "info", title: "Power dropped off", body: `Takeoff speed fell ${Math.round(loss)}% by the last jump. For power training, end the set when jumps slow down: quality beats volume. Rest more between jumps or do fewer per set.` });
  else notes.push({ level: "ok", title: "Power held up", body: `Takeoff speed stayed within ${Math.round(Math.max(0, loss))}% of your best. You can add a jump or raise the box a little.` });
  if (Number.isFinite(s.bestJumpCm) && Number.isFinite(s.boxCm)) notes.push({ level: "info", title: "Height check", body: `Your hips rose up to ${Math.round(s.bestJumpCm)} cm, and the box is about ${Math.round(s.boxCm)} cm (both estimates). Raise the box only once you land soft and quiet with knees over toes on every jump.` });
  notes.push({ level: "info", title: "Step down, don't jump down", body: "Step down from the box between reps. Jumping down adds a lot of impact on your joints without adding much training value." });
  return notes;
}
