// Small dependency-free SVG charts with tooltips.
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};
const txt = (parent, x, y, s, attrs = {}) => { const t = el("text", { x, y, ...attrs }, parent); t.textContent = s; return t; };
const linScale = (d0, d1, r0, r1) => (v) => r0 + ((v - d0) / (d1 - d0 || 1)) * (r1 - r0);
const niceMax = (v) => { const p = Math.pow(10, Math.floor(Math.log10(v || 1))); return Math.ceil(v / p * 2) / 2 * p; };

export const COLORS = { ecc: "#409fff", closed: "#ffcc00", con: "#34d359", angle: "#34d359", alt: "#bf78ff", warn: "#ff9f0a", bad: "#ff5046", grid: "rgba(255,255,255,.09)", axis: "rgba(255,255,255,.25)", text: "#a0a0a8" };

function frame(host, H, label, m = { t: 14, r: 10, b: 26, l: 38 }) {
  host.replaceChildren();
  host.style.position = "relative";
  const W = Math.max(260, host.clientWidth);
  const svg = el("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label }, host);
  const tip = document.createElement("div"); tip.className = "tip"; tip.hidden = true; host.appendChild(tip);
  const show = (x, y, lines) => {
    tip.replaceChildren(...lines.map((l, i) => { const d = document.createElement("div"); d.textContent = l; if (!i) d.className = "tip-h"; return d; }));
    tip.hidden = false;
    tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, x + 12)) + "px";
    tip.style.top = Math.max(0, y - 10) + "px";
  };
  return { svg, W, H, m, show, hide: () => (tip.hidden = true) };
}

function yGrid(c, y, ticks, fmt) {
  for (const v of ticks) {
    el("line", { x1: c.m.l, x2: c.W - c.m.r, y1: y(v), y2: y(v), stroke: COLORS.grid }, c.svg);
    txt(c.svg, c.m.l - 6, y(v) + 4, fmt(v), { "text-anchor": "end", class: "ax" });
  }
}

// angle over time with phase shading; series = [{t, angle, alt?, phase}]
export function timeline(host, series, { altKey, altLabel, angleLabel, onSeek, key = "angle", y0 = 0, y1 = 180, ticks = [0, 45, 90, 135, 180], fmt = (v) => v + "°", unit = "°", phaseColors, phaseNames } = {}) {
  const c = frame(host, 240, `${angleLabel} over time`);
  const ts = series.map((s) => s.t);
  const x = linScale(ts[0], ts[ts.length - 1], c.m.l, c.W - c.m.r);
  const y = linScale(y0, y1, c.H - c.m.b, c.m.t);
  const pc = phaseColors || { eccentric: COLORS.ecc, closed: COLORS.closed, concentric: COLORS.con };
  let segStart = 0;
  for (let i = 1; i <= series.length; i++) {
    if (i === series.length || series[i].phase !== series[segStart].phase) {
      const p = series[segStart].phase;
      if (pc[p]) el("rect", { x: x(series[segStart].t), y: c.m.t, width: Math.max(1, x(series[i - 1].t) - x(series[segStart].t) + 1.5), height: c.H - c.m.t - c.m.b, fill: pc[p], opacity: 0.16 }, c.svg);
      segStart = i;
    }
  }
  yGrid(c, y, ticks, fmt);
  const step = Math.max(1, Math.ceil((ts[ts.length - 1] - ts[0]) / Math.max(3, Math.floor(c.W / 70))));
  for (let v = Math.ceil(ts[0]); v <= ts[ts.length - 1]; v += step) txt(c.svg, x(v), c.H - 8, v + "s", { "text-anchor": "middle", class: "ax" });
  const path = (k) => series.map((s, i) => `${i ? "L" : "M"}${x(s.t).toFixed(1)},${y(Math.max(y0, Math.min(y1, s[k] ?? 0))).toFixed(1)}`).join("");
  if (altKey) el("path", { d: path(altKey), fill: "none", stroke: COLORS.alt, "stroke-width": 2 }, c.svg);
  el("path", { d: path(key), fill: "none", stroke: COLORS.angle, "stroke-width": 2.2 }, c.svg);
  const cur = el("line", { y1: c.m.t, y2: c.H - c.m.b, stroke: "#fff", opacity: 0 }, c.svg);
  const hit = el("rect", { x: c.m.l, y: c.m.t, width: c.W - c.m.l - c.m.r, height: c.H - c.m.t - c.m.b, fill: "transparent", style: onSeek ? "cursor:pointer" : "" }, c.svg);
  const near = (px) => { const tt = ts[0] + ((px - c.m.l) / (c.W - c.m.l - c.m.r)) * (ts[ts.length - 1] - ts[0]); let b = 0; for (let i = 0; i < series.length; i++) if (Math.abs(series[i].t - tt) < Math.abs(series[b].t - tt)) b = i; return series[b]; };
  const names = phaseNames || { eccentric: "lowering", closed: "turnaround", concentric: "lifting", open: "between reps" };
  hit.addEventListener("pointermove", (e) => {
    const r = host.getBoundingClientRect(); const s = near(e.clientX - r.left);
    cur.setAttribute("x1", x(s.t)); cur.setAttribute("x2", x(s.t)); cur.setAttribute("opacity", 0.6);
    const lines = [`${s.t.toFixed(1)} s · ${names[s.phase] || s.phase}`, `${angleLabel} ${Math.round(s[key])}${unit}`];
    if (altKey) lines.push(`${altLabel} ${Math.round(s[altKey])}°`);
    c.show(x(s.t), e.clientY - r.top, lines);
  });
  hit.addEventListener("pointerleave", () => { c.hide(); cur.setAttribute("opacity", 0); });
  if (onSeek) hit.addEventListener("click", (e) => { const r = host.getBoundingClientRect(); onSeek(near(e.clientX - r.left).t); });
}

