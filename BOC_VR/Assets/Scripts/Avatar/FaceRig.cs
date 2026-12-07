using System;
using System.Collections.Generic;
using System.Text;
using UnityEngine;

namespace BOC.Avatar
{
    /// <summary>Rig-independent face channels. Lip sync drives the Mouth* ones, mood and blinking the rest.</summary>
    public enum FaceChannel
    {
        JawOpen, MouthRound, MouthPucker, MouthWide, MouthFricative, MouthClose,
        Smile, Frown, BrowInnerUp, BrowDown, BrowOuterUp, EyeSquint, EyeWide, NoseSneer, MouthPress,
        BlinkLeft, BlinkRight,
    }

    /// <summary>
    /// Maps FaceChannels onto whatever blendshapes an avatar has. Auto-detects the common naming
    /// schemes so a new avatar needs no hand mapping:
    ///  - Apple ARKit 52 (jawOpen, mouthFunnel, eyeBlinkLeft ...): Rocketbox (ARKit set), MPFB face units, CC4 "ExPlus", Avaturn.
    ///  - Oculus / Meta 15 visemes (viseme_aa, viseme_O, viseme_SS ...): Rocketbox visemes, MPFB visemes02.
    ///  - Character Creator / iClone (Mouth_Open, Mouth_Smile_L, Eye_Blink_L ...).
    /// Extra or corrected bindings can be added in the inspector (Overrides).
    /// </summary>
    [DisallowMultipleComponent]
    public class FaceRig : MonoBehaviour
    {
        [Serializable]
        public class Binding
        {
            public FaceChannel channel;
            public SkinnedMeshRenderer renderer;
            public int index;
            public string shapeName;
            [Tooltip("Multiplier on the channel weight (0..1 channel -> 0..100 blendshape).")]
            public float scale = 1f;
        }

        [Tooltip("Search these renderers (empty = all SkinnedMeshRenderers under this object).")]
        public SkinnedMeshRenderer[] renderers;
        [Tooltip("Manual bindings, added on top of the auto-detected ones.")]
        public List<Binding> overrides = new List<Binding>();
        [Tooltip("Rebuilt by Detect(); shown for checking.")]
        public List<Binding> bindings = new List<Binding>();

        [Header("Jaw bone fallback (avatars without a jawOpen blendshape)")]
        public Transform jawBone;
        public Vector3 jawOpenAxis = Vector3.right;
        public float jawOpenDegrees = 14f;

        private readonly float[] weights = new float[Enum.GetValues(typeof(FaceChannel)).Length];
        private Quaternion jawRest;
        private bool hasJawShape;
        private readonly Dictionary<(SkinnedMeshRenderer, int), float> frame = new Dictionary<(SkinnedMeshRenderer, int), float>();

