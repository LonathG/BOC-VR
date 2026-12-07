#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEditor.Animations;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;

namespace BOC.Avatar.EditorTools
{
    /// <summary>
    /// Menu BOC > Avatar. Puts an AI customer avatar at teller counter 3 and wires it to the voice pipeline.
    /// Re-runnable: the model goes under the scene's existing Customer object and replaces the previous model there.
    ///
    /// Tooling can drive it without the Unity UI: drop Temp/BOC_AvatarCmd/&lt;id&gt;.cmd containing
    ///   ping | refresh | setup [model asset path] | report | shots &lt;tag&gt; | burst &lt;tag&gt; &lt;frames&gt; &lt;ms&gt; | save
    /// and read &lt;id&gt;.out. Screenshots go to Temp/BOC_AvatarShots.
    /// </summary>
    [InitializeOnLoad]
    public static class AvatarSetup
    {
        public const string PlaceholderModel = "Assets/Avatars/Placeholder/CustomerPlaceholder.fbx";
        const string RootName = "BOC_Customer";   // old separate root (replaced by the scene's Customer)
        const string CustomerName = "Customer";
        const string CmdDir = "Temp/BOC_AvatarCmd";
        const string ShotDir = "Temp/BOC_AvatarShots";
        // Customer stand position at counter 3 (Blender marker MK_Customer_Stand_Counter3 (6.5, 10.45, 0)
        // mapped to Unity with (-x, z, -y) + (0.42, 0.52, 1.10)). The customer faces the teller (-Z).
        static readonly Vector3 StandPosition = new Vector3(-6.08f, 0.52f, -9.35f);
        const float StandYaw = 180f;

        static double nextPoll;
        static int burstLeft, burstIndex; static double burstNext, burstInterval; static string burstTag;

        static AvatarSetup()
        {
            Directory.CreateDirectory(CmdDir);
            EditorApplication.update += Poll;
        }

        // ------------------------------------------------------------------ menu
        [MenuItem("BOC/Avatar/Set Up Placeholder Customer")]
        static void MenuPlaceholder() => Debug.Log("[Avatar] " + SetUp(PlaceholderModel));

        [MenuItem("BOC/Avatar/Set Up Customer From Selected Model")]
        static void MenuSelected()
        {
            var path = AssetDatabase.GetAssetPath(Selection.activeObject);
            if (string.IsNullOrEmpty(path)) { Debug.LogWarning("[Avatar] Select a model (FBX/prefab) in the Project window first."); return; }
            Debug.Log("[Avatar] " + SetUp(path));
        }

        [MenuItem("BOC/Avatar/Report")]
        static void MenuReport() => Debug.Log("[Avatar] " + Report());

        [MenuItem("BOC/Avatar/Capture Screenshots")]
        static void MenuShots() => Debug.Log("[Avatar] " + Shots("manual"));

        // ------------------------------------------------------------------ command polling
        static double traceUntil, traceNext; static StreamWriter trace;

        static void Poll()
        {
            if (trace != null)
            {
                double now = EditorApplication.timeSinceStartup;
                if (!EditorApplication.isPlaying || now > traceUntil) { trace.Dispose(); trace = null; }
                else if (now >= traceNext)
                {
                    traceNext = now + 0.033;
                    var av = UnityEngine.Object.FindFirstObjectByType<CustomerAvatar>();
                    var lip = av != null ? av.lipSync : null;
                    if (av != null && lip != null)
                        trace.WriteLine($"{now:0.000},{(av.speaking ? 1 : 0)},{av.speechLevel:0.000},{lip.current.jawOpen:0.000},{lip.current.round:0.000},{lip.current.pucker:0.000},{lip.current.wide:0.000},{lip.current.fricative:0.000},{lip.current.close:0.000},{av.moodName}");
                }
            }
            if (burstLeft > 0 && EditorApplication.timeSinceStartup >= burstNext)
            {
                burstNext = EditorApplication.timeSinceStartup + burstInterval;
                Shots($"{burstTag}_{burstIndex++:00}", faceOnly: true);
                burstLeft--;
            }
            if (EditorApplication.timeSinceStartup < nextPoll) return;
            nextPoll = EditorApplication.timeSinceStartup + 0.5;
            foreach (var f in Directory.GetFiles(CmdDir, "*.cmd"))
            {
                string text = File.ReadAllText(f).Trim(); File.Delete(f);
                string result;
                try { result = Run(text); } catch (Exception e) { result = "error: " + e; }
                File.WriteAllText(Path.ChangeExtension(f, ".out"), result);
            }
        }

