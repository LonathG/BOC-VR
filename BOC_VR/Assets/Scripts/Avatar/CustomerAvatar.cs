using System;
using System.Collections.Generic;
using UnityEngine;
using BOC.Voice;

namespace BOC.Avatar
{
    /// <summary>
    /// Makes the AI customer behave like a person at the counter, from signals the voice pipeline already has:
    ///  - Lip sync from the voice audio (LipSyncAnalyzer -> FaceRig).
    ///  - Emotion (10 emotions, with intensity) from the backend's behaviour cues, which come out of the
    ///    existing mood rating call. If cues are missing it falls back to the six mood labels. Emotions blend
    ///    smoothly into face, posture, head and gaze.
    ///  - Interaction state: Waiting, Idle, Listening, Thinking, Speaking, Reacting, Completed.
    ///  - Gestures requested by the AI, validated against a fixed vocabulary. Head gestures are procedural
    ///    and work on any rig; hand and arm gestures play on the Animator's upper-body layer.
    ///  - Blinking, eye contact with the trainee's headset with natural look-aways, breathing and head
    ///    motion while talking.
    /// No extra AI or network calls. One component per customer. It is not tied to one avatar: FaceRig and
    /// Humanoid bones are discovered at runtime, and CustomerProfile sets the look and temperament.
    /// </summary>
    [DefaultExecutionOrder(200)]
    public class CustomerAvatar : MonoBehaviour
    {
        [Header("Wiring (auto-found when empty)")]
        public ConversationManager conversation;
        public LipSyncAnalyzer lipSync;
        public FaceRig face;
        public Animator animator;
        [Tooltip("What the customer looks at. Empty = the main camera (the trainee's headset).")]
        public Transform lookTarget;
        public CustomerProfile profile;

        [Header("Bones (Humanoid avatars are found automatically)")]
        public Transform head;
        public Transform neck;
        public Transform chest;
        public Transform leftEye;
        public Transform rightEye;

        [Header("Expression")]
        [Range(0f, 1.6f)] public float expressionStrength = 1f;
        [Tooltip("Seconds to blend to a new emotion.")]
        public float emotionBlendTime = 1.2f;

        [Header("Gaze and head")]
        [Range(0f, 1f)] public float headLookWeight = 0.55f;
        public float maxHeadYaw = 40f;
        public float maxHeadPitch = 20f;
        public float maxEyeAngle = 25f;
        [Tooltip("Head bob while talking, degrees at full loudness.")]
        public float talkHeadMotion = 3.5f;
        [Range(0.5f, 1f)] public float eyeContactShare = 0.85f;
        public bool proceduralIdle = true;

        [Header("Blinking")]
        public Vector2 blinkInterval = new Vector2(2.2f, 5.5f);
        public float blinkDuration = 0.14f;
        public float blinkRate = 1f;

        [Header("Read only")]
        public InteractionState state = InteractionState.Waiting;
        public Emotion emotion = Emotion.Neutral;
        public Emotion faceEmotion = Emotion.Neutral;
        [Range(0f, 1f)] public float intensity = 0.4f;
        public Posture posture = Posture.Relaxed;
        public bool eyeContact = true;
        public bool speaking;
        public float speechLevel;
        public string lastCue = "";
        public string moodName = "neutral";

        public event Action<InteractionState, InteractionState> StateChanged;
        public event Action<Emotion> EmotionChanged;

