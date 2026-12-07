using System.Collections.Generic;
using UnityEngine;

namespace BOC.Avatar
{
    /// <summary>
    /// One customer "character": the look (avatar prefab) plus how they behave on screen.
    /// The conversation itself (personality, patience, story, voice) lives in the backend scenario JSON;
    /// a scenario picks a profile with "customer.avatar": "&lt;id&gt;". Create via Assets > Create > BOC > Customer Profile.
    /// </summary>
    [CreateAssetMenu(menuName = "BOC/Customer Profile", fileName = "CustomerProfile")]
    public class CustomerProfile : ScriptableObject
    {
        public enum Gender { Male, Female }
        public enum AgeGroup { YoungAdult, Adult, MiddleAged, Senior }

        [Tooltip("Matches customer.avatar in the backend scenario JSON.")]
        public string id = "male_adult_clerk";
        public string displayName = "Kasun (accounts clerk, 35)";
        public Gender gender = Gender.Male;
        public AgeGroup ageGroup = AgeGroup.Adult;
        [Tooltip("Model to show (Humanoid FBX or prefab). Empty = keep the model already in the scene.")]
        public GameObject avatarPrefab;
        [Tooltip("Realtime voice the backend should use (informational; the scenario JSON sets it).")]
        public string voice = "cedar";

        [Header("On-screen temperament")]
        [Tooltip("Scales facial expressions. Reserved people ~0.7, expressive ~1.3.")]
        [Range(0.3f, 1.6f)] public float expressiveness = 1f;
        [Tooltip("How often speech gestures play.")]
        [Range(0f, 2f)] public float gestureFrequency = 1f;
        [Tooltip("Head motion while talking/listening.")]
        [Range(0f, 2f)] public float headMotion = 1f;
        [Tooltip("Share of time with eye contact while listening (looks away the rest).")]
        [Range(0.5f, 1f)] public float eyeContactShare = 0.85f;
        [Tooltip("Blink rate multiplier.")]
        [Range(0.5f, 2f)] public float blinkRate = 1f;
        [Tooltip("How quickly the face follows emotion changes (seconds).")]
        [Range(0.3f, 4f)] public float emotionBlendTime = 1.2f;
    }
}