        static string Run(string cmd)
        {
            string verb = cmd.Split(' ')[0], arg = cmd.Length > verb.Length ? cmd.Substring(verb.Length).Trim() : "";
            switch (verb)
            {
                case "ping": return "pong " + DateTime.Now + (EditorApplication.isCompiling ? " compiling" : "") + (EditorApplication.isPlaying ? " playing" : "");
                case "refresh": AssetDatabase.Refresh(); return "refreshed";
                case "setup": return SetUp(arg.Length > 0 ? arg : PlaceholderModel);
                case "report": return Report();
                case "shots": return Shots(arg.Length > 0 ? arg : "shot");
                case "burst":
                {
                    var a = arg.Split(' ');
                    burstTag = a[0]; burstLeft = a.Length > 1 ? int.Parse(a[1]) : 10; burstIndex = 0;
                    burstInterval = (a.Length > 2 ? int.Parse(a[2]) : 100) / 1000.0; burstNext = 0;
                    return $"burst {burstTag} x{burstLeft}";
                }
                case "save": return EditorSceneManager.SaveOpenScenes() ? "saved" : "save failed";
                case "reimport":
                {
                    // reimport <folder>: force import rules (AvatarImportRules) onto assets copied in before the rules compiled.
                    var guids = AssetDatabase.FindAssets("", new[] { arg.Length > 0 ? arg : "Assets/Avatars" });
                    int n = 0;
                    AssetDatabase.StartAssetEditing();
                    try
                    {
                        foreach (var g in guids)
                        {
                            var ap = AssetDatabase.GUIDToAssetPath(g);
                            if (AssetDatabase.IsValidFolder(ap)) continue;
                            AssetDatabase.ImportAsset(ap, ImportAssetOptions.ForceUpdate); n++;
                        }
                    }
                    finally { AssetDatabase.StopAssetEditing(); }
                    return "reimported " + n;
                }
                case "start":
                {
                    // Test only: start a free-practice conversation without a dashboard session.
                    if (!EditorApplication.isPlaying) return "not playing";
                    var m = UnityEngine.Object.FindFirstObjectByType<ConversationManager>();
                    if (m == null) return "no ConversationManager";
                    m.StartSession();
                    return "free-practice session started";
                }
                case "mood":
                {
                    var av = UnityEngine.Object.FindFirstObjectByType<CustomerAvatar>();
                    if (av == null) return "no CustomerAvatar (play mode?)";
                    av.SetMood(arg, true);
                    return "mood " + av.moodName;
                }
                case "trace":
                {
                    // trace <seconds>: CSV of speaking / mouth channels every ~33 ms to Temp/BOC_AvatarShots/trace.csv
                    Directory.CreateDirectory(ShotDir);
                    trace?.Dispose();
                    trace = new StreamWriter(Path.Combine(ShotDir, "trace.csv")) { AutoFlush = true };
                    trace.WriteLine("t,speaking,level,jaw,round,pucker,wide,fric,close,mood");
                    traceUntil = EditorApplication.timeSinceStartup + (arg.Length > 0 ? double.Parse(arg) : 30);
                    return "tracing";
                }
                case "shapes":
                {
                    // shapes: every skinned mesh under Customer with its blendshape names, bone count and vertex count
                    var root = GameObject.Find(CustomerName);
                    if (root == null) return "no " + CustomerName;
                    var sb = new StringBuilder();
                    foreach (var smr in root.GetComponentsInChildren<SkinnedMeshRenderer>(true))
                    {
                        var mesh = smr.sharedMesh;
                        sb.AppendLine($"{smr.name}: verts {(mesh ? mesh.vertexCount : 0)} tris {(mesh ? mesh.triangles.Length / 3 : 0)} bones {smr.bones.Length} shapes {(mesh ? mesh.blendShapeCount : 0)} mats {string.Join("|", smr.sharedMaterials.Select(m => m ? m.name + "(" + m.shader.name + ")" : "-"))}");
                        for (int i = 0; mesh && i < mesh.blendShapeCount; i++) sb.Append(mesh.GetBlendShapeName(i)).Append(i % 8 == 7 ? "\n" : ", ");
                        sb.AppendLine();
                    }
                    var anim = root.GetComponentInChildren<Animator>();
                    if (anim != null && anim.isHuman)
                        foreach (var b in new[] { HumanBodyBones.Head, HumanBodyBones.Neck, HumanBodyBones.Chest, HumanBodyBones.LeftEye, HumanBodyBones.RightEye, HumanBodyBones.Jaw })
                            sb.AppendLine($"{b}: {(anim.GetBoneTransform(b) ? anim.GetBoneTransform(b).name : "-")}");
                    var hd = anim != null && anim.isHuman ? anim.GetBoneTransform(HumanBodyBones.Head) : null;
                    if (hd != null) sb.AppendLine("under head: " + string.Join(", ", hd.GetComponentsInChildren<Transform>(true).Select(t => t.name)));
                    return sb.ToString();
                }
                case "bounds":
                {
                    var root = GameObject.Find(CustomerName);
                    if (root == null) return "no " + CustomerName;
                    var sb = new StringBuilder();
                    foreach (var r in root.GetComponentsInChildren<Renderer>(true))
                        sb.AppendLine($"{r.name}: center {r.bounds.center} size {r.bounds.size} lossyScale {r.transform.lossyScale} rot {r.transform.eulerAngles}");
                    var h = FindDeep(root.transform, "Head");
                    if (h != null) sb.AppendLine($"Head transform {h.position}");
                    var cam = GameObject.Find("Main Camera");
                    if (cam != null) sb.AppendLine($"Main Camera {cam.transform.position} fwd {cam.transform.forward}");
                    return sb.ToString();
                }
            }
            return "unknown command";
        }

