
using UnityEngine;
using UnityEngine.Networking;
using System.Collections;
using System.Collections.Generic;
using System.Text;
using TMPro;
using BOC.Voice;
using BOC.Training;
using BOC.Config;

public enum VoicePipeline
{
    // OpenAI Realtime speech-to-speech through the backend relay (low latency, barge-in).
    Realtime,
    // Original pipeline: /transcribe -> /chat -> /speak over HTTP. Kept as fallback.
    LegacyHttp
}

public class ConversationManager : MonoBehaviour
{
    [Header("Voice Pipeline")]
    public VoicePipeline pipeline = VoicePipeline.Realtime;

    [Tooltip("Switch to the legacy HTTP pipeline automatically if the realtime relay is unreachable or drops.")]
    public bool autoFallbackToLegacy = true;

    private RealtimeConversationController realtime;
    private TrainingSessionLink trainingLink;

    [Header("UI")]
    public TMP_InputField traineeInput;

    [Header("Customer Voice")]
    public AudioSource customerAudioSource;

    [Header("Server Configuration")]
    public string apiURL =
        "http://127.0.0.1:3000/chat";

    public string speechURL =
        "http://127.0.0.1:3000/speak";

    public List<string> conversationHistory =
        new List<string>();

    private List<ChatMessage> aiHistory =
        new List<ChatMessage>();

    private bool sessionActive = false;
    private bool isProcessing = false;
    private bool isSpeaking = false;

    public bool UsingRealtime =>
        pipeline == VoicePipeline.Realtime &&
        realtime != null &&
        realtime.IsRunning;

    // Legacy MicrophoneRecorder only listens in the legacy pipeline.
    public bool CanListen =>
        !UsingRealtime &&
        pipeline == VoicePipeline.LegacyHttp &&
        sessionActive &&
        !isProcessing &&
        !isSpeaking;

    [System.Serializable]
    public class ChatMessage
    {
        public string role;
        public string content;

        public ChatMessage(string role, string content)
        {
            this.role = role;
            this.content = content;
        }
    }

    [System.Serializable]
    public class ChatRequest
    {
        public string message;
        public List<ChatMessage> history;
    }

    [System.Serializable]
    public class ChatResponse
    {
        public string reply;
    }

    [System.Serializable]
    public class SpeechRequest
    {
        public string text;
    }

    void Start()
    {
        if (customerAudioSource == null)
        {
            customerAudioSource =
                GetComponent<AudioSource>();
        }

        // Dashboard-driven training: wait until the trainer starts a session for this headset.
        trainingLink = GetComponent<TrainingSessionLink>();
        if (trainingLink == null)
            trainingLink = gameObject.AddComponent<TrainingSessionLink>();
        ApplyAppConfig();
        if (GetComponent<TrainingStatusPanel>() == null)
            gameObject.AddComponent<TrainingStatusPanel>();
        trainingLink.FinishRequested += CompleteTraining;
        trainingLink.SessionEndedRemotely += OnSessionEndedRemotely;

        if (trainingLink.waitForDashboardSession)
            trainingLink.WaitForSession(OnTrainingSessionAssigned);
        else
            StartSession();
    }

    // Backend address and headset token from boc_config.json / the build (see BOCAppConfig).
    // Without a config the Inspector values are used, as before.
    private void ApplyAppConfig()
    {
        var cfg = BOCAppConfig.Current;
        if (cfg == null)
            return;

        apiURL = cfg.BaseUrl + "/chat";
        speechURL = cfg.BaseUrl + "/speak";
        trainingLink.backendUrl = cfg.BaseUrl;
        trainingLink.vrDeviceToken = cfg.deviceToken;
        trainingLink.deviceId = cfg.EffectiveDeviceId;

        foreach (var mic in FindObjectsByType<MicrophoneRecorder>(FindObjectsSortMode.None))
        {
            mic.apiURL = cfg.BaseUrl + "/transcribe";
            mic.deviceToken = cfg.deviceToken;
        }
    }

    private void AddDeviceToken(UnityWebRequest request)
    {
        string token = trainingLink != null ? trainingLink.vrDeviceToken : "";
        if (!string.IsNullOrEmpty(token))
            request.SetRequestHeader("X-VR-Token", token);
    }

    private bool InTraining => trainingLink != null && trainingLink.HasSession;

    private void OnTrainingSessionAssigned(TrainingSessionLink.SessionInfo info)
    {
        EnsureRealtime();
        realtime.trainingSessionId = info.trainingSessionId;
        if (!string.IsNullOrEmpty(info.scenarioId))
            realtime.scenarioId = info.scenarioId;
        realtime.language =
            info.language == "si" ? ConversationLanguage.Sinhala :
            info.language == "ta" ? ConversationLanguage.Tamil :
            ConversationLanguage.English;
        realtime.personality =
            !string.IsNullOrEmpty(info.personality) &&
            System.Enum.TryParse(info.personality, true, out CustomerPersonality p)
                ? p : CustomerPersonality.ScenarioDefault;

        // Assessed sessions always use the realtime relay: it records the transcript on the backend.
        pipeline = VoicePipeline.Realtime;
        StartSession();
    }