function repAxes(host, reps, H, y0, y1, fmt, label) {
  const c = frame(host, H, label, { t: 20, r: 8, b: 26, l: 40 });
  const bw = (c.W - c.m.l - c.m.r) / reps.length;
  const x = (i) => c.m.l + i * bw + bw * 0.18;
  const w = bw * 0.64;
  const y = linScale(y0, y1, c.H - c.m.b, c.m.t);
  const ticks = []; const st = (y1 - y0) / 4; for (let v = y0; v <= y1 + 1e-9; v += st) ticks.push(+v.toFixed(2));
  yGrid(c, y, ticks, fmt);
  reps.forEach((r, i) => txt(c.svg, x(i) + w / 2, c.H - 8, String(r.rep), { "text-anchor": "middle", class: "ax" }));
  return { ...c, x, w, y };
}

export function tempoChart(host, reps, target) {
  const top = niceMax(Math.max(target + 0.5, ...reps.map((r) => r.ecc + r.hold + r.con)));
  const c = repAxes(host, reps, 240, 0, top, (v) => v + "s", "Seconds per phase for each rep");
  reps.forEach((r, i) => {
    let base = 0;
    for (const [k, col] of [["ecc", COLORS.ecc], ["hold", COLORS.closed], ["con", COLORS.con]]) {
      el("rect", { x: c.x(i), y: c.y(base + r[k]), width: c.w, height: Math.max(0, c.y(base) - c.y(base + r[k])), fill: col, rx: 2 }, c.svg);
      base += r[k];
    }
    const hit = el("rect", { x: c.x(i), y: c.m.t, width: c.w, height: c.H - c.m.t - c.m.b, fill: "transparent" }, c.svg);
    hit.addEventListener("pointermove", (e) => { const b = host.getBoundingClientRect(); c.show(e.clientX - b.left, e.clientY - b.top, [`Rep ${r.rep}`, `Lowering ${r.ecc.toFixed(2)} s`, `Turnaround ${r.hold.toFixed(2)} s`, `Lifting ${r.con.toFixed(2)} s`, `Score ${r.score}`]); });
    hit.addEventListener("pointerleave", c.hide);
  });
  el("line", { x1: c.m.l, x2: c.W - c.m.r, y1: c.y(target), y2: c.y(target), stroke: COLORS.bad, "stroke-dasharray": "5 4", "stroke-width": 1.5 }, c.svg);
  txt(c.svg, c.W - c.m.r, c.y(target) - 5, `lowering target ${target} s`, { "text-anchor": "end", class: "lab" });
}

export function romChart(host, reps, angleLabel) {
  const lo = Math.max(0, Math.floor((Math.min(...reps.map((r) => r.closedAngle)) - 20) / 10) * 10);
  const c = repAxes(host, reps, 240, lo, 180, (v) => Math.round(v) + "°", `${angleLabel} range per rep`);
  const avg = reps.reduce((s, r) => s + r.rom, 0) / reps.length;
  reps.forEach((r, i) => {
    const hiA = Math.max(r.startAngle, r.openAngle);
    const col = r.rom >= avg - 1 ? COLORS.con : COLORS.warn;
    const bar = el("rect", { x: c.x(i), y: c.y(hiA), width: c.w, height: c.y(r.closedAngle) - c.y(hiA), fill: col, rx: 4 }, c.svg);
    txt(c.svg, c.x(i) + c.w / 2, c.y(hiA) - 5, Math.round(r.rom), { "text-anchor": "middle", class: "lab" });
    bar.addEventListener("pointermove", (e) => { const b = host.getBoundingClientRect(); c.show(e.clientX - b.left, e.clientY - b.top, [`Rep ${r.rep}`, `Range ${Math.round(r.rom)}°`, `Closed ${Math.round(r.closedAngle)}°`, `Open ${Math.round(r.openAngle)}°`]); });
    bar.addEventListener("pointerleave", c.hide);
  });
}