        // ------------------------------------------------------------------ setup
        /// <summary>
        /// Puts the model as a child of the scene's existing "Customer" GameObject (the capsule placeholder).
        /// The Customer object is kept: its collider stays (resized to a person), its capsule renderer is hidden,
        /// it is moved to the customer stand at counter 3 and gets the CustomerAvatar behaviour.
        /// </summary>
        public static string SetUp(string modelPath)
        {
            if (EditorApplication.isPlaying) return "stop play mode first";
            var model = AssetDatabase.LoadAssetAtPath<GameObject>(modelPath);
            if (model == null) return "model not found: " + modelPath;
            ConfigureModelImport(modelPath);
            model = AssetDatabase.LoadAssetAtPath<GameObject>(modelPath);

            var manager = UnityEngine.Object.FindFirstObjectByType<ConversationManager>();
            if (manager == null) return "no ConversationManager in the open scene";

            // Earlier versions of this tool used a separate BOC_Customer object: remove it.
            var legacyRoot = GameObject.Find(RootName);
            if (legacyRoot != null) Undo.DestroyObjectImmediate(legacyRoot);

            var root = GameObject.Find(CustomerName);
            if (root == null) { root = new GameObject(CustomerName); Undo.RegisterCreatedObjectUndo(root, "Customer"); }
            Undo.RecordObject(root.transform, "Customer placement");
            // Normalise the placeholder's transform (it was a scaled capsule) so the avatar is not distorted,
            // and keep the collider the same physical size: a 0.5 m wide, 1.8 m tall person.
            root.transform.SetPositionAndRotation(StandPosition, Quaternion.Euler(0, StandYaw, 0));
            root.transform.localScale = Vector3.one;
            if (root.TryGetComponent<CapsuleCollider>(out var col))
            {
                Undo.RecordObject(col, "Customer collider");
                col.radius = 0.25f; col.height = 1.8f; col.center = new Vector3(0, 0.9f, 0); col.direction = 1;
            }
            if (root.TryGetComponent<MeshRenderer>(out var mr)) { Undo.RecordObject(mr, "Hide capsule"); mr.enabled = false; }

            // Replace any previous avatar model under Customer.
            foreach (var oldFace in root.GetComponentsInChildren<FaceRig>(true))
                if (oldFace.gameObject != root) Undo.DestroyObjectImmediate(oldFace.gameObject);

            var inst = (GameObject)PrefabUtility.InstantiatePrefab(model, root.transform);
            Undo.RegisterCreatedObjectUndo(inst, "Customer model");
            inst.transform.localPosition = Vector3.zero;
            inst.transform.localRotation = model.transform.localRotation; // keep the FBX's own axis fix-up
            inst.transform.localScale = model.transform.localScale;

            ConvertMaterialsToUrp(modelPath, inst);
            foreach (var r in inst.GetComponentsInChildren<Renderer>(true))
            {
                r.lightProbeUsage = LightProbeUsage.BlendProbes;
                r.reflectionProbeUsage = ReflectionProbeUsage.BlendProbes;
                r.shadowCastingMode = ShadowCastingMode.On;
                GameObjectUtility.SetStaticEditorFlags(r.gameObject, 0);
                if (r is SkinnedMeshRenderer smr)
                {
                    smr.updateWhenOffscreen = false; smr.skinnedMotionVectors = false;
                    smr.quality = SkinQuality.Bone4;
                    for (int i = 0; smr.sharedMesh != null && i < smr.sharedMesh.blendShapeCount; i++) smr.SetBlendShapeWeight(i, 0f);
                }
            }

            var face = inst.AddComponent<FaceRig>();
            face.Detect();
            var animator = inst.GetComponentInChildren<Animator>();
            string animInfo = "no animator (procedural only)";
            if (animator != null && animator.isHuman)
            {
                var controller = BuildAnimatorController(modelPath, out animInfo);
                if (controller != null) animator.runtimeAnimatorController = controller;
            }
            if (animator != null) { animator.applyRootMotion = false; animator.cullingMode = AnimatorCullingMode.CullUpdateTransforms; }

            var avatar = root.GetComponent<CustomerAvatar>();
            if (avatar == null) avatar = Undo.AddComponent<CustomerAvatar>(root);
            avatar.conversation = manager;
            avatar.face = face;
            avatar.animator = animator;
            avatar.head = avatar.neck = avatar.chest = avatar.leftEye = avatar.rightEye = null; // re-found at runtime
            avatar.profile = EnsureProfile(modelPath, model);

            // Voice comes from the customer's mouth: a 3D AudioSource on the head bone, carrying the lip-sync analyser.
            var head = animator != null && animator.isHuman ? animator.GetBoneTransform(HumanBodyBones.Head) : FindDeep(inst.transform, "Head");
            var voiceGo = new GameObject("CustomerVoice");
            Undo.RegisterCreatedObjectUndo(voiceGo, "Customer voice");
            voiceGo.transform.SetParent(head != null ? head : root.transform, false);
            voiceGo.transform.position = (head != null ? head.position : root.transform.position + Vector3.up * 1.6f) + root.transform.forward * 0.09f;
            var template = manager.GetComponent<AudioSource>(); // the original customer voice source
            var src = voiceGo.AddComponent<AudioSource>();
            if (template != null) EditorUtility.CopySerialized(template, src);
            src.enabled = true; src.playOnAwake = false; src.loop = false; src.clip = null;
            src.spatialBlend = 1f; src.minDistance = 1.2f; src.maxDistance = 20f;
            src.rolloffMode = AudioRolloffMode.Logarithmic; src.dopplerLevel = 0f; src.spread = 30f;
            avatar.lipSync = voiceGo.AddComponent<LipSyncAnalyzer>();

            Undo.RecordObject(manager, "Customer voice source");
            manager.customerAudioSource = src;
            EditorUtility.SetDirty(manager);
            if (template != null)
            {
                Undo.RecordObject(template, "Disable old voice source");
                template.enabled = false; // kept (disabled) so the change is easy to undo
            }

            EditorSceneManager.MarkSceneDirty(root.scene);
            EditorSceneManager.SaveScene(root.scene);
            return $"customer set up from {modelPath} under '{CustomerName}' at {StandPosition}; {animInfo}; profile={(avatar.profile != null ? avatar.profile.id : "-")}\n" + face.Describe();
        }