        // Face per emotion: Smile, Frown, BrowInnerUp, BrowDown, BrowOuterUp, Squint, Wide, Sneer, Press
        private static readonly float[][] Faces =
        {
            /* Neutral    */ new[] { 0.08f, 0.00f, 0.05f, 0.00f, 0.05f, 0.05f, 0.00f, 0.00f, 0.00f },
            /* Happy      */ new[] { 0.70f, 0.00f, 0.05f, 0.00f, 0.15f, 0.35f, 0.00f, 0.00f, 0.00f },
            /* Satisfied  */ new[] { 0.50f, 0.00f, 0.08f, 0.00f, 0.10f, 0.22f, 0.00f, 0.00f, 0.00f },
            /* Confused   */ new[] { 0.00f, 0.12f, 0.55f, 0.15f, 0.30f, 0.18f, 0.05f, 0.00f, 0.10f },
            /* Concerned  */ new[] { 0.00f, 0.30f, 0.75f, 0.00f, 0.10f, 0.00f, 0.20f, 0.00f, 0.15f },
            /* Frustrated */ new[] { 0.00f, 0.45f, 0.10f, 0.70f, 0.00f, 0.30f, 0.00f, 0.25f, 0.30f },
            /* Annoyed    */ new[] { 0.00f, 0.22f, 0.00f, 0.45f, 0.00f, 0.25f, 0.00f, 0.12f, 0.45f },
            /* Angry      */ new[] { 0.00f, 0.60f, 0.00f, 0.95f, 0.00f, 0.45f, 0.10f, 0.50f, 0.40f },
            /* Impatient  */ new[] { 0.00f, 0.15f, 0.00f, 0.35f, 0.00f, 0.20f, 0.00f, 0.08f, 0.40f },
            /* Relieved   */ new[] { 0.35f, 0.00f, 0.30f, 0.00f, 0.05f, 0.10f, 0.00f, 0.00f, 0.00f },
        };
        private static readonly FaceChannel[] ExpressionChannels =
        {
            FaceChannel.Smile, FaceChannel.Frown, FaceChannel.BrowInnerUp, FaceChannel.BrowDown, FaceChannel.BrowOuterUp,
            FaceChannel.EyeSquint, FaceChannel.EyeWide, FaceChannel.NoseSneer, FaceChannel.MouthPress,
        };
        // Per emotion: head roll (tilt), head pitch (+ = down), chest lean (+ = forward), blink rate.
        private static readonly Vector4[] Body =
        {
            /* Neutral    */ new Vector4(0f, 0f, 0f, 1f),
            /* Happy      */ new Vector4(2f, -2f, -1.5f, 0.9f),
            /* Satisfied  */ new Vector4(1.5f, -1f, -1.5f, 0.9f),
            /* Confused   */ new Vector4(7f, 2f, 1f, 1.2f),
            /* Concerned  */ new Vector4(3f, 4f, 2f, 1.5f),
            /* Frustrated */ new Vector4(0f, 1f, 3.5f, 1.4f),
            /* Annoyed    */ new Vector4(-2f, -1f, 1.5f, 1.3f),
            /* Angry      */ new Vector4(0f, -2f, 5f, 1.5f),
            /* Impatient  */ new Vector4(-1f, -1f, 2f, 1.3f),
            /* Relieved   */ new Vector4(2f, 1f, -2f, 0.9f),
        };

        private readonly float[] expression = new float[9];
        private Vector4 bodyNow = new Vector4(0, 0, 0, 1);
        private RealtimeConversationController realtime;
        private bool subscribed;
        private bool cueReceived;
        private bool completed;
        private bool wasLive;
        private bool traineeSpeaking;
        private float thinkingUntil, reactingUntil, lookAwayUntil;
        private float blinkTimer, blinkPhase = -1f;
        private bool doubleBlink;
        private Quaternion headOffset = Quaternion.identity;
        private Quaternion eyeOffsetL = Quaternion.identity, eyeOffsetR = Quaternion.identity;
        private Vector2 saccade;
        private float saccadeTimer;
        private float speakingHold;
        private float nodPhase;
        private Vector3 chestRestScale;
        private bool animated;
        private Quaternion headRest, neckRest, chestRest, eyeRestL, eyeRestR;

        // Procedural head gesture currently playing.
        private Gesture headGesture = Gesture.None;
        private float headGestureT = -1f, headGestureLen;
        // Gesture waiting for the customer to start talking.
        private Gesture pendingGesture = Gesture.None;
        private float pendingUntil;

        private bool hasParams, hasGesture, hasPosture, hasListening, hasVariation, hasIntensity, hasGestureId, hasMood, hasUpset, hasLevel;
        private static readonly int PSpeaking = Animator.StringToHash("Speaking"), PMood = Animator.StringToHash("Mood"),
            PUpset = Animator.StringToHash("Upset"), PLevel = Animator.StringToHash("Level"), PGesture = Animator.StringToHash("Gesture"),
            PPosture = Animator.StringToHash("Posture"), PListening = Animator.StringToHash("Listening"),
            PVariation = Animator.StringToHash("Variation"), PIntensity = Animator.StringToHash("Intensity"), PGestureId = Animator.StringToHash("GestureId");

