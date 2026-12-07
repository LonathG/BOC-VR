using System;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.XR.OpenXR;

namespace BOC.EditorTools
{
    /// <summary>
    /// Standalone Meta Quest 3 build.
    ///
    /// Menu: BOC > Build > Quest 3 APK, or headless:
    ///   Unity.exe -batchmode -quit -projectPath BOC_VR -executeMethod BOC.EditorTools.BOCQuestBuild.BuildApk -logFile -
    ///
    /// The backend address and headset token come from BOC_VR/build-config.json (untracked, see
    /// build-config.example.json) or the environment variables BOC_BACKEND_URL / BOC_DEVICE_TOKEN / BOC_DEVICE_ID.
    /// They are written to Resources/BOCAppConfig.json for the build only and deleted afterwards.
    /// The OpenAI key and database credentials are never part of the app.
    /// </summary>
    [InitializeOnLoad]
    public static class BOCQuestBuild
    {
        // Tooling hook: Temp/BOC_BuildCmd/<id>.cmd containing ping | refresh | report | colliders | build  ->  <id>.out
        const string CmdDir = "Temp/BOC_BuildCmd";
        static double s_Next;
        static BOCQuestBuild() { EditorApplication.update += Tick; }
        static void Tick()
        {
            if (EditorApplication.timeSinceStartup < s_Next || EditorApplication.isCompiling || EditorApplication.isPlayingOrWillChangePlaymode) return;
            s_Next = EditorApplication.timeSinceStartup + 0.5;
            if (!Directory.Exists(CmdDir)) return;
            foreach (var f in Directory.GetFiles(CmdDir, "*.cmd"))
            {
                string cmd = File.ReadAllText(f).Trim();
                File.Delete(f);
                string result;
                try
                {
                    switch (cmd)
                    {
                        case "ping": result = "pong " + DateTime.Now; break;
                        case "refresh": AssetDatabase.Refresh(); result = "refreshed"; break;
                        case "report": ReportBatch(); result = File.ReadAllText(Path.Combine(ProjectRoot, "Temp", "boc_report.txt")); break;
                        case "colliders": result = AddWallColliders(save: true); break;
                        case "build": result = Build(out bool ok) + (ok ? "\nOK" : "\nFAILED"); break;
                        default: result = "unknown command " + cmd; break;
                    }
                }
                catch (Exception e) { result = "ERROR: " + e; }
                File.WriteAllText(Path.ChangeExtension(f, ".out"), result);
            }
        }

        public const string Scene = "Assets/Scenes/BOC_BankingSimulation.unity";
        public const string PackageId = "com.bocvr.training";
        public const string ProductName = "BOC VR Training";
        static string ProjectRoot => Path.GetDirectoryName(Application.dataPath);
        static string OutputPath => Path.GetFullPath(Path.Combine(ProjectRoot, "..", "Builds", "BOC_VR_Quest3.apk"));
        const string TempConfig = "Assets/Resources/BOCAppConfig.json";

        [Serializable]
        class BuildConfig { public string backendUrl = ""; public string deviceToken = ""; public string relayToken = ""; public string deviceId = ""; }

        [MenuItem("BOC/Build/Add Wall Colliders")]
        static void MenuColliders() => Debug.Log(AddWallColliders(save: true));

        [MenuItem("BOC/Build/Quest 3 APK")]
        static void MenuBuild() => Debug.Log(Build(out _));

        /// <summary>-executeMethod entry point. Exits with code 1 on failure.</summary>
        public static void BuildApk()
        {
            string log = Build(out bool ok);
            Debug.Log(log);
            if (Application.isBatchMode) EditorApplication.Exit(ok ? 0 : 1);
        }

        public static void AddWallCollidersBatch()
        {
            Debug.Log(AddWallColliders(save: true));
            if (Application.isBatchMode) EditorApplication.Exit(0);
        }