        /// <summary>
        /// One CustomerProfile per model (Assets/Avatars/Profiles/&lt;model&gt;.asset), registered in
        /// Assets/Resources/CustomerProfiles.asset so a scenario's "customer.avatar" id can select it at runtime.
        /// Existing profiles are kept as they are (tune them in the Inspector).
        /// </summary>
        static CustomerProfile EnsureProfile(string modelPath, GameObject model)
        {
            if (modelPath == PlaceholderModel) return null;
            Directory.CreateDirectory("Assets/Avatars/Profiles");
            Directory.CreateDirectory("Assets/Resources");
            string path = "Assets/Avatars/Profiles/" + Path.GetFileNameWithoutExtension(modelPath) + ".asset";
            var p = AssetDatabase.LoadAssetAtPath<CustomerProfile>(path);
            if (p == null)
            {
                p = ScriptableObject.CreateInstance<CustomerProfile>();
                bool female = modelPath.IndexOf("female", StringComparison.OrdinalIgnoreCase) >= 0;
                p.gender = female ? CustomerProfile.Gender.Female : CustomerProfile.Gender.Male;
                if (modelPath.Contains("Male_Adult_10")) { p.id = "male_adult_clerk"; p.displayName = "Kasun (accounts clerk, 35)"; p.voice = "cedar"; }
                else { p.id = Path.GetFileNameWithoutExtension(modelPath).ToLowerInvariant(); p.displayName = p.id; }
                p.avatarPrefab = model;
                AssetDatabase.CreateAsset(p, path);
            }
            const string libPath = "Assets/Resources/CustomerProfiles.asset";
            var lib = AssetDatabase.LoadAssetAtPath<CustomerProfileLibrary>(libPath);
            if (lib == null) { lib = ScriptableObject.CreateInstance<CustomerProfileLibrary>(); AssetDatabase.CreateAsset(lib, libPath); }
            if (!lib.profiles.Contains(p)) { lib.profiles.Add(p); EditorUtility.SetDirty(lib); }
            AssetDatabase.SaveAssets();
            return p;
        }