        private readonly List<ICustomerBehaviourModule> modules = new List<ICustomerBehaviourModule>();

        // ------------------------------------------------------------------ setup
        private void Start()
        {
            if (conversation == null) conversation = FindFirstObjectByType<ConversationManager>();
            if (profile != null) ApplyProfile(profile, swapModel: false);
            Bind();
            if (lipSync == null && conversation != null && conversation.customerAudioSource != null)
            {
                lipSync = conversation.customerAudioSource.GetComponent<LipSyncAnalyzer>();
                if (lipSync == null) lipSync = conversation.customerAudioSource.gameObject.AddComponent<LipSyncAnalyzer>();
            }
            GetComponents(modules);
            blinkTimer = UnityEngine.Random.Range(blinkInterval.x, blinkInterval.y);
            SetEmotion(emotion, intensity, instant: true);
        }

        /// <summary>Find the face rig, animator and bones of the current model.</summary>
        public void Bind()
        {
            if (face == null) face = GetComponentInChildren<FaceRig>();
            if (animator == null) animator = GetComponentInChildren<Animator>();
            if (animator != null && animator.isHuman)
            {
                if (head == null) head = animator.GetBoneTransform(HumanBodyBones.Head);
                if (neck == null) neck = animator.GetBoneTransform(HumanBodyBones.Neck);
                if (leftEye == null) leftEye = animator.GetBoneTransform(HumanBodyBones.LeftEye);
                if (rightEye == null) rightEye = animator.GetBoneTransform(HumanBodyBones.RightEye);
                if (chest == null)
                {
                    chest = animator.GetBoneTransform(HumanBodyBones.UpperChest);
                    if (chest == null) chest = animator.GetBoneTransform(HumanBodyBones.Chest);
                    if (chest == null) chest = animator.GetBoneTransform(HumanBodyBones.Spine);
                }
            }
            if (head == null) head = FindDeep(transform, "Head");
            if (leftEye == null) leftEye = FindEye(transform, true);
            if (rightEye == null) rightEye = FindEye(transform, false);
            if (chest == null) chest = FindDeep(transform, "Chest");
            if (chest != null) chestRestScale = chest.localScale;

            hasParams = hasGesture = hasPosture = hasListening = hasVariation = hasIntensity = hasGestureId = hasMood = hasUpset = hasLevel = false;
            if (animator != null && animator.runtimeAnimatorController != null)
            {
                foreach (var p in animator.parameters)
                {
                    if (p.nameHash == PSpeaking) hasParams = true;
                    else if (p.nameHash == PGesture) hasGesture = true;
                    else if (p.nameHash == PPosture) hasPosture = true;
                    else if (p.nameHash == PListening) hasListening = true;
                    else if (p.nameHash == PVariation) hasVariation = true;
                    else if (p.nameHash == PIntensity) hasIntensity = true;
                    else if (p.nameHash == PGestureId) hasGestureId = true;
                    else if (p.nameHash == PMood) hasMood = true;
                    else if (p.nameHash == PUpset) hasUpset = true;
                    else if (p.nameHash == PLevel) hasLevel = true;
                }
            }
            animated = animator != null && animator.enabled && animator.runtimeAnimatorController != null;
            if (head != null) headRest = head.localRotation;
            if (neck != null) neckRest = neck.localRotation;
            if (chest != null) chestRest = chest.localRotation;
            if (leftEye != null) eyeRestL = leftEye.localRotation;
            if (rightEye != null) eyeRestR = rightEye.localRotation;
        }

        /// <summary>Apply a customer profile; optionally replace the model with the profile's avatar.</summary>
        public void ApplyProfile(CustomerProfile p, bool swapModel = true)
        {
            if (p == null) return;
            profile = p;
            expressionStrength = p.expressiveness;
            talkHeadMotion = 3.5f * p.headMotion;
            eyeContactShare = p.eyeContactShare;
            blinkRate = p.blinkRate;
            emotionBlendTime = p.emotionBlendTime;
            if (swapModel && p.avatarPrefab != null && face != null && face.gameObject.name != p.avatarPrefab.name)
                SwapModel(p.avatarPrefab);
        }

