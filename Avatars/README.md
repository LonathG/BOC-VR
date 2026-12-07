# BOC VR: realistic AI customer avatar

Roadmap step 8. Built and tested in the Unity Editor on 2026-12-07. **Not tested on a Meta Quest 3 yet.**

Backups made before the changes:
- `BOC\Backups\Avatar_before_<date>`
- `BOC\Backups\Avatar2_before_20261207_0142`

These hold the backend `realtime/`, the Unity `Scripts/` and the scene.

## 1. What was done and tested

| Area | Status | How it was checked |
|---|---|---|
| Realistic avatar: Microsoft Rocketbox `Male_Adult_10` (MIT licence, free) | Done | Imported as a Humanoid with 175 face blendshapes. Uses one mesh: 4,125 vertices, 6,732 triangles, 80 bones and 3 URP Lit materials. Screenshots below. |
| Avatar under the **existing `Customer` GameObject** | Done | See section 2 for the details of this change. |
| Face: all 17 channels bound to the ARKit shapes (`AK_25_JawOpen` ...) | Done | Checked with the `shapes` and `report` commands. The duplicate FACS, SRanipal and HB shape sets are ignored on purpose, so each shape is driven once. |
| Lip sync from the streamed voice (English, Sinhala, Tamil) | Done | Face frames were captured mid-sentence. In the 5-turn run the jaw was more than 0.2 open on 56% of speaking frames, with rounded, pucker, spread, fricative and closed shapes mixed in. It adds no AI call. |
| Eye contact and head tracking toward the headset camera | Done | Has yaw and pitch limits, saccades and look-aways. A bug where the eye rotation accumulated was found in testing and fixed; the frames after the fix show the eyes looking straight ahead. |
| Body animation with a layered Animator | Done, partly verified | See section 3. The generated controller has 12 base states and 10 gesture states, all with clips (0 missing). Screenshots show the talking animation playing. Each individual gesture clip has **not** been visually checked one by one. |
| Backend behaviour channel `{emotion, intensity, gesture, facialExpression, eyeContact}` | Done | Its fields are part of the **existing** per-turn mood rating call, so there are no extra AI requests. Section 4 has the details and the test-run logs. |
| 10 emotions with gradual blending | Done | Neutral, Happy, Satisfied, Confused, Concerned, Frustrated, Annoyed, Angry, Impatient, Relieved. Each one drives the face, head tilt, posture lean, blink rate and the Animator posture family. |
| Interaction state machine | Done | States: Waiting, Idle, Listening, Thinking, Speaking, Reacting, Completed. It combines with any emotion. |
| Avatar profiles (multiple avatars, not hard-coded) | Done | `CustomerProfile` assets live in a `Resources/CustomerProfiles` library. A scenario picks one with `customer.avatar`. Only one profile exists so far. |
| Older backend still works | Done | A run against the unchanged backend on :3000 (which sends no behaviour cues) fell back to the six mood labels without errors. |
| Dashboard session flow | Unchanged | Status still showed `waiting for dashboard session` in every run. |
| Voice latency | No regression | See section 6. |
| Quest 3 performance | **Not tested** | Section 7 lists what to measure. |

## 2. Scene changes (`BOC_BankingSimulation.unity`)
- **`Customer`**, the original capsule placeholder, is kept. Its changes:
  - Moved to the counter-3 stand at (-6.08, 0.52, -9.35), facing the teller (yaw 180).
  - Scale set to 1 so the avatar is not stretched.
  - CapsuleCollider resized to a person: radius 0.25 and height 1.8, with its center at (0, 0.9, 0).
  - Capsule MeshRenderer disabled.
- New children of `Customer`:
  - `Male_Adult_10_facial`, the avatar, with `FaceRig` and an Animator.
  - `CustomerVoice` on the head bone, with a 3D AudioSource and `LipSyncAnalyzer`.
- `Customer` gets the `CustomerAvatar` component.
- `ConversationManager.customerAudioSource` now points at `CustomerVoice`. The old AudioSource on the ConversationManager object is disabled but not deleted.
- The separate `BOC_Customer` object from the first phase is removed.

### Manual Inspector steps
None are required, because **BOC > Avatar > Set Up Customer From Selected Model** does everything above and saves the scene. To tune by hand:
- **`CustomerAvatar`** (on `Customer`):
  - `expressionStrength`: how strong the face is.
  - `talkHeadMotion`, `maxHeadYaw`/`maxHeadPitch`, `maxEyeAngle`: head and eye range.
  - `eyeContactShare`, `blinkRate`, `emotionBlendTime`.
  - `headLookWeight`: set it to 0 to switch off head tracking.
  - `lookTarget`: leave empty to use `Camera.main`, the headset.
