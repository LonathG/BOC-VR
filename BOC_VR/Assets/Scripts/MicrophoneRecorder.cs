
using UnityEngine;
using UnityEngine.Networking;
using System.IO;
using System.Collections;
using System.Collections.Generic;

public class MicrophoneRecorder : MonoBehaviour
{
    [Header("Conversation Integration")]
    public ConversationManager conversationManager;

    [Header("Automatic Speech Detection")]
    public float speechThreshold = 0.015f;
    public float silenceDuration = 1.2f;
    public float minimumSpeechDuration = 0.25f;
    public float maximumSpeechDuration = 25f;

    [Header("Server Configuration")]
    public string apiURL =
        "http://127.0.0.1:3000/transcribe";

    [Tooltip("Headset secret sent as X-VR-Token (set from boc_config.json by ConversationManager).")]
    public string deviceToken = "";

    private const int SampleRate = 16000;
    private const int ChunkFrames = 320;

    private AudioClip recordedClip;
    private string microphoneDevice;

    private bool isRecording;
    private bool isSpeaking;
    private bool isUploading;
    private bool automaticListening = true;

    private int lastPosition;
    private float silenceTime;
    private float speechTime;

    private float[] audioChunk;

    private List<float> speechSamples =
        new List<float>();

    private Queue<float> preRoll =
        new Queue<float>();

    [System.Serializable]
    public class TranscriptionResponse
    {
        public string text;
    }

    private void Update()
    {
        bool canListen =
            automaticListening &&
            !isUploading &&
            conversationManager != null &&
            conversationManager.CanListen;

        if (!canListen)
        {
            if (isRecording)
                StopMicrophone();

            return;
        }

        if (!isRecording)
        {
            StartMicrophone();
            return;
        }

        ProcessMicrophone();
    }

    public void StartRecording()
    {
        automaticListening = true;
    }

    public void StopRecording()
    {
        automaticListening = false;

        if (isRecording)
            StopMicrophone();
    }

    private void StartMicrophone()
    {
        if (Microphone.devices.Length == 0)
        {
            Debug.LogError("No microphone detected.");
            automaticListening = false;
            return;
        }

        microphoneDevice = Microphone.devices[0];

        recordedClip = Microphone.Start(
            microphoneDevice,
            true,
            10,
            SampleRate
        );

        if (recordedClip == null)
        {
            Debug.LogError("Microphone failed to start.");
            automaticListening = false;
            return;
        }

        audioChunk = new float[
            ChunkFrames * recordedClip.channels
        ];

        lastPosition = 0;
        isSpeaking = false;
        silenceTime = 0f;
        speechTime = 0f;

        speechSamples.Clear();
        preRoll.Clear();

        isRecording = true;

        Debug.Log("Listening...");
    }

    private void ProcessMicrophone()
    {
        int position =
            Microphone.GetPosition(microphoneDevice);

        if (position < 0)
            return;

        int available = position - lastPosition;

        if (available < 0)
            available += recordedClip.samples;

        while (available >= ChunkFrames && isRecording)
        {
            if (!recordedClip.GetData(
                audioChunk, lastPosition))
                return;

            lastPosition =
                (lastPosition + ChunkFrames)
                % recordedClip.samples;

            available -= ChunkFrames;

            ProcessAudioChunk();
        }
    }

    private void ProcessAudioChunk()
    {
        float sum = 0f;

        foreach (float sample in audioChunk)
        {
            sum += sample * sample;
        }

        float volume = Mathf.Sqrt(
            sum / audioChunk.Length
        );

        float duration =
            (float)ChunkFrames /
            recordedClip.frequency;

        bool speechDetected =
            volume >= speechThreshold;

        if (!isSpeaking)
        {
            foreach (float sample in audioChunk)
                preRoll.Enqueue(sample);

            int preRollLimit =
                recordedClip.frequency *
                recordedClip.channels / 4;

            while (preRoll.Count > preRollLimit)
                preRoll.Dequeue();

            if (speechDetected)
            {
                isSpeaking = true;
                speechTime = duration;
                silenceTime = 0f;

                speechSamples.Clear();
                speechSamples.AddRange(preRoll);
                preRoll.Clear();

                Debug.Log("Speech detected...");
            }

            return;
        }

        speechSamples.AddRange(audioChunk);

        if (speechDetected)
        {
            speechTime += duration;
            silenceTime = 0f;
        }
        else
        {
            silenceTime += duration;
        }

        float totalDuration =
            (float)speechSamples.Count /
            (recordedClip.frequency *
             recordedClip.channels);

        if (silenceTime >= silenceDuration ||
            totalDuration >= maximumSpeechDuration)
        {
            FinishSpeech();
        }
    }