        private void SwapModel(GameObject prefab)
        {
            var oldModel = face.gameObject;
            var controller = animator != null ? animator.runtimeAnimatorController : null;
            var voice = conversation != null && conversation.customerAudioSource != null ? conversation.customerAudioSource.transform : null;
            var inst = Instantiate(prefab, oldModel.transform.parent);
            inst.name = prefab.name;
            inst.transform.SetLocalPositionAndRotation(oldModel.transform.localPosition, prefab.transform.localRotation);
            if (voice != null && voice.IsChildOf(oldModel.transform)) voice.SetParent(transform, true);
            Destroy(oldModel);
            face = inst.AddComponent<FaceRig>(); face.Detect();
            animator = inst.GetComponentInChildren<Animator>();
            if (animator != null && controller != null && animator.isHuman) animator.runtimeAnimatorController = controller;
            head = neck = chest = leftEye = rightEye = null;
            Bind();
            if (voice != null && head != null) { voice.SetParent(head, false); voice.position = head.position + transform.forward * 0.09f; }
        }

        // ------------------------------------------------------------------ public control
        /// <summary>Mood label from the backend ("frustrated", ...) or an emotion name ("annoyed").</summary>
        public void SetMood(string name) => SetMood(name, false);

        public void SetMood(string name, bool instant)
        {
            if (BehaviorVocabulary.TryParseEmotion(name, out var e)) SetEmotion(e, intensity, instant);
            else SetEmotion(BehaviorVocabulary.FromMoodLabel(name), intensity, instant);
        }

        public void SetEmotion(Emotion e, float newIntensity, bool instant = false)
        {
            bool changed = e != emotion;
            emotion = e; faceEmotion = e;
            intensity = Mathf.Clamp01(newIntensity);
            posture = BehaviorVocabulary.PostureFor(e);
            moodName = e.ToString().ToLowerInvariant();
            if (instant)
            {
                float s = IntensityScale();
                for (int i = 0; i < expression.Length; i++) expression[i] = Faces[(int)e][i] * s;
                bodyNow = Body[(int)e] * s; bodyNow.w = Body[(int)e].w;
            }
            if (changed) EmotionChanged?.Invoke(e);
        }

        /// <summary>Apply a behaviour cue from the relay (validated by the backend; validated again here).</summary>
        public void ApplyCue(BehaviorCueData data)
        {
            if (data == null || !data.IsValid) return;
            if (!BehaviorVocabulary.TryParseEmotion(data.emotion, out var e)) e = emotion; // unknown: keep current
            float inten = float.IsNaN(data.intensity) ? intensity : Mathf.Clamp01(data.intensity);
            if (cueReceived) inten = Mathf.MoveTowards(intensity, inten, 0.35f); // no abrupt jumps between turns
            BehaviorVocabulary.TryParseGesture(data.gesture, out var g);
            if (!BehaviorVocabulary.TryParseEmotion(data.facialExpression, out var fe)) fe = e;
            ApplyCue(new Cue { emotion = e, intensity = inten, gesture = g, face = fe, eyeContact = data.eyeContact });
        }

        public void ApplyCue(Cue cue)
        {
            cueReceived = true;
            lastCue = cue.ToString();
            SetEmotion(cue.emotion, cue.intensity);
            faceEmotion = cue.face;
            eyeContact = cue.eyeContact;
            if (!cue.eyeContact) lookAwayUntil = Time.time + UnityEngine.Random.Range(1.2f, 2.5f);
            if (cue.gesture != Gesture.None) RequestGesture(cue.gesture);
            reactingUntil = Time.time + 1.5f;
            foreach (var m in modules) m.OnCue(this, cue);
        }

        /// <summary>
        /// Reactions (nod, head shake, thinking...) play right away; speech gestures wait for the customer's
        /// next line (up to 8 s) so they line up with what is said.
        /// </summary>
        public void RequestGesture(Gesture g)
        {
            if (g == Gesture.None) return;
            if (speaking || BehaviorVocabulary.IsReactive(g)) PlayGesture(g);
            else { pendingGesture = g; pendingUntil = Time.time + 8f; }
        }