        public static void ReportBatch()
        {
            var scene = EditorSceneManager.GetActiveScene();
            if (scene.path != Scene) scene = EditorSceneManager.OpenScene(Scene, OpenSceneMode.Single);
            var sb = new StringBuilder("BOCREPORT\n");
            foreach (var c in UnityEngine.Object.FindObjectsByType<Collider>(FindObjectsInactive.Include, FindObjectsSortMode.None))
            {
                if (c.name.StartsWith("COL_") && c.name != "COL_Floor") continue;
                sb.AppendLine($"collider {PathOf(c.transform)} {c.GetType().Name} en={c.enabled} trig={c.isTrigger} layer={LayerMask.LayerToName(c.gameObject.layer)} bounds={c.bounds.center}/{c.bounds.size}");
            }
            foreach (var mf in UnityEngine.Object.FindObjectsByType<MeshFilter>(FindObjectsInactive.Include, FindObjectsSortMode.None))
                if (mf.name == "COL_Floor" || mf.name.StartsWith("COL_Wall") || mf.name.StartsWith("COL_Storefront"))
                { var r = mf.GetComponent<Renderer>(); sb.AppendLine($"proxy {PathOf(mf.transform)} bounds={r.bounds.center}/{r.bounds.size}"); }
            foreach (var mb in UnityEngine.Object.FindObjectsByType<MonoBehaviour>(FindObjectsInactive.Include, FindObjectsSortMode.None))
            {
                var t = mb.GetType().Name;
                if (t.Contains("Origin") || t.Contains("Move") || t.Contains("Teleport") || t.Contains("Locomotion") || t.Contains("Climb") || t.Contains("Turn") || t.Contains("Gravity") || t.Contains("CharacterController"))
                    sb.AppendLine($"comp {t} on {PathOf(mb.transform)} en={mb.enabled} pos={mb.transform.position}");
            }
            foreach (var cc in UnityEngine.Object.FindObjectsByType<CharacterController>(FindObjectsInactive.Include, FindObjectsSortMode.None))
            {
                sb.AppendLine($"cc {PathOf(cc.transform)} h={cc.height} r={cc.radius}");
                Physics.SyncTransforms();
                var b = cc.bounds;
                // the trainee's body above the ankles must not start inside a wall/counter proxy
                var half = new Vector3(cc.radius, (b.size.y - 0.3f) / 2f, cc.radius);
                foreach (var hit in Physics.OverlapBox(b.center + Vector3.up * 0.15f, half))
                    if (hit != cc) sb.AppendLine($"  spawn overlaps {PathOf(hit.transform)}");
                int cols = UnityEngine.Object.FindObjectsByType<BoxCollider>(FindObjectsInactive.Include, FindObjectsSortMode.None).Count(c => c.name.StartsWith("COL_"));
                sb.AppendLine($"COL_ box colliders: {cols}");
            }
            File.WriteAllText(System.IO.Path.Combine(ProjectRoot, "Temp", "boc_report.txt"), sb.ToString());
            if (Application.isBatchMode) EditorApplication.Exit(0);
        }

        static string PathOf(Transform t) => t.parent == null ? t.name : PathOf(t.parent) + "/" + t.name;

