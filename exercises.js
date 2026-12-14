// Exercise presets. Each rep is detected from one joint angle.
//   joints:  [a, b, c] -> angle measured at b (MediaPipe landmark names, side picked automatically)
//   type:    "push" = angle closing is the lowering (eccentric), e.g. dips, squats
//            "pull" = angle closing is the lifting (concentric), e.g. curls, pull-ups
//   closed:  target for the closed end of each rep (deg). Push: bottom depth. Pull: squeeze.
//   open:    target for the open end (deg). Push: lockout. Pull: full stretch/extension.
//   track:   landmark whose up/down speed is reported (the body or the bar)
//   ruler:   segment used to turn pixels into metres (its real length comes from 3D landmarks)
//   extras:  extra live measurements to show
export const EXERCISES = {
  dips: {
    name: "Dips", joints: ["shoulder", "elbow", "wrist"], angleName: "Elbow", type: "push",
    closed: 90, open: 165, track: "shoulder", ruler: ["shoulder", "elbow"],
    extras: ["armTorso", "lean"], muscles: "Chest (lower pecs), triceps, front delts",
    closedLabel: "Depth", openLabel: "Lockout",
    cues: { lean: "Lean 30°+ with elbows slightly flared for more chest; stay upright for more triceps." },
  },
  pushups: {
    name: "Push-ups", joints: ["shoulder", "elbow", "wrist"], angleName: "Elbow", type: "push",
    closed: 90, open: 160, track: "shoulder", ruler: ["shoulder", "elbow"],
    extras: ["bodyLine"], muscles: "Chest, triceps, front delts, core",
    closedLabel: "Depth", openLabel: "Lockout",
  },
  bench: {
    name: "Bench press", joints: ["shoulder", "elbow", "wrist"], angleName: "Elbow", type: "push",
    closed: 90, open: 160, track: "wrist", ruler: ["shoulder", "elbow"],
    extras: [], muscles: "Chest, triceps, front delts",
    closedLabel: "Depth", openLabel: "Lockout",
  },
  ohp: {
    name: "Overhead / shoulder press", joints: ["shoulder", "elbow", "wrist"], angleName: "Elbow", type: "push",
    closed: 80, open: 160, track: "wrist", ruler: ["shoulder", "elbow"],
    startsBottom: true, sideAngle: "2d",   // rep = press then lower; 3D landmarks misread arms overhead
    extras: ["lean"], muscles: "Front & side delts, triceps, upper chest",
    closedLabel: "Depth", openLabel: "Lockout",
  },
  skullcrushers: {
    name: "Skull crushers", joints: ["shoulder", "elbow", "wrist"], angleName: "Elbow", type: "push",
    closed: 70, open: 150, track: "wrist", ruler: ["shoulder", "elbow"],
    extras: [], muscles: "Triceps (long head emphasis)",
    closedLabel: "Stretch", openLabel: "Lockout",
  },
  pullups: {
    name: "Pull-ups / chin-ups", joints: ["shoulder", "elbow", "wrist"], angleName: "Elbow", type: "pull",
    closed: 70, open: 155, track: "shoulder", ruler: ["shoulder", "elbow"],
    extras: ["armTorso"], muscles: "Lats, upper back, biceps",
    closedLabel: "Top squeeze", openLabel: "Dead hang",
  },
  rows: {
    name: "Cable rows / lat pulldown", joints: ["shoulder", "elbow", "wrist"], angleName: "Elbow", type: "pull",
    closed: 80, open: 150, track: "wrist", ruler: ["shoulder", "elbow"],
    extras: ["lean"], muscles: "Lats, mid back, rear delts, biceps",
    closedLabel: "Squeeze", openLabel: "Full stretch",
  },
  barbellrows: {
    name: "Barbell rows (bent-over)", joints: ["shoulder", "elbow", "wrist"], angleName: "Elbow", type: "pull",
    closed: 85, open: 155, track: "wrist", ruler: ["shoulder", "elbow"],
    extras: ["lean"], muscles: "Lats, mid back (rhomboids, traps), rear delts, biceps",
    closedLabel: "Squeeze", openLabel: "Full stretch",
  },
  curls: {
    name: "Biceps curls", joints: ["shoulder", "elbow", "wrist"], angleName: "Elbow", type: "pull",
    closed: 55, open: 150, track: "wrist", ruler: ["shoulder", "elbow"],
    extras: ["elbowDrift"], muscles: "Biceps, brachialis",
    closedLabel: "Squeeze", openLabel: "Full stretch",
  },
  squats: {
    name: "Squats", joints: ["hip", "knee", "ankle"], angleName: "Knee", type: "push",
    closed: 90, open: 160, track: "hip", ruler: ["hip", "knee"],
    extras: ["lean"], muscles: "Quads, glutes, adductors",
    closedLabel: "Depth", openLabel: "Lockout",
  },
  sumosquats: {
    name: "Dumbbell sumo squats", joints: ["hip", "knee", "ankle"], angleName: "Knee", type: "push",
    closed: 90, open: 160, track: "wrist", ruler: ["hip", "knee"],
    extras: ["lean"], muscles: "Glutes, adductors (inner thighs), quads",
    closedLabel: "Depth", openLabel: "Lockout",
  },
  deadlifts: {
    name: "Deadlifts", joints: ["shoulder", "hip", "knee"], angleName: "Hip", type: "push",
    closed: 100, open: 165, track: "wrist", ruler: ["hip", "knee"],
    extras: ["lean"], muscles: "Glutes, hamstrings, back extensors",
    closedLabel: "Hinge depth", openLabel: "Hip lockout",
  },
  legcurls: {
    name: "Leg curls", joints: ["hip", "knee", "ankle"], angleName: "Knee", type: "pull",
    closed: 70, open: 155, track: "ankle", ruler: ["hip", "knee"],
    extras: [], muscles: "Hamstrings",
    closedLabel: "Squeeze", openLabel: "Full stretch",
  },
  nordics: {
    name: "Nordic curls", joints: ["hip", "knee", "ankle"], angleName: "Knee", type: "pull",
    closed: 100, open: 150, track: "shoulder", ruler: ["hip", "knee"],
    extras: [], muscles: "Hamstrings (eccentric)",
    closedLabel: "Top", openLabel: "Lowered",
  },
  boxjumps: {
    name: "Box jumps", joints: ["hip", "knee", "ankle"], angleName: "Knee", type: "jump",
    closed: 120, open: 165, track: "hip", ruler: ["hip", "knee"],
    extras: [], muscles: "Glutes, quads, calves: explosive power",
    closedLabel: "Dip", openLabel: "Landing",
  },
  calfraises: {
    name: "Calf raises", joints: ["knee", "ankle", "foot"], angleName: "Ankle", type: "push",
    closed: 70, open: 120, track: "ankle", ruler: ["knee", "ankle"], minRom: 12,
    extras: [], muscles: "Calves (gastrocnemius, soleus)",
    closedLabel: "Stretch", openLabel: "Top",
  },
  // Anything not listed: the analysis picks the joint that moves most and whether it's a push or a pull,
  // then fills in these fields (see resolveOther in analysis.js).
  other: {
    name: "Other (auto-detect)", joints: ["shoulder", "elbow", "wrist"], angleName: "Joint", type: "push",
    closed: 0, open: 180, track: "wrist", ruler: ["shoulder", "elbow"], other: true,
    extras: [], muscles: "Depends on the exercise",
    closedLabel: "Bottom", openLabel: "Top",
  },
};

// MediaPipe Pose landmark indices
export const LM = {
  nose: 0,
  left: { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27, heel: 29, foot: 31 },
  right: { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28, heel: 30, foot: 32 },
};
