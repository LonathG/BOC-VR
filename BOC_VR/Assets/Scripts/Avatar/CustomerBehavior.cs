using System;
using UnityEngine;

namespace BOC.Avatar
{
    /// <summary>Emotions the backend may request. Keep in sync with BOC_Backend/realtime/behavior.js EMOTIONS.</summary>
    public enum Emotion { Neutral, Happy, Satisfied, Confused, Concerned, Frustrated, Annoyed, Angry, Impatient, Relieved }

    /// <summary>Gestures the backend may request. Keep in sync with behavior.js GESTURES.</summary>
    public enum Gesture
    {
        None, Nod, HeadShake, HeadTilt, OpenPalmQuestioning, Shrug, HandOnChest, CheckWatch, ArmsCrossed,
        RubForehead, PointAtCounter, WaveOff, Thinking, SmallLaugh,
    }

    /// <summary>What the customer is doing in the conversation (independent of how they feel).</summary>
    public enum InteractionState { Waiting, Idle, Listening, Thinking, Speaking, Reacting, Completed }

    /// <summary>Body posture families used by the Animator (several emotions share one).</summary>
    public enum Posture { Relaxed = 0, Tense = 1, Upset = 2, Anxious = 3 }

    /// <summary>A validated behaviour cue in Unity terms.</summary>
    [Serializable]
    public struct Cue
    {
        public Emotion emotion;
        [Range(0f, 1f)] public float intensity;
        public Gesture gesture;
        public Emotion face;
        public bool eyeContact;

        public override string ToString() => $"{emotion} {intensity:0.00} {gesture} face={face} eyes={eyeContact}";
    }

    /// <summary>
    /// Extension point for scenario-specific behaviour (e.g. hand over an ATM slip, look at a phone).
    /// Add a component implementing this next to CustomerAvatar; it is told about every state change,
    /// emotion change and cue, without changing the core avatar code.
    /// </summary>
    public interface ICustomerBehaviourModule
    {
        void OnInteractionState(CustomerAvatar avatar, InteractionState previous, InteractionState current);
        void OnCue(CustomerAvatar avatar, Cue cue);
    }

    public static class BehaviorVocabulary
    {
        public static bool TryParseEmotion(string s, out Emotion e)
        {
            e = Emotion.Neutral;
            if (string.IsNullOrEmpty(s)) return false;
            return Enum.TryParse(s.Replace("_", ""), true, out e) && Enum.IsDefined(typeof(Emotion), e);
        }

        public static bool TryParseGesture(string s, out Gesture g)
        {
            g = Gesture.None;
            if (string.IsNullOrEmpty(s)) return false;
            return Enum.TryParse(s.Replace("_", ""), true, out g) && Enum.IsDefined(typeof(Gesture), g);
        }

        /// <summary>The backend's six mood labels (older relay, or no cue yet) mapped to emotions.</summary>
        public static Emotion FromMoodLabel(string label)
        {
            switch ((label ?? "").ToLowerInvariant())
            {
                case "confused": return Emotion.Confused;
                case "impatient": return Emotion.Impatient;
                case "frustrated": return Emotion.Frustrated;
                case "worried": return Emotion.Concerned;
                case "satisfied": return Emotion.Satisfied;
                default: return Emotion.Neutral;
            }
        }

        public static Posture PostureFor(Emotion e)
        {
            switch (e)
            {
                case Emotion.Impatient: case Emotion.Annoyed: return Posture.Tense;
                case Emotion.Frustrated: case Emotion.Angry: return Posture.Upset;
                case Emotion.Confused: case Emotion.Concerned: return Posture.Anxious;
                default: return Posture.Relaxed;
            }
        }

        /// <summary>Gestures that are reactions while listening; the others accompany speech.</summary>
        public static bool IsReactive(Gesture g) =>
            g == Gesture.Nod || g == Gesture.HeadShake || g == Gesture.HeadTilt || g == Gesture.Thinking ||
            g == Gesture.SmallLaugh || g == Gesture.RubForehead || g == Gesture.CheckWatch || g == Gesture.ArmsCrossed;
    }
}
