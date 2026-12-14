# LiftLens

Upload a video of one set and get a rep-by-rep breakdown of your lift: range of motion, tempo (lowering, turnaround, lifting), time under tension, speed, speed loss, a 0–100 form score per rep and coaching notes. You can also play the video back with an overlay or download it as an annotated video.

**Privacy:** everything runs in your browser. Your video is never uploaded anywhere, and saved sessions stay in your browser's local storage. The pose tracking library, Google MediaPipe, sends Google anonymous performance and usage metrics about the library, never your video or images. See [Google's privacy policy](https://policies.google.com/privacy).

## Use it

1. Open the site, pick the exercise, enter the load, and choose a video.
2. Press **Analyze video**. It tracks your body frame by frame, usually in under a minute on a recent phone or laptop.
3. Read the score, coach notes and charts. Tap the timeline or a table row to jump the video to that moment.
4. **Download analysis video** to save the overlay version, and **Save to history** to track progress across sessions.

### Filming tips
- Film side-on, at hip height, 2–3 m away, with the phone propped up or on a tripod. This gives the most accurate depth and lockout.
- Filming facing the camera also works: the app detects it automatically. Rep count and tempo stay exact, depth and lockout are judged more loosely, and squats and deadlifts get a knees-over-toes check.
- Setup moves (walking in, picking up or putting down the weight) are ignored automatically. If one slips through, trim the set in the app.
- Keep your whole body in frame for the whole set, in good light.
- One set per video. 1080p at 30 fps is plenty.

## Supported exercises
Dips, push-ups, bench press, overhead/shoulder press, skull crushers, pull-ups/chin-ups, cable rows/lat pulldown, barbell rows (bent-over), biceps curls, squats, dumbbell sumo squats, deadlifts, leg curls, Nordic curls, calf raises, and **box jumps**.

**Other (auto-detect)** covers anything not listed: it picks the joint that drives the movement (elbow, shoulder, knee or hip), works out whether it's a push or a pull, and scores tempo, range and consistency. Depth and lockout targets come from your own set, so they're less strict than for listed exercises.

**Box jumps** get their own analysis: jump count, dip depth, takeoff speed, hip rise, estimated box height, air time, landing softness, how quickly you stick the landing, and (when filmed from the front or behind) whether your knees cave in.

Each exercise is defined in `exercises.js` by the joint angle it tracks and its targets. Edit that file to add more exercises or change the targets.

## How it works
- **Pose tracking:** [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) (Google). The runtime loads from jsDelivr and the model from Google's model storage the first time (~10 MB). After that, the browser caches them.
- **Angles:** measured in 3D from the model's body landmarks, then smoothed.
- **Reps:** found from the low points of the main joint angle. Phases are split where the joint enters or leaves the last 7% of each rep's range.
- **Speed:** uses the model's estimate of your limb length as a ruler, so treat it as an estimate.
- **Score per rep (100 points):** lowering time vs your target (25), closed end/depth (25), open end/lockout (20), control/no bounce (15), full range kept (15).

Expect angles to be within roughly 5–10°. That's good for comparing your own reps and sessions, but it isn't lab-grade.

## Files
| File | What it does |
|---|---|
| `index.html`, `app.css` | Page and styles |
| `app.js` | UI: upload, results, player, export, history |
| `pose.js` | Loads MediaPipe and tracks each frame |
| `decode.js` | Reads MP4/MOV files directly and decodes them with WebCodecs (faster, and avoids black frames on some phones); mp4box.js from jsDelivr parses the file index |
| `analysis.js` | Angles, reps, phases, speed, scores, coach notes |
| `jumps.js` | Box-jump analysis |
| `exercises.js` | Exercise definitions and targets |
| `charts.js` | Charts |
| `overlay.js` | Video overlay, summary card, video export |

No build step and no server: any static host (GitHub Pages) serves it as is.

When you change a file, bump the `?v=` number on the `import` lines and in `index.html`. That way browsers load the new version right away instead of a cached copy.

*Not medical advice. Stop if anything hurts.*