        static void ConfigureModelImport(string path)
        {
            if (!(AssetImporter.GetAtPath(path) is ModelImporter mi)) return;
            bool changed = false;
            if (!mi.importBlendShapes) { mi.importBlendShapes = true; changed = true; }
            if (mi.importCameras || mi.importLights) { mi.importCameras = false; mi.importLights = false; changed = true; }
            // Blender FBX (axis_up Y, no baked space transform) is already correct; Unity axis baking lays it down.
            if (mi.bakeAxisConversion) { mi.bakeAxisConversion = false; changed = true; }
            if (changed) mi.SaveAndReimport();
        }

        // ------------------------------------------------------------------ materials
        /// <summary>
        /// Rocketbox (and other 3ds Max/FBX) avatars come with Standard/legacy materials. Build URP Lit (opaque)
        /// or URP Simple Lit materials from the textures next to the model: *_color -> base map, *_normal -> normal map,
        /// *_opacity* -> alpha-clipped (eyelashes, hair cards). Materials are saved next to the model and reused.
        /// </summary>
        static void ConvertMaterialsToUrp(string modelPath, GameObject inst)
        {
            var lit = Shader.Find("Universal Render Pipeline/Lit");
            if (lit == null) return;
            string dir = Path.GetDirectoryName(Path.GetDirectoryName(modelPath)).Replace('\\', '/'); // .../Male_Adult_10
            var texDir = dir + "/Textures";
            if (!AssetDatabase.IsValidFolder(texDir)) return; // placeholder etc.: keep imported materials
            var matDir = dir + "/Materials";
            if (!AssetDatabase.IsValidFolder(matDir)) AssetDatabase.CreateFolder(dir, "Materials");
            var textures = AssetDatabase.FindAssets("t:Texture2D", new[] { texDir })
                .Select(g => AssetDatabase.LoadAssetAtPath<Texture2D>(AssetDatabase.GUIDToAssetPath(g))).ToList();
            Texture2D Tex(string part, string kind) => textures.FirstOrDefault(t => t.name.ToLowerInvariant().Contains(part) && t.name.ToLowerInvariant().Contains(kind));

            foreach (var r in inst.GetComponentsInChildren<Renderer>(true))
            {
                var mats = r.sharedMaterials;
                for (int i = 0; i < mats.Length; i++)
                {
                    var src = mats[i];
                    if (src == null) continue;
                    string n = src.name.ToLowerInvariant();
                    string part = n.Contains("head") ? "head" : n.Contains("opacity") ? "opacity" : "body";
                    string path = $"{matDir}/{SafeName(src.name)}_URP.mat";
                    var m = AssetDatabase.LoadAssetAtPath<Material>(path);
                    if (m == null) { m = new Material(lit); AssetDatabase.CreateAsset(m, path); }
                    m.shader = lit;
                    var baseTex = Tex(part, "color") ?? (src.HasProperty("_MainTex") ? src.GetTexture("_MainTex") as Texture2D : null);
                    var nrm = Tex(part, "normal");
                    if (baseTex != null) m.SetTexture("_BaseMap", baseTex);
                    m.SetColor("_BaseColor", Color.white);
                    if (nrm != null) { m.SetTexture("_BumpMap", nrm); m.EnableKeyword("_NORMALMAP"); m.SetFloat("_BumpScale", 1f); }
                    m.SetFloat("_Smoothness", part == "head" ? 0.25f : part == "opacity" ? 0.12f : 0.2f); // higher values mirror the sky on the scalp at grazing angles
                    if (part == "opacity") { m.SetFloat("_SpecularHighlights", 0f); m.EnableKeyword("_SPECULARHIGHLIGHTS_OFF"); m.SetFloat("_EnvironmentReflections", 0f); m.EnableKeyword("_ENVIRONMENTREFLECTIONS_OFF"); }
                    m.SetFloat("_Metallic", 0f);
                    bool cutout = part == "opacity";
                    m.SetFloat("_AlphaClip", cutout ? 1f : 0f);
                    m.SetFloat("_Cutoff", 0.5f);
                    m.SetFloat("_AlphaToMask", 0f); // plain clip: alpha-to-coverage leaves card edges visible without MSAA
                    if (cutout) { m.EnableKeyword("_ALPHATEST_ON"); m.SetFloat("_Cull", 0f); m.renderQueue = (int)RenderQueue.AlphaTest; }
                    else { m.DisableKeyword("_ALPHATEST_ON"); m.SetFloat("_Cull", 2f); m.renderQueue = -1; }
                    m.enableInstancing = true;
                    EditorUtility.SetDirty(m);
                    mats[i] = m;
                }
                r.sharedMaterials = mats;
            }
            AssetDatabase.SaveAssets();
        }

