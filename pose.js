// In-browser pose tracking with MediaPipe Pose Landmarker. Nothing leaves the device.
// MediaPipe runtime from jsDelivr (pinned version), model from Google's official model storage.
import { FilesetResolver, PoseLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs";
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task";
const MAX_SIDE = 960;            // frames are downscaled to this before tracking (faster, same accuracy)

let fileset = null, landmarker = null, delegate = "GPU", lastTs = 0;

async function create() {
  fileset ??= await FilesetResolver.forVisionTasks(WASM);
  const make = (d) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_URL, delegate: d },
    runningMode: "VIDEO", numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  try { landmarker = await make(delegate); }
  catch (e) { console.warn("GPU delegate failed, using CPU", e); delegate = "CPU"; landmarker = await make("CPU"); }
  return landmarker;
}

export async function loadModel() {
  return landmarker ?? create();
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
  let rate = 0.75, busy = 0, lastT = -1, lastFrames = 0, done = false;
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
      if (t > lastT + 1e-4) {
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
      else if (busy < frameMs * 0.5 && rate < 1) rate = Math.min(1, rate * 1.15);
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
export async function trackVideo(srcVideo, { fps = 30, onProgress = () => {}, signal } = {}) {
  let lmk = await loadModel();
  // A dedicated element that stays "rendered" (hidden elements may never decode frames on some devices).
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.preload = "auto"; video.src = srcVideo.currentSrc || srcVideo.src;
  video.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1";
  document.body.appendChild(video);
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
    let failed = 0, streak = 0, empty = 0;
    // run the model on whatever frame is in `video` right now
    const detect = async (time) => {
      if (!(video.videoWidth && video.readyState >= 2)) { empty++; return { t: time, lm: null, wlm: null }; }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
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
        if (streak >= 8) throw new Error("Pose tracking keeps failing on this video. Try re-exporting it as a 1080p H.264 MP4, or use another browser.");
        lmk = await reset(streak >= 3);   // fall back to CPU if the GPU path keeps failing
        return { t: time, lm: null, wlm: null };
      }
    };

    let raw = video.requestVideoFrameCallback
      ? await trackByPlaying(video, duration, fps, detect, onProgress, signal)
      : await trackBySeeking(video, duration, fps, detect, onProgress, signal);
    const frames = resample(raw, duration, fps);
    if (frames.length && empty / frames.length > 0.5) throw new Error("Most frames of this video couldn't be decoded. Re-export it as a 1080p H.264 MP4 and try again.");
    if (frames.length && frames.every((f) => !f.lm)) throw new Error("No person was found in the video. Make sure your whole body is in frame and well lit.");
    onProgress(1, frames.length);
    return { frames, width: W0, height: H0, duration, failed };
  } finally {
    video.removeAttribute("src"); video.load(); video.remove();
  }
}
