// In-browser pose tracking with MediaPipe Pose Landmarker. Nothing leaves the device.
// MediaPipe runtime from jsDelivr (pinned version), model from Google's official model storage.
import { FilesetResolver, PoseLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs";
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const MODELS = {
  full: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
  lite: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task",
};
import { canDecode, decodeVideo, drawRotated, openMp4 } from "./decode.js?v=12";
const MAX_SIDE = 960;            // frames are downscaled to this before tracking (faster, same accuracy)

let fileset = null, landmarker = null, delegate = "GPU", lastTs = 0, variant = "full";

async function create() {
  fileset ??= await FilesetResolver.forVisionTasks(WASM);
  const make = (d) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODELS[variant], delegate: d },
    runningMode: "VIDEO", numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  try { landmarker = await make(delegate); }
  catch (e) { console.warn("GPU delegate failed, using CPU", e); delegate = "CPU"; landmarker = await make("CPU"); }
  return landmarker;
}

// kind: "full" (most accurate) or "lite" (fast mode)
export async function loadModel(kind = variant) {
  if (landmarker && kind === variant) return landmarker;
  if (landmarker) { try { landmarker.close(); } catch (_) { /* ignore */ } landmarker = null; }
  variant = kind;
  return create();
}

// A fresh graph after an error: MediaPipe stays broken once a frame fails.
async function reset(switchToCpu = false) {
  try { landmarker?.close(); } catch (_) { /* ignore */ }
  landmarker = null;
  if (switchToCpu) delegate = "CPU";
  return create();
}

// MediaPipe needs strictly increasing timestamps for the lifetime of the landmarker,
// across videos too.
const nextTs = () => (lastTs = Math.max(lastTs + 1, Math.floor(performance.now())));

function seek(video, time) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; video.removeEventListener("seeked", onSeeked); resolve(); } };
    const onSeeked = () => {
      // wait until the new frame is actually decoded and presented
      if (video.requestVideoFrameCallback) { video.requestVideoFrameCallback(() => finish()); setTimeout(finish, 300); }
      else finish();
    };
    video.addEventListener("seeked", onSeeked);
    setTimeout(finish, 3000);                // never hang on a stuck seek
    video.currentTime = time;
  });
}

// Fast path: play the video (hidden) a bit slower than real time and track each frame as it is shown.
// Speed adapts so the model keeps up with the frames; no costly per-frame seeking.
async function trackByPlaying(video, duration, fps, detect, onProgress, signal) {
  const out = [];
  const maxRate = fps < 30 ? 2 : 1;        // fast mode skips frames, so the video can play faster
  let rate = fps < 30 ? 1.25 : 0.75, busy = 0, lastT = -1, lastFrames = 0, done = false;
  video.currentTime = 0;
  await new Promise((r) => (video.readyState >= 2 && video.currentTime === 0 ? r() : video.addEventListener("seeked", r, { once: true })));
  video.playbackRate = rate;
  return new Promise((resolve, reject) => {
    let watchdog;
    const finish = (err) => {
      if (done) return; done = true;
      clearInterval(watchdog); video.pause();
      document.removeEventListener("visibilitychange", onVis);
      err ? reject(err) : resolve(out);
    };
    // background tabs throttle video: pause while hidden, resume when visible
    const onVis = () => { if (document.hidden) video.pause(); else if (!done) video.play().catch(() => {}); };
    document.addEventListener("visibilitychange", onVis);
    const onFrame = async (_now, meta) => {
      if (done) return;
      if (signal?.aborted) return finish(new DOMException("Cancelled", "AbortError"));
      const t = meta.mediaTime;
      if (t >= lastT + 1 / fps - 0.008) {
        const a = performance.now();
        try { out.push(await detect(t)); } catch (e) { return finish(e); }
        busy = 0.8 * busy + 0.2 * (performance.now() - a);
        lastT = t;
        onProgress(Math.min(0.999, t / duration), out.length);
      }
      if (!done) video.requestVideoFrameCallback(onFrame);
    };
    video.requestVideoFrameCallback(onFrame);
    video.addEventListener("ended", () => finish(), { once: true });
    // every second: slow down if frames are being skipped, speed up if there's headroom
    watchdog = setInterval(() => {
      if (document.hidden || done) return;
      const got = out.length - lastFrames; lastFrames = out.length;
      const frameMs = 1000 / fps / rate;
      if (busy > frameMs * 0.9 && rate > 0.25) rate = Math.max(0.25, rate * 0.8);
      else if (busy < frameMs * 0.5 && rate < maxRate) rate = Math.min(maxRate, rate * 1.15);
      video.playbackRate = rate;
      if (got === 0 && !video.paused && video.currentTime >= duration - 0.05) finish();
      if (got === 0 && video.paused && !document.hidden) video.play().catch(() => {});
    }, 1000);
    video.play().catch((e) => finish(new Error("The browser blocked playback of the video (" + e.message + "). Tap Analyze again.")));
  });
}