        static string SafeName(string s) => new string(s.Select(c => char.IsLetterOrDigit(c) || c == '_' ? c : '_').ToArray());

        // ------------------------------------------------------------------ animator (Humanoid avatars)
        // Base layer: one Idle / Listen / Talk state per posture family; each is a blend tree over clip
        // variants driven by a slowly wandering "Variation" parameter so loops do not repeat visibly.
        // Gesture layer: upper body only (legs keep the base layer), one-shot clips selected by GestureId.
        // Face, gaze, head gestures and posture lean are procedural on top (CustomerAvatar.LateUpdate),
        // so they run independently of the body animation.
        static readonly string[][] IdleClips =
        {
            new[] { "idle_neutral_01", "idle_neutral_02", "idle_breathe_01" },   // Relaxed
            new[] { "idle_waiting_01", "idle_neutral_03" },                      // Tense
            new[] { "idle_angry_01", "idle_waiting_01" },                        // Upset
            new[] { "idle_nervous_01", "idle_nervous_03" },                      // Anxious
        };
        static readonly string[][] ListenClips =
        {
            new[] { "gestic_listen_neutral_01", "gestic_listen_relaxed_01" },
            new[] { "gestic_listen_neutral_01", "idle_waiting_01" },
            new[] { "gestic_listen_angry_01" },
            new[] { "gestic_listen_nervous_01", "gestic_listen_sad_01" },
        };
        static readonly string[][] TalkClips =
        {
            new[] { "gestic_talk_neutral_01", "gestic_talk_relaxed_01", "gestic_talk_neutral_02" },
            new[] { "gestic_talk_excited_01", "gestic_talk_left_01" },
            new[] { "gestic_talk_excited_01", "gestic_talk_cool" },
            new[] { "gestic_talk_nervous_01", "gestic_talk_sad_01" },
        };
        static readonly (Gesture g, string clip)[] GestureClips =
        {
            (Gesture.Nod, "gestic_listen_accept_01"),
            (Gesture.HeadShake, "gestic_listen_deny_01"),
            (Gesture.WaveOff, "gestic_listen_deny_01"),
            (Gesture.Shrug, "gestic_shrug_01"),
            (Gesture.Thinking, "gestic_thoughtful_01"),
            (Gesture.OpenPalmQuestioning, "gestic_presentation_right_01"),
            (Gesture.PointAtCounter, "gestic_presentation_right_01"),
            (Gesture.SmallLaugh, "gestic_laugh_low"),
            (Gesture.RubForehead, "idle_scratch_head_01"),
            (Gesture.CheckWatch, "idle_look_around_01"),
        };