export function speedChart(host, reps) {
  const top = niceMax(Math.max(...reps.map((r) => r.conSpeed)) * 1.2);
  const c = repAxes(host, reps, 240, 0, top, (v) => v.toFixed(2), "Lifting speed per rep");
  reps.forEach((r, i) => {
    const col = r.speedLoss >= 30 ? COLORS.bad : COLORS.ecc;
    const bar = el("rect", { x: c.x(i), y: c.y(r.conSpeed), width: c.w, height: c.y(0) - c.y(r.conSpeed), fill: col, rx: 3 }, c.svg);
    if (r.speedLoss > 0) txt(c.svg, c.x(i) + c.w / 2, c.y(r.conSpeed) - 5, `−${Math.round(r.speedLoss)}%`, { "text-anchor": "middle", class: "lab" });
    bar.addEventListener("pointermove", (e) => { const b = host.getBoundingClientRect(); c.show(e.clientX - b.left, e.clientY - b.top, [`Rep ${r.rep}`, `${r.conSpeed.toFixed(2)} m/s average`, `${r.peakSpeed.toFixed(2)} m/s peak`, `${r.speedLoss}% slower than best early rep`]); });
    bar.addEventListener("pointerleave", c.hide);
  });
}

// progress over sessions: points = [{date, value, label}]
export function progressChart(host, points, fmt, label) {
  const c = frame(host, 220, label, { t: 16, r: 14, b: 28, l: 44 });
  if (points.length < 1) return;
  const vals = points.map((p) => p.value);
  let y0 = Math.min(...vals), y1 = Math.max(...vals);
  if (y1 - y0 < 1e-6) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.15; y0 -= pad; y1 += pad;
  const x = (i) => points.length === 1 ? (c.m.l + c.W - c.m.r) / 2 : c.m.l + (i / (points.length - 1)) * (c.W - c.m.l - c.m.r);
  const y = linScale(y0, y1, c.H - c.m.b, c.m.t);
  const ticks = [y0, (y0 + y1) / 2, y1];
  yGrid(c, y, ticks, fmt);
  el("path", { d: points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.value)}`).join(""), fill: "none", stroke: COLORS.con, "stroke-width": 2.5 }, c.svg);
  points.forEach((p, i) => {
    const d = el("circle", { cx: x(i), cy: y(p.value), r: 5, fill: "#111", stroke: COLORS.con, "stroke-width": 2.5 }, c.svg);
    if (points.length <= 8 || i === 0 || i === points.length - 1) txt(c.svg, x(i), c.H - 8, p.date.slice(5), { "text-anchor": "middle", class: "ax" });
    d.addEventListener("pointermove", (e) => { const b = host.getBoundingClientRect(); c.show(e.clientX - b.left, e.clientY - b.top, [p.date, `${label}: ${fmt(p.value)}`, p.label]); });
    d.addEventListener("pointerleave", c.hide);
  });
}

// generic per-rep bar chart. rows need .rep; opts: {key, fmt, label, color(r), top(r)->text, tip(r)->lines, ref:{value,label}, y0}
export function barChart(host, rows, { key, fmt = (v) => String(v), label = "", color = () => COLORS.con, top, tip, ref, y0 = 0 }) {
  const vals = rows.map((r) => r[key]).filter(Number.isFinite);
  const hi = niceMax(Math.max(...vals, ref?.value ?? 0) * 1.18 || 1);
  const c = repAxes(host, rows, 240, y0, hi, fmt, label);
  rows.forEach((r, i) => {
    const v = r[key]; if (!Number.isFinite(v)) return;
    const bar = el("rect", { x: c.x(i), y: c.y(Math.max(y0, v)), width: c.w, height: Math.max(1, c.y(y0) - c.y(Math.max(y0, v))), fill: color(r), rx: 3 }, c.svg);
    const tt = top ? top(r) : fmt(v);
    if (tt) txt(c.svg, c.x(i) + c.w / 2, c.y(Math.max(y0, v)) - 5, tt, { "text-anchor": "middle", class: "lab" });
    if (tip) { bar.addEventListener("pointermove", (e) => { const b = host.getBoundingClientRect(); c.show(e.clientX - b.left, e.clientY - b.top, tip(r)); }); bar.addEventListener("pointerleave", c.hide); }
  });
  if (ref) {
    el("line", { x1: c.m.l, x2: c.W - c.m.r, y1: c.y(ref.value), y2: c.y(ref.value), stroke: COLORS.bad, "stroke-dasharray": "5 4", "stroke-width": 1.5 }, c.svg);
    txt(c.svg, c.m.l + 4, c.y(ref.value) - 5, ref.label, { "text-anchor": "start", class: "lab" });
  }
}
