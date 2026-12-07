export type Role = "admin" | "trainer";
export interface User { id: string; email: string; name: string; role: Role }

export type SessionStatus =
  | "waiting_vr" | "vr_connected" | "in_progress" | "evaluating" | "completed"
  | "connection_lost" | "evaluation_failed" | "cancelled";

export interface EmployeeRef { id: string; fullName: string; employeeCode: string | null; branch: string | null; designation: string | null }

export interface SessionSummary {
  id: string;
  status: SessionStatus;
  statusDetail: string | null;
  employee: EmployeeRef;
  scenarioId: string;
  scenarioTitle: string;
  language: "en" | "si" | "ta";
  personality: string | null;
  createdAt: string;
  vrClaimedAt: string | null;
  vrDeviceId: string | null;
  vrLastSeenAt: string | null;
  conversationStartedAt: string | null;
  endedAt: string | null;
  durationSec: number | null;
  completionSource: string | null;
  evaluationAttempts: number;
  lastError: string | null;
  turnCount: number;
  voiceConnected: boolean;
  createdBy?: { name: string };
  assessment: { id: string; status: string; overallScore: number | null; classification: string | null; needsHumanReview: boolean; criticalCount: number; reviewedAt: string | null } | null;
}

export interface Turn {
  index: number;
  role: "trainee" | "customer";
  text: string;
  at: string | null;
  segment?: number;
  interrupted?: boolean;
  heard?: string;
  emotion?: string;
}

export interface Evidence { turn: number; quote: string; kind: "positive" | "negative" | "neutral"; role?: string }
export interface Criterion { key: string; label: string; weight: number; normalizedWeight: number; score: number; rationale: string; evidence: Evidence[] }
export interface Point { text: string; turns: number[] }

export interface Assessment {
  id: string;
  status: "pending" | "completed" | "failed";
  model: string | null;
  rubricVersion: string | null;
  rubricSnapshot: { version: string; status: string; excluded: string[]; criteria: { key: string; label: string; normalizedWeight: number }[] } | null;
  overallScore: number | null;
  classification: string | null;
  summary: string | null;
  criteria: Criterion[] | null;
  criticalViolations: { category: string; severity: "critical" | "major"; description: string; turn: number; quote: string }[] | null;
  strengths: Point[] | null;
  improvements: Point[] | null;
  missedOpportunities: Point[] | null;
  alternativeResponses: { turn: number; original: string; suggested: string; reason: string }[] | null;
  coaching: string | null;
  turnFeedback: { turn: number; type: "positive" | "mistake" | "compliance" | "suggestion"; comment: string }[] | null;
  transcriptQuality: { sufficient: boolean; issues: string[]; traineeTurns: number; traineeWords: number; totalTurns: number } | null;
  needsHumanReview: boolean;
  humanReviewReasons: string[] | null;
  validationNotes: { where: string; turn: number; quote?: string; reason: string }[] | null;
  reviewedById: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  latencyMs: number | null;
}

export interface ScenarioInfo {
  id: string;
  title: string;
  category: string;
  difficulty: string;
  summary: string;
  estimatedMinutes: number | null;
  startingPersonality: string;
  customer: { name: string; age: number; occupation: string };
  facts: string[];
  correctProcedure: string[];
  assessment: { criticalRules?: string[]; excludedCriteria?: string[] };
}

export interface SessionDetail {
  session: SessionSummary;
  transcript: Turn[];
  transcriptSource: string | null;
  transcriptPurgedAt: string | null;
  assessment: Assessment | null;
  scenario: ScenarioInfo | null;
}

export interface Device { deviceId: string; lastSeen: string; online: boolean; sessionId: string | null }