        static AnimatorController BuildAnimatorController(string modelPath, out string info)
        {
            string prefix = modelPath.IndexOf("female", StringComparison.OrdinalIgnoreCase) >= 0 ? "f_" : "m_";
            var clips = AssetDatabase.FindAssets("t:AnimationClip", new[] { "Assets/Avatars/Animations" })
                .SelectMany(g => AssetDatabase.LoadAllAssetsAtPath(AssetDatabase.GUIDToAssetPath(g)).OfType<AnimationClip>())
                .Where(c => !c.name.StartsWith("__preview")).GroupBy(c => c.name).Select(g => g.First()).ToList();
            AnimationClip Clip(string stem) =>
                clips.FirstOrDefault(c => c.name.Equals(prefix + stem, StringComparison.OrdinalIgnoreCase)) ??
                clips.FirstOrDefault(c => c.name.Equals("m_" + stem, StringComparison.OrdinalIgnoreCase)); // male clips retarget fine
            if (clips.Count == 0) { info = "no body clips under Assets/Avatars/Animations (face, gaze, head gestures and lip sync still work)"; return null; }

            Directory.CreateDirectory("Assets/Avatars/Generated");
            string path = "Assets/Avatars/Generated/CustomerAnimator_" + prefix.TrimEnd('_') + ".controller";
            AssetDatabase.DeleteAsset(path);
            var ac = AnimatorController.CreateAnimatorControllerAtPath(path);
            foreach (var (n, t) in new[] { ("Speaking", AnimatorControllerParameterType.Bool), ("Listening", AnimatorControllerParameterType.Bool),
                ("Posture", AnimatorControllerParameterType.Int), ("Mood", AnimatorControllerParameterType.Int), ("Variation", AnimatorControllerParameterType.Float),
                ("Intensity", AnimatorControllerParameterType.Float), ("Level", AnimatorControllerParameterType.Float), ("Upset", AnimatorControllerParameterType.Float),
                ("GestureId", AnimatorControllerParameterType.Int), ("Gesture", AnimatorControllerParameterType.Trigger) })
                ac.AddParameter(n, t);

            var sb = new StringBuilder("animator " + path + ":");
            var sm = ac.layers[0].stateMachine;
            int missing = 0;
            Motion Blend(string name, string[] stems)
            {
                var cs = stems.Select(Clip).Where(c => c != null).Distinct().ToList();
                missing += stems.Length - cs.Count;
                if (cs.Count == 0) return null;
                if (cs.Count == 1) return cs[0];
                var tree = new BlendTree { name = name, blendType = BlendTreeType.Simple1D, blendParameter = "Variation", useAutomaticThresholds = true, hideFlags = HideFlags.HideInHierarchy };
                AssetDatabase.AddObjectToAsset(tree, ac);
                foreach (var c in cs) tree.AddChild(c);
                return tree;
            }
            for (int p = 0; p < 4; p++)
            {
                string pn = ((Posture)p).ToString();
                var idle = sm.AddState("Idle_" + pn, new Vector3(300, 70 * p)); idle.motion = Blend("Idle_" + pn, IdleClips[p]);
                var listen = sm.AddState("Listen_" + pn, new Vector3(560, 70 * p)); listen.motion = Blend("Listen_" + pn, ListenClips[p]) ?? idle.motion;
                var talk = sm.AddState("Talk_" + pn, new Vector3(820, 70 * p)); talk.motion = Blend("Talk_" + pn, TalkClips[p]) ?? idle.motion;
                if (p == 0) sm.defaultState = idle;
                // Different start offsets per state so transitions never land on the same frame.
                idle.cycleOffset = 0.0f; listen.cycleOffset = 0.33f; talk.cycleOffset = 0.66f;
                void To(AnimatorState s, bool speakingCond, bool? listening)
                {
                    var tr = sm.AddAnyStateTransition(s);
                    tr.canTransitionToSelf = false; tr.hasExitTime = false; tr.duration = 0.6f; tr.interruptionSource = TransitionInterruptionSource.Destination;
                    tr.AddCondition(AnimatorConditionMode.Equals, p, "Posture");
                    tr.AddCondition(speakingCond ? AnimatorConditionMode.If : AnimatorConditionMode.IfNot, 0, "Speaking");
                    if (listening.HasValue) tr.AddCondition(listening.Value ? AnimatorConditionMode.If : AnimatorConditionMode.IfNot, 0, "Listening");
                }
                To(idle, false, false); To(listen, false, true); To(talk, true, null);
                sb.Append($" {pn}:{idle.motion?.name}/{listen.motion?.name}/{talk.motion?.name}");
            }

            // Upper-body gesture layer.
            var mask = new AvatarMask { name = "UpperBody" };
            foreach (AvatarMaskBodyPart part in Enum.GetValues(typeof(AvatarMaskBodyPart)))
            {
                if (part == AvatarMaskBodyPart.LastBodyPart) continue;
                bool on = part == AvatarMaskBodyPart.Body || part == AvatarMaskBodyPart.Head || part == AvatarMaskBodyPart.LeftArm || part == AvatarMaskBodyPart.RightArm ||
                          part == AvatarMaskBodyPart.LeftFingers || part == AvatarMaskBodyPart.RightFingers;
                mask.SetHumanoidBodyPartActive(part, on);
            }
            AssetDatabase.AddObjectToAsset(mask, ac);
            ac.AddLayer("Gestures");
            var layers = ac.layers;
            layers[1].avatarMask = mask; layers[1].defaultWeight = 1f; layers[1].blendingMode = AnimatorLayerBlendingMode.Override;
            ac.layers = layers;
            var gsm = ac.layers[1].stateMachine;
            var empty = gsm.AddState("None", new Vector3(300, 0)); gsm.defaultState = empty;
            int y = 1; var mapped = new List<string>();
            foreach (var (g, stem) in GestureClips)
            {
                var c = Clip(stem); if (c == null) continue;
                var st = gsm.AddState("G_" + g, new Vector3(600, 60 * y++)); st.motion = c;
                var tr = gsm.AddAnyStateTransition(st);
                tr.canTransitionToSelf = false; tr.hasExitTime = false; tr.duration = 0.35f;
                tr.AddCondition(AnimatorConditionMode.If, 0, "Gesture");
                tr.AddCondition(AnimatorConditionMode.Equals, (int)g, "GestureId");
                var back = st.AddTransition(empty); back.hasExitTime = true; back.exitTime = 0.85f; back.duration = 0.4f;
                mapped.Add(g.ToString());
            }
            AssetDatabase.SaveAssets();
            sb.Append($" | gestures: {string.Join(",", mapped)} | missing clip variants: {missing}");
            info = sb.ToString();
            return ac;
        }

