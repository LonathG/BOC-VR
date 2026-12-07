using System;
using System.IO;
using UnityEngine;

namespace BOC.Config
{
    /// <summary>
    /// Where the app finds its backend. Never holds the OpenAI key or database credentials: those stay on the server.
    ///
    /// Sources, first match wins:
    ///  1. <c>boc_config.json</c> in <see cref="Application.persistentDataPath"/> on the device
    ///     (on a Quest: /sdcard/Android/data/&lt;package&gt;/files/boc_config.json, change it with adb push, no rebuild).
    ///  2. <c>Resources/BOCAppConfig.json</c>, written by the build (BOC > Build > Quest 3 APK) from the untracked
    ///     <c>BOC_VR/build-config.json</c> and deleted again after the build.
    ///  3. Nothing: the Inspector values in the scene are kept (Editor default http://127.0.0.1:3000).
    ///
    /// In the Editor only source 1 applies (so the Inspector stays in charge while developing), unless
    /// <c>applyInEditor</c> is true in that file.
    /// </summary>
    [Serializable]
    public class BOCAppConfig
    {
        /// <summary>Base URL of the backend, e.g. https://boc-backend.onrender.com or http://192.168.1.20:3000.</summary>
        public string backendUrl = "";
        /// <summary>Headset secret (backend VR_DEVICE_TOKEN). Also used for the voice relay when no relayToken is given.</summary>
        public string deviceToken = "";
        /// <summary>Optional separate voice relay token (backend RELAY_TOKEN). Empty = deviceToken.</summary>
        public string relayToken = "";
        /// <summary>Name shown on the dashboard. Empty = "quest-" + a short id of this device.</summary>
        public string deviceId = "";
        public bool applyInEditor = false;

        public const string FileName = "boc_config.json";
        public const string ResourceName = "BOCAppConfig";

        private static BOCAppConfig cached;
        private static bool loaded;

        /// <summary>The active config, or null when the Inspector values should be used.</summary>
        public static BOCAppConfig Current
        {
            get
            {
                if (!loaded) { cached = Load(out var source); loaded = true; if (cached != null) Debug.Log("[Config] Backend " + cached.backendUrl + " (" + source + ")"); }
                return cached;
            }
        }

        public string Source { get; private set; } = "";

        private static BOCAppConfig Load(out string source)
        {
            source = "";
            try
            {
                string path = Path.Combine(Application.persistentDataPath, FileName);
                if (File.Exists(path))
                {
                    var c = JsonUtility.FromJson<BOCAppConfig>(File.ReadAllText(path));
                    if (c != null && c.IsValid && (!Application.isEditor || c.applyInEditor))
                    { source = path; c.Source = source; return c; }
                }
            }
            catch (Exception e) { Debug.LogWarning("[Config] Could not read " + FileName + ": " + e.Message); }

            if (Application.isEditor) return null;

            var asset = Resources.Load<TextAsset>(ResourceName);
            if (asset != null)
            {
                var c = JsonUtility.FromJson<BOCAppConfig>(asset.text);
                if (c != null && c.IsValid) { source = "built-in"; c.Source = source; return c; }
            }
            Debug.LogWarning("[Config] No backend configured in this build; using the scene defaults.");
            return null;
        }

        public bool IsValid => !string.IsNullOrWhiteSpace(backendUrl) &&
                               (backendUrl.StartsWith("http://") || backendUrl.StartsWith("https://"));

        public string BaseUrl => backendUrl.Trim().TrimEnd('/');

        /// <summary>http(s)://host → ws(s)://host/realtime</summary>
        public string RelayUrl => (BaseUrl.StartsWith("https://") ? "wss://" + BaseUrl.Substring(8) : "ws://" + BaseUrl.Substring(7)) + "/realtime";

        public string EffectiveRelayToken => string.IsNullOrEmpty(relayToken) ? deviceToken : relayToken;

        public string EffectiveDeviceId
        {
            get
            {
                if (!string.IsNullOrWhiteSpace(deviceId)) return deviceId.Trim();
                string uid = SystemInfo.deviceUniqueIdentifier ?? "";
                return "quest-" + (uid.Length >= 6 ? uid.Substring(0, 6) : "1");
            }
        }
    }
}