        // ------------------------------------------------------------------ colliders
        /// <summary>
        /// Gives every COL_* proxy from BOC_Bank_Colliders.fbx a BoxCollider (fitted to its box mesh), so the trainee
        /// cannot walk or teleport through walls, counters, glass rooms or columns. The proxies stay invisible.
        /// Idempotent: proxies that already have a collider are left alone.
        /// </summary>
        public static string AddWallColliders(bool save)
        {
            var scene = EditorSceneManager.GetActiveScene();
            if (scene.path != Scene) scene = EditorSceneManager.OpenScene(Scene, OpenSceneMode.Single);
            int added = 0, had = 0, roots = 0;
            foreach (var root in scene.GetRootGameObjects().SelectMany(r => r.GetComponentsInChildren<Transform>(true)))
            {
                if (!PrefabUtility.IsAnyPrefabInstanceRoot(root.gameObject)) continue;
                string src = PrefabUtility.GetPrefabAssetPathOfNearestInstanceRoot(root.gameObject) ?? "";
                if (!src.EndsWith("BOC_Bank_Colliders.fbx")) continue;
                roots++;
                if (!root.gameObject.activeSelf) root.gameObject.SetActive(true);
                foreach (var mf in root.GetComponentsInChildren<MeshFilter>(true))
                {
                    var go = mf.gameObject;
                    if (!go.name.StartsWith("COL_")) continue;
                    if (go.name.Contains("Chair_Office"))
                    {
                        // Rolling teller chairs sit exactly where the trainee stands; keep them walk-through.
                        var existing = go.GetComponent<Collider>();
                        if (existing != null) { Undo.DestroyObjectImmediate(existing); added++; }
                        continue;
                    }
                    if (go.GetComponent<Collider>() != null) { had++; continue; }
                    Undo.AddComponent<BoxCollider>(go); // fits the mesh bounds automatically
                    var r = go.GetComponent<MeshRenderer>();
                    if (r != null) r.enabled = false;
                    added++;
                }
            }
            if (roots == 0) return "No BOC_Bank_Colliders instance in " + Scene + ". Drag Assets/Environment/FBX/BOC_Bank_Colliders.fbx into the scene first.";
            if (added > 0)
            {
                EditorSceneManager.MarkSceneDirty(scene);
                if (save) EditorSceneManager.SaveScene(scene);
            }
            return $"Wall colliders: added {added}, already present {had}.";
        }

        // ------------------------------------------------------------------ build
        static BuildConfig ReadConfig(StringBuilder log)
        {
            var cfg = new BuildConfig();
            string file = Path.Combine(ProjectRoot, "build-config.json");
            if (File.Exists(file)) { JsonUtility.FromJsonOverwrite(File.ReadAllText(file), cfg); log.AppendLine("config: build-config.json"); }
            cfg.backendUrl = Env("BOC_BACKEND_URL", cfg.backendUrl);
            cfg.deviceToken = Env("BOC_DEVICE_TOKEN", cfg.deviceToken);
            cfg.relayToken = Env("BOC_RELAY_TOKEN", cfg.relayToken);
            cfg.deviceId = Env("BOC_DEVICE_ID", cfg.deviceId);
            return cfg;
        }

        static string Env(string k, string fallback) { var v = Environment.GetEnvironmentVariable(k); return string.IsNullOrEmpty(v) ? fallback : v; }

