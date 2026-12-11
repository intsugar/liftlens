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

    const duration = video.duration, step = 1 / fps, frames = [];
    let failed = 0, streak = 0, empty = 0;
    for (let time = 0; time < duration - 1e-3; time += step) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      await seek(video, time);
      let lm = null, wlm = null;
      if (video.videoWidth && video.readyState >= 2) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        try {
          const res = lmk.detectForVideo(canvas, nextTs());
          lm = res.landmarks?.[0] ? res.landmarks[0].map((p) => [p.x, p.y, p.z, p.visibility ?? 1]) : null;
          wlm = res.worldLandmarks?.[0] ? res.worldLandmarks[0].map((p) => [p.x, p.y, p.z]) : null;
          streak = 0;
        } catch (e) {
          console.warn("Frame", time.toFixed(2), "failed:", e);
          failed++; streak++;
          if (streak >= 8) throw new Error("Pose tracking keeps failing on this video. Try re-exporting it as a 1080p H.264 MP4, or use another browser.");
          lmk = await reset(streak >= 3);   // fall back to CPU if the GPU path keeps failing
        }
      } else empty++;
      frames.push({ t: +time.toFixed(4), lm, wlm });
      onProgress(Math.min(1, time / duration), frames.length);
    }
    if (frames.length && empty / frames.length > 0.5) throw new Error("Most frames of this video couldn't be decoded. Re-export it as a 1080p H.264 MP4 and try again.");
    if (frames.length && frames.every((f) => !f.lm)) throw new Error("No person was found in the video. Make sure your whole body is in frame and well lit.");
    onProgress(1, frames.length);
    return { frames, width: W0, height: H0, duration, failed };
  } finally {
    video.removeAttribute("src"); video.load(); video.remove();
  }
}
