using TMPro;
using UnityEngine;
using UnityEngine.UI;

namespace BOC.Training
{
    /// <summary>
    /// In-headset status card: "Waiting for your trainer…", connection problems, "Training submitted".
    /// Hidden while a training conversation is running. Built at runtime (no scene edits): ConversationManager's
    /// TrainingSessionLink gets one automatically. The card floats ~1.8 m in front of the trainee and follows
    /// head turns lazily, which is comfortable in VR. Also asks for microphone permission at app start, so the
    /// first conversation does not lose its opening seconds to the Android permission prompt.
    /// </summary>
    [RequireComponent(typeof(TrainingSessionLink))]
    public class TrainingStatusPanel : MonoBehaviour
    {
        public float distance = 1.8f;
        public float heightOffset = -0.1f;
        [Tooltip("Degrees the head can turn away before the card moves back in front.")]
        public float followAngle = 35f;
        public float followSpeed = 2.5f;
        public float submittedSeconds = 6f;

        private TrainingSessionLink link;
        private Canvas canvas;
        private TextMeshProUGUI title, detail;
        private Transform head;
        private bool following;
        private float submittedUntil = -1f;
        private string assignedTrainee;
        private float assignedUntil = -1f;

        private void Awake()
        {
            link = GetComponent<TrainingSessionLink>();
            link.onTrainingSubmitted.AddListener(() => submittedUntil = Time.unscaledTime + submittedSeconds);
            link.onSessionAssigned.AddListener(n => { assignedTrainee = n; assignedUntil = Time.unscaledTime + 3f; });
            Build();
        }

        private void Start()
        {
#if UNITY_ANDROID && !UNITY_EDITOR
            if (!UnityEngine.Android.Permission.HasUserAuthorizedPermission(UnityEngine.Android.Permission.Microphone))
                UnityEngine.Android.Permission.RequestUserPermission(UnityEngine.Android.Permission.Microphone);
#endif
            Recenter(true);
        }

        private void Build()
        {
            var root = new GameObject("BOC Training Status", typeof(RectTransform));
            DontDestroyOnLoad(root);
            canvas = root.AddComponent<Canvas>();
            canvas.renderMode = RenderMode.WorldSpace;
            var rt = (RectTransform)root.transform;
            rt.sizeDelta = new Vector2(900, 360);
            rt.localScale = Vector3.one * 0.001f; // 0.9 m x 0.36 m

            var bg = new GameObject("Background", typeof(RectTransform), typeof(Image));
            bg.transform.SetParent(root.transform, false);
            Stretch((RectTransform)bg.transform, 0);
            bg.GetComponent<Image>().color = new Color(0.07f, 0.09f, 0.12f, 0.88f);

            var accent = new GameObject("Accent", typeof(RectTransform), typeof(Image));
            accent.transform.SetParent(root.transform, false);
            var art = (RectTransform)accent.transform;
            art.anchorMin = new Vector2(0, 1); art.anchorMax = new Vector2(1, 1);
            art.pivot = new Vector2(0.5f, 1); art.sizeDelta = new Vector2(0, 8); art.anchoredPosition = Vector2.zero;
            accent.GetComponent<Image>().color = new Color(0.85f, 0.66f, 0.22f, 1f);

            title = Text(root.transform, "Title", 54, FontStyles.Bold, new Vector2(0, 0.52f), new Vector2(1, 0.95f));
            detail = Text(root.transform, "Detail", 34, FontStyles.Normal, new Vector2(0, 0.08f), new Vector2(1, 0.52f));
            detail.color = new Color(0.82f, 0.85f, 0.9f);
        }

        private static void Stretch(RectTransform r, float pad)
        {
            r.anchorMin = Vector2.zero; r.anchorMax = Vector2.one;
            r.offsetMin = new Vector2(pad, pad); r.offsetMax = new Vector2(-pad, -pad);
        }

        private static TextMeshProUGUI Text(Transform parent, string name, float size, FontStyles style, Vector2 min, Vector2 max)
        {
            var go = new GameObject(name, typeof(RectTransform));
            go.transform.SetParent(parent, false);
            var r = (RectTransform)go.transform;
            r.anchorMin = min; r.anchorMax = max; r.offsetMin = new Vector2(40, 0); r.offsetMax = new Vector2(-40, 0);
            var t = go.AddComponent<TextMeshProUGUI>();
            t.fontSize = size; t.fontStyle = style; t.alignment = TextAlignmentOptions.Center;
            t.textWrappingMode = TextWrappingModes.Normal;
            t.color = Color.white;
            return t;
        }

        private void LateUpdate()
        {
            bool visible = UpdateText();
            if (canvas.gameObject.activeSelf != visible)
            {
                canvas.gameObject.SetActive(visible);
                if (visible) Recenter(true);
            }
            if (visible) Follow();
        }

        // Returns whether the card should be shown.
        private bool UpdateText()
        {
            float now = Time.unscaledTime;
            if (now < assignedUntil)
            {
                Set("Training starting", "Trainee: " + assignedTrainee + "\nThe customer will speak to you in a moment.");
                return true;
            }
            if (link.HasSession) return false;
            if (now < submittedUntil)
            {
                Set("Training submitted", "Thank you. Your trainer will see the assessment on the dashboard.\nPlease remove the headset or wait for the next session.");
                return true;
            }
            if (!link.waitForDashboardSession) return false;
            if (!link.backendReachable)
            {
                Set("Connecting…", link.lastProblem + "\nRetrying automatically. Check the headset's Wi-Fi.");
                return true;
            }
            Set("Waiting for your trainer", "Your trainer will start the session from the dashboard.\nHeadset: " + link.deviceId);
            return true;
        }

        private void Set(string t, string d)
        {
            if (title.text != t) title.text = t;
            if (detail.text != d) detail.text = d;
        }

        private Transform Head()
        {
            if (head == null && Camera.main != null) head = Camera.main.transform;
            return head;
        }

        private Vector3 Target(Transform h)
        {
            var fwd = Vector3.ProjectOnPlane(h.forward, Vector3.up);
            if (fwd.sqrMagnitude < 1e-4f) fwd = Vector3.forward;
            return h.position + fwd.normalized * distance + Vector3.up * heightOffset;
        }

        private void Recenter(bool snap)
        {
            var h = Head();
            if (h == null) return;
            var t = canvas.transform;
            t.position = Target(h);
            t.rotation = Quaternion.LookRotation(t.position - h.position);
            following = false;
        }

        private void Follow()
        {
            var h = Head();
            if (h == null) return;
            var t = canvas.transform;
            var toCard = Vector3.ProjectOnPlane(t.position - h.position, Vector3.up);
            var fwd = Vector3.ProjectOnPlane(h.forward, Vector3.up);
            if (!following && Vector3.Angle(toCard, fwd) > followAngle) following = true;
            if (following)
            {
                var target = Target(h);
                t.position = Vector3.Lerp(t.position, target, 1f - Mathf.Exp(-followSpeed * Time.unscaledDeltaTime));
                if ((t.position - target).sqrMagnitude < 0.0025f) following = false;
            }
            t.rotation = Quaternion.LookRotation(t.position - h.position);
        }

        private void OnDestroy()
        {
            if (canvas != null) Destroy(canvas.gameObject);
        }
    }
}
