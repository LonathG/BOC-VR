// Behaviour cues for the customer avatar in Unity (emotion, intensity, gesture, facial expression, eye contact).
//
// No extra AI request: the cues are extra fields in the mood rating that emotion.js already makes once per
// trainee turn. Everything the model returns is validated here against fixed vocabularies and against the
// gradual "upset" state, so a bad or missing value falls back to a cue derived from the mood instead of
// making the avatar jump. Unity validates again and does all the actual animation.

const EMOTIONS = ["neutral", "happy", "satisfied", "confused", "concerned", "frustrated", "annoyed", "angry", "impatient", "relieved"];

// Gestures Unity knows how to perform (body clips and/or procedural head motion). Keep in sync with
// BOC_VR/Assets/Scripts/Avatar/CustomerBehavior.cs (Gesture enum).
const GESTURES = [
  "none",
  "nod",                    // agreeing / understanding
  "head_shake",             // disagreeing / disbelief
  "head_tilt",              // puzzled
  "open_palm_questioning",  // "what do you mean?"
  "shrug",                  // "I don't know" / resignation
  "hand_on_chest",          // sincere / relieved
  "check_watch",            // impatient
  "arms_crossed",           // closed, unconvinced
  "rub_forehead",           // stressed, confused
  "point_at_counter",       // insisting on a fact ("the receipt says...")
  "wave_off",               // dismissive annoyance
  "thinking",               // hand to chin, considering
  "small_laugh",            // relief / light moment
];

// Emotions believable at each upset level (0 relaxed .. 100 very upset). The model picks the shade,
// the state machine in emotion.js keeps it gradual.
function allowedEmotions(upset, resolved) {
  if (upset >= 75) return ["frustrated", "angry", "annoyed", "impatient", "concerned"];
  if (upset >= 50) return ["impatient", "annoyed", "frustrated", "concerned", "confused"];
  if (upset >= 35) return ["neutral", "confused", "concerned", "impatient", "annoyed", "relieved"];
  return resolved ? ["satisfied", "relieved", "happy", "neutral"] : ["neutral", "relieved", "satisfied", "confused", "concerned", "happy"];
}

// Default cue for each existing mood label (used at session start and whenever the model's cue is invalid).
const LABEL_DEFAULT = {
  calm: "neutral", confused: "confused", impatient: "impatient",
  frustrated: "frustrated", worried: "concerned", satisfied: "satisfied",
};

function defaultFor(mood) {
  const emotion = LABEL_DEFAULT[mood.label] || "neutral";
  return {
    emotion,
    intensity: intensityFromUpset(mood.upset, emotion),
    gesture: "none",
    facialExpression: emotion,
    eyeContact: true,
  };
}

function intensityFromUpset(upset, emotion) {
  // Positive emotions grow as upset falls; negative ones with upset.
  const positive = emotion === "satisfied" || emotion === "relieved" || emotion === "happy" || emotion === "neutral";
  const v = positive ? (100 - upset) / 100 : upset / 100;
  return Math.round(Math.max(0.2, Math.min(1, v)) * 100) / 100;
}

// JSON-schema fragment merged into the mood rating schema (strict mode: every field required).
const SCHEMA_PROPERTIES = {
  emotion: { type: "string", enum: EMOTIONS, description: "How the customer feels right after the employee's latest reply" },
  intensity: { type: "number", description: "0.0 barely visible .. 1.0 very strong. Usually 0.3-0.7; be subtle, not theatrical." },
  gesture: { type: "string", enum: GESTURES, description: "One natural body reaction for the customer's next reply, or none. Use none often." },
  facialExpression: { type: "string", enum: EMOTIONS, description: "Face to show; usually the same as emotion" },
  eyeContact: { type: "boolean", description: "false only if the customer would briefly look away (embarrassed, thinking, upset)" },
};

const SCHEMA_GUIDE =
  " Also choose the customer's visible behaviour for their next reply: emotion, intensity (subtle, usually 0.3-0.7)," +
  " one gesture or none (use none for about half the turns), facial expression and whether they keep eye contact." +
  " Keep it consistent with the mood change: a good answer makes the customer calmer, not suddenly happy.";

/** Validate a model cue against vocabularies and the current mood; fill gaps from the mood. */
function validate(raw, mood, previous) {
  const fallback = defaultFor(mood);
  const out = { ...fallback };
  if (!raw || typeof raw !== "object") return { cue: out, fixed: ["missing"] };
  const fixed = [];
  const allowed = allowedEmotions(mood.upset, mood.resolved);

  if (EMOTIONS.includes(raw.emotion) && allowed.includes(raw.emotion)) out.emotion = raw.emotion;
  else fixed.push("emotion " + raw.emotion);

  if (typeof raw.intensity === "number" && isFinite(raw.intensity)) out.intensity = Math.max(0, Math.min(1, raw.intensity));
  else { fixed.push("intensity"); out.intensity = intensityFromUpset(mood.upset, out.emotion); }
  // Avoid abrupt jumps: intensity moves at most 0.35 per turn when the emotion stays the same.
  if (previous && previous.emotion === out.emotion) {
    const d = out.intensity - previous.intensity;
    if (Math.abs(d) > 0.35) out.intensity = Math.round((previous.intensity + Math.sign(d) * 0.35) * 100) / 100;
  }

  if (GESTURES.includes(raw.gesture)) out.gesture = raw.gesture; else fixed.push("gesture " + raw.gesture);
  // Repeating the same big gesture every turn looks robotic.
  if (previous && out.gesture !== "none" && out.gesture === previous.gesture && out.gesture !== "nod") out.gesture = "none";

  out.facialExpression = EMOTIONS.includes(raw.facialExpression) && allowed.includes(raw.facialExpression) ? raw.facialExpression : out.emotion;
  out.eyeContact = typeof raw.eyeContact === "boolean" ? raw.eyeContact : true;
  return { cue: out, fixed };
}

module.exports = { EMOTIONS, GESTURES, SCHEMA_PROPERTIES, SCHEMA_GUIDE, defaultFor, validate, allowedEmotions };