// Fallback for browsers without requestVideoFrameCallback: seek to each frame.
async function trackBySeeking(video, duration, fps, detect, onProgress, signal) {
  const out = [];
  for (let time = 0; time < duration - 1e-3; time += 1 / fps) {
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    await seek(video, time);
    out.push(await detect(time));
    onProgress(Math.min(1, time / duration), out.length);
  }
  return out;
}

// Copies a video frame through WebGL (the path the pose model itself uses), for browsers whose
// 2D canvas returns black frames from video.
function makeGlCopier(w, h) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("webgl", { preserveDrawingBuffer: true, premultipliedAlpha: false });
  if (!g) throw new Error("no WebGL");
  const sh = (type, src) => { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); return s; };
  const p = g.createProgram();
  g.attachShader(p, sh(g.VERTEX_SHADER, "attribute vec2 a;varying vec2 v;void main(){v=vec2((a.x+1.)/2.,(1.-a.y)/2.);gl_Position=vec4(a,0.,1.);}"));
  g.attachShader(p, sh(g.FRAGMENT_SHADER, "precision mediump float;varying vec2 v;uniform sampler2D t;void main(){gl_FragColor=texture2D(t,v);}"));
  g.linkProgram(p); g.useProgram(p);
  const b = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, b);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
  const loc = g.getAttribLocation(p, "a"); g.enableVertexAttribArray(loc); g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
  const tex = g.createTexture(); g.bindTexture(g.TEXTURE_2D, tex);
  for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
  g.viewport(0, 0, w, h);
  return { canvas: c, copy: (video) => { g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, video); g.drawArrays(g.TRIANGLE_STRIP, 0, 4); } };
}

// Put frames on an even time grid (what the analysis expects), interpolating between captured frames.
function resample(raw, duration, fps) {
  raw = raw.filter((f) => Number.isFinite(f.t)).sort((a, b) => a.t - b.t);
  const out = [];
  if (!raw.length) return out;
  let j = 0;
  for (let t = 0; t <= duration - 1e-3; t += 1 / fps) {
    while (j < raw.length - 2 && raw[j + 1].t < t) j++;
    const a = raw[j], b = raw[Math.min(j + 1, raw.length - 1)];
    const near = Math.abs(a.t - t) <= Math.abs(b.t - t) ? a : b;
    let lm = null, wlm = null;
    if (a.lm && b.lm && b.t > a.t && t >= a.t && t <= b.t && b.t - a.t < 0.15) {
      const w = (t - a.t) / (b.t - a.t);
      lm = a.lm.map((p, i) => p.map((v, k) => v + (b.lm[i][k] - v) * w));
      wlm = a.wlm && b.wlm ? a.wlm.map((p, i) => p.map((v, k) => v + (b.wlm[i][k] - v) * w)) : near.wlm;
    } else if (Math.abs(near.t - t) < 0.1) { lm = near.lm; wlm = near.wlm; }
    out.push({ t: +t.toFixed(4), lm, wlm });
  }
  return out;
}

/**
 * Track every sampled frame of a video.
 * Returns {frames: [{t, lm, wlm}], width, height, duration, failed}
 */