        // Channel -> name patterns (lower-case, no separators). A pattern matches a blendshape whose
        // normalised name equals it, optionally followed or preceded by left/right (or _L/_R).
        // When a channel has matches from several schemes, the first matching pattern wins (one scheme per channel).
        private static readonly Dictionary<FaceChannel, (string pattern, float scale)[]> Patterns = new Dictionary<FaceChannel, (string, float)[]>
        {
            { FaceChannel.JawOpen,        new[] { ("jawopen", 1f), ("visemeaa", 1f), ("mouthopen", 1f), ("vopen", 1f), ("aa", 1f) } },
            { FaceChannel.MouthRound,     new[] { ("mouthfunnel", 1f), ("visemeo", 1f), ("vexplosive", 0f), ("vtightO", 1f), ("oh", 1f) } },
            { FaceChannel.MouthPucker,    new[] { ("mouthpucker", 1f), ("visemeu", 1f), ("vtight", 1f), ("ou", 1f) } },
            { FaceChannel.MouthWide,      new[] { ("mouthstretch", 0.8f), ("visemee", 1f), ("vwide", 1f), ("ee", 1f) } },
            { FaceChannel.MouthFricative, new[] { ("mouthshrugupper", 0.5f), ("visemess", 1f), ("vdentallip", 1f), ("ss", 1f) } },
            { FaceChannel.MouthClose,     new[] { ("mouthclose", 0.6f), ("visemepp", 1f), ("vexplosive", 1f), ("pp", 1f) } },
            { FaceChannel.Smile,          new[] { ("mouthsmile", 1f), ("smile", 1f) } },
            { FaceChannel.Frown,          new[] { ("mouthfrown", 1f), ("frown", 1f) } },
            { FaceChannel.BrowInnerUp,    new[] { ("browinnerup", 1f), ("browraiseinner", 1f) } },
            { FaceChannel.BrowDown,       new[] { ("browdown", 1f), ("browdrop", 1f), ("browlower", 1f) } },
            { FaceChannel.BrowOuterUp,    new[] { ("browouterup", 1f), ("browraiseouter", 1f) } },
            { FaceChannel.EyeSquint,      new[] { ("eyesquint", 1f), ("cheeksquint", 0.6f), ("eyesquintl", 1f) } },
            { FaceChannel.EyeWide,        new[] { ("eyewide", 1f) } },
            { FaceChannel.NoseSneer,      new[] { ("nosesneer", 1f), ("nosescrunch", 1f) } },
            { FaceChannel.MouthPress,     new[] { ("mouthpress", 1f), ("mouthrolllower", 0.4f) } },
            { FaceChannel.BlinkLeft,      new[] { ("eyeblinkleft", 1f), ("eyeblinkl", 1f), ("blinkleft", 1f), ("eyeblink", 1f), ("blink", 1f) } },
            { FaceChannel.BlinkRight,     new[] { ("eyeblinkright", 1f), ("eyeblinkr", 1f), ("blinkright", 1f), ("eyeblink", 1f), ("blink", 1f) } },
        };

        private void Awake()
        {
            if (bindings.Count == 0) Detect();
            if (jawBone != null) jawRest = jawBone.localRotation;
        }

        /// <summary>Scan the renderers and bind every channel to the blendshapes found.</summary>
        public void Detect()
        {
            bindings.Clear();
            var rs = renderers != null && renderers.Length > 0 ? renderers : GetComponentsInChildren<SkinnedMeshRenderer>(true);

            foreach (FaceChannel ch in Enum.GetValues(typeof(FaceChannel)))
            {
                bool left = ch == FaceChannel.BlinkLeft, right = ch == FaceChannel.BlinkRight;
                foreach (var (pattern, scale) in Patterns[ch])
                {
                    if (scale <= 0f) continue;
                    var found = new List<Binding>();
                    foreach (var r in rs)
                    {
                        var mesh = r != null ? r.sharedMesh : null;
                        if (mesh == null) continue;
                        for (int i = 0; i < mesh.blendShapeCount; i++)
                        {
                            string raw = mesh.GetBlendShapeName(i);
                            if (!Matches(raw, pattern, out int side)) continue;
                            if (left && side == 2 || right && side == 1) continue;
                            found.Add(new Binding { channel = ch, renderer = r, index = i, shapeName = raw, scale = scale });
                        }
                    }
                    if (found.Count > 0) { bindings.AddRange(found); break; }
                }
            }
            hasJawShape = bindings.Exists(b => b.channel == FaceChannel.JawOpen);
        }

