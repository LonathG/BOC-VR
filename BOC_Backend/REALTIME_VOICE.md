# Realtime voice pipeline (AI customer)

The AI customer now talks through OpenAI's Realtime speech-to-speech API. The old pipeline
(`/transcribe` → `/chat` → `/speak`) is untouched and is used automatically if the realtime relay fails.

```
Unity (Quest / Editor)                    Node backend (this folder)                OpenAI
 mic 24 kHz, 20 ms PCM16 frames ──ws──►  /realtime relay  ──wss (key here only)──►  Realtime API
 ring buffer ◄─ binary PCM16 ─────────── forwards audio deltas as they arrive ◄────  gpt-realtime-2.1(-mini)
 barge-in: pause locally, confirm ─────► conversation.item.truncate + response.cancel
                                          mood rater (gpt-5.4-mini) → session.update
```

## Run

```
cd BOC_Backend
node server.js
```

`.env` keys (only `OPENAI_API_KEY` is required):

| Key | Default | Meaning |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` so a standalone Quest on the LAN can connect |
| `PORT` | `3000` | |
| `RELAY_TOKEN` | empty | Shared secret Unity must send (set it whenever HOST is not 127.0.0.1). Not the OpenAI key. |
| `REALTIME_MODEL` | `gpt-realtime-2.1-mini` | English model |
| `REALTIME_MODEL_SI` / `_TA` | `gpt-realtime-2.1` | Sinhala / Tamil model |
| `REALTIME_VOICE` | scenario voice (`cedar`) | Any Realtime voice, e.g. `marin` |
| `REALTIME_VAD` | `server_vad` | or `semantic_vad` |
| `REALTIME_SILENCE_MS` | `350` | Silence that ends a trainee turn |
| `REALTIME_VAD_THRESHOLD` | `0.55` | |
| `REALTIME_TRANSCRIBE_MODEL` | `gpt-transcribe` | Trainee transcript (history / assessment) |
| `EMOTION_MODEL` | `gpt-5.4-mini` | Mood rater |
| `SAVE_TRANSCRIPTS` | on | Writes `sessions/<id>.json` (gitignored) |

## Unity

`ConversationManager.pipeline` = `Realtime` (default) or `LegacyHttp`. With `Realtime`, a
`RealtimeConversationController` is added at runtime (set relay URL, scenario, personality, language there,
or add the component in the scene to keep settings). If the relay cannot be reached it switches to
`LegacyHttp` and keeps the conversation history.

Hooks for animation / lip sync: `onCustomerStartedSpeaking`, `onCustomerStoppedSpeaking`,
`onEmotionChanged(string)`, `onCustomerTranscript`, `onTraineeTranscript`; `RealtimeAudioPlayer.OutputRms` is the live voice level.

## Adding a scenario

Copy `scenarios/atm_cash_not_dispensed.json`, change the facts, hidden information, correct procedure,
voice and starting personality, and set `scenarioId` in Unity. No code change is needed.

## Test tools (`tools/`)

- `make-fixtures.js` creates synthetic trainee lines (en/si/ta) in `tools/fixtures/`.
- `bench-legacy.js` measures the old pipeline against a running server.
- `bench-realtime.js [label]` simulates the Unity client in real time. Env: `URL`, `MODEL`, `VAD`, `SILENCE_MS`,
  `LANG_CODE`, `LINES`, `BARGE=1` (interruption test), `SAVE_AUDIO=1`.
- `roundtrip.js` re-transcribes saved customer audio (intelligibility check for Sinhala/Tamil).
- In the Unity Editor, `Temp/BOC_VoiceCmd/<id>.cmd` with `play barge 2 1200;<wav>;<wav>...` runs Play mode with a
  simulated trainee; `status` / `stop` report and end it. Log: `Temp/BOC_VoiceTest/log.txt`.

## Results (measured 2026-12-06 on the development PC, Sri Lanka → OpenAI; NOT on a standalone Quest 3)

"Latency" = end of the trainee's last word → first customer audio sample sent to the speaker.

| Pipeline | n | Median | p95 |
| --- | --- | --- | --- |
| Legacy HTTP (1.2 s silence + /transcribe + /chat + full /speak WAV) | 10 | 4,665 ms | 7,542 ms |
| Realtime, Node client simulator (mini, 300–350 ms VAD) | 20 | 1,521 ms | 1,936 ms |
| Realtime, Unity Editor Play mode (simulated trainee audio) | 13 | 1,629 ms | 3,368 ms* |
| Realtime, full gpt-realtime-2.1 (Node simulator) | 10 | 1,681 ms | 2,241 ms |

*The 3,368 ms turn came from a test-harness bug (barge-in fired before playback), fixed since; the last clean Unity run was 1,446–1,639 ms over 5 turns, 0 buffer underruns.

Legacy stage medians: transcription 1,219 ms, chat 851 ms, full speech WAV 1,398 ms, plus 1.2 s silence wait, all sequential.

Where the realtime ~1.5 s goes: ~350 ms VAD silence + ~400 ms audio/VAD round trip to OpenAI + ~550–800 ms model time to first audio + 80 ms playback prebuffer.
Lowering VAD silence to 250 ms split trainee sentences at natural pauses; 350 ms was the best balance (a split reply is usually cancelled before it is heard).

Barge-in (Node test): server detected the trainee 434 ms after they started, the reply was truncated at the heard position (1,210 of 5,850 ms), 0 bytes of stale audio delivered afterwards, next reply 1,352 ms after the trainee stopped.
Unity: local pause + server confirmation works; the local echo-gate thresholds must be calibrated on the headset.

Cost (from API usage in test sessions): mini ≈ US$0.02 per conversation minute, full ≈ US$0.06/min, plus gpt-transcribe ≈ $0.0045/min and the mood rater (< $0.002 per turn). Input cost grows with conversation length.
