// Aggregations over stored assessments (no hard-coded statistics).
const { prisma } = require("./db");
const config = require("./config");

const round1 = n => (n == null || isNaN(n) ? null : Math.round(n * 10) / 10);
const avg = arr => (arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : null);
const DAY = 86400000;

async function assessedSessions(where) {
  return prisma.trainingSession.findMany({
    where: { ...where, assessment: { is: { status: "completed" } } },
    include: { employee: true, assessment: true },
    orderBy: { createdAt: "asc" },
  });
}

function competencyAverages(rows, rubric) {
  return rubric.criteria.map(c => {
    const scores = rows.map(r => (r.assessment.criteria || []).find(x => x.key === c.key)).filter(Boolean).map(x => x.score);
    const below = scores.filter(s => s < 70).length;
    return { key: c.key, label: c.label, average: round1(avg(scores)), assessed: scores.length, belowCompetent: below };
  });
}

function bucketTrend(rows, from, to) {
  if (!rows.length) return [];
  const start = from ? from.getTime() : rows[0].createdAt.getTime();
  const end = to ? to.getTime() : Date.now();
  const spanDays = Math.max(1, (end - start) / DAY);
  const bucketDays = spanDays <= 31 ? 1 : spanDays <= 120 ? 7 : 30;
  const map = new Map();
  for (const r of rows) {
    const d = new Date(r.createdAt);
    d.setHours(0, 0, 0, 0);
    if (bucketDays === 7) d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    if (bucketDays === 30) d.setDate(1);
    const k = d.toISOString();
    const b = map.get(k) || { date: k, scores: [] };
    b.scores.push(r.assessment.overallScore);
    map.set(k, b);
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date)).map(b => ({ date: b.date, average: round1(avg(b.scores)), sessions: b.scores.length }));
}

async function overview(where, q) {
  const rubric = await config.get("rubric");
  const classifications = await config.get("classifications");
  const to = q.to ? new Date(q.to) : null;
  const from = q.from ? new Date(q.from) : null;
  const rows = await assessedSessions(where);
  const scores = rows.map(r => r.assessment.overallScore);

  // Previous period of equal length for deltas (only when a date range is given).
  let previous = null;
  if (from && !isNaN(from)) {
    const end = to && !isNaN(to) ? to : new Date();
    const len = end - from;
    const prevWhere = { ...where, createdAt: { gte: new Date(from - len), lt: from } };
    const prev = await assessedSessions(prevWhere);
    previous = {
      averageScore: round1(avg(prev.map(r => r.assessment.overallScore))),
      sessions: prev.length,
      trainees: new Set(prev.map(r => r.employeeId)).size,
    };
  }

  const allInRange = await prisma.trainingSession.count({ where });
  const comp = competencyAverages(rows, rubric);
  const classCounts = classifications.map(c => ({ label: c.label, tone: c.tone, min: c.min, count: rows.filter(r => r.assessment.classification === c.label).length }));
  const byScenario = new Map(), byBranch = new Map();
  for (const r of rows) {
    const s = byScenario.get(r.scenarioId) || { scenarioId: r.scenarioId, title: r.scenarioTitle, scores: [] };
    s.scores.push(r.assessment.overallScore); byScenario.set(r.scenarioId, s);
    const bk = r.employee.branch || "Unspecified";
    const b = byBranch.get(bk) || { branch: bk, scores: [] };
    b.scores.push(r.assessment.overallScore); byBranch.set(bk, b);
  }
  const passMin = (classifications.find(c => c.label === "Competent") || { min: 70 }).min;

  return {
    kpis: {
      traineesAssessed: new Set(rows.map(r => r.employeeId)).size,
      sessionsAssessed: rows.length,
      sessionsTotal: allInRange,
      averageScore: round1(avg(scores)),
      passRate: rows.length ? round1((scores.filter(s => s >= passMin).length / rows.length) * 100) : null,
      passThreshold: passMin,
      criticalWarnings: rows.reduce((s, r) => s + (Array.isArray(r.assessment.criticalViolations) ? r.assessment.criticalViolations.length : 0), 0),
      awaitingReview: rows.filter(r => r.assessment.needsHumanReview && !r.assessment.reviewedAt).length,
    },
    previous,
    trend: bucketTrend(rows, from && !isNaN(from) ? from : null, to && !isNaN(to) ? to : null),
    competencies: comp,
    weaknesses: comp.filter(c => c.assessed).sort((a, b) => a.average - b.average).slice(0, 3),
    classifications: classCounts,
    scenarios: [...byScenario.values()].map(s => ({ scenarioId: s.scenarioId, title: s.title, sessions: s.scores.length, average: round1(avg(s.scores)) })),
    branches: [...byBranch.values()].map(b => ({ branch: b.branch, sessions: b.scores.length, average: round1(avg(b.scores)) })).sort((a, b) => (b.average || 0) - (a.average || 0)),
    rubric: rubric.criteria.map(c => ({ key: c.key, label: c.label })),
  };
}

async function employeeProfile(e) {
  const rubric = await config.get("rubric");
  const all = await prisma.trainingSession.findMany({ where: { employeeId: e.id }, include: { assessment: true }, orderBy: { createdAt: "asc" } });
  const assessed = all.filter(s => s.assessment && s.assessment.status === "completed");
  const comp = competencyAverages(assessed.map(s => ({ ...s, assessment: s.assessment })), rubric);
  // Improvement per competency: first assessed score vs latest.
  const progress = rubric.criteria.map(c => {
    const series = assessed.map(s => (s.assessment.criteria || []).find(x => x.key === c.key)).filter(Boolean);
    if (series.length < 2) return { key: c.key, label: c.label, first: series[0] ? series[0].score : null, latest: series[0] ? series[0].score : null, change: null };
    return { key: c.key, label: c.label, first: series[0].score, latest: series[series.length - 1].score, change: series[series.length - 1].score - series[0].score };
  });
  return {
    employee: e,
    stats: {
      sessions: all.length,
      assessed: assessed.length,
      averageScore: round1(avg(assessed.map(s => s.assessment.overallScore))),
      bestScore: assessed.length ? Math.max(...assessed.map(s => s.assessment.overallScore)) : null,
      latestScore: assessed.length ? assessed[assessed.length - 1].assessment.overallScore : null,
      criticalWarnings: assessed.reduce((s, x) => s + (Array.isArray(x.assessment.criticalViolations) ? x.assessment.criticalViolations.length : 0), 0),
    },
    trend: assessed.map(s => ({ date: s.createdAt, score: s.assessment.overallScore, sessionId: s.id, scenario: s.scenarioTitle })),
    competencies: comp,
    weaknesses: comp.filter(c => c.assessed && c.average < 75).sort((a, b) => a.average - b.average).slice(0, 3),
    progress,
    sessions: [...all].reverse().map(s => ({
      id: s.id, createdAt: s.createdAt, scenarioTitle: s.scenarioTitle, language: s.language, status: s.status, durationSec: s.durationSec,
      overallScore: s.assessment ? s.assessment.overallScore : null, classification: s.assessment ? s.assessment.classification : null,
      needsHumanReview: s.assessment ? s.assessment.needsHumanReview : false,
    })),
  };
}

async function scenarioAverages() {
  const rows = await prisma.trainingSession.findMany({ where: { assessment: { is: { status: "completed" } } }, select: { scenarioId: true, assessment: { select: { overallScore: true } } } });
  const m = {};
  for (const r of rows) (m[r.scenarioId] = m[r.scenarioId] || []).push(r.assessment.overallScore);
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, round1(avg(v))]));
}

module.exports = { overview, employeeProfile, scenarioAverages };