- **`CustomerProfile` asset** (`Assets/Avatars/Profiles/Male_Adult_10_facial.asset`): the same temperament settings, per character. Values set in the profile override the component values.
- **`FaceRig`**: the `bindings` list shows what bound. Add `overrides` there only for an avatar with unusual shape names.
- **`CustomerVoice` AudioSource**: min distance 1.2 m and max 20 m, logarithmic rolloff.

## 3. Animation
The setup builds `Assets/Avatars/Generated/CustomerAnimator_m.controller` (`_f` for female avatars). It has two layers:
- **Base layer:** four posture families (Relaxed, Tense, Upset, Anxious) × Idle / Listen / Talk.
  - Each state is a blend tree of 1 to 3 Rocketbox mocap variants.
  - A slowly drifting `Variation` parameter blends between the variants, so no loop repeats exactly.
  - Transitions take 0.6 s.
- **Gestures layer:** upper body only (an AvatarMask, so the legs keep the base layer). It holds one-shot clips that the `Gesture` trigger and `GestureId` start:

  | Gesture | Clip |
  |---|---|
  | Nod | `listen_accept` |
  | HeadShake, WaveOff | `listen_deny` |
  | Shrug | `shrug` |
  | Thinking | `thoughtful` |
  | OpenPalmQuestioning, PointAtCounter | `presentation_right` |
  | SmallLaugh | `laugh_low` |
  | RubForehead | `scratch_head` |
  | CheckWatch | `look_around` |

- **Procedural, on top of the animation in `CustomerAvatar.LateUpdate`:**
  - Face expressions, blinking, eye gaze and lip sync.
  - Head look-at, plus Nod, HeadShake, HeadTilt and Thinking head motions.
  - Chest lean for posture, and breathing (used only when there is no Animator).

  Face and head therefore run independently of the body clip.
- HandOnChest and ArmsCrossed have no clip in this Rocketbox set. They are accepted, and the face and head still react, but no arm gesture plays.
- Speech gestures (OpenPalm, Shrug, ...) wait for the customer's next speaking onset, then play. Reactive gestures (Nod, HeadShake, Thinking, ...) play straight away.
- **Clips:** 30 Rocketbox male clips are in `Assets/Avatars/Animations/Rocketbox/`. Import rules in `Avatar/Editor/AvatarImportRules.cs` set them to Humanoid, in place (root locked), looping idles and one-shot gestures.

## 4. Backend behaviour channel
- **Files:**
  - `BOC_Backend/realtime/behavior.js` (new).
  - `realtime/emotion.js` adds the fields to the existing rating schema.
  - `realtime/relay.js` validates and sends the cue.
- **Messages:** the cue is included in the existing `ready` and `emotion` messages, for example `"behavior": {"emotion":"concerned","intensity":0.5,"gesture":"open_palm_questioning","facialExpression":"concerned","eyeContact":true}`. `ready` also carries `avatar` (from `scenario.customer.avatar`) and `customer: {age, gender}`.
- **Validation (backend):**
  - Unknown values are replaced.
  - Emotions must fit the current upset band. For example, an "angry" customer cannot suddenly be "happy".
  - Intensity changes by at most 0.35 per turn.
  - The same gesture is not repeated twice in a row (nod excepted).
  - Corrections are logged as `behaviour cue corrected`.
- **Validation (Unity, again):** unknown emotions keep the current one, and intensity is rate-limited again.
- **No new AI requests:** the number and timing of rating calls is the same as before (`rateMood` call sites unchanged). Ports are unchanged.
- **Scenario:** `scenarios/atm_cash_not_dispensed.json` now has `customer.avatar = "male_adult_clerk"`.
- **Example from the test run** (Sinhala and Tamil trainee turns mixed in):
  `frustrated 0.45 head_tilt → concerned 0.50 open_palm_questioning → frustrated 0.60 head_tilt → concerned 0.45 thinking → frustrated 0.40 → impatient 0.62 check_watch`.

**Action for you:** the backend on :3000 still runs the old relay code. Restart it to send behaviour cues; until then, Unity falls back to the six mood labels. I tested the new code on a separate instance on port 3057 using the test database `boc_training_test2`, and then stopped that instance.

## 5. Multiple avatars and profiles
1. Copy another Rocketbox avatar to `Assets/Avatars/Rocketbox/<Name>/`, keeping its `Export` and `Textures` folders.
2. Select its `*_facial.fbx` and run **BOC > Avatar > Set Up Customer From Selected Model**. This does three things:
   - Converts the materials to URP.
   - Builds the animator (`f_` clips for female avatars; copy them from `BOC\Avatars\Downloads\Rocketbox` if needed).
   - Creates a profile asset and adds it to `Assets/Resources/CustomerProfiles.asset`.