        /// <param name="side">0 none, 1 left, 2 right</param>
        private static bool Matches(string raw, string pattern, out int side)
        {
            side = 0;
            // Drop "mesh." / "blendShape1." prefixes that FBX exporters add.
            int dot = raw.LastIndexOf('.');
            string name = dot >= 0 && dot < raw.Length - 2 ? raw.Substring(dot + 1) : raw;
            // Microsoft Rocketbox facial rigs carry several schemes on one mesh: "AK_25_JawOpen" (ARKit),
            // "AA_VI_10_aa" (Oculus visemes), plus FACS "AU_", "HB_" and "SR_" (SRanipal) duplicates.
            // Use ARKit/visemes only, so a channel never drives two copies of the same shape.
            var scheme = SchemePrefix.Match(name);
            if (scheme.Success)
            {
                if (scheme.Groups[1].Value != "AK" && scheme.Groups[1].Value != "AA_VI") return false;
                name = name.Substring(scheme.Length);
            }
            string upper = name.Trim();
            if (upper.EndsWith("_L") || upper.EndsWith(" L") || upper.EndsWith("-L")) { side = 1; name = name.Substring(0, name.Length - 2); }
            else if (upper.EndsWith("_R") || upper.EndsWith(" R") || upper.EndsWith("-R")) { side = 2; name = name.Substring(0, name.Length - 2); }

            string n = Normalise(name);
            if (side == 0)
            {
                if (n.EndsWith("left")) { side = 1; n = n.Substring(0, n.Length - 4); }
                else if (n.EndsWith("right")) { side = 2; n = n.Substring(0, n.Length - 5); }
                else if (n.StartsWith("left")) { side = 1; n = n.Substring(4); }
                else if (n.StartsWith("right")) { side = 2; n = n.Substring(5); }
            }
            // Short viseme-like patterns ("aa", "ss") only match exactly, to avoid false hits.
            return n == Normalise(pattern);
        }

        private static readonly System.Text.RegularExpressions.Regex SchemePrefix =
            new System.Text.RegularExpressions.Regex(@"^(AK|AA_VI|AU|HB|SR)_\d+_");

        private static string Normalise(string s)
        {
            var sb = new StringBuilder(s.Length);
            foreach (char c in s) if (char.IsLetterOrDigit(c)) sb.Append(char.ToLowerInvariant(c));
            return sb.ToString();
        }

        public bool Has(FaceChannel ch) => bindings.Exists(b => b.channel == ch) || overrides.Exists(b => b.channel == ch)
                                           || (ch == FaceChannel.JawOpen && jawBone != null);

        public void Set(FaceChannel ch, float w) => weights[(int)ch] = Mathf.Clamp01(w);
        public float Get(FaceChannel ch) => weights[(int)ch];

        /// <summary>Write all channels to the meshes. Several channels may share a blendshape (summed, clamped).</summary>
        public void Apply()
        {
            frame.Clear();
            Accumulate(bindings);
            Accumulate(overrides);
            foreach (var kv in frame)
                if (kv.Key.Item1 != null) kv.Key.Item1.SetBlendShapeWeight(kv.Key.Item2, Mathf.Clamp(kv.Value, 0f, 100f));

            if (jawBone != null && !hasJawShape)
                jawBone.localRotation = jawRest * Quaternion.AngleAxis(weights[(int)FaceChannel.JawOpen] * jawOpenDegrees, jawOpenAxis);
        }

        private void Accumulate(List<Binding> list)
        {
            foreach (var b in list)
            {
                if (b.renderer == null) continue;
                var key = (b.renderer, b.index);
                frame.TryGetValue(key, out float v);
                frame[key] = v + weights[(int)b.channel] * b.scale * 100f;
            }
        }

        /// <summary>One line per channel, for the setup report.</summary>
        public string Describe()
        {
            var sb = new StringBuilder();
            foreach (FaceChannel ch in Enum.GetValues(typeof(FaceChannel)))
            {
                var names = new List<string>();
                foreach (var b in bindings) if (b.channel == ch) names.Add(b.shapeName);
                foreach (var b in overrides) if (b.channel == ch) names.Add(b.shapeName + " (override)");
                sb.Append(ch).Append(": ").Append(names.Count > 0 ? string.Join(", ", names) : (ch == FaceChannel.JawOpen && jawBone ? "jaw bone" : "-")).Append('\n');
            }
            return sb.ToString();
        }
    }
}
