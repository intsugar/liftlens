// In-browser pose tracking with MediaPipe Pose Landmarker. Nothing leaves the device.
// MediaPipe runtime from jsDelivr (pinned version), model from Google's official model storage.
import { FilesetResolver, PoseLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/vision_bundle.mjs";
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";

const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task";

let landmarker = null;

export async function loadModel(onStatus = () => {}) {
  if (landmarker) return landmarker;
  onStatus("Loading pose model…");
  const fileset = await FilesetResolver.forVisionTasks(WASM);
  const modelAssetPath = MODEL_URL;
  const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath, delegate },
    runningMode: "VIDEO", numPoses: 1,
    minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  try { landmarker = await make("GPU"); } catch (e) { console.warn("GPU delegate failed, using CPU", e); landmarker = await make("CPU"); }
  return landmarker;
}

function seek(video, time) {
  return new Promise((resolve) => {
    const done = () => { video.removeEventListener("seeked", done); resolve(); };
    video.addEventListener("seeked", done);
    video.currentTime = time;
  });
}

/**
 * Track every sampled frame of a video.
 * Returns {frames: [{t, lm, wlm}], width, height, duration}
 */
export async function trackVideo(video, { fps = 30, onProgress = () => {}, signal } = {}) {
  const lmk = await loadModel();
  const duration = video.duration;
  const width = video.videoWidth, height = video.videoHeight;
  const frames = [];
  const step = 1 / fps;
  let ts = 0;
  video.pause();
  for (let time = 0; time < duration - 1e-3; time += step) {
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    await seek(video, time);
    ts += 1000 / fps;  // detectForVideo needs strictly increasing timestamps
    const res = lmk.detectForVideo(video, ts);
    const lm = res.landmarks?.[0], wlm = res.worldLandmarks?.[0];
    frames.push({
      t: +time.toFixed(4),
      lm: lm ? lm.map((p) => [p.x, p.y, p.z, p.visibility ?? 1]) : null,
      wlm: wlm ? wlm.map((p) => [p.x, p.y, p.z]) : null,
    });
    onProgress(Math.min(1, time / duration), frames.length);
  }
  onProgress(1, frames.length);
  return { frames, width, height, duration };
}
