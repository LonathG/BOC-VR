using System;
using System.Collections;
using System.Collections.Generic;
using System.Text;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.InputSystem;
using UnityEngine.Networking;

namespace BOC.Training
{
    /// <summary>
    /// Links the VR app to a training session created on the trainer dashboard.
    /// While idle it polls the backend (GET /api/vr/next) for the next prepared session, hands the
    /// session id / scenario / language to the voice pipeline, and when the trainee finishes it sends
    /// the completion event (POST /api/vr/sessions/{id}/complete) with a backup copy of the conversation.
    /// Added automatically by ConversationManager; add it to the scene yourself to change settings.
    /// </summary>
    public class TrainingSessionLink : MonoBehaviour
    {
        [Header("Backend (the same PC that runs the voice relay)")]
        public string backendUrl = "http://127.0.0.1:3000";
        [Tooltip("Name shown on the dashboard for this headset.")]
        public string deviceId = "quest-1";
        [Tooltip("Must match VR_DEVICE_TOKEN in the backend .env (required when the headset is not this PC).")]
        public string vrDeviceToken = "";

        [Header("Behaviour")]
        [Tooltip("Wait for the trainer to start a session on the dashboard before the AI customer starts talking. " +
                 "Turn off to run free practice conversations that are not assessed.")]
        public bool waitForDashboardSession = true;
        public float pollIntervalSeconds = 2f;

        [Header("Finish training (trainee)")]
        [Tooltip("Input that ends the conversation and submits it for assessment.")]
        public string[] finishBindings = { "<XRController>{LeftHand}/{MenuButton}", "<Keyboard>/f10" };

        [Header("Hooks (UI / prompts)")]
        public UnityEvent<string> onSessionAssigned = new UnityEvent<string>();   // trainee name
        public UnityEvent onWaitingForSession = new UnityEvent();
        public UnityEvent onTrainingSubmitted = new UnityEvent();

        [Header("Status (read only)")]
        public string status = "idle";
        public string currentSessionId = "";
        public string currentTrainee = "";
        [Tooltip("False while the backend cannot be reached or rejects this headset (wrong token).")]
        public bool backendReachable = true;
        public string lastProblem = "";

        [Serializable]
        public class SessionInfo
        {
            public string trainingSessionId;
            public string scenarioId;
            public string language;
            public string personality;
            public string traineeName;
        }

        [Serializable] private class Turn { public string role; public string text; }
        [Serializable] private class CompletePayload { public List<Turn> transcript = new List<Turn>(); }

        public bool HasSession => !string.IsNullOrEmpty(currentSessionId);
        public event Action FinishRequested;
        /// <summary>The session stopped running on the backend (cancelled, ended by the trainer, connection lost).</summary>
        public event Action<string> SessionEndedRemotely;

        private Coroutine polling;
        private Coroutine monitoring;
        [Serializable] private class StatusInfo { public string trainingSessionId; public string status; }
        private InputAction finishAction;

        private void OnEnable()
        {
            finishAction = new InputAction("FinishTraining", InputActionType.Button);
            foreach (var b in finishBindings)
                if (!string.IsNullOrWhiteSpace(b)) finishAction.AddBinding(b);
            finishAction.performed += _ => { if (HasSession) FinishRequested?.Invoke(); };
            finishAction.Enable();
        }

        private void OnDisable()
        {
            finishAction?.Disable();
            finishAction?.Dispose();
            finishAction = null;
        }

        /// <summary>Poll the dashboard until a session is assigned to this headset.</summary>
        public void WaitForSession(Action<SessionInfo> onAssigned)
        {
            if (polling != null) StopCoroutine(polling);
            polling = StartCoroutine(Poll(onAssigned));
        }

        public void StopWaiting()
        {
            if (polling != null) StopCoroutine(polling);
            polling = null;
        }