        private void PlayGesture(Gesture g)
        {
            float freq = profile != null ? profile.gestureFrequency : 1f;
            if (freq <= 0.01f && g != Gesture.Nod && g != Gesture.HeadShake) return;
            switch (g)
            {
                case Gesture.Nod: StartHeadGesture(g, 0.9f); break;
                case Gesture.HeadShake: case Gesture.WaveOff: StartHeadGesture(Gesture.HeadShake, 1.0f); break;
                case Gesture.HeadTilt: case Gesture.OpenPalmQuestioning: StartHeadGesture(Gesture.HeadTilt, 1.8f); break;
                case Gesture.Thinking: case Gesture.RubForehead: StartHeadGesture(Gesture.Thinking, 1.6f); lookAwayUntil = Time.time + 1.4f; break;
                case Gesture.CheckWatch: lookAwayUntil = Time.time + 1.0f; break;
            }
            if (animated && hasGesture && hasGestureId)
            {
                animator.SetInteger(PGestureId, (int)g);
                animator.SetTrigger(PGesture);
            }
        }

        private void StartHeadGesture(Gesture g, float len) { headGesture = g; headGestureT = 0f; headGestureLen = len; }

        // ------------------------------------------------------------------ per frame
        private void Update()
        {
            float dt = Time.deltaTime;
            PollConversation();

            MouthShape mouth = lipSync != null ? lipSync.Sample(dt) : default;
            speechLevel = mouth.level;
            bool voiced = lipSync != null && lipSync.voiceActive;
            speakingHold = voiced ? 0.35f : Mathf.Max(0f, speakingHold - dt);
            bool nowSpeaking = speakingHold > 0f || IsRealtimePlaying();
            if (nowSpeaking && !speaking)
            {
                thinkingUntil = 0f;
                if (pendingGesture != Gesture.None && Time.time < pendingUntil) PlayGesture(pendingGesture);
                pendingGesture = Gesture.None;
            }
            speaking = nowSpeaking;
            UpdateState();

            // Face and body follow the emotion, scaled by intensity and the profile's expressiveness.
            float k = 1f - Mathf.Exp(-dt * 3f / Mathf.Max(0.05f, emotionBlendTime));
            float s = IntensityScale();
            var target = Faces[(int)faceEmotion];
            for (int i = 0; i < expression.Length; i++) expression[i] = Mathf.Lerp(expression[i], target[i] * s, k);
            var b = Body[(int)emotion];
            bodyNow = new Vector4(Mathf.Lerp(bodyNow.x, b.x * s, k * 0.7f), Mathf.Lerp(bodyNow.y, b.y * s, k * 0.7f),
                                  Mathf.Lerp(bodyNow.z, b.z * s, k * 0.7f), Mathf.Lerp(bodyNow.w, b.w, k));

            if (face != null)
            {
                for (int i = 0; i < ExpressionChannels.Length; i++)
                {
                    float w = expression[i] * expressionStrength;
                    // Mouth shapes win around the mouth while talking.
                    if (ExpressionChannels[i] == FaceChannel.MouthPress) w *= 1f - Mathf.Clamp01(mouth.level * 3f);
                    if (ExpressionChannels[i] == FaceChannel.Smile || ExpressionChannels[i] == FaceChannel.Frown) w *= 1f - 0.4f * mouth.level;
                    face.Set(ExpressionChannels[i], w);
                }
                face.Set(FaceChannel.JawOpen, mouth.jawOpen);
                face.Set(FaceChannel.MouthRound, mouth.round);
                face.Set(FaceChannel.MouthPucker, mouth.pucker);
                face.Set(FaceChannel.MouthWide, mouth.wide);
                face.Set(FaceChannel.MouthFricative, mouth.fricative);
                face.Set(FaceChannel.MouthClose, mouth.close);
                UpdateBlink(dt);
                face.Apply();
            }

            if (animated && hasParams)
            {
                animator.SetBool(PSpeaking, speaking);
                if (hasListening) animator.SetBool(PListening, state == InteractionState.Listening || state == InteractionState.Thinking);
                if (hasPosture) animator.SetInteger(PPosture, (int)posture);
                if (hasMood) animator.SetInteger(PMood, (int)emotion);
                if (hasIntensity) animator.SetFloat(PIntensity, intensity, 0.5f, dt);
                // Slowly wandering blend between clip variants, so loops do not visibly repeat.
                if (hasVariation) animator.SetFloat(PVariation, Mathf.PerlinNoise(Time.time * 0.05f, 3.3f));
                if (hasLevel) animator.SetFloat(PLevel, speechLevel, 0.15f, dt);
                if (hasUpset) animator.SetFloat(PUpset, posture == Posture.Upset ? intensity : posture == Posture.Tense ? intensity * 0.6f : 0f, 0.5f, dt);
            }
        }