3. Set the profile's `id` and put the same id in a scenario's `customer.avatar`. At runtime the matching profile is loaded, and its model is swapped in if it differs from the one in the scene.
4. For scenario-specific behaviour (for example, handing over an ATM slip), add a component that implements `ICustomerBehaviourModule` next to `CustomerAvatar`. It receives every state change and cue.

## 6. Test results (Editor on PC, 2026-12-07)
Each run had 5 simulated trainee turns (en1, si1, en3, ta1, en5) and 0 audio underruns.

| Run | Backend | Median latency | p95 latency |
|---|---|---|---|
| New relay #1 | test instance :3057 | 1551 ms | 1986 ms |
| New relay #2 | test instance :3057 | 1453 ms | 1771 ms |
| Old relay, same time window | unchanged :3000 | 1590 ms | 3145 ms |

- The differences between runs come from OpenAI upstream variance, not from the avatar. The earlier baseline (1331–1495 ms) was measured at a quieter time.
- The behaviour cue arrives about 2 s after the reply starts, because it comes from the rating call that runs in parallel. That is why it does not delay the voice.

Screenshots are in `BOC\Avatars\Renders`:
- `rocketbox_talking_frames.png`: the face mid-sentence.
- `rocketbox_teller_view.png`: the trainee's view across the counter.
- `rocketbox_play_teller_full.png`: the body animation.

## 7. Quest 3 optimisation
**Done:**
- One SkinnedMeshRenderer: 6.7k triangles and 80 bones, with 4-bone skinning.
- `updateWhenOffscreen` and skinned motion vectors are off.
- The Animator culls transforms when off screen.
- Textures are capped at 2048 on PC and 1024 ASTC 6×6 on Android, with mipmaps and streaming.
- URP Lit opaque materials, plus one alpha-clipped hair material. GPU instancing is on.
- No per-frame allocations in the avatar or lip-sync code.

**Proposed, not done yet:**
- **Strip unused blendshapes.** The mesh carries 175; about 25 are used. This saves memory and import size.
- **Merge the 3 materials into 1 atlas** (1 draw call instead of 3).
- Remove the sunglasses accessory that sits on the head (it is part of the Rocketbox body mesh).
- Make an LOD1 at about 3k triangles. That is only worth it if more customers are added, because there is one customer at about 2 m.
- Use URP Simple Lit or Baked Lit for the hair if the GPU is tight.
- **Measure on device** with the OVR Metrics Tool. Target 72/90 fps, and check skinning and blendshape GPU time.

## 8. Not done / known limits
- Not tested on a Quest 3.
- Lip sync is signal-based (shapes from the sound), not phoneme-exact. It is the same for all three languages and needs no AI. Exact visemes would need phoneme timing, which the realtime API does not provide for Sinhala or Tamil.
- `Male_Adult_10` wears a red track jacket and sunglasses on his head, so he does not look like a typical bank customer. Rocketbox `Business_Male_05` or `Male_Adult_17`, or a Character Creator 5 character (about US$299 one-off or $29 a month, **not bought**), would look more like one. Sri Lankan likeness is approximate.
- Voice tone does not follow the emotion beyond what the realtime model already does from the scenario prompt.

## 9. Licences and costs
- **Microsoft Rocketbox:** MIT licence and free. The licence file is at `Assets/Avatars/Rocketbox/LICENSE_Rocketbox_MIT.md` and must stay with the build. The Headbox demo (which is not MIT) was not used.
- Nothing was purchased. No accounts were created.

## 10. Editor command tool
Drop `Temp/BOC_AvatarCmd/<id>.cmd`, then read `<id>.out`. Use a new `<id>` each time.

| Command | What it does |
|---|---|
| `setup <model path>` | Same as the menu command. |
| `report` | Lists the bindings and the voice source. |
| `shapes` | Lists blendshapes, triangles, bones, materials and head bones. |
| `bounds` | Lists renderers and their placement. |
| `shots <tag>` | Saves face, teller and full PNGs. |
| `burst <tag> <n> <ms>` | Saves a series of face frames. |
| `trace <s>` | Writes a mouth CSV. |
| `start` | Starts free practice without the dashboard. Play mode only. |
| `mood <name>` | Forces an emotion. Play mode only. |
| `reimport <folder>` | Re-imports a folder. |

To test against a second backend, send the voice tool `backend http://127.0.0.1:<port>` after `play`.