    /// <summary>Trainee finished the training (menu button / F10, or call from a UI button).
    /// Ends the conversation and sends it for assessment.</summary>
    public void CompleteTraining()
    {
        if (!InTraining)
            return;

        trainingLink.SubmitCompletion(new List<string>(conversationHistory));

        if (realtime != null && realtime.IsRunning)
            realtime.End(completed: true);

        EndSession();
        WaitForNextTraining();
    }

    // The backend ended the conversation (trainer ended or cancelled it on the dashboard).
    private void OnTrainingEnded(string reason)
    {
        if (!InTraining)
            return;

        Debug.Log("[Training] Session ended on the dashboard (" + reason + ").");
        trainingLink.ClearSession();
        EndSession();
        WaitForNextTraining();
    }

    // Status check found the session is no longer running (e.g. cancelled while on the legacy pipeline).
    private void OnSessionEndedRemotely(string status)
    {
        Debug.Log("[Training] Session is now '" + status + "' on the dashboard, stopping.");
        EndSession();
        WaitForNextTraining();
    }

    private void WaitForNextTraining()
    {
        if (realtime != null)
            realtime.trainingSessionId = "";

        if (trainingLink != null && trainingLink.waitForDashboardSession && isActiveAndEnabled)
            trainingLink.WaitForSession(OnTrainingSessionAssigned);
    }

    public void StartSession()
    {
        if (isProcessing || isSpeaking)
            return;

        conversationHistory.Clear();
        aiHistory.Clear();

        sessionActive = true;

        if (pipeline == VoicePipeline.Realtime)
        {
            StartRealtime();
            return;
        }

        StartLegacyOpening();
    }

    private void StartLegacyOpening()
    {
        CustomerResponse(
            "I tried withdrawing money from an ATM. " +
            "My account was debited, but I didn't receive the cash."
        );
    }

    private void EnsureRealtime()
    {
        if (realtime != null)
            return;

        realtime = GetComponent<RealtimeConversationController>();

        if (realtime == null)
            realtime = gameObject.AddComponent<RealtimeConversationController>();

        var cfg = BOCAppConfig.Current;
        if (cfg != null)
        {
            realtime.relayUrl = cfg.RelayUrl;
            realtime.relayToken = cfg.EffectiveRelayToken;
        }

        realtime.Failed += OnRealtimeFailed;
        realtime.TrainingEnded += OnTrainingEnded;
    }

    private void StartRealtime()
    {
        EnsureRealtime();

        if (realtime.IsRunning)
            realtime.End();

        realtime.Begin(this);
    }

    private void OnRealtimeFailed(string reason)
    {
        if (InTraining)
        {
            // An assessed session cannot silently continue on the legacy pipeline (the backend would not
            // see the conversation). The dashboard shows "Connection lost" and the trainer can reconnect
            // the headset (continues as a new segment) or evaluate the partial conversation.
            Debug.LogWarning("[Training] Voice connection lost during an assessed session: " + reason);
            trainingLink.ClearSession();
            EndSession();
            WaitForNextTraining();
            return;
        }

        if (!autoFallbackToLegacy || !sessionActive)
            return;

        Debug.LogWarning("Switching to legacy voice pipeline: " + reason);

        pipeline = VoicePipeline.LegacyHttp;

        // Continue the same conversation: history recorded so far is kept for /chat.
        if (aiHistory.Count == 0)
            StartLegacyOpening();
    }

    /// <summary>Records a turn from the realtime pipeline in the shared history
    /// (also keeps the legacy /chat context in sync for fallback).</summary>
    public void RecordTurn(string role, string text)
    {
        if (string.IsNullOrWhiteSpace(text))
            return;

        conversationHistory.Add(
            (role == "user" ? "Trainee: " : "Customer: ") + text
        );

        aiHistory.Add(new ChatMessage(role, text));
    }

    public void SendResponse()
    {
        if (traineeInput == null || (!CanListen && !UsingRealtime))
            return;

        string message = traineeInput.text.Trim();

        if (string.IsNullOrWhiteSpace(message))
            return;

        if (UsingRealtime)
        {
            traineeInput.text = "";
            realtime.SendText(message);
            return;
        }

        traineeInput.text = "";

        TraineeResponse(message);
    }

    public void TraineeResponse(string message)
    {
        if (!CanListen ||
            string.IsNullOrWhiteSpace(message))
            return;

        conversationHistory.Add(
            "Trainee: " + message
        );

        Debug.Log("Trainee: " + message);

        isProcessing = true;

        StartCoroutine(SendToAI(message));
    }