        private void UpdateState()
        {
            bool live = realtime != null && realtime.IsRunning;
            if (live && !wasLive) completed = false; // a new conversation started
            wasLive = live;
            InteractionState next;
            if (completed) next = InteractionState.Completed;
            else if (speaking) next = InteractionState.Speaking;
            else if (!live) next = InteractionState.Waiting;
            else if (traineeSpeaking) next = InteractionState.Listening;
            else if (Time.time < thinkingUntil) next = InteractionState.Thinking;
            else if (Time.time < reactingUntil) next = InteractionState.Reacting;
            else next = InteractionState.Idle;
            if (next == state) return;
            var prev = state;
            state = next;
            StateChanged?.Invoke(prev, next);
            foreach (var m in modules) m.OnInteractionState(this, prev, next);
        }

        private bool IsRealtimePlaying()
        {
            var src = conversation != null ? conversation.customerAudioSource : null;
            var p = src != null ? src.GetComponent<RealtimeAudioPlayer>() : null;
            return p != null && p.IsPlaying;
        }

        private void PollConversation()
        {
            if (conversation == null) return;
            if (realtime == null) realtime = conversation.GetComponent<RealtimeConversationController>();
            if (realtime == null) return;
            if (!subscribed)
            {
                subscribed = true;
                realtime.BehaviorCue += ApplyCue;
                realtime.onTraineeStartedSpeaking.AddListener(() => { traineeSpeaking = true; });
                realtime.onTraineeStoppedSpeaking.AddListener(() => { traineeSpeaking = false; thinkingUntil = Time.time + 4f; });
                realtime.TrainingEnded += _ => completed = true;
                if (realtime.currentBehavior != null && realtime.currentBehavior.IsValid) ApplyCue(realtime.currentBehavior);
            }
            if (!realtime.IsRunning) traineeSpeaking = false;
            // Customer look requested by the scenario (sent with "ready").
            if (!string.IsNullOrEmpty(realtime.avatarProfileId)) TryProfile(realtime.avatarProfileId);
            // Without behaviour cues (older backend), follow the six mood labels.
            if (!cueReceived && !string.IsNullOrEmpty(realtime.currentEmotion))
            {
                var e = BehaviorVocabulary.FromMoodLabel(realtime.currentEmotion);
                float inten = realtime.currentUpset >= 0 ? (e == Emotion.Satisfied || e == Emotion.Neutral ? 1f - realtime.currentUpset / 100f : realtime.currentUpset / 100f) : intensity;
                if (e != emotion || Mathf.Abs(inten - intensity) > 0.05f) SetEmotion(e, Mathf.Clamp(inten, 0.2f, 1f));
            }
        }

        private string triedProfile;
        private void TryProfile(string id)
        {
            if (id == triedProfile || (profile != null && profile.id == id)) return;
            triedProfile = id;
            var lib = CustomerProfileLibrary.Load();
            var p = lib != null ? lib.Find(id) : null;
            if (p != null) ApplyProfile(p, swapModel: true);
            else Debug.Log("[Avatar] No CustomerProfile with id '" + id + "' (keeping the current customer).");
        }

        private float IntensityScale() => Mathf.Lerp(0.45f, 1.25f, intensity);

        private void UpdateBlink(float dt)
        {
            float w = 0f;
            if (blinkPhase < 0f)
            {
                blinkTimer -= dt * blinkRate * bodyNow.w;
                if (blinkTimer <= 0f) { blinkPhase = 0f; doubleBlink = UnityEngine.Random.value < 0.15f; }
            }
            if (blinkPhase >= 0f)
            {
                blinkPhase += dt / blinkDuration;
                w = blinkPhase < 0.4f ? blinkPhase / 0.4f : 1f - (blinkPhase - 0.4f) / 0.6f;
                if (blinkPhase >= 1f)
                {
                    w = 0f;
                    if (doubleBlink) { doubleBlink = false; blinkPhase = 0f; }
                    else { blinkPhase = -1f; blinkTimer = UnityEngine.Random.Range(blinkInterval.x, blinkInterval.y); }
                }
            }
            float squint = expression[5] * 0.25f;
            face.Set(FaceChannel.BlinkLeft, Mathf.Max(w, squint));
            face.Set(FaceChannel.BlinkRight, Mathf.Max(w, squint));
        }

