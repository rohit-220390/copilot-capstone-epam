import type { AnalysisResult, DimensionMetrics } from './analysis.js';
import type { ComparisonResult } from './comparison.js';
import type { BaselineAnnotation } from './model.js';

export interface Recommendation { rank: number; type: string; target: string; statement: string; evidence: string[]; caveat: string }
const INVESTIGATION_AREAS: Readonly<Record<string, string>> = {
  'sdlc-orchestrator': 'Review measured input per call and delegation handoff context with a human.',
  implementation: 'Review measured input per call and implementation context handoffs with a human.',
  'test-verification': 'Review measured input per call and verification context handoffs with a human.',
};
export function generateRecommendations(analysis: AnalysisResult): Recommendation[] {
  const results: Recommendation[] = [];
  const add = (recommendation: Omit<Recommendation, 'rank'>): void => { results.push({ rank: results.length + 1, ...recommendation }); };
  const evidence = (agent: DimensionMetrics): string[] => [
    `input.sum=${agent.input.sum}`, `input.measuredCount=${agent.input.measuredCount}`,
    `input.unavailableCount=${agent.input.unavailableCount}`, `modelCalls=${agent.modelCalls}`,
    `inputPerMeasuredCall=${agent.inputPerMeasuredCall}`, `inputPerInvocation=${agent.inputPerInvocation}`,
  ];
  const caveat = 'Observed telemetry identifies investigation areas only; it does not establish cause, redundancy, or justify automatic changes.';
  const ranked = [...analysis.agents].filter((agent) => agent.input.sum !== null)
    .sort((a, b) => (b.input.sum! - a.input.sum!) || a.key.localeCompare(b.key)).slice(0, 3);
  for (const agent of ranked) {
    const share = analysis.total.input.sum !== null && analysis.total.input.sum !== 0 ? agent.input.sum! / analysis.total.input.sum * 100 : null;
    add({ type: 'investigation-target', target: agent.key,
      statement: `Human-investigate this high measured input consumer${share === null ? '' : ` (${share.toFixed(1)}% of measured workflow input)`}; potential redundant context is a hypothesis.`,
      evidence: [...evidence(agent), `input.sharePct=${share}`], caveat });
  }
  for (const [target, area] of Object.entries(INVESTIGATION_AREAS)) {
    const agent = analysis.agents.find((row) => row.key === target && row.nameSource === 'mapping');
    if (!analysis.mappingSource || !agent || (agent.modelCalls === 0 && agent.input.measuredCount === 0)) continue;
    add({ type: 'mapped-initial-target', target, statement: area,
      evidence: [...evidence(agent), `mappingSource=${analysis.mappingSource}`, `runtimeIds=${(agent.runtimeIds ?? []).join(',')}`], caveat });
  }
  if ((analysis.patterns.repeatedModelCallGroups ?? 0) > 0) add({ type: 'repeated-model-calls', target: 'workflow',
    statement: 'Human-investigate model calls sharing a parent and model metadata for possible repeated work.',
    evidence: [`repeatedModelCallGroups=${analysis.patterns.repeatedModelCallGroups}`],
    caveat: 'Matching metadata does not establish identical requests, unnecessary calls, or causation.' });
  if (analysis.patterns.consecutiveFailedCalls > 0) add({ type: 'repeated-failed-calls', target: 'workflow',
    statement: 'Human-investigate consecutive failed model calls as a possible rework pattern.',
    evidence: [`consecutiveFailedCalls=${analysis.patterns.consecutiveFailedCalls}`], caveat: 'Failure repetition does not prove a call was avoidable.' });
  if (analysis.patterns.repeatedInvocationGroups > 0) add({ type: 'repeated-invocations', target: 'workflow',
    statement: 'Human-investigate repeated invocations under the same parent.',
    evidence: [`repeatedInvocationGroups=${analysis.patterns.repeatedInvocationGroups}`], caveat: 'Repeated invocations may be intentional.' });
  if (analysis.total.delegations > 0) add({ type: 'delegation-review', target: 'workflow',
    statement: 'Human-investigate observed nested delegations for potentially unnecessary handoffs.',
    evidence: [`nestedInvokeAgentDelegations=${analysis.total.delegations}`], caveat: 'Ancestry does not establish whether delegation was unnecessary.' });
  return results;
}
export interface OptimizationReport { schemaVersion: 1; generatedAt: string; analysis: AnalysisResult; comparison: ComparisonResult | null; recommendations: ReturnType<typeof generateRecommendations>; qualityNotice: string; baselineAnnotation: BaselineAnnotation | null; verificationStatus?: 'v2-verified' | 'legacy-unverified' | 'historical-unverified' | 'analysis-only-unverified' }
export function buildOptimizationReport(analysis: AnalysisResult, comparison: ComparisonResult | null, now = new Date(), baselineAnnotation: BaselineAnnotation | null = null): OptimizationReport {
  return { schemaVersion: 1, generatedAt: now.toISOString(), analysis, comparison, baselineAnnotation, recommendations: generateRecommendations(analysis), qualityNotice: 'Token reduction is not evidence of quality; quality fields are displayed only.' };
}