        public static string Build(out bool ok)
        {
            ok = false;
            var log = new StringBuilder("BOC Quest 3 build\n");
            var cfg = ReadConfig(log);
            cfg.backendUrl = (cfg.backendUrl ?? "").Trim().TrimEnd('/');
            if (!(cfg.backendUrl.StartsWith("https://") || cfg.backendUrl.StartsWith("http://")))
                return log.Append("FAILED: set backendUrl in BOC_VR/build-config.json (or BOC_BACKEND_URL), e.g. https://your-backend.onrender.com").ToString();
            bool https = cfg.backendUrl.StartsWith("https://");
            if (!https) log.AppendLine("WARNING: plain http backend. Only for a backend PC on the local network; use https in production.");
            if (string.IsNullOrEmpty(cfg.deviceToken)) log.AppendLine("WARNING: no deviceToken; a hosted backend will reject this headset.");
            log.AppendLine("backend: " + cfg.backendUrl + (string.IsNullOrEmpty(cfg.deviceId) ? "" : "  device: " + cfg.deviceId));

            if (EditorUserBuildSettings.activeBuildTarget != BuildTarget.Android)
            {
                log.AppendLine("switching build target to Android");
                if (!EditorUserBuildSettings.SwitchActiveBuildTarget(BuildTargetGroup.Android, BuildTarget.Android))
                    return log.Append("FAILED: could not switch to Android (is Android Build Support installed?)").ToString();
            }

            ConfigurePlayer(https, log);
            log.AppendLine(AddWallColliders(save: true));
            ConfigureOpenXR(log);

            Directory.CreateDirectory(Path.GetDirectoryName(TempConfig));
            File.WriteAllText(TempConfig, JsonUtility.ToJson(new BOC.Config.BOCAppConfig
            {
                backendUrl = cfg.backendUrl, deviceToken = cfg.deviceToken, relayToken = cfg.relayToken, deviceId = cfg.deviceId,
            }));
            AssetDatabase.ImportAsset(TempConfig, ImportAssetOptions.ForceSynchronousImport);
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(OutputPath));
                var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
                {
                    scenes = new[] { Scene },
                    locationPathName = OutputPath,
                    target = BuildTarget.Android,
                    targetGroup = BuildTargetGroup.Android,
                    options = BuildOptions.None,
                });
                var s = report.summary;
                log.AppendLine($"result: {s.result}, {s.totalErrors} errors, {s.totalWarnings} warnings, {s.totalTime.TotalMinutes:F1} min");
                if (s.result == BuildResult.Succeeded)
                {
                    ok = true;
                    log.AppendLine($"APK: {OutputPath} ({new FileInfo(OutputPath).Length / (1024f * 1024f):F0} MB)");
                }
                else
                {
                    foreach (var step in report.steps)
                        foreach (var m in step.messages)
                            if (m.type == LogType.Error || m.type == LogType.Exception) log.AppendLine("  " + m.content);
                }
            }
            finally
            {
                AssetDatabase.DeleteAsset(TempConfig); // the token never stays in the project
                if (File.Exists(TempConfig)) File.Delete(TempConfig);
            }
            return log.ToString();
        }

        static void ConfigurePlayer(bool https, StringBuilder log)
        {
            var android = NamedBuildTarget.Android;
            PlayerSettings.productName = ProductName;
            PlayerSettings.SetApplicationIdentifier(android, PackageId);
            PlayerSettings.SetScriptingBackend(android, ScriptingImplementation.IL2CPP);
            PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
            if ((int)PlayerSettings.Android.minSdkVersion < 32) PlayerSettings.Android.minSdkVersion = (AndroidSdkVersions)32;
            PlayerSettings.Android.forceInternetPermission = true;
            PlayerSettings.insecureHttpOption = https ? InsecureHttpOption.NotAllowed : InsecureHttpOption.AlwaysAllowed;
            PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.Android, false);
            PlayerSettings.SetGraphicsAPIs(BuildTarget.Android, new[] { UnityEngine.Rendering.GraphicsDeviceType.Vulkan });
            EditorUserBuildSettings.androidBuildSubtarget = MobileTextureSubtarget.ASTC;
            EditorUserBuildSettings.buildAppBundle = false;
            EditorUserBuildSettings.development = false;
            AssetDatabase.SaveAssets();
            log.AppendLine($"player: {PackageId}, IL2CPP ARM64, Vulkan, ASTC, min SDK {(int)PlayerSettings.Android.minSdkVersion}, http {(https ? "blocked" : "allowed")}");
        }

        // Quest 3 runs Meta's OpenXR runtime. "Android XR Support" targets other headsets and only adds risk here.
        static void ConfigureOpenXR(StringBuilder log)
        {
            var settings = OpenXRSettings.GetSettingsForBuildTargetGroup(BuildTargetGroup.Android);
            if (settings == null) { log.AppendLine("WARNING: no OpenXR settings for Android"); return; }
            foreach (var f in settings.GetFeatures())
            {
                string n = f.GetType().FullName ?? "";
                var so = new SerializedObject(f);
                string ui = so.FindProperty("nameUi")?.stringValue ?? f.name;
                bool quest = n.EndsWith(".MetaQuestFeature") || ui == "Meta Quest Support";
                bool androidXr = ui.StartsWith("Android XR");
                if (quest && !f.enabled) { f.enabled = true; EditorUtility.SetDirty(f); log.AppendLine("OpenXR: enabled " + ui); }
                if (androidXr && f.enabled) { f.enabled = false; EditorUtility.SetDirty(f); log.AppendLine("OpenXR: disabled " + ui + " (" + n + ")"); }
            }
            AssetDatabase.SaveAssets();
        }
    }
}