        // ------------------------------------------------------------------ after animation
        private void LateUpdate()
        {
            var target = lookTarget != null ? lookTarget : (Camera.main != null ? Camera.main.transform : null);
            float dt = Time.deltaTime, t = Time.time;
            if (!animated)
            {
                if (head != null) head.localRotation = headRest;
                if (neck != null) neck.localRotation = neckRest;
                if (chest != null) chest.localRotation = chestRest;
            }
            // Eye bones are usually not part of the Humanoid mapping, so the Animator does not reset them each
            // frame: start from the rest pose every frame, otherwise the aim below would accumulate.
            if (leftEye != null) leftEye.localRotation = eyeRestL;
            if (rightEye != null) rightEye.localRotation = eyeRestR;

            // Posture: lean forward when upset, back when relaxed (on top of the body animation).
            if (chest != null && Mathf.Abs(bodyNow.z) > 0.01f)
                chest.rotation = Quaternion.AngleAxis(bodyNow.z, transform.right) * chest.rotation;

            if (head != null)
            {
                Quaternion want = Quaternion.identity;
                bool looking = target != null && headLookWeight > 0f && Time.time >= lookAwayUntil && state != InteractionState.Waiting;
                if (looking)
                {
                    want = ClampedLook(target.position - head.position, transform.forward, transform.up, maxHeadYaw, maxHeadPitch);
                    want = Quaternion.Slerp(Quaternion.identity, want, headLookWeight);
                }
                nodPhase += dt * (speaking ? 5.5f : 0.8f);
                float motion = profile != null ? profile.headMotion : 1f;
                float nod = speaking ? (Mathf.Sin(nodPhase) * 0.6f + Mathf.PerlinNoise(t * 2.1f, 0.3f) - 0.5f) * talkHeadMotion * (0.4f + speechLevel)
                                     : (Mathf.PerlinNoise(t * 0.25f, 4.2f) - 0.5f) * 3f * motion;
                float tilt = (Mathf.PerlinNoise(t * 0.18f, 9.1f) - 0.5f) * (speaking ? 4f : 6f) * motion + bodyNow.x;
                float yawNoise = (Mathf.PerlinNoise(t * 0.3f, 1.7f) - 0.5f) * 4f * motion;
                Vector3 g = HeadGestureOffset(dt);
                // Head gestures are fast; the smoothing below only softens look-at and drift.
                var slow = want * Quaternion.Euler(nod + bodyNow.y, yawNoise, tilt);
                headOffset = Quaternion.Slerp(headOffset, slow, 1f - Mathf.Exp(-dt * 6f));
                var total = headOffset * Quaternion.Euler(g.x, g.y, g.z);
                if (neck != null)
                {
                    neck.rotation = Quaternion.Slerp(Quaternion.identity, total, 0.35f) * neck.rotation;
                    head.rotation = Quaternion.Slerp(Quaternion.identity, total, 0.65f) * head.rotation;
                }
                else head.rotation = total * head.rotation;
            }

            if (target != null && (leftEye != null || rightEye != null))
            {
                saccadeTimer -= dt;
                if (saccadeTimer <= 0f)
                {
                    float awayChance = state == InteractionState.Thinking ? 0.5f : speaking ? 0.08f
                        : (1f - eyeContactShare) * (faceEmotion == Emotion.Concerned || faceEmotion == Emotion.Confused ? 1.6f : 1f);
                    bool away = UnityEngine.Random.value < awayChance;
                    saccade = away ? new Vector2(UnityEngine.Random.Range(-14f, 14f), UnityEngine.Random.Range(-10f, 4f))
                                   : new Vector2(UnityEngine.Random.Range(-1.5f, 1.5f), UnityEngine.Random.Range(-1f, 1f));
                    saccadeTimer = away ? UnityEngine.Random.Range(0.6f, 1.2f) : UnityEngine.Random.Range(0.3f, 1.4f);
                }
                if (Time.time < lookAwayUntil) saccade = new Vector2(16f, -6f); // the cue asked to break eye contact
                AimEye(leftEye, target, ref eyeOffsetL, dt);
                AimEye(rightEye, target, ref eyeOffsetR, dt);
            }

            if (proceduralIdle && chest != null && !animated)
            {
                float breath = Mathf.Sin(t * Mathf.PI * 2f / (posture == Posture.Upset || posture == Posture.Tense ? 3.2f : 4.2f));
                chest.localScale = chestRestScale * (1f + breath * 0.012f);
            }
        }

