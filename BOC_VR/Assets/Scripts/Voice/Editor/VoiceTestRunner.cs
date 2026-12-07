#if UNITY_EDITOR
using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEngine;
using BOC.Voice;
using BOC.Training;

namespace BOC.Voice.EditorTools
{
    /// <summary>
    /// Lets tooling drive realtime-voice tests in the Editor without touching the scene:
    /// drop Temp/BOC_VoiceCmd/&lt;id&gt;.cmd containing "ping" | "play [wav1;wav2;...]" | "stop" | "status",
    /// result is written to &lt;id&gt;.out. [Voice] log lines are mirrored to Temp/BOC_VoiceTest/log.txt.
    /// </summary>
    [InitializeOnLoad]
    public static class VoiceTestRunner
    {
        const string CmdDir = "Temp/BOC_VoiceCmd";
        const string TestDir = "Temp/BOC_VoiceTest";
        static double nextPoll;

        static VoiceTestRunner()
        {
            Directory.CreateDirectory(CmdDir);
            Directory.CreateDirectory(TestDir);
            EditorApplication.update += Poll;
            Application.logMessageReceivedThreaded += (msg, stack, type) =>
            {
                if (msg.StartsWith("[Voice]") || msg.StartsWith("[Training]") || type == LogType.Exception || (type == LogType.Error && msg.Contains("Voice")))
                    try { File.AppendAllText(Path.Combine(TestDir, "log.txt"), DateTime.Now.ToString("HH:mm:ss.fff ") + type + " " + msg + "\n"); } catch { }
            };
        }

        [MenuItem("BOC/Voice/Log Realtime Status")]
        static void Status() => Debug.Log("[Voice] " + DoStatus());

        static void Poll()
        {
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
                case "ping": return "pong " + DateTime.Now + (EditorApplication.isCompiling ? " compiling" : "");
                case "refresh": AssetDatabase.Refresh(); return "refreshed";
                case "play":
                    File.WriteAllText(Path.Combine(TestDir, "log.txt"), "");
                    var sim = Path.Combine(TestDir, "sim.txt");
                    if (arg.Length > 0) File.WriteAllLines(sim, arg.Split(';')); else if (File.Exists(sim)) File.Delete(sim);
                    EditorApplication.isPlaying = true;
                    return "entering play mode" + (arg.Length > 0 ? " with simulated trainee" : " with microphone");
                case "stop":
                    EditorApplication.isPlaying = false;
                    var s2 = Path.Combine(TestDir, "sim.txt"); if (File.Exists(s2)) File.Delete(s2);
                    return "stopped";
                case "status": return DoStatus();
                case "backend":
                {
                    // Test only: point this play session at another backend, e.g. "backend http://127.0.0.1:3055".
                    if (!EditorApplication.isPlaying) return "not playing";
                    var m = UnityEngine.Object.FindFirstObjectByType<ConversationManager>();
                    if (m == null) return "no ConversationManager";
                    var link = m.GetComponent<TrainingSessionLink>();
                    var rt = m.GetComponent<RealtimeConversationController>() ?? m.gameObject.AddComponent<RealtimeConversationController>();
                    if (link != null) link.backendUrl = arg;
                    rt.relayUrl = arg.Replace("http://", "ws://").Replace("https://", "wss://").TrimEnd('/') + "/realtime";
                    return "backend=" + arg + " relay=" + rt.relayUrl;
                }
                case "finish":
                {
                    var m = UnityEngine.Object.FindFirstObjectByType<ConversationManager>();
                    if (m == null) return "no ConversationManager";
                    m.CompleteTraining();
                    return "finish requested";
                }
            }
            return "unknown command";
        }

        static string DoStatus()
        {
            if (!EditorApplication.isPlaying) return "not playing";
            var c = UnityEngine.Object.FindFirstObjectByType<RealtimeConversationController>();
            var m = UnityEngine.Object.FindFirstObjectByType<ConversationManager>();
            var l = m != null ? m.GetComponent<TrainingSessionLink>() : null;
            string training = l != null ? $" training=\"{l.status}\"" : "";
            if (c == null) return "no realtime controller; pipeline=" + (m != null ? m.pipeline.ToString() : "?") + training;
            return $"status={c.status} emotion={c.currentEmotion} last={c.lastLatencyMs} median={c.medianLatencyMs} p95={c.p95LatencyMs} underruns={c.underruns} simDone={c.SimulationFinished} pipeline={m?.pipeline} history={m?.conversationHistory.Count}{training}";
        }
    }
}
#endif