    IEnumerator SendToAI(string message)
    {
        float startTime = Time.realtimeSinceStartup;

        ChatRequest data = new ChatRequest
        {
            message = message,
            history = new List<ChatMessage>(aiHistory)
        };

        string json = JsonUtility.ToJson(data);

        using (UnityWebRequest request =
            new UnityWebRequest(apiURL, "POST"))
        {
            byte[] bodyRaw =
                Encoding.UTF8.GetBytes(json);

            request.uploadHandler =
                new UploadHandlerRaw(bodyRaw);

            request.downloadHandler =
                new DownloadHandlerBuffer();

            request.SetRequestHeader(
                "Content-Type",
                "application/json"
            );
            AddDeviceToken(request);

            request.timeout = 60;

            Debug.Log("Customer is thinking...");

            yield return request.SendWebRequest();

            if (request.result ==
                UnityWebRequest.Result.Success)
            {
                ChatResponse response =
                    JsonUtility.FromJson<ChatResponse>(
                        request.downloadHandler.text
                    );

                if (sessionActive &&
                    response != null &&
                    !string.IsNullOrWhiteSpace(
                        response.reply))
                {
                    aiHistory.Add(
                        new ChatMessage("user", message)
                    );

                    Debug.Log(
                        "AI response time: " +
                        (Time.realtimeSinceStartup -
                        startTime).ToString("F2") +
                        " seconds"
                    );

                    CustomerResponse(response.reply);
                }
                else
                {
                    Debug.LogWarning(
                        "No valid customer reply."
                    );
                }
            }
            else
            {
                Debug.LogError(
                    "AI Error: " + request.error
                );
            }
        }

        isProcessing = false;
    }

    public void CustomerResponse(string message)
    {
        if (!sessionActive || isSpeaking ||
            string.IsNullOrWhiteSpace(message))
            return;

        conversationHistory.Add(
            "Customer: " + message
        );

        aiHistory.Add(
            new ChatMessage("assistant", message)
        );

        Debug.Log("Customer: " + message);

        isSpeaking = true;

        StartCoroutine(GenerateCustomerVoice(message));
    }

    IEnumerator GenerateCustomerVoice(string message)
    {
        if (customerAudioSource == null)
        {
            Debug.LogError(
                "Customer AudioSource is not assigned."
            );

            isSpeaking = false;
            yield break;
        }

        SpeechRequest data = new SpeechRequest
        {
            text = message
        };

        string json = JsonUtility.ToJson(data);

        float startTime = Time.realtimeSinceStartup;

        using (UnityWebRequest request =
            new UnityWebRequest(speechURL, "POST"))
        {
            request.uploadHandler =
                new UploadHandlerRaw(
                    Encoding.UTF8.GetBytes(json)
                );

            DownloadHandlerAudioClip audioHandler =
                new DownloadHandlerAudioClip(
                    speechURL,
                    AudioType.WAV
                );

            request.downloadHandler = audioHandler;

            request.SetRequestHeader(
                "Content-Type",
                "application/json"
            );
            AddDeviceToken(request);

            request.timeout = 60;

            Debug.Log("Generating Kasun's voice...");

            yield return request.SendWebRequest();

            if (request.result ==
                UnityWebRequest.Result.Success &&
                sessionActive)
            {
                AudioClip clip =
                    DownloadHandlerAudioClip.GetContent(
                        request
                    );

                if (clip != null)
                {
                    Debug.Log(
                        "Voice generation time: " +
                        (Time.realtimeSinceStartup -
                        startTime).ToString("F2") +
                        " seconds"
                    );

                    customerAudioSource.clip = clip;
                    customerAudioSource.Play();

                    Debug.Log("Kasun is speaking...");

                    while (sessionActive &&
                           customerAudioSource.isPlaying)
                    {
                        yield return null;
                    }

                    customerAudioSource.Stop();
                    customerAudioSource.clip = null;

                    Destroy(clip);

                    if (sessionActive)
                    {
                        yield return
                            new WaitForSecondsRealtime(0.3f);

                        Debug.Log(
                            "Kasun finished speaking."
                        );
                    }
                }
                else
                {
                    Debug.LogError(
                        "No valid audio received."
                    );
                }
            }
            else if (sessionActive)
            {
                Debug.LogError(
                    "Voice generation failed: " +
                    request.error
                );
            }
        }

        isSpeaking = false;
    }

    public void EndSession()
    {
        sessionActive = false;

        if (realtime != null)
            realtime.End();

        StopAllCoroutines();

        if (customerAudioSource != null)
        {
            customerAudioSource.Stop();

            AudioClip clip = customerAudioSource.clip;

            customerAudioSource.clip = null;

            if (clip != null)
                Destroy(clip);
        }

        isProcessing = false;
        isSpeaking = false;

        Debug.Log("Training session completed.");
    }

    private void OnDisable()
    {
        EndSession();
    }
}