        private IEnumerator Poll(Action<SessionInfo> onAssigned)
        {
            status = "waiting for dashboard session";
            currentSessionId = "";
            currentTrainee = "";
            onWaitingForSession.Invoke();
            bool warned = false;
            while (true)
            {
                using (var req = UnityWebRequest.Get(backendUrl.TrimEnd('/') + "/api/vr/next"))
                {
                    AddHeaders(req);
                    req.timeout = 10;
                    yield return req.SendWebRequest();

                    backendReachable = req.result == UnityWebRequest.Result.Success && (req.responseCode == 200 || req.responseCode == 204);
                    lastProblem = backendReachable ? "" :
                        req.responseCode == 401 ? "This headset is not authorised (check the device token)." :
                        req.responseCode > 0 ? "Training server error " + req.responseCode + "." :
                        "Cannot reach the training server.";
                    if (req.result == UnityWebRequest.Result.Success && req.responseCode == 200)
                    {
                        var info = JsonUtility.FromJson<SessionInfo>(req.downloadHandler.text);
                        if (info != null && !string.IsNullOrEmpty(info.trainingSessionId))
                        {
                            currentSessionId = info.trainingSessionId;
                            currentTrainee = info.traineeName;
                            status = "session " + info.trainingSessionId.Substring(0, 8) + " for " + info.traineeName;
                            Debug.Log($"[Training] Session assigned: {info.traineeName}, scenario {info.scenarioId}, language {info.language} ({info.trainingSessionId})");
                            polling = null;
                            onSessionAssigned.Invoke(info.traineeName);
                            onAssigned?.Invoke(info);
                            if (HasSession) monitoring = StartCoroutine(Monitor(info.trainingSessionId));
                            yield break;
                        }
                    }
                    else if (req.responseCode != 204 && !warned)
                    {
                        warned = true;
                        Debug.LogWarning($"[Training] Cannot reach the training backend at {backendUrl} ({req.responseCode} {req.error}). Retrying...");
                    }
                    else if (req.responseCode == 204 && warned)
                    {
                        warned = false;
                        Debug.Log("[Training] Training backend reachable, waiting for the trainer to start a session.");
                    }
                }
                yield return new WaitForSecondsRealtime(pollIntervalSeconds);
            }
        }

        // Backup check (every 5 s) in case the end of the session is not seen through the voice relay.
        private IEnumerator Monitor(string id)
        {
            while (currentSessionId == id)
            {
                yield return new WaitForSecondsRealtime(5f);
                if (currentSessionId != id) yield break;
                using (var req = UnityWebRequest.Get(backendUrl.TrimEnd('/') + "/api/vr/sessions/" + id))
                {
                    AddHeaders(req);
                    req.timeout = 10;
                    yield return req.SendWebRequest();
                    if (currentSessionId != id) yield break;
                    if (req.result != UnityWebRequest.Result.Success) continue; // transient; keep going
                    var st = JsonUtility.FromJson<StatusInfo>(req.downloadHandler.text);
                    if (st == null || st.status == "vr_connected" || st.status == "in_progress") continue;
                    currentSessionId = "";
                    status = "session " + st.status;
                    monitoring = null;
                    SessionEndedRemotely?.Invoke(st.status);
                    yield break;
                }
            }
        }

        private void StopMonitor()
        {
            if (monitoring != null) StopCoroutine(monitoring);
            monitoring = null;
        }

        /// <summary>
        /// Sends the explicit completion event. The backend ignores duplicates, so it is safe to send this
        /// in addition to the realtime relay's own "completed" end message.
        /// </summary>
        public void SubmitCompletion(IList<string> conversationHistory)
        {
            if (!HasSession) return;
            var payload = new CompletePayload();
            if (conversationHistory != null)
            {
                foreach (var line in conversationHistory)
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    if (line.StartsWith("Trainee: ")) payload.transcript.Add(new Turn { role = "trainee", text = line.Substring(9) });
                    else if (line.StartsWith("Customer: ")) payload.transcript.Add(new Turn { role = "customer", text = line.Substring(10) });
                }
            }
            var id = currentSessionId;
            currentSessionId = "";
            StopMonitor();
            status = "submitting";
            StartCoroutine(PostCompletion(id, JsonUtility.ToJson(payload), 0));
        }

        private IEnumerator PostCompletion(string id, string json, int attempt)
        {
            using (var req = new UnityWebRequest(backendUrl.TrimEnd('/') + "/api/vr/sessions/" + id + "/complete", "POST"))
            {
                req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(json));
                req.downloadHandler = new DownloadHandlerBuffer();
                req.SetRequestHeader("Content-Type", "application/json");
                AddHeaders(req);
                req.timeout = 15;
                yield return req.SendWebRequest();
                if (req.result == UnityWebRequest.Result.Success)
                {
                    if (polling == null) status = "submitted";
                    Debug.Log($"[Training] Training completed, submitted for assessment ({req.responseCode})");
                    onTrainingSubmitted.Invoke();
                }
                else if (attempt < 3)
                {
                    Debug.LogWarning($"[Training] Completion event failed ({req.error}), retrying");
                    yield return new WaitForSecondsRealtime(2f * (attempt + 1));
                    yield return PostCompletion(id, json, attempt + 1);
                }
                else
                {
                    status = "completion failed";
                    Debug.LogError("[Training] Could not send the completion event. The trainer can end the session from the dashboard.");
                }
            }
        }

        /// <summary>The trainer ended or cancelled the session on the dashboard.</summary>
        public void ClearSession()
        {
            StopMonitor();
            currentSessionId = "";
            status = "ended by trainer";
        }

        private void AddHeaders(UnityWebRequest req)
        {
            req.SetRequestHeader("X-VR-Device", deviceId);
            if (!string.IsNullOrEmpty(vrDeviceToken)) req.SetRequestHeader("X-VR-Token", vrDeviceToken);
        }
    }
}
