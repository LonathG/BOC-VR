#if UNITY_EDITOR
using System;
using System.Linq;
using UnityEditor;
using UnityEngine;

namespace BOC.Avatar.EditorTools
{
    /// <summary>
    /// Import rules for customer avatars and their animations (Quest 3 friendly):
    ///  - Models under Assets/Avatars/(Rocketbox|Characters)/: Humanoid rig, blendshapes on, no cameras/lights.
    ///  - Clips under Assets/Avatars/Animations/: Humanoid, in place (root locked), loop idles/talk/listen,
    ///    one-shot gestures, optimal compression.
    ///  - Textures under Assets/Avatars/: max 2048 (PC) / 1024 ASTC on Android, normal maps flagged, masks linear.
    /// </summary>
    public class AvatarImportRules : AssetPostprocessor
    {
        static bool IsAvatarModel(string p) => p.StartsWith("Assets/Avatars/Rocketbox/") || p.StartsWith("Assets/Avatars/Characters/");
        static bool IsAnimation(string p) => p.StartsWith("Assets/Avatars/Animations/");

        // One-shot clips (everything else loops).
        static readonly string[] OneShot = { "listen_accept", "listen_deny", "shrug", "thoughtful", "presentation", "laugh", "scratch_head", "touch_face", "look_around" };

        void OnPreprocessModel()
        {
            if (!IsAvatarModel(assetPath) && !IsAnimation(assetPath)) return;
            var mi = (ModelImporter)assetImporter;
            mi.importCameras = false;
            mi.importLights = false;
            mi.importVisibility = false;
            mi.animationType = ModelImporterAnimationType.Human;
            mi.avatarSetup = ModelImporterAvatarSetup.CreateFromThisModel;
            mi.optimizeGameObjects = false; // CustomerAvatar needs head/eye bones as transforms
            if (IsAvatarModel(assetPath))
            {
                mi.importBlendShapes = true;
                mi.importBlendShapeNormals = ModelImporterNormals.Calculate;
                mi.importAnimation = false;
                mi.meshCompression = ModelImporterMeshCompression.Off;
                mi.isReadable = false;
                mi.materialImportMode = ModelImporterMaterialImportMode.ImportStandard;
            }
            else
            {
                mi.importBlendShapes = false;
                mi.importAnimation = true;
                mi.materialImportMode = ModelImporterMaterialImportMode.None;
                mi.animationCompression = ModelImporterAnimationCompression.Optimal;
                mi.resampleCurves = true;
            }
        }

        void OnPreprocessAnimation()
        {
            if (!IsAnimation(assetPath)) return;
            var mi = (ModelImporter)assetImporter;
            var clips = mi.clipAnimations.Length > 0 ? mi.clipAnimations : mi.defaultClipAnimations;
            string file = System.IO.Path.GetFileNameWithoutExtension(assetPath).Replace(".max", "");
            bool loop = !OneShot.Any(s => file.IndexOf(s, StringComparison.OrdinalIgnoreCase) >= 0);
            foreach (var c in clips)
            {
                c.name = file;
                c.loopTime = loop; c.loopPose = loop;
                // In place: the customer stands still at the counter.
                c.lockRootRotation = true; c.keepOriginalOrientation = true;
                c.lockRootHeightY = true; c.keepOriginalPositionY = true;
                c.lockRootPositionXZ = true; c.keepOriginalPositionXZ = true;
            }
            mi.clipAnimations = clips;
        }

        void OnPreprocessTexture()
        {
            if (!assetPath.StartsWith("Assets/Avatars/")) return;
            var ti = (TextureImporter)assetImporter;
            string n = System.IO.Path.GetFileNameWithoutExtension(assetPath).ToLowerInvariant();
            if (n.Contains("normal")) ti.textureType = TextureImporterType.NormalMap;
            else if (n.Contains("specular") || n.Contains("mask")) ti.sRGBTexture = false;
            if (n.Contains("opacity")) ti.alphaIsTransparency = true;
            ti.maxTextureSize = 2048;
            ti.mipmapEnabled = true;
            ti.streamingMipmaps = true;
            var android = ti.GetPlatformTextureSettings("Android");
            android.overridden = true;
            android.maxTextureSize = n.Contains("head") ? 1024 : 1024;
            android.format = TextureImporterFormat.ASTC_6x6;
            ti.SetPlatformTextureSettings(android);
        }
    }
}
#endif
