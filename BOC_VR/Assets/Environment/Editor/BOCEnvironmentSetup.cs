// Editor-only setup for the Blender-built bank interior (Assets/Environment).
// Menu: BOC > Environment. Every step is idempotent and can be re-run after the FBX is rebuilt.
// It also runs commands dropped as Temp/BOC_Cmd/<id>.cmd files, so tooling can drive it.
#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace BOC.EditorTools
{
    [InitializeOnLoad]
    public static class BOCEnvironmentSetup
    {
        const string EnvDir = "Assets/Environment";
        const string FbxDir = EnvDir + "/FBX";
        const string TexDir = EnvDir + "/Textures";
        const string MatDir = EnvDir + "/Materials";
        const string LightDir = EnvDir + "/Lighting";
        const string CmdDir = "Temp/BOC_Cmd";
        const string RigName = "BOC_Environment_Lighting";

        // ------------------------------------------------------------------ command runner
        static double s_Next;
        static BOCEnvironmentSetup() { EditorApplication.update += Tick; }

        static void Tick()
        {
            if (EditorApplication.timeSinceStartup < s_Next) return;
            s_Next = EditorApplication.timeSinceStartup + 0.5;
            if (!Directory.Exists(CmdDir)) return;
            foreach (var f in Directory.GetFiles(CmdDir, "*.cmd"))
            {
                string cmd = File.ReadAllText(f).Trim();
                File.Delete(f);
                string outPath = Path.ChangeExtension(f, ".out");
                string result;
                try { result = Run(cmd, outPath); }
                catch (Exception e) { result = "ERROR: " + e; }
                if (result != null) File.WriteAllText(outPath, result);
            }
        }

        static string Run(string cmd, string outPath)
        {
            var parts = cmd.Split(new[] { ' ' }, 2);
            string arg = parts.Length > 1 ? parts[1] : "";
            switch (parts[0])
            {
                case "ping": return "pong " + DateTime.Now;
                case "refresh":
                    File.WriteAllText(outPath, "refreshing");
                    AssetDatabase.Refresh();
                    return null;
                case "report": return Report();
                case "materials": return SetupMaterials();
                case "lighting": return SetupLighting();
                case "bake": return StartBake(arg == "preview");
                case "bakestatus":
                    return $"running={Lightmapping.isRunning} progress={Lightmapping.buildProgress:0.00} lightmaps={LightmapSettings.lightmaps.Length}";
                case "cancelbake": Lightmapping.Cancel(); return "cancelled";
                case "postfx": return SetupPostFx();
                case "shots": return Shots(string.IsNullOrEmpty(arg) ? "shot" : arg);
                case "save":
                    EditorSceneManager.SaveScene(SceneManager.GetActiveScene());
                    AssetDatabase.SaveAssets();
                    return "saved " + SceneManager.GetActiveScene().path;
                default: return "unknown command: " + cmd;
            }
        }

        // ------------------------------------------------------------------ menu
        [MenuItem("BOC/Environment/1. Set Up Materials")] static void MenuMaterials() => Debug.Log(SetupMaterials());
        [MenuItem("BOC/Environment/2. Set Up Scene Lighting")] static void MenuLighting() => Debug.Log(SetupLighting());
        [MenuItem("BOC/Environment/3. Bake Lighting (Preview)")] static void MenuBakePreview() => Debug.Log(StartBake(true));
        [MenuItem("BOC/Environment/4. Bake Lighting (Final)")] static void MenuBakeFinal() => Debug.Log(StartBake(false));
        [MenuItem("BOC/Environment/Capture Review Screenshots")] static void MenuShots() => Debug.Log(Shots("shot"));
        [MenuItem("BOC/Environment/Report")] static void MenuReport() => Debug.Log(Report());

        // ------------------------------------------------------------------ scene helpers
        static IEnumerable<GameObject> EnvRoots()
        {
            foreach (var root in SceneManager.GetActiveScene().GetRootGameObjects())
                foreach (var t in root.GetComponentsInChildren<Transform>(true))
                {
                    if (!PrefabUtility.IsOutermostPrefabInstanceRoot(t.gameObject)) continue;
                    string p = PrefabUtility.GetPrefabAssetPathOfNearestInstanceRoot(t.gameObject);
                    if (p != null && p.StartsWith(FbxDir)) yield return t.gameObject;
                }
        }

        static GameObject FullRoot() =>
            EnvRoots().FirstOrDefault(g => PrefabUtility.GetPrefabAssetPathOfNearestInstanceRoot(g).EndsWith("BOC_Bank_Interior_Full.fbx"));

        static Transform FindChild(GameObject root, string prefix) =>
            root.GetComponentsInChildren<Transform>(true).FirstOrDefault(t => t.name.StartsWith(prefix));

        // Blender (x, y, z) -> Unity world, calibrated from the floor and the kiosk.
        struct Frame { public Vector3 origin; public float sx, sz; public bool swap; public float floorY; }
        static Frame s_Frame;

        static bool Calibrate(GameObject root, StringBuilder log)
        {
            var floor = FindChild(root, "SM_Arch_Floor");
            var kiosk = FindChild(root, "SM_Token_Kiosk");
            if (floor == null || kiosk == null) { log?.AppendLine("calibration failed: floor or kiosk not found"); return false; }
            var b = floor.GetComponent<Renderer>().bounds;
            Vector3 c = b.center;              // Blender (0, 7.5)
            Vector3 k = kiosk.position;        // Blender (4.6, 2.4)
            float dx = k.x - c.x, dz = k.z - c.z; // expected |4.6| and |-5.1|
            var f = new Frame { floorY = b.max.y };
            f.swap = Mathf.Abs(Mathf.Abs(dx) - 5.1f) < Mathf.Abs(Mathf.Abs(dx) - 4.6f);
            if (!f.swap) { f.sx = Mathf.Sign(dx / 4.6f); f.sz = Mathf.Sign(dz / -5.1f); }
            else { f.sx = Mathf.Sign(dz / 4.6f); f.sz = Mathf.Sign(dx / -5.1f); }
            f.origin = new Vector3(c.x, b.max.y, c.z);
            s_Frame = f;
            log?.AppendLine($"calibration: floor bounds {b.min}..{b.max} kiosk {k} swap={f.swap} sx={f.sx} sz={f.sz}");
            return true;
        }

        static Vector3 BV(float x, float y, float z) // Blender vector -> Unity vector
        {
            float ux = s_Frame.sx * x, uz = s_Frame.sz * y;
            return s_Frame.swap ? new Vector3(uz, z, ux) : new Vector3(ux, z, uz);
        }
        static Vector3 BP(float x, float y, float z) => s_Frame.origin + BV(x, y - 7.5f, z);

        // ------------------------------------------------------------------ report
        static string Report()
        {
            var sb = new StringBuilder();
            var scene = SceneManager.GetActiveScene();
            sb.AppendLine($"scene {scene.path} dirty={scene.isDirty}");
            foreach (var r in EnvRoots())
                sb.AppendLine($"env root '{r.name}' <- {PrefabUtility.GetPrefabAssetPathOfNearestInstanceRoot(r)} pos {r.transform.position} rot {r.transform.eulerAngles} scale {r.transform.lossyScale} renderers {r.GetComponentsInChildren<Renderer>(true).Length}");
            var full = FullRoot();
            if (full != null)
            {
                Calibrate(full, sb);
                var mats = full.GetComponentsInChildren<Renderer>(true).SelectMany(x => x.sharedMaterials).Where(m => m).Distinct();
                foreach (var m in mats)
                    sb.AppendLine($"  mat {m.name} shader={m.shader.name} path={AssetDatabase.GetAssetPath(m)} tex={(m.HasProperty("_BaseMap") && m.GetTexture("_BaseMap") ? m.GetTexture("_BaseMap").name : "-")}");
                foreach (var t in full.GetComponentsInChildren<Transform>(true).Take(400))
                    if (t.parent == full.transform) sb.AppendLine($"  obj {t.name} {t.position} static={GameObjectUtility.GetStaticEditorFlags(t.gameObject)}");
            }
            foreach (var l in UnityEngine.Object.FindObjectsByType<Light>(FindObjectsInactive.Include, FindObjectsSortMode.None))
                sb.AppendLine($"light '{l.name}' {l.type} {l.lightmapBakeType} I={l.intensity} active={l.isActiveAndEnabled} pos {l.transform.position} rot {l.transform.eulerAngles}");
            foreach (var p in UnityEngine.Object.FindObjectsByType<LightProbeGroup>(FindObjectsInactive.Include, FindObjectsSortMode.None))
                sb.AppendLine($"probegroup '{p.name}' n={p.probePositions.Length} pos {p.transform.position} active={p.isActiveAndEnabled}");
            foreach (var p in UnityEngine.Object.FindObjectsByType<ReflectionProbe>(FindObjectsInactive.Include, FindObjectsSortMode.None))
                sb.AppendLine($"reflprobe '{p.name}' {p.mode} pos {p.transform.position} size {p.size} active={p.isActiveAndEnabled}");
            foreach (var v in UnityEngine.Object.FindObjectsByType<Volume>(FindObjectsInactive.Include, FindObjectsSortMode.None))
                sb.AppendLine($"volume '{v.name}' global={v.isGlobal} profile={(v.sharedProfile ? v.sharedProfile.name : "-")} active={v.isActiveAndEnabled}");
            foreach (var c in UnityEngine.Object.FindObjectsByType<Camera>(FindObjectsInactive.Include, FindObjectsSortMode.None))
                sb.AppendLine($"camera '{c.name}' pos {c.transform.position} hdr={c.allowHDR}");
            sb.AppendLine($"fog={RenderSettings.fog} ambient={RenderSettings.ambientMode} sky={(RenderSettings.skybox ? RenderSettings.skybox.name : "-")} lightingSettings={(Lightmapping.lightingSettings ? AssetDatabase.GetAssetPath(Lightmapping.lightingSettings) : "none")} lightmaps={LightmapSettings.lightmaps.Length}");
            sb.AppendLine($"pipeline={(GraphicsSettings.currentRenderPipeline ? GraphicsSettings.currentRenderPipeline.name : "-")} quality={QualitySettings.names[QualitySettings.GetQualityLevel()]}");
            return sb.ToString();
        }

        // ------------------------------------------------------------------ materials
        class Spec
        {
            public string name; public Color color = Color.white; public float smooth = 0.5f, metal;
            public string tex, normal; public float normalScale = 1f;
            public Color emit = Color.black; public float emitI; public bool emitTex;
            public float alpha = 1f; public bool twoSided;
        }

        static Color C(float r, float g, float b) => new Color(r, g, b, 1);

        // Mirrors make_mat() in Environment/scripts/build_bank_interior.py (smoothness = 1 - roughness).
        static readonly Spec[] Specs =
        {
            new Spec{ name="M_Floor_Tile_Beige", smooth=0.80f, tex="T_Floor_Tile_BaseColor", normal="T_Floor_Tile_Height", normalScale=0.6f },
            new Spec{ name="M_Wall_Paint_Cream", color=C(0.86f,0.83f,0.77f), smooth=0.18f },
            new Spec{ name="M_Wall_Stone_Panel", smooth=0.55f, tex="T_Stone_Panel_BaseColor", normal="T_Stone_Panel_Height", normalScale=0.8f },
            new Spec{ name="M_Wood_Teak", smooth=0.58f, tex="T_Wood_Teak_BaseColor", normal="T_Wood_Teak_Height", normalScale=0.35f },
            new Spec{ name="M_Ceiling_White", color=C(0.95f,0.94f,0.92f), smooth=0.10f },
            new Spec{ name="M_Dark_Matte", color=C(0.09f,0.09f,0.095f), smooth=0.30f },
            new Spec{ name="M_Metal_Chrome", color=C(0.86f,0.86f,0.87f), smooth=0.85f, metal=1f },
            new Spec{ name="M_Metal_Aluminium_Dark", color=C(0.20f,0.20f,0.21f), smooth=0.62f, metal=0.7f },
            new Spec{ name="M_Metal_Silver", color=C(0.66f,0.67f,0.69f), smooth=0.68f, metal=0.8f },
            new Spec{ name="M_Upholstery_DarkGrey", color=C(0.13f,0.13f,0.14f), smooth=0.30f },
            new Spec{ name="M_Plastic_Black", color=C(0.035f,0.035f,0.04f), smooth=0.60f },
            new Spec{ name="M_Glass_Clear", color=new Color(0.80f,0.90f,0.90f,0.12f), smooth=0.95f, alpha=0.12f },
            new Spec{ name="M_Glass_Frosted", color=new Color(0.93f,0.95f,0.95f,0.62f), smooth=0.55f, alpha=0.62f },
            new Spec{ name="M_Counter_Top_Stone", color=C(0.90f,0.86f,0.78f), smooth=0.72f },
            new Spec{ name="M_Emissive_Warm", color=C(1f,0.9f,0.8f), smooth=0.5f, emit=C(1f,0.90f,0.78f), emitI=4f },
            new Spec{ name="M_Emissive_White", color=C(1,1,1), smooth=0.5f, emit=C(1,1,1), emitI=2f },
            new Spec{ name="M_Emissive_Amber", color=C(1f,0.75f,0.2f), smooth=0.5f, emit=C(1f,0.70f,0.12f), emitI=2.5f },
            new Spec{ name="M_Emissive_Blue", color=C(0.3f,0.55f,0.95f), smooth=0.6f, emit=C(0.30f,0.55f,0.95f), emitI=1.5f },
            new Spec{ name="M_Screen_Dark", color=C(0.02f,0.04f,0.08f), smooth=0.85f, emit=C(0.04f,0.09f,0.22f), emitI=1f },
            new Spec{ name="M_Screen_UI", color=C(0.7f,0.8f,0.92f), smooth=0.85f, tex="T_Screen_BankingUI", emit=C(0.70f,0.80f,0.95f), emitI=1f, emitTex=true },
            new Spec{ name="M_Plant_Leaf", color=C(0.17f,0.38f,0.12f), smooth=0.45f, twoSided=true },
            new Spec{ name="M_Planter_Concrete", color=C(0.50f,0.49f,0.47f), smooth=0.20f },
            new Spec{ name="M_Paper_White", color=C(0.95f,0.95f,0.93f), smooth=0.10f },
            new Spec{ name="M_Photo_Landscapes", smooth=0.40f, tex="T_Photo_Landscapes_Atlas" },
            new Spec{ name="M_Ext_Pavement", color=C(0.60f,0.59f,0.56f), smooth=0.10f },
            new Spec{ name="M_Ext_Grass", color=C(0.22f,0.40f,0.13f), smooth=0.10f },
        };

        static void EnsureFolder(string path)
        {
            if (AssetDatabase.IsValidFolder(path)) return;
            string parent = Path.GetDirectoryName(path).Replace('\\', '/');
            EnsureFolder(parent);
            AssetDatabase.CreateFolder(parent, Path.GetFileName(path));
        }

        static Texture2D Tex(string name, bool normal, StringBuilder log)
        {
            if (string.IsNullOrEmpty(name)) return null;
            string path = $"{TexDir}/{name}.png";
            var imp = AssetImporter.GetAtPath(path) as TextureImporter;
            if (imp == null) { log.AppendLine("missing texture " + path); return null; }
            bool changed = false;
            void Set<T>(T cur, T val, Action<T> apply) { if (!EqualityComparer<T>.Default.Equals(cur, val)) { apply(val); changed = true; } }
            Set(imp.mipmapEnabled, true, v => imp.mipmapEnabled = v);
            Set(imp.anisoLevel, 4, v => imp.anisoLevel = v);
            Set(imp.maxTextureSize, 1024, v => imp.maxTextureSize = v);
            if (normal)
            {
                Set(imp.textureType, TextureImporterType.NormalMap, v => imp.textureType = v);
                Set(imp.convertToNormalmap, true, v => imp.convertToNormalmap = v);
                Set(imp.heightmapScale, 0.12f, v => imp.heightmapScale = v);
                Set(imp.normalmapFilter, TextureImporterNormalFilter.Sobel, v => imp.normalmapFilter = v);
            }
            else
            {
                Set(imp.textureType, TextureImporterType.Default, v => imp.textureType = v);
                Set(imp.sRGBTexture, true, v => imp.sRGBTexture = v);
            }
            if (changed) imp.SaveAndReimport();
            return AssetDatabase.LoadAssetAtPath<Texture2D>(path);
        }

        static Material BuildMaterial(Spec s, Shader lit, StringBuilder log)
        {
            string path = $"{MatDir}/{s.name}.mat";
            var m = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (m == null) { m = new Material(lit) { name = s.name }; AssetDatabase.CreateAsset(m, path); }
            m.shader = lit;
            m.shaderKeywords = Array.Empty<string>();

            m.SetColor("_BaseColor", s.color);
            m.SetColor("_Color", s.color);
            var baseTex = Tex(s.tex, false, log);
            m.SetTexture("_BaseMap", baseTex);
            m.SetTexture("_MainTex", baseTex);
            m.SetFloat("_Smoothness", s.smooth);
            m.SetFloat("_Metallic", s.metal);
            m.SetFloat("_EnvironmentReflections", 1f);
            m.SetFloat("_SpecularHighlights", 1f);

            var nrm = Tex(s.normal, true, log);
            m.SetTexture("_BumpMap", nrm);
            m.SetFloat("_BumpScale", s.normalScale);
            if (nrm) m.EnableKeyword("_NORMALMAP");

            // surface
            bool transparent = s.alpha < 1f;
            m.SetFloat("_Surface", transparent ? 1 : 0);
            m.SetFloat("_Cull", s.twoSided ? 0 : 2);
            m.doubleSidedGI = s.twoSided;
            m.SetFloat("_AlphaClip", 0);
            if (transparent)
            {
                // Premultiplied blend keeps reflections visible on clear glass.
                m.SetFloat("_Blend", 1);
                m.SetFloat("_SrcBlend", (float)BlendMode.One);
                m.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha);
                m.SetFloat("_SrcBlendAlpha", (float)BlendMode.One);
                m.SetFloat("_DstBlendAlpha", (float)BlendMode.OneMinusSrcAlpha);
                m.SetFloat("_ZWrite", 0);
                m.SetOverrideTag("RenderType", "Transparent");
                m.renderQueue = (int)RenderQueue.Transparent;
                m.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
                m.EnableKeyword("_ALPHAPREMULTIPLY_ON");
                m.SetShaderPassEnabled("DepthOnly", false);
                m.SetShaderPassEnabled("ShadowCaster", false);
            }
            else
            {
                m.SetFloat("_Blend", 0);
                m.SetFloat("_SrcBlend", (float)BlendMode.One);
                m.SetFloat("_DstBlend", (float)BlendMode.Zero);
                m.SetFloat("_SrcBlendAlpha", (float)BlendMode.One);
                m.SetFloat("_DstBlendAlpha", (float)BlendMode.Zero);
                m.SetFloat("_ZWrite", 1);
                m.SetOverrideTag("RenderType", "Opaque");
                m.renderQueue = -1;
                m.SetShaderPassEnabled("DepthOnly", true);
                m.SetShaderPassEnabled("ShadowCaster", true);
            }

            // emission (baked into GI)
            if (s.emitI > 0)
            {
                m.EnableKeyword("_EMISSION");
                m.SetColor("_EmissionColor", s.emit.linear * s.emitI);
                m.SetTexture("_EmissionMap", s.emitTex ? baseTex : null);
                m.globalIlluminationFlags = MaterialGlobalIlluminationFlags.BakedEmissive;
            }
            else
            {
                m.SetColor("_EmissionColor", Color.black);
                m.globalIlluminationFlags = MaterialGlobalIlluminationFlags.EmissiveIsBlack;
            }
            m.enableInstancing = true;
            EditorUtility.SetDirty(m);
            return m;
        }

        static string SetupMaterials()
        {
            var log = new StringBuilder();
            EnsureFolder(MatDir);
            var lit = Shader.Find("Universal Render Pipeline/Lit");
            if (lit == null) return "URP Lit shader not found";
            var byName = new Dictionary<string, Material>();
            foreach (var s in Specs) byName[s.name] = BuildMaterial(s, lit, log);
            AssetDatabase.SaveAssets();

            foreach (var path in Directory.GetFiles(FbxDir, "*.fbx", SearchOption.AllDirectories).Select(p => p.Replace('\\', '/')))
            {
                var imp = AssetImporter.GetAtPath(path) as ModelImporter;
                if (imp == null) continue;
                var names = new HashSet<string>(AssetDatabase.LoadAllAssetRepresentationsAtPath(path).OfType<Material>().Select(m => m.name));
                foreach (var kv in imp.GetExternalObjectMap())
                    if (kv.Key.type == typeof(Material)) names.Add(kv.Key.name);
                // materials the FBX declares but which were never remapped show up only on the imported meshes' renderers
                var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(path);
                if (prefab) foreach (var r in prefab.GetComponentsInChildren<Renderer>(true)) foreach (var m in r.sharedMaterials) if (m) names.Add(m.name);

                int n = 0;
                foreach (var name in names)
                {
                    if (!byName.TryGetValue(name, out var mat)) { log.AppendLine($"  {Path.GetFileName(path)}: no spec for '{name}'"); continue; }
                    imp.AddRemap(new AssetImporter.SourceAssetIdentifier(typeof(Material), name), mat);
                    n++;
                }
                imp.generateSecondaryUV = false; // UV2 comes from Blender
                imp.SaveAndReimport();
                log.AppendLine($"{Path.GetFileName(path)}: remapped {n}/{names.Count}");
            }
            return log.ToString();
        }

        // ------------------------------------------------------------------ lighting
        static readonly string[] Dynamic = { "SM_Chair_Office", "SM_Chair_Guest", "SM_Workstation_Set", "SM_Magazines", "SM_Token_Kiosk", "SM_Door_", "SM_Gate_" };
        static readonly string[] ProbeLit = { "SM_Plant_", "SM_Seat_Beam4", "SM_AC_Cassette", "SM_Wall_Sconce", "SM_Queue_Display", "SM_Counter_Sign_" };

        static bool IsGlass(Renderer r) => r.sharedMaterials.Any(m => m && m.name.StartsWith("M_Glass"));

        static void SetLightmapScale(Renderer r, float scale)
        {
            var so = new SerializedObject(r);
            var p = so.FindProperty("m_ScaleInLightmap");
            if (p != null) { p.floatValue = scale; so.ApplyModifiedPropertiesWithoutUndo(); }
        }

        static string SetupLighting()
        {
            var log = new StringBuilder();
            var full = FullRoot();
            if (full == null) return "BOC_Bank_Interior_Full instance not found in the active scene";
            if (!Calibrate(full, log)) return log.ToString();

            // 0. the Architecture_Static FBX duplicates the Full FBX's walls/floor (z-fighting, double bake):
            //    keep it in the scene but inactive. Collider proxies must never render or bake.
            foreach (var root in EnvRoots().ToList())
            {
                string src = PrefabUtility.GetPrefabAssetPathOfNearestInstanceRoot(root);
                if (src.EndsWith("BOC_Bank_Architecture_Static.fbx") && root.activeSelf)
                { Undo.RecordObject(root, "BOC"); root.SetActive(false); log.AppendLine("deactivated duplicate BOC_Bank_Architecture_Static"); }
                if (src.Contains("Colliders"))
                {
                    int nc = 0, has = 0;
                    foreach (var r in root.GetComponentsInChildren<MeshRenderer>(true))
                    {
                        if (r.enabled) { r.enabled = false; nc++; }
                        GameObjectUtility.SetStaticEditorFlags(r.gameObject, 0);
                        if (r.GetComponent<Collider>()) has++;
                    }
                    log.AppendLine($"collider proxies: hid {nc} renderers, {has} already have a Collider");
                }
            }

            // 1. static flags and GI participation
            const StaticEditorFlags solid = StaticEditorFlags.ContributeGI | StaticEditorFlags.OccluderStatic | StaticEditorFlags.OccludeeStatic |
                                            StaticEditorFlags.BatchingStatic | StaticEditorFlags.ReflectionProbeStatic;
            int nStatic = 0, nDyn = 0, nProbe = 0;
            foreach (var root in EnvRoots())
            {
                string src = PrefabUtility.GetPrefabAssetPathOfNearestInstanceRoot(root);
                if (src.Contains("Colliders") || src.Contains("GameplayMarkers") || !root.activeInHierarchy) continue;
                foreach (var r in root.GetComponentsInChildren<MeshRenderer>(true))
                {
                    var go = r.gameObject;
                    string top = go.transform == root.transform ? go.name : TopName(go.transform, root.transform);
                    if (Dynamic.Any(top.StartsWith))
                    {
                        GameObjectUtility.SetStaticEditorFlags(go, 0);
                        r.lightProbeUsage = LightProbeUsage.BlendProbes; nDyn++;
                    }
                    else if (IsGlass(r))
                    {
                        GameObjectUtility.SetStaticEditorFlags(go, StaticEditorFlags.BatchingStatic | StaticEditorFlags.OccludeeStatic);
                        r.shadowCastingMode = ShadowCastingMode.Off; nProbe++;
                    }
                    else if (ProbeLit.Any(top.StartsWith))
                    {
                        GameObjectUtility.SetStaticEditorFlags(go, solid & ~StaticEditorFlags.OccluderStatic);
                        r.receiveGI = ReceiveGI.LightProbes; r.lightProbeUsage = LightProbeUsage.BlendProbes; nProbe++;
                    }
                    else
                    {
                        GameObjectUtility.SetStaticEditorFlags(go, solid);
                        r.receiveGI = ReceiveGI.Lightmaps; nStatic++;
                        float scale = 1f;
                        if (top.StartsWith("SM_Ext_")) scale = 0.15f;
                        else if (top.StartsWith("SM_Arch_Ceiling_Slats") || top.StartsWith("SM_Arch_Downlights")) scale = 0.4f;
                        else if (top.StartsWith("SM_Frame_") || top.StartsWith("SM_Arch_Skirting")) scale = 0.5f;
                        SetLightmapScale(r, scale);
                    }
                }
            }
            log.AppendLine($"renderers: lightmapped {nStatic}, probe-lit {nProbe}, dynamic {nDyn}");

            // 2. environment: no fog, daylight sky, ambient from sky
            EnsureFolder(LightDir);
            RenderSettings.fog = false;
            var sky = AssetDatabase.LoadAssetAtPath<Material>($"{LightDir}/SKY_Daylight.mat");
            if (sky == null)
            {
                sky = new Material(Shader.Find("Skybox/Procedural"));
                AssetDatabase.CreateAsset(sky, $"{LightDir}/SKY_Daylight.mat");
            }
            sky.SetFloat("_SunSize", 0.035f); sky.SetFloat("_AtmosphereThickness", 0.9f);
            sky.SetColor("_SkyTint", new Color(0.5f, 0.55f, 0.6f)); sky.SetColor("_GroundColor", new Color(0.42f, 0.40f, 0.37f));
            sky.SetFloat("_Exposure", 1.15f);
            RenderSettings.skybox = sky;
            RenderSettings.ambientMode = AmbientMode.Skybox;
            RenderSettings.ambientIntensity = 1f;
            RenderSettings.defaultReflectionMode = DefaultReflectionMode.Skybox;
            RenderSettings.reflectionIntensity = 1f;

            // 3. rig
            var rig = GameObject.Find(RigName);
            if (rig != null) UnityEngine.Object.DestroyImmediate(rig);
            rig = new GameObject(RigName);
            SceneManager.MoveGameObjectToScene(rig, full.scene);

            // sun: reuse the scene's directional light, baked so it only shows where it really reaches through the storefront
            var sun = UnityEngine.Object.FindObjectsByType<Light>(FindObjectsInactive.Exclude, FindObjectsSortMode.None).FirstOrDefault(l => l.type == LightType.Directional);
            if (sun == null) { sun = new GameObject("Sun").AddComponent<Light>(); sun.type = LightType.Directional; sun.transform.SetParent(rig.transform); }
            Undo.RecordObject(sun, "BOC sun"); Undo.RecordObject(sun.transform, "BOC sun");
            sun.lightmapBakeType = LightmapBakeType.Baked;
            sun.color = new Color(1f, 0.95f, 0.88f);
            sun.intensity = 2.2f;
            sun.shadows = LightShadows.Soft;
            sun.shadowAngle = 1.5f;
            sun.transform.rotation = Quaternion.LookRotation(BV(0.45f, 1f, -0.62f).normalized, Vector3.up);
            RenderSettings.sun = sun;
            log.AppendLine($"sun '{sun.name}' rot {sun.transform.eulerAngles}");

            // recessed downlights: one baked spot per emissive disc in SM_Arch_Downlights
            var spots = new GameObject("Downlights"); spots.transform.SetParent(rig.transform);
            int nSpot = 0;
            foreach (var c in DiscCentres(FindChild(full, "SM_Arch_Downlights"), "M_Emissive_Warm", 0.3f))
            {
                var l = new GameObject($"Spot_{nSpot:00}").AddComponent<Light>();
                l.transform.SetParent(spots.transform);
                l.transform.position = c + Vector3.down * 0.03f;
                l.transform.rotation = Quaternion.LookRotation(Vector3.down, Vector3.forward);
                l.type = LightType.Spot; l.lightmapBakeType = LightmapBakeType.Baked;
                l.spotAngle = 120f; l.innerSpotAngle = 50f; l.range = 7f;
                l.color = new Color(1f, 0.93f, 0.85f); l.intensity = 2.3f;
                l.shadows = LightShadows.Soft; l.shadowRadius = 0.06f;
                nSpot++;
            }
            log.AppendLine($"downlight spots: {nSpot}");

            // teller linear lights: baked area lights under each LED strip of the slat ceiling
            var slats = FindChild(full, "SM_Arch_Ceiling_Slats");
            int nArea = 0;
            foreach (var strip in new[] { 10.7f, 13.2f })
            {
                var l = new GameObject($"Area_TellerLinear_{nArea}").AddComponent<Light>();
                l.transform.SetParent(rig.transform);
                l.transform.position = BP(5.55f, strip, 2.90f);
                Vector3 along = BV(1, 0, 0);
                l.transform.rotation = Quaternion.LookRotation(Vector3.down, Vector3.Cross(Vector3.down, along).normalized);
                l.type = LightType.Rectangle; l.lightmapBakeType = LightmapBakeType.Baked;
                l.areaSize = new Vector2(0.12f, 10.2f);
                l.color = new Color(1f, 0.95f, 0.88f); l.intensity = 3f; l.range = 8f;
                l.shadows = LightShadows.Soft;
                nArea++;
            }
            // coffer cove: upward area lights to wash the raised ceiling (Blender coffer x -6.5..3.5, y 2..7.8)
            foreach (var (cx, cy, w, h, rot) in new[] { (-1.5f, 2.15f, 10f, 0.1f, 0f), (-1.5f, 7.65f, 10f, 0.1f, 0f), (-6.35f, 4.9f, 0.1f, 5.8f, 0f), (3.35f, 4.9f, 0.1f, 5.8f, 0f) })
            {
                var l = new GameObject($"Area_Cove_{nArea}").AddComponent<Light>();
                l.transform.SetParent(rig.transform);
                l.transform.position = BP(cx, cy, 3.05f);
                Vector3 bx = BV(1, 0, 0).normalized, by = BV(0, 1, 0).normalized;
                l.transform.rotation = Quaternion.LookRotation(Vector3.up, by);
                l.type = LightType.Rectangle; l.lightmapBakeType = LightmapBakeType.Baked;
                // rectangle X follows the light's right axis, Y its up axis
                Vector3 right = l.transform.right;
                bool xAlongB = Mathf.Abs(Vector3.Dot(right, bx)) > 0.5f;
                l.areaSize = xAlongB ? new Vector2(w, h) : new Vector2(h, w);
                l.color = new Color(1f, 0.90f, 0.78f); l.intensity = 1.4f; l.range = 6f;
                l.shadows = LightShadows.Soft;
                nArea++;
            }
            log.AppendLine($"area lights: {nArea}");

            // 4. light probes over the walkable floor
            var lpg = new GameObject("LightProbes").AddComponent<LightProbeGroup>();
            lpg.transform.SetParent(rig.transform); lpg.transform.position = Vector3.zero;
            var pts = new List<Vector3>();
            for (float x = -10.5f; x <= 10.51f; x += 1.5f)
                for (float y = 0.5f; y <= 14.51f; y += 1.4f)
                    foreach (float z in new[] { 0.35f, 1.3f, 2.5f })
                        pts.Add(BP(x, y, z));
            foreach (var (x, y) in new[] { (2.2f, -2f), (2.2f, -5f), (-2f, -3f), (6f, -3f) }) // outside the entrance
                foreach (float z in new[] { 0.5f, 2f }) pts.Add(BP(x, y, z));
            lpg.probePositions = pts.ToArray();
            log.AppendLine($"light probes: {pts.Count}");

            // template probes that are not ours are disabled, not deleted
            foreach (var g in UnityEngine.Object.FindObjectsByType<LightProbeGroup>(FindObjectsInactive.Exclude, FindObjectsSortMode.None))
                if (g != lpg && !g.transform.IsChildOf(rig.transform)) { Undo.RecordObject(g, "BOC"); g.enabled = false; log.AppendLine($"disabled light probe group '{g.name}'"); }
            foreach (var p in UnityEngine.Object.FindObjectsByType<ReflectionProbe>(FindObjectsInactive.Exclude, FindObjectsSortMode.None))
                if (!p.transform.IsChildOf(rig.transform)) { Undo.RecordObject(p, "BOC"); p.enabled = false; log.AppendLine($"disabled reflection probe '{p.name}'"); }

            // 5. box-projected reflection probes (Blender zones)
            MakeProbe(rig, "Refl_Lobby", -11f, 0f, 11f, 11f, new Vector3(0.5f, 5.5f, 1.6f), 0);
            MakeProbe(rig, "Refl_TellerStaff", -5f, 11f, 11f, 15f, new Vector3(5f, 13f, 1.6f), 1);
            MakeProbe(rig, "Refl_GlassRooms", -11f, 9f, -5f, 15f, new Vector3(-8f, 12f, 1.5f), 1);
            MakeProbe(rig, "Refl_Exterior", -14f, -12f, 14f, 0f, new Vector3(2.2f, -3f, 1.6f), 0, 6f);

            // 6. pipeline: box projection + probe blending (cheap on Quest, big win for the glossy floor)
            var rp = GraphicsSettings.currentRenderPipeline;
            if (rp != null)
            {
                var so = new SerializedObject(rp);
                foreach (var prop in new[] { "m_ReflectionProbeBoxProjection", "m_ReflectionProbeBlending" })
                { var p = so.FindProperty(prop); if (p != null) p.boolValue = true; }
                so.ApplyModifiedProperties();
                log.AppendLine($"pipeline '{rp.name}': box projection + probe blending on");
            }

            // 7. lighting settings asset
            Lightmapping.lightingSettings = GetLightingSettings(false);
            log.AppendLine("lighting settings: " + AssetDatabase.GetAssetPath(Lightmapping.lightingSettings));

            EditorSceneManager.MarkSceneDirty(full.scene);
            return log.ToString();
        }

        static string TopName(Transform t, Transform root)
        {
            while (t.parent != null && t.parent != root) t = t.parent;
            return t.name;
        }

        static void MakeProbe(GameObject rig, string name, float x0, float y0, float x1, float y1, Vector3 at, int importance, float h = 3.4f)
        {
            var p = new GameObject(name).AddComponent<ReflectionProbe>();
            p.transform.SetParent(rig.transform);
            p.transform.position = BP(at.x, at.y, at.z);
            Vector3 a = BP(x0, y0, 0f), b = BP(x1, y1, h);
            Vector3 min = Vector3.Min(a, b), max = Vector3.Max(a, b);
            p.center = (min + max) * 0.5f - p.transform.position;
            p.size = max - min;
            p.mode = ReflectionProbeMode.Baked;
            p.boxProjection = true;
            p.resolution = 256;
            p.hdr = true;
            p.importance = importance;
            p.blendDistance = 0.5f;
        }

        // Centres of the emissive discs of a merged downlight mesh, in world space.
        static List<Vector3> DiscCentres(Transform t, string matName, float merge)
        {
            var res = new List<Vector3>();
            if (t == null) return res;
            var mf = t.GetComponent<MeshFilter>(); var mr = t.GetComponent<MeshRenderer>();
            if (mf == null || mr == null) return res;
            var mesh = mf.sharedMesh;
            int sub = Array.FindIndex(mr.sharedMaterials, m => m && m.name == matName);
            var verts = mesh.vertices;
            var idx = sub >= 0 ? mesh.GetIndices(sub) : Enumerable.Range(0, verts.Length).ToArray();
            var clusters = new List<(Vector3 sum, int n)>();
            foreach (int i in idx.Distinct())
            {
                var w = t.TransformPoint(verts[i]);
                int k = clusters.FindIndex(c => Vector3.Distance(c.sum / c.n, w) < merge);
                if (k < 0) clusters.Add((w, 1)); else clusters[k] = (clusters[k].sum + w, clusters[k].n + 1);
            }
            foreach (var c in clusters) res.Add(c.sum / c.n);
            return res;
        }

        static LightingSettings GetLightingSettings(bool preview)
        {
            string path = $"{LightDir}/BOC_Bank_LightingSettings.lighting";
            var ls = AssetDatabase.LoadAssetAtPath<LightingSettings>(path);
            if (ls == null) { ls = new LightingSettings { name = "BOC_Bank_LightingSettings" }; AssetDatabase.CreateAsset(ls, path); }
            ls.bakedGI = true;
            ls.realtimeGI = false;
            ls.mixedBakeMode = MixedLightingMode.IndirectOnly;
            ls.lightmapper = LightingSettings.Lightmapper.ProgressiveGPU;
            ls.lightmapResolution = preview ? 4f : 14f;
            ls.lightmapPadding = 2;
            ls.lightmapMaxSize = 2048;
            ls.directSampleCount = preview ? 16 : 64;
            ls.indirectSampleCount = preview ? 128 : 512;
            ls.environmentSampleCount = preview ? 128 : 512;
            ls.maxBounces = 3;
            ls.ao = true;
            ls.aoMaxDistance = 0.7f;
            ls.aoExponentDirect = 0.3f;
            ls.aoExponentIndirect = 1f;
            ls.directionalityMode = LightmapsMode.CombinedDirectional;
            ls.lightmapCompression = LightmapCompression.NormalQuality;
            ls.filteringMode = LightingSettings.FilterMode.Auto;
            ls.indirectScale = 1f;
            ls.albedoBoost = 1f;
            EditorUtility.SetDirty(ls);
            AssetDatabase.SaveAssets();
            return ls;
        }

        static string StartBake(bool preview)
        {
            if (Lightmapping.isRunning) return "a bake is already running";
            Lightmapping.lightingSettings = GetLightingSettings(preview);
            bool ok = Lightmapping.BakeAsync();
            return $"bake ({(preview ? "preview" : "final")}) started={ok}";
        }

        // ------------------------------------------------------------------ post-processing (prepared, opt-in)
        // Subtle grading only. It has no effect (and no cost) until "Post Processing" is ticked on the XR camera,
        // which is left to a headset test because a full-screen pass costs ~1-2 ms on Quest 3.
        [MenuItem("BOC/Environment/5. Set Up Post-Processing Volume")] static void MenuPostFx() => Debug.Log(SetupPostFx());

        static string SetupPostFx()
        {
            EnsureFolder(LightDir);
            string path = $"{LightDir}/BOC_Bank_PostFX.asset";
            var profile = AssetDatabase.LoadAssetAtPath<VolumeProfile>(path);
            if (profile == null) { profile = ScriptableObject.CreateInstance<VolumeProfile>(); AssetDatabase.CreateAsset(profile, path); }
            T Get<T>() where T : VolumeComponent
            {
                if (!profile.TryGet<T>(out var c)) { c = profile.Add<T>(true); AssetDatabase.AddObjectToAsset(c, profile); }
                c.active = true; return c;
            }
            var tm = Get<UnityEngine.Rendering.Universal.Tonemapping>();
            tm.mode.Override(UnityEngine.Rendering.Universal.TonemappingMode.Neutral);
            var ca = Get<UnityEngine.Rendering.Universal.ColorAdjustments>();
            ca.postExposure.Override(0.1f); ca.contrast.Override(8f); ca.saturation.Override(6f);
            var wb = Get<UnityEngine.Rendering.Universal.WhiteBalance>();
            wb.temperature.Override(4f);
            EditorUtility.SetDirty(profile); AssetDatabase.SaveAssets();

            var go = GameObject.Find("BOC_PostFX_Volume") ?? new GameObject("BOC_PostFX_Volume");
            var v = go.GetComponent<Volume>() ?? go.AddComponent<Volume>();
            v.isGlobal = true; v.priority = 10; v.sharedProfile = profile;
            EditorSceneManager.MarkSceneDirty(go.scene);
            var cams = UnityEngine.Object.FindObjectsByType<Camera>(FindObjectsInactive.Exclude, FindObjectsSortMode.None)
                .Select(c => $"{c.name} postFX={(c.GetComponent<UnityEngine.Rendering.Universal.UniversalAdditionalCameraData>()?.renderPostProcessing ?? false)}");
            return "post-fx volume ready: " + path + " | cameras: " + string.Join(", ", cams);
        }

        // ------------------------------------------------------------------ review screenshots
        static string Shots(string tag)
        {
            var full = FullRoot();
            if (full == null || !Calibrate(full, null)) return "environment not found";
            string dir = Path.GetFullPath(Path.Combine(Application.dataPath, "../../Environment/Renders/Unity"));
            Directory.CreateDirectory(dir);
            var go = new GameObject("BOC_ShotCam") { hideFlags = HideFlags.HideAndDontSave };
            var cam = go.AddComponent<Camera>();
            cam.fieldOfView = 68f; cam.nearClipPlane = 0.05f; cam.farClipPlane = 300f; cam.allowHDR = false; cam.allowMSAA = false;
            const int W = 1600, H = 900;
            var rt = new RenderTexture(W, H, 24, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            cam.targetTexture = rt;
            var tex = new Texture2D(W, H, TextureFormat.RGB24, false, false);
            var shots = new (string name, Vector3 pos, Vector3 look)[]
            {
                ("01_Entrance_Lobby", new Vector3(2.2f, 0.9f, 1.6f), new Vector3(2.5f, 11f, 1.2f)),
                ("02_Teller_Counters", new Vector3(-1.5f, 6.0f, 1.6f), new Vector3(5.5f, 11.2f, 1.1f)),
                ("03_Lobby_To_Entrance", new Vector3(7.0f, 9.5f, 1.65f), new Vector3(-3f, 1.5f, 1.0f)),
                ("04_Glass_Rooms", new Vector3(-1.5f, 5.5f, 1.6f), new Vector3(-8.5f, 11.5f, 1.2f)),
                ("05_Teller_POV", new Vector3(4.0f, 12.1f, 1.45f), new Vector3(4.0f, 5f, 1.1f)),
            };
            var sb = new StringBuilder();
            try
            {
                foreach (var s in shots)
                {
                    go.transform.position = BP(s.pos.x, s.pos.y, s.pos.z);
                    go.transform.rotation = Quaternion.LookRotation(BP(s.look.x, s.look.y, s.look.z) - go.transform.position, Vector3.up);
                    cam.Render();
                    var prev = RenderTexture.active; RenderTexture.active = rt;
                    tex.ReadPixels(new Rect(0, 0, W, H), 0, 0); tex.Apply();
                    RenderTexture.active = prev;
                    string f = Path.Combine(dir, $"{tag}_{s.name}.png");
                    File.WriteAllBytes(f, tex.EncodeToPNG());
                    sb.AppendLine(f);
                }
            }
            finally
            {
                cam.targetTexture = null; rt.Release();
                UnityEngine.Object.DestroyImmediate(rt); UnityEngine.Object.DestroyImmediate(tex); UnityEngine.Object.DestroyImmediate(go);
            }
            return sb.ToString();
        }
    }
}
#endif
