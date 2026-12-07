export interface Overview {
  kpis: {
    traineesAssessed: number; sessionsAssessed: number; sessionsTotal: number; averageScore: number | null;
    passRate: number | null; passThreshold: number; criticalWarnings: number; awaitingReview: number;
  };
  previous: { averageScore: number | null; sessions: number; trainees: number } | null;
  trend: { date: string; average: number | null; sessions: number }[];
  competencies: { key: string; label: string; average: number | null; assessed: number; belowCompetent: number }[];
  weaknesses: { key: string; label: string; average: number | null; assessed: number; belowCompetent: number }[];
  classifications: { label: string; tone: string; min: number; count: number }[];
  scenarios: { scenarioId: string; title: string; sessions: number; average: number | null }[];
  branches: { branch: string; sessions: number; average: number | null }[];
  rubric: { key: string; label: string }[];
}

export const RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "365", label: "Last 12 months" },
  { value: "all", label: "All time" },
];

export function rangeFrom(v: string) {
  if (v === "all") return "";
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - Number(v) + 1);
  return d.toISOString();
}