export async function trackVideo(srcVideo, { fps = 30, fast = false, onProgress = () => {}, signal, container, file } = {}) {
  // Fast mode keeps the full model (the lite one misses reps) and tracks every other frame instead.
  let lmk = await loadModel("full");
  if (fast) fps = Math.min(fps, 15);
  // A dedicated, visible element: phone browsers may not decode or paint frames of a hidden video.
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = srcVideo.currentSrc || srcVideo.src;
  video.setAttribute("muted", ""); video.setAttribute("playsinline", "");
  if (container) { video.className = "track-preview"; container.replaceChildren(video); }
  else { video.style.cssText = "position:fixed;left:0;bottom:0;width:120px;height:auto;opacity:0.02;pointer-events:none;z-index:-1"; document.body.appendChild(video); }
  try {
    await new Promise((res, rej) => {
      if (video.readyState >= 2) return res();
      video.addEventListener("loadeddata", res, { once: true });
      video.addEventListener("error", () => rej(new Error("This browser can't decode this video. Try Chrome or Safari, or re-export it as H.264 MP4.")), { once: true });
    });
    const W0 = video.videoWidth, H0 = video.videoHeight;
    if (!W0 || !H0) throw new Error("This browser loaded the video but can't decode its picture (often HEVC/H.265 on Firefox or older PCs). Try Chrome or Safari, or re-export it as H.264 MP4.");
    const k = Math.min(1, MAX_SIDE / Math.max(W0, H0));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(W0 * k); canvas.height = Math.round(H0 * k);
    const ctx = canvas.getContext("2d", { willReadFrequently: false });

    const duration = video.duration;
    let failed = 0, streak = 0, empty = 0, blank = 0, checked = 0;
    const probe = document.createElement("canvas"); probe.width = probe.height = 16;
    const pctx = probe.getContext("2d", { willReadFrequently: true });
    // A frame that drew as solid black (or fully transparent) = the browser gave us nothing.
    // Only dark frames count: privacy protections (e.g. Firefox anti-fingerprinting) can make pixel reads
    // come back as flat white even though the picture is fine, and that must not stop the tracking.
    let unreadable = 0;
    const isBlank = () => {
      pctx.clearRect(0, 0, 16, 16);
      pctx.drawImage(canvas, 0, 0, 16, 16);
      let d;
      try { d = pctx.getImageData(0, 0, 16, 16).data; } catch (_) { unreadable++; return false; }
      let mn = 765, mx = 0, sum = 0, alpha = 0;
      for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2]; mn = Math.min(mn, v); mx = Math.max(mx, v); sum += v; alpha += d[i + 3]; }
      const flat = mx - mn < 12, dark = sum / 256 < 60 || alpha / 256 < 10;
      if (flat && !dark) unreadable++;
      return flat && dark;
    };
    const blankErr = () => Object.assign(new Error("blank frames"), { blank: true });
    // run the model on the picture currently in `canvas`
    const detectCanvas = async (time) => {
      // check every frame at first, then every 10th; all-black start = this method doesn't work here, stop now
      if ((checked < 12 || checked % 10 === 0) && isBlank()) blank++;
      checked++;
      if (checked === 12 && blank === 12) throw blankErr();
      try {
        const res = lmk.detectForVideo(canvas, nextTs());
        streak = 0;
        return {
          t: time,
          lm: res.landmarks?.[0] ? res.landmarks[0].map((p) => [p.x, p.y, p.z, p.visibility ?? 1]) : null,
          wlm: res.worldLandmarks?.[0] ? res.worldLandmarks[0].map((p) => [p.x, p.y, p.z]) : null,
        };
      } catch (e) {
        console.warn("Frame", time.toFixed(2), "failed:", e);
        failed++; streak++;
        if (streak >= 8) throw Object.assign(new Error("Pose tracking keeps failing on this video. Try re-exporting it as a 1080p H.264 MP4, or use another browser."), { fatal: true });
        lmk = await reset(streak >= 3);   // fall back to CPU if the GPU path keeps failing
        return { t: time, lm: null, wlm: null };
      }
    };
    // from the <video> element (play / seek modes)
    // Ways to copy the current video frame into the canvas. Some phone browsers return black from one
    // and a real picture from another, so on black frames we try the others and keep the first that works.
    let gl = null;
    const grabbers = {
      draw: async () => { ctx.drawImage(video, 0, 0, canvas.width, canvas.height); },
      bitmap: async () => {
        const bm = await createImageBitmap(video, { resizeWidth: canvas.width, resizeHeight: canvas.height });
        ctx.drawImage(bm, 0, 0); bm.close?.();
      },
      webgl: async () => {
        gl ??= makeGlCopier(canvas.width, canvas.height);
        gl.copy(video); ctx.drawImage(gl.canvas, 0, 0, canvas.width, canvas.height);
      },
    };
    let grab = "draw";
    const detect = async (time) => {
      if (!(video.videoWidth && video.readyState >= 2)) { empty++; return { t: time, lm: null, wlm: null }; }
      await grabbers[grab]();
      if (checked < 12 && isBlank()) {
        for (const g of Object.keys(grabbers)) {
          if (g === grab) continue;
          try { await grabbers[g](); if (!isBlank()) { console.warn("Frame grab: switching to", g); grab = g; break; } }
          catch (e) { console.warn("Frame grab", g, "failed:", e); }
        }
      }
      return detectCanvas(time);
    };
    // straight from the file (decode mode): frames are drawn into the visible canvas preview
    const trackByDecoding = async () => {
      const out = [];
      if (container) { canvas.className = "track-preview"; container.replaceChildren(canvas); }
      await decodeVideo(file, {
        fps, signal,
        onFrame: async (frame, t) => {
          drawRotated(ctx, frame, rot, canvas.width, canvas.height);
          out.push(await detectCanvas(t));
          if ((out.length & 7) === 0) await new Promise((res) => setTimeout(res, 0));   // let the page repaint
        },
        onProgress: (p) => onProgress(p, out.length),
      });
      return out;
    };
    // rotation must be known before the first frame is drawn
    let rot = 0;

    const modes = [];
    if (canDecode(file)) modes.push("decode");
    if (video.requestVideoFrameCallback) modes.push("play");
    modes.push("seek");
    const force = new URLSearchParams(location.search).get("track");   // ?track=play|seek|decode (support/testing)
    if (force && modes.includes(force)) modes.splice(0, modes.length, force);
    const found = (r) => r.filter((f) => f.lm).length / Math.max(1, r.length);
    const tried = [];
    let raw = [], mode = modes[0];
    for (let m = 0; m < modes.length; m++) {
      mode = modes[m];
      failed = 0; streak = 0; empty = 0; blank = 0; checked = 0;
      if (m > 0) onProgress(0, 0, "Retrying in compatibility mode…");
      if (mode === "decode") {
        try { rot = (await openMp4(file)).rotation; }
        catch (e) { tried.push(`decode: ${e.message}`); console.warn("WebCodecs path unavailable:", e); continue; }
      } else if (container && video.parentNode !== container) { video.className = "track-preview"; container.replaceChildren(video); }
      try {
        raw = mode === "decode" ? await trackByDecoding()
          : mode === "play" ? await trackByPlaying(video, duration, fps, detect, onProgress, signal)
          : await trackBySeeking(video, duration, fps, detect, onProgress, signal);
      } catch (e) {
        if (e.name === "AbortError" || e.fatal) throw e;
        tried.push(`${mode}: ${e.blank ? "blank" : e.message}`); console.warn(mode, "failed:", e);
        raw = []; continue;
      }
      if (found(raw) >= 0.05) break;
      const blankFrac = blank / Math.max(1, Math.min(checked, 12) + Math.floor(Math.max(0, checked - 12) / 10));
      if (blankFrac > 0.5) { tried.push(`${mode}: blank`); raw = []; continue; }
      // real pictures but nobody found: the phone's GPU path may have failed silently -> CPU, same mode, once
      if (delegate === "GPU") {
        tried.push(`${mode}: no pose on GPU`);
        lmk = await reset(true); failed = 0; streak = 0; empty = 0; blank = 0; checked = 0;
        onProgress(0, 0, "Retrying on the CPU…");
        raw = mode === "decode" ? await trackByDecoding()
          : mode === "play" ? await trackByPlaying(video, duration, fps, detect, onProgress, signal)
          : await trackBySeeking(video, duration, fps, detect, onProgress, signal);
      }
      break;
    }
    const frames = resample(raw, duration, 30);   // always analyse on a 30 fps grid (fast mode interpolates)
    const diag = [...tried, `${mode}, ${delegate}, grab ${grab}${unreadable ? ", pixels unreadable" : ""}`].join("; ");
    if (frames.length && empty / frames.length > 0.5) throw new Error("Most frames of this video couldn't be decoded. Re-export it as a 1080p H.264 MP4 and try again.");
    const ff = /Firefox/i.test(navigator.userAgent);
    if (!raw.length && tried.every((x) => /blank/.test(x))) throw new Error(ff
      ? `Firefox on this device won't hand the video's picture to the app (every frame came back black). Please open LiftLens in Chrome instead. (Details for support: ${diag})`
      : `This browser won't hand over the video's picture (every frame came back black). Try Chrome, or re-export the video as 1080p H.264. (Details for support: ${diag})`);
    if (!raw.length) throw new Error(`Couldn't read frames from this video. Re-export it as a 1080p H.264 MP4 and try again. (Details for support: ${diag})`);
    if (frames.length && frames.every((f) => !f.lm) && unreadable) throw new Error(ff
      ? `Firefox's privacy protection is blocking the app from reading the video frames. Tap the shield icon next to the address bar, turn off Enhanced Tracking Protection for this site, reload and try again. Or open LiftLens in Chrome. (Details for support: ${diag})`
      : `This browser's privacy protection is blocking the app from reading the video frames. Allow this site in your privacy/fingerprinting settings, or use Chrome. (Details for support: ${diag})`);
    if (frames.length && frames.every((f) => !f.lm)) throw new Error(`No person was found in the video. Make sure your whole body is in frame and well lit. (Details for support: ${diag})`);
    onProgress(1, frames.length);
    return { frames, width: W0, height: H0, duration, failed, diag };
  } finally {
    video.removeAttribute("src"); video.load(); video.remove();
  }
}
