import type { AgentAttribution, AttributionEvidence, SpanRecord } from './model.js';

/**
 * Resolves which agent owns a span using only trace evidence:
 *  1. the span is itself a named `invoke_agent` span, else
 *  2. the nearest `invoke_agent` ancestor reached by walking `parentSpanId` within the same trace, else
 *  3. a `gen_ai.agent.name` attribute emitted on the span itself by the runtime.
 * Agent names are never inferred from prompts, file paths, hash ordering, or the expected SDLC workflow.
 */
export class SpanTree {
  private readonly byKey = new Map<string, SpanRecord>();

  constructor(records: readonly SpanRecord[]) {
    for (const record of records) {
      this.byKey.set(record.recordId, record);
    }
  }

  parentOf(record: SpanRecord): SpanRecord | undefined {
    const parent = record.parentSpanId ? this.byKey.get(`${record.traceId}:${record.parentSpanId}`) : undefined;
    return parent?.executionId === record.executionId ? parent : undefined;
  }

  attribute(record: SpanRecord): AgentAttribution {
    if (record.operation === 'invoke_agent') {
      return record.agentName ? attributed(record, record.agentName, 'self-invoke-agent') : { status: 'unattributed', reason: 'agent-span-without-name' };
    }

    const visited = new Set<string>([record.recordId]);
    let current = record;
    let brokenChain = false;

    while (current.parentSpanId) {
      const parent = this.parentOf(current);
      if (!parent) {
        brokenChain = true;
        break;
      }
      if (visited.has(parent.recordId)) return { status: 'unattributed', reason: 'cyclic-parent-chain' };
      visited.add(parent.recordId);

      if (parent.operation === 'invoke_agent') {
        if (parent.agentName) return attributed(parent, parent.agentName, 'ancestor-invoke-agent');
        return record.agentName
          ? attributed(record, record.agentName, 'span-attribute')
          : { status: 'unattributed', reason: 'agent-span-without-name' };
      }
      current = parent;
    }

    if (record.agentName) return attributed(record, record.agentName, 'span-attribute');
    return { status: 'unattributed', reason: brokenChain ? 'broken-parent-chain' : 'no-agent-ancestor' };
  }
}

function attributed(agentSpan: SpanRecord, agentName: string, evidence: AttributionEvidence): AgentAttribution {
  return {
    status: 'attributed',
    agentName,
    agentType: agentSpan.agentType,
    displayName: agentSpan.agentDisplayName,
    displayNameSource: agentSpan.agentDisplayNameSource,
    agentSpanId: agentSpan.spanId,
    evidence,
  };
}
