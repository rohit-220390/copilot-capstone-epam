import { SpanTree } from '../../../src/tokenomics/attribution.js';
import type { SpanRecord } from '../../../src/tokenomics/model.js';
import { recordBySpan, spanIdOf, syntheticRecords } from '../../fixtures/tokenomics/synthetic-spans.js';

describe('SpanTree.attribute', () => {
  const records = syntheticRecords();
  const tree = new SpanTree(records);

  it('attributes a named invoke_agent span to itself', () => {
    expect(tree.attribute(recordBySpan(records, 1))).toEqual({
      status: 'attributed',
      agentName: 'sdlc-orchestrator',
      agentType: 'custom',
      displayName: null,
      displayNameSource: null,
      agentSpanId: spanIdOf(1),
      evidence: 'self-invoke-agent',
    });
  });

  it('attributes a model call to its parent agent', () => {
    expect(tree.attribute(recordBySpan(records, 2))).toMatchObject({
      agentName: 'sdlc-orchestrator',
      evidence: 'ancestor-invoke-agent',
    });
  });

  it('attributes subagent model calls to the subagent, not the parent orchestrator', () => {
    expect(tree.attribute(recordBySpan(records, 5))).toMatchObject({ agentName: 'architecture', agentSpanId: spanIdOf(4) });
    expect(tree.attribute(recordBySpan(records, 7))).toMatchObject({ agentName: 'architecture' });
  });

  it('walks through intermediate non-agent spans to the nearest agent', () => {
    expect(tree.attribute(recordBySpan(records, 6))).toMatchObject({ agentName: 'architecture' });
  });

  it('reports a broken parent chain instead of guessing', () => {
    expect(tree.attribute(recordBySpan(records, 8))).toEqual({ status: 'unattributed', reason: 'broken-parent-chain' });
  });

  it('does not attribute a call to a parent from a different execution', () => {
    const parent = { ...recordBySpan(records, 1), executionId: 'other-execution' };
    const call = recordBySpan(records, 2);
    expect(new SpanTree([parent, call]).attribute(call)).toEqual({ status: 'unattributed', reason: 'broken-parent-chain' });
  });

  function withChanges(base: SpanRecord, changes: Partial<SpanRecord>): SpanRecord {
    return { ...base, ...changes, recordId: `${changes.traceId ?? base.traceId}:${changes.spanId ?? base.spanId}` };
  }

  it('reports no agent ancestor for a root model call', () => {
    const root = withChanges(recordBySpan(records, 2), { parentSpanId: null });
    expect(new SpanTree([root]).attribute(root)).toEqual({ status: 'unattributed', reason: 'no-agent-ancestor' });
  });

  it('does not use the agent name of an unnamed agent span', () => {
    const agent = withChanges(recordBySpan(records, 4), { agentName: null });
    const call = recordBySpan(records, 5);
    expect(new SpanTree([agent, call]).attribute(call)).toEqual({ status: 'unattributed', reason: 'agent-span-without-name' });
    expect(new SpanTree([agent]).attribute(agent)).toEqual({ status: 'unattributed', reason: 'agent-span-without-name' });
  });

  it('falls back to a runtime-emitted agent name on the span itself', () => {
    const call = withChanges(recordBySpan(records, 2), { parentSpanId: null, agentName: 'planning', agentType: 'custom' });
    expect(new SpanTree([call]).attribute(call)).toMatchObject({ status: 'attributed', agentName: 'planning', evidence: 'span-attribute' });
  });

  it('uses the call name when the nearest agent ancestor is unnamed', () => {
    const agent = withChanges(recordBySpan(records, 4), { agentName: null });
    const call = withChanges(recordBySpan(records, 5), { agentName: 'explicit-agent', agentType: 'custom' });
    expect(new SpanTree([agent, call]).attribute(call)).toMatchObject({
      status: 'attributed',
      agentName: 'explicit-agent',
      evidence: 'span-attribute',
      agentSpanId: call.spanId,
    });
  });

  it('detects cyclic parent chains', () => {
    const a = withChanges(recordBySpan(records, 2), { spanId: spanIdOf(50), parentSpanId: spanIdOf(51) });
    const b = withChanges(recordBySpan(records, 6), { spanId: spanIdOf(51), parentSpanId: spanIdOf(50) });
    expect(new SpanTree([a, b]).attribute(a)).toEqual({ status: 'unattributed', reason: 'cyclic-parent-chain' });
  });
});
