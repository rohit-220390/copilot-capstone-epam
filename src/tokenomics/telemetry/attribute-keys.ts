/**
 * Attribute keys used by Tokenomics.
 *
 * Sources: "Monitor agent usage with OpenTelemetry" (VS Code docs), constants in the bundled Copilot Chat
 * 0.78.0 extension (VS Code 1.150.0), and live Agent Host spans (`github.copilot` runtime scope), which
 * additionally emit `gen_ai.usage.cache_write.input_tokens` and `gen_ai.agent.description`.
 * Presence in any given session is NOT implied — ingestion reports what was actually observed.
 */
export const ATTR = {
  operationName: 'gen_ai.operation.name',
  providerName: 'gen_ai.provider.name',
  agentName: 'gen_ai.agent.name',
  conversationId: 'gen_ai.conversation.id',
  requestModel: 'gen_ai.request.model',
  responseModel: 'gen_ai.response.model',
  inputTokens: 'gen_ai.usage.input_tokens',
  outputTokens: 'gen_ai.usage.output_tokens',
  cacheReadInputTokens: 'gen_ai.usage.cache_read.input_tokens',
  cacheCreationInputTokens: 'gen_ai.usage.cache_creation.input_tokens',
  cacheWriteInputTokens: 'gen_ai.usage.cache_write.input_tokens',
  reasoningOutputTokens: 'gen_ai.usage.reasoning.output_tokens',
  toolName: 'gen_ai.tool.name',
  agentType: 'github.copilot.agent.type',
} as const;

/** Read only to derive a display name; the description text itself is never persisted. */
export const AGENT_DESCRIPTION_ATTR = 'gen_ai.agent.description';

export const RESOURCE_ATTR = {
  serviceName: 'service.name',
} as const;

/**
 * Only these span attributes are ever persisted. Everything else — prompt/response messages, tool
 * arguments/results, `enduser.pseudo.id`, git repository/branch/commit, GitHub org, MCP server and
 * skill names, process details, agent descriptions — is dropped and only counted.
 */
export const PERSISTED_SPAN_ATTRIBUTES: ReadonlySet<string> = new Set(Object.values(ATTR));

/** Attributes the baseline report checks for coverage. */
export const REPORTED_ATTRIBUTES: readonly string[] = [
  ATTR.inputTokens,
  ATTR.outputTokens,
  ATTR.cacheReadInputTokens,
  ATTR.cacheCreationInputTokens,
  ATTR.cacheWriteInputTokens,
  ATTR.reasoningOutputTokens,
  ATTR.requestModel,
  ATTR.responseModel,
  ATTR.providerName,
  ATTR.agentName,
  ATTR.agentType,
  ATTR.conversationId,
  ATTR.operationName,
];

/** Span names documented for the Copilot harness, used when `gen_ai.operation.name` is absent. */
export const OPERATION_SPAN_PREFIXES = ['invoke_agent', 'chat', 'execute_tool'] as const;