        // ------------------------------------------------------------------ report and screenshots
        public static string Report()
        {
            var root = GameObject.Find(CustomerName);
            if (root == null) return "no " + CustomerName + " in the scene";
            var face = root.GetComponentInChildren<FaceRig>();
            var av = root.GetComponent<CustomerAvatar>();
            var lip = av != null ? av.lipSync : null;
            var sb = new StringBuilder();
            sb.AppendLine($"{CustomerName} at {root.transform.position} yaw {root.transform.eulerAngles.y:0}");
            if (av != null) sb.AppendLine($"avatar: mood={av.moodName} speaking={av.speaking} level={av.speechLevel:0.00} head={(av.head ? av.head.name : "-")} eyes={(av.leftEye ? "yes" : "-")}");
            if (lip != null) sb.AppendLine($"lip: jaw={lip.current.jawOpen:0.00} round={lip.current.round:0.00} wide={lip.current.wide:0.00} fric={lip.current.fricative:0.00} voice={lip.voiceActive}");
            var m = UnityEngine.Object.FindFirstObjectByType<ConversationManager>();
            sb.AppendLine("voice source: " + (m != null && m.customerAudioSource != null ? m.customerAudioSource.name : "-"));
            if (face != null) sb.Append(face.Describe());
            return sb.ToString();
        }

        public static string Shots(string tag, bool faceOnly = false)
        {
            var root = GameObject.Find(CustomerName);
            if (root == null) return "no " + CustomerName;
            Directory.CreateDirectory(ShotDir);
            var av = root.GetComponent<CustomerAvatar>();
            var head = av != null && av.head != null ? av.head : FindDeep(root.transform, "Head");
            Vector3 faceC = head != null ? head.position + Vector3.up * 0.06f : root.transform.position + Vector3.up * 1.6f;
            var fwd = root.transform.forward;
            var shots = new List<(string, Vector3, Vector3, float)>
            {
                ("face", faceC + fwd * 0.55f + root.transform.right * 0.08f, faceC, 32f),
            };
            if (!faceOnly)
            {
                // Trainee's view across the counter (seated/standing teller eye height ~1.6 m above floor).
                shots.Add(("teller", root.transform.position + fwd * 1.85f + Vector3.up * 1.55f, faceC - Vector3.up * 0.35f, 60f));
                shots.Add(("full", root.transform.position + fwd * 2.6f + Vector3.up * 1.2f + root.transform.right * 0.6f, root.transform.position + Vector3.up * 0.9f, 50f));
            }
            var go = new GameObject("BOC_AvatarShotCam") { hideFlags = HideFlags.HideAndDontSave };
            var cam = go.AddComponent<Camera>();
            cam.nearClipPlane = 0.02f; cam.farClipPlane = 100f; cam.allowHDR = false;
            var rt = new RenderTexture(1280, 960, 24, RenderTextureFormat.ARGB32) { antiAliasing = 4 };
            var outFiles = new List<string>();
            try
            {
                foreach (var (name, pos, target, fov) in shots)
                {
                    cam.transform.position = pos; cam.transform.LookAt(target); cam.fieldOfView = fov;
                    cam.targetTexture = rt; cam.Render();
                    RenderTexture.active = rt;
                    var tex = new Texture2D(rt.width, rt.height, TextureFormat.RGB24, false);
                    tex.ReadPixels(new Rect(0, 0, rt.width, rt.height), 0, 0); tex.Apply();
                    string file = Path.Combine(ShotDir, $"{tag}_{name}.png");
                    File.WriteAllBytes(file, tex.EncodeToPNG());
                    UnityEngine.Object.DestroyImmediate(tex);
                    outFiles.Add(Path.GetFullPath(file));
                }
            }
            finally
            {
                RenderTexture.active = null; cam.targetTexture = null;
                UnityEngine.Object.DestroyImmediate(rt); UnityEngine.Object.DestroyImmediate(go);
            }
            return string.Join("\n", outFiles);
        }

        static Transform FindDeep(Transform root, string name)
        {
            foreach (var t in root.GetComponentsInChildren<Transform>(true))
                if (string.Equals(t.name, name, StringComparison.OrdinalIgnoreCase)) return t;
            return null;
        }
    }
}
#endif