    private void FinishSpeech()
    {
        if (speechTime < minimumSpeechDuration)
        {
            isSpeaking = false;
            speechTime = 0f;
            silenceTime = 0f;
            speechSamples.Clear();
            preRoll.Clear();

            return;
        }

        Debug.Log("Speech finished.");

        int channels = recordedClip.channels;
        int frequency = recordedClip.frequency;

        float[] samples = speechSamples.ToArray();

        StopMicrophone();

        byte[] wavBytes = CreateWav(
            samples,
            channels,
            frequency
        );

        isUploading = true;

        StartCoroutine(UploadAudio(wavBytes));
    }

    private void StopMicrophone()
    {
        if (isRecording)
            Microphone.End(microphoneDevice);

        isRecording = false;
        isSpeaking = false;

        if (recordedClip != null)
        {
            Destroy(recordedClip);
            recordedClip = null;
        }

        speechSamples.Clear();
        preRoll.Clear();
    }

    private IEnumerator UploadAudio(byte[] audioBytes)
    {
        WWWForm form = new WWWForm();

        form.AddBinaryData(
            "audio",
            audioBytes,
            "recording.wav",
            "audio/wav"
        );

        float startTime = Time.realtimeSinceStartup;

        using (UnityWebRequest request =
            UnityWebRequest.Post(apiURL, form))
        {
            request.timeout = 60;
            if (!string.IsNullOrEmpty(deviceToken))
                request.SetRequestHeader("X-VR-Token", deviceToken);

            Debug.Log("Transcribing speech...");

            yield return request.SendWebRequest();

            if (request.result ==
                UnityWebRequest.Result.Success)
            {
                TranscriptionResponse response =
                    JsonUtility.FromJson<
                        TranscriptionResponse>(
                            request.downloadHandler.text
                    );

                if (response != null &&
                    !string.IsNullOrWhiteSpace(
                        response.text))
                {
                    string text = response.text.Trim();

                    Debug.Log("Transcription: " + text);

                    Debug.Log(
                        "Transcription time: " +
                        (Time.realtimeSinceStartup -
                        startTime).ToString("F2") +
                        " seconds"
                    );

                    if (conversationManager != null)
                    {
                        conversationManager
                            .TraineeResponse(text);
                    }
                }
                else
                {
                    Debug.LogWarning(
                        "No valid speech detected."
                    );
                }
            }
            else
            {
                Debug.LogError(
                    "Transcription failed: " +
                    request.error + " " +
                    request.downloadHandler.text
                );
            }
        }

        isUploading = false;
    }

    private byte[] CreateWav(
        float[] samples,
        int channels,
        int frequency)
    {
        using (MemoryStream stream =
            new MemoryStream())
        {
            using (BinaryWriter writer =
                new BinaryWriter(stream))
            {
                int dataSize = samples.Length * 2;

                writer.Write(
                    System.Text.Encoding.ASCII
                        .GetBytes("RIFF"));

                writer.Write(36 + dataSize);

                writer.Write(
                    System.Text.Encoding.ASCII
                        .GetBytes("WAVE"));

                writer.Write(
                    System.Text.Encoding.ASCII
                        .GetBytes("fmt "));

                writer.Write(16);
                writer.Write((short)1);
                writer.Write((short)channels);
                writer.Write(frequency);

                writer.Write(
                    frequency * channels * 2);

                writer.Write((short)(channels * 2));
                writer.Write((short)16);

                writer.Write(
                    System.Text.Encoding.ASCII
                        .GetBytes("data"));

                writer.Write(dataSize);

                foreach (float sample in samples)
                {
                    writer.Write((short)(
                        Mathf.Clamp(sample, -1f, 1f)
                        * 32767
                    ));
                }

                writer.Flush();

                return stream.ToArray();
            }
        }
    }

    private void OnDisable()
    {
        StopMicrophone();
        StopAllCoroutines();
        isUploading = false;
    }
}