        /// <summary>Pitch, yaw, roll offsets (degrees) of the playing head gesture.</summary>
        private Vector3 HeadGestureOffset(float dt)
        {
            if (headGestureT < 0f) return Vector3.zero;
            headGestureT += dt;
            float u = headGestureT / headGestureLen;
            if (u >= 1f) { headGestureT = -1f; headGesture = Gesture.None; return Vector3.zero; }
            float env = Mathf.Sin(u * Mathf.PI); // ease in and out
            float amp = Mathf.Lerp(0.7f, 1.2f, intensity) * (profile != null ? profile.headMotion : 1f);
            switch (headGesture)
            {
                case Gesture.Nod: return new Vector3(Mathf.Sin(u * Mathf.PI * 4f) * 8f * env * amp, 0f, 0f);
                case Gesture.HeadShake: return new Vector3(0f, Mathf.Sin(u * Mathf.PI * 5f) * 10f * env * amp, 0f);
                case Gesture.HeadTilt: return new Vector3(2f * env, 0f, 9f * Mathf.Clamp01(Mathf.Min(u, 1f - u) * 5f) * amp);
                case Gesture.Thinking: return new Vector3(-6f * env, 8f * env, 4f * env);
            }
            return Vector3.zero;
        }

        private void AimEye(Transform eye, Transform target, ref Quaternion offset, float dt)
        {
            if (eye == null) return;
            var look = ClampedLook(target.position - eye.position, headOffset * transform.forward, transform.up, maxEyeAngle, maxEyeAngle * 0.7f);
            look = look * Quaternion.Euler(saccade.y, saccade.x, 0f);
            offset = Quaternion.Slerp(offset, look, 1f - Mathf.Exp(-dt * 25f));
            eye.rotation = offset * eye.rotation;
        }

        /// <summary>Rotation that turns 'forward' towards 'dir', with separate yaw and pitch limits.</summary>
        private static Quaternion ClampedLook(Vector3 dir, Vector3 forward, Vector3 up, float maxYaw, float maxPitch)
        {
            if (dir.sqrMagnitude < 1e-6f) return Quaternion.identity;
            var basis = Quaternion.LookRotation(forward, up);
            Vector3 local = Quaternion.Inverse(basis) * dir.normalized;
            float yaw = Mathf.Clamp(Mathf.Atan2(local.x, local.z) * Mathf.Rad2Deg, -maxYaw, maxYaw);
            float pitch = Mathf.Clamp(-Mathf.Asin(Mathf.Clamp(local.y, -1f, 1f)) * Mathf.Rad2Deg, -maxPitch, maxPitch);
            return basis * Quaternion.Euler(pitch, yaw, 0f) * Quaternion.Inverse(basis);
        }

        private static Transform FindDeep(Transform root, string name)
        {
            foreach (var t in root.GetComponentsInChildren<Transform>(true))
                if (string.Equals(t.name, name, StringComparison.OrdinalIgnoreCase)) return t;
            return null;
        }

        /// <summary>Eye bones by common naming: LeftEye, Bip01 LEye, eye_L, Eye.L ...</summary>
        private static Transform FindEye(Transform root, bool left)
        {
            foreach (var t in root.GetComponentsInChildren<Transform>(true))
            {
                string n = t.name.ToLowerInvariant().Replace(" ", "").Replace("_", "").Replace(".", "");
                if (!n.Contains("eye") || n.Contains("brow") || n.Contains("lid") || n.Contains("lash") || n.Contains("blink") || t.GetComponent<Renderer>() != null) continue;
                bool isLeft = n.Contains("left") || n.Contains("leye") || n.EndsWith("eyel");
                bool isRight = n.Contains("right") || n.Contains("reye") || n.EndsWith("eyer");
                if (left && isLeft && !isRight) return t;
                if (!left && isRight && !isLeft) return t;
            }
            return null;
        }
    }
}
