/**
 * Worker-side orchestration for inference. `WorkerRuntime.handle` validates
 * messages from the main process and routes them to lifecycle, provider query
 * or generation handlers. All replies go through the injected `send` function.
 *
 * A generation can span several provider turns. The worker owns the conversation
 * and call budgets; the main-process broker authorises and executes tools.
 *
 * ```text
 * Main process                  WorkerRuntime                 Provider
 * generation.start -----------> runToolLoop ---- generate ---> |
 * generation.event <----------- generateStep <--- deltas ----- |
 *                               runToolLoop <---- outcome ---- |
 *   If the provider requests tools:
 * tool.execution.request <----- runToolCalls
 * tool.execution.result ------> append result, then repeat the provider turn
 *   Otherwise:
 * generation.event <----------- emitFinalOutcome
 * ```
 *
 * Streamed deltas are provisional. A provider's `completed` response can
 * still fail structured output validation before the terminal event.
 */
import { type GenerationEventMessageSchemaPayload } from './runtime-types';
import {
  mainToWorkerMessageSchema,
  type MainToWorkerMessage,
  type ProviderConfig,
  type WorkerToMainMessage,
} from '../../../shared/contracts/inference-worker';
import {
  INFERENCE_PROTOCOL_VERSION,
  TOOL_LIMITS,
  type InferenceError,
  type JsonValue,
  type ProviderCapabilities,
  type ToolCall,
  type ToolDefinition,
  type ToolPolicy,
  type ToolResult,
} from '../../../shared/contracts';
import { MockProvider } from './mock-provider';
import { OllamaProvider } from './ollama-provider';
import type {
  ProviderGenerateOutcome,
  ProviderMessage,
  ProviderStatusObservation,
  WorkerProvider,
} from './provider';
import { safeParseJson, validateAgainstJsonSchema } from './json-schema';

/** Return null to leave an unsupported provider configuration unregistered. */
export type ProviderFactory = (config: ProviderConfig) => WorkerProvider | null;

/** Transport and optional overrides for provider construction and diagnostics. */
export interface WorkerRuntimeOptions {
  send: (message: WorkerToMainMessage) => void;
  createProvider?: ProviderFactory;
  /** Timestamp source for rejection traces. Defaults to ISO 8601 UTC. */
  now?: () => string;
}

/** State shared by all provider turns and tool waits for one request ID. */
interface ActiveGeneration {
  /** Cancellation wakes a pending tool wait and signals the provider. */
  abort: AbortController;
  /** Last sequence number sent across generation events and broker requests. */
  seq: number;
  /** Remains visible to late callbacks after removal from the active map. */
  terminal: boolean;
  /** Resolvers for in-flight tool executions, keyed by toolCallId. */
  pendingTool: Map<string, (result: ToolResult) => void>;
}

type GenerationStartMessage = Extract<
  MainToWorkerMessage,
  { kind: 'generation.start' }
>;

type GenerationStartPayload = GenerationStartMessage['payload'];

type ToolExecutionResultMessage = Extract<
  MainToWorkerMessage,
  { kind: 'tool.execution.result' }
>;

type ResponseFormat = GenerationStartPayload['responseFormat'];

/** Keep the diagnostic reason separate from the error sent to main. */
type ValidatedOutput =
  | { ok: true; value: string | JsonValue }
  | { ok: false; error: InferenceError };

/** Running tool-call counts for one generation, checked against its policy. */
interface ToolBudget {
  totalCalls: number;
  perTool: Map<string, number>;
}

/** Tool names are truncated to this length in `tool` role messages. */
const MAX_TOOL_MESSAGE_NAME_LENGTH = 64;

const UNKNOWN_CAPABILITIES: ProviderCapabilities = {
  text: 'unknown',
  streaming: 'unknown',
  structuredOutput: 'unknown',
  tools: 'unknown',
};

const defaultFactory: ProviderFactory = (config) => {
  if (config.kind === 'mock') {
    return new MockProvider();
  }

  if (config.kind === 'ollama') {
    return new OllamaProvider({ endpoint: config.endpoint });
  }

  return null;
};

/**
 * Provider-neutral handler shared by the utility process and in-memory tests.
 * Provider adapters handle model I/O; the transport handles process messaging.
 *
 * Requests can overlap. Each active request ID owns one event sequence and
 * emits at most one terminal event (`completed`, `failed` or `cancelled`).
 * Cancellation is cooperative: the generation path settles the request after
 * observing the abort signal or receiving the provider's outcome.
 */
export class WorkerRuntime {
  private readonly send: (message: WorkerToMainMessage) => void;
  private readonly createProvider: ProviderFactory;
  private readonly now: () => string;
  private readonly providers = new Map<string, WorkerProvider>();
  private readonly active = new Map<string, ActiveGeneration>();
  private initialised = false;

  constructor(options: WorkerRuntimeOptions) {
    this.send = options.send;
    this.createProvider = options.createProvider ?? defaultFactory;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  /** Handle one raw inbound message. Invalid envelopes yield a safe failure. */
  handle(raw: unknown): void {
    const parsed = mainToWorkerMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.send({
        protocolVersion: INFERENCE_PROTOCOL_VERSION,
        kind: 'worker.failure',
        payload: {
          error: {
            code: 'INVALID_RESPONSE',
            message: 'Malformed or unsupported worker message.',
          },
        },
      });
      return;
    }

    this.dispatch(parsed.data);
  }

  /**
   * Return control to the transport immediately. A running generation may
   * need a later message to cancel it or resolve a pending broker request.
   */
  private dispatch(message: MainToWorkerMessage): void {
    switch (message.kind) {
      case 'worker.init':
        this.onInit(message.lifecycleId, message.payload.providers);
        break;
      case 'provider.status':
        void this.onProviderStatus(
          message.requestId,
          message.payload.providerId,
        );
        break;
      case 'provider.models':
        void this.onProviderModels(
          message.requestId,
          message.payload.providerId,
        );
        break;
      case 'provider.modelDetails':
        void this.onModelDetails(message.requestId, message.payload);
        break;
      case 'generation.start':
        void this.onGenerationStart(message);
        break;
      case 'generation.cancel':
        this.onCancel(message.requestId);
        break;
      case 'tool.execution.result':
        this.onToolExecutionResult(message);
        break;
      case 'worker.shutdown':
        this.onShutdown(message.lifecycleId);
        break;
    }
  }

  // --- lifecycle ------------------------------------------------------------

  /** Replace the provider registry. Readiness does not imply provider health. */
  private onInit(lifecycleId: string, configs: ProviderConfig[]): void {
    this.providers.clear();
    for (const config of configs) {
      const provider = this.createProvider(config);
      if (provider) {
        this.providers.set(config.providerId, provider);
      }
    }

    this.initialised = true;
    this.send({
      protocolVersion: INFERENCE_PROTOCOL_VERSION,
      kind: 'worker.ready',
      lifecycleId,
      payload: { protocolVersion: INFERENCE_PROTOCOL_VERSION },
    });
  }

  private onCancel(requestId: string): void {
    const state = this.active.get(requestId);
    if (state && !state.terminal) {
      state.abort.abort();
    }
  }

  /** Acknowledge shutdown after signalling all runs, without awaiting them. */
  private onShutdown(lifecycleId: string): void {
    for (const state of this.active.values()) {
      state.abort.abort();
    }

    this.send({
      protocolVersion: INFERENCE_PROTOCOL_VERSION,
      kind: 'worker.stopped',
      lifecycleId,
      payload: {},
    });
  }

  // --- provider queries -----------------------------------------------------

  /** A failed probe leaves capabilities unknown; it cannot rule them out. */
  private async onProviderStatus(
    requestId: string,
    providerId: string,
  ): Promise<void> {
    const provider = this.providers.get(providerId);
    if (!provider) {
      this.send({
        protocolVersion: INFERENCE_PROTOCOL_VERSION,
        kind: 'provider.status.result',
        requestId,
        payload: {
          providerId,
          state: 'unknown',
          capabilities: UNKNOWN_CAPABILITIES,
          messageCode: 'NOT_REGISTERED',
        },
      });
      return;
    }

    let observation: ProviderStatusObservation;
    try {
      observation = await provider.status();
    } catch {
      observation = {
        state: 'unknown',
        capabilities: UNKNOWN_CAPABILITIES,
        runtimeVersion: null,
      };
    }

    this.send({
      protocolVersion: INFERENCE_PROTOCOL_VERSION,
      kind: 'provider.status.result',
      requestId,
      payload: {
        providerId,
        state: observation.state,
        capabilities: observation.capabilities,
        runtimeVersion: observation.runtimeVersion ?? null,
        messageCode: observation.messageCode,
      },
    });
  }

  /** Missing listing support yields an empty list; a failed query adds an error. */
  private async onProviderModels(
    requestId: string,
    providerId: string,
  ): Promise<void> {
    const provider = this.providers.get(providerId);
    if (!provider || !provider.listModels) {
      this.send({
        protocolVersion: INFERENCE_PROTOCOL_VERSION,
        kind: 'provider.models.result',
        requestId,
        payload: { providerId, models: [] },
      });
      return;
    }

    try {
      const models = await provider.listModels();
      this.send({
        protocolVersion: INFERENCE_PROTOCOL_VERSION,
        kind: 'provider.models.result',
        requestId,
        payload: { providerId, models },
      });
    } catch {
      this.send({
        protocolVersion: INFERENCE_PROTOCOL_VERSION,
        kind: 'provider.models.result',
        requestId,
        payload: {
          providerId,
          models: [],
          error: {
            code: 'PROVIDER_UNAVAILABLE',
            message: 'The provider could not list models.',
          },
        },
      });
    }
  }

  private async onModelDetails(
    requestId: string,
    payload: { providerId: string; modelId: string },
  ): Promise<void> {
    const provider = this.providers.get(payload.providerId);
    let details = null;
    try {
      details = (await provider?.getModelDetails?.(payload.modelId)) ?? null;
    } catch {
      // Metadata failure must not invent a capacity.
    }

    this.send({
      protocolVersion: INFERENCE_PROTOCOL_VERSION,
      kind: 'provider.modelDetails.result',
      requestId,
      payload: { ...payload, details },
    });
  }

  // --- generation -----------------------------------------------------------

  /** Register before preflight so even early failures share terminal cleanup. */
  private async onGenerationStart(
    message: GenerationStartMessage,
  ): Promise<void> {
    const { requestId, payload } = message;
    if (this.active.has(requestId)) {
      return; // duplicate start ignored
    }

    const state: ActiveGeneration = {
      abort: new AbortController(),
      seq: 0,
      terminal: false,
      pendingTool: new Map(),
    };
    this.active.set(requestId, state);

    if (!this.initialised) {
      this.emitFailure(
        requestId,
        state,
        'WORKER_UNAVAILABLE',
        'The worker is not initialised.',
      );
      return;
    }

    const provider = this.providers.get(payload.providerId);
    if (!provider) {
      this.emitFailure(
        requestId,
        state,
        'PROVIDER_UNAVAILABLE',
        'The requested provider is not available.',
      );
      return;
    }

    this.emit(requestId, state, {
      eventKind: 'started',
      providerId: provider.id,
    });

    try {
      await this.runToolLoop(requestId, state, provider, payload);
    } catch {
      if (!state.terminal) {
        this.emitFailure(
          requestId,
          state,
          'INTERNAL',
          'The provider raised an unexpected error.',
        );
      }
    }
  }

  /**
   * Each step spends one provider turn, including the final answer. A turn
   * may propose several calls, so the call budgets span all steps and are
   * tracked independently of the step limit.
   */
  private async runToolLoop(
    requestId: string,
    state: ActiveGeneration,
    provider: WorkerProvider,
    payload: GenerationStartPayload,
  ): Promise<void> {
    const tools = payload.tools ?? [];
    const policy = resolveToolPolicy(payload.toolPolicy);
    const messages: ProviderMessage[] = [...payload.messages];
    const budget: ToolBudget = { totalCalls: 0, perTool: new Map() };

    for (let step = 1; ; step += 1) {
      if (state.terminal) {
        return;
      }

      if (state.abort.signal.aborted) {
        this.emitTerminal(requestId, state, { eventKind: 'cancelled' });
        return;
      }

      if (step > policy.maxSteps) {
        this.emitFailure(
          requestId,
          state,
          'LIMIT_EXCEEDED',
          'The tool-call loop exceeded its step budget.',
        );
        return;
      }

      const outcome = await this.generateStep(
        requestId,
        state,
        provider,
        payload,
        messages,
        tools,
      );

      if (state.terminal) {
        return;
      }

      const wantsTools =
        outcome.status === 'tool_calls' && outcome.toolCalls.length > 0;
      if (!wantsTools) {
        this.emitFinalOutcome(requestId, state, outcome, payload);
        return;
      }

      // Record the proposals before their replies so the next turn can
      // match each tool message to the assistant's original toolCallId.
      messages.push({
        role: 'assistant',
        content: outcome.assistantContent ?? '',
        toolCalls: outcome.toolCalls,
      });

      const shouldContinue = await this.runToolCalls(
        requestId,
        state,
        outcome.toolCalls,
        { messages, tools, policy, budget },
      );
      if (!shouldContinue) {
        return;
      }
    }
  }

  /** One provider call, streaming deltas until the run becomes terminal. */
  private generateStep(
    requestId: string,
    state: ActiveGeneration,
    provider: WorkerProvider,
    payload: GenerationStartPayload,
    messages: ProviderMessage[],
    tools: ToolDefinition[],
  ): Promise<ProviderGenerateOutcome> {
    return provider.generate(
      {
        modelId: payload.modelId,
        messages,
        responseFormat: payload.responseFormat,
        thinking: payload.thinking,
        toolNames: payload.toolNames,
        tools: tools.length > 0 ? tools : undefined,
        limits: payload.limits,
      },
      {
        signal: state.abort.signal,
        onDelta: (text) => {
          if (!state.terminal) {
            this.emit(requestId, state, { eventKind: 'delta', text });
          }
        },
        onThinkingDelta: (text) => {
          if (!state.terminal) {
            this.emit(requestId, state, { eventKind: 'thinking_delta', text });
          }
        },
      },
    );
  }

  /** Emit the terminal event for an outcome that requests no further tools. */
  private emitFinalOutcome(
    requestId: string,
    state: ActiveGeneration,
    outcome: ProviderGenerateOutcome,
    payload: GenerationStartPayload,
  ): void {
    switch (outcome.status) {
      case 'cancelled':
        this.emitTerminal(requestId, state, { eventKind: 'cancelled' });
        return;

      case 'failed':
        this.emitTerminal(requestId, state, {
          eventKind: 'failed',
          error: outcome.error,
        });
        return;

      case 'completed': {
        const validated = validateOutput(
          outcome.output,
          payload.responseFormat,
        );
        this.emitTerminal(
          requestId,
          state,
          validated.ok
            ? {
                eventKind: 'completed',
                output: validated.value,
                usage: outcome.usage,
              }
            : { eventKind: 'failed', error: validated.error },
        );
        return;
      }

      case 'tool_calls':
        // A tool-call turn with no calls is the model's final answer.
        this.emitTerminal(requestId, state, {
          eventKind: 'completed',
          output: outcome.assistantContent ?? '',
          usage: outcome.usage,
        });
        return;
    }
  }

  /**
   * Execute one batch of proposed tool calls in order, appending each result
   * to the conversation. Returns `false` once the run has become terminal.
   */
  private async runToolCalls(
    requestId: string,
    state: ActiveGeneration,
    calls: ToolCall[],
    context: {
      messages: ProviderMessage[];
      tools: ToolDefinition[];
      policy: ToolPolicy;
      budget: ToolBudget;
    },
  ): Promise<boolean> {
    const { messages, tools, policy, budget } = context;

    for (const call of calls) {
      if (state.terminal) {
        return false;
      }

      // Count proposals, including calls rejected locally. Once the total
      // budget is exceeded the whole generation fails.
      budget.totalCalls += 1;
      if (budget.totalCalls > policy.maxToolCalls) {
        this.emitFailure(
          requestId,
          state,
          'LIMIT_EXCEEDED',
          'The run exceeded its total tool-call budget.',
        );
        return false;
      }

      const callsOfThisTool = (budget.perTool.get(call.toolName) ?? 0) + 1;
      budget.perTool.set(call.toolName, callsOfThisTool);

      this.emit(requestId, state, {
        eventKind: 'tool_request',
        toolCalls: [call],
      });

      // A per-tool limit is recoverable: the model can use another tool
      // or answer directly after seeing the synthetic error result.
      const result =
        callsOfThisTool > policy.maxCallsPerTool
          ? perToolBudgetExhaustedResult(call)
          : await this.requestToolExecution(requestId, state, call, tools);

      if (state.terminal) {
        return false;
      }

      this.emit(requestId, state, {
        eventKind: 'tool_result',
        toolCallId: call.toolCallId,
        ok: result.ok,
      });
      messages.push({
        role: 'tool',
        content: serialiseToolResult(result),
        name: call.toolName.slice(0, MAX_TOOL_MESSAGE_NAME_LENGTH),
        toolCallId: call.toolCallId,
      });

      if (state.abort.signal.aborted) {
        this.emitTerminal(requestId, state, { eventKind: 'cancelled' });
        return false;
      }
    }

    return true;
  }

  // --- tool execution -------------------------------------------------------

  /** Emit one `tool.execution.request` and await the broker's validated result. */
  private requestToolExecution(
    requestId: string,
    state: ActiveGeneration,
    call: ToolCall,
    tools: ToolDefinition[],
  ): Promise<ToolResult> {
    const version = tools.find((t) => t.name === call.toolName)?.version ?? 1;
    const { toolCallId } = call;
    const { signal } = state.abort;

    return new Promise<ToolResult>((resolve) => {
      const cancelledResult: ToolResult = {
        toolCallId,
        toolName: call.toolName,
        ok: false,
        error: { code: 'CANCELLED', message: 'The run was cancelled.' },
        durationMs: 0,
      };

      if (signal.aborted) {
        resolve(cancelledResult);
        return;
      }

      // Register before sending because an in-memory broker can reply
      // synchronously. Whichever arrives first (abort or reply) removes
      // the pending entry, so the other cannot settle the wait again.
      const onAbort = () => {
        if (state.pendingTool.delete(toolCallId)) {
          resolve(cancelledResult);
        }
      };
      state.pendingTool.set(toolCallId, (result) => {
        signal.removeEventListener('abort', onAbort);
        resolve(result);
      });
      signal.addEventListener('abort', onAbort, { once: true });

      // Broker requests share the generation's ordering even though they
      // travel in a different envelope from generation events.
      state.seq += 1;
      this.send({
        protocolVersion: INFERENCE_PROTOCOL_VERSION,
        kind: 'tool.execution.request',
        requestId,
        seq: state.seq,
        payload: {
          invocation: {
            toolCallId,
            toolName: call.toolName,
            version,
            arguments: call.arguments,
          },
        },
      });
    });
  }

  private onToolExecutionResult(message: ToolExecutionResultMessage): void {
    const state = this.active.get(message.requestId);
    if (!state) {
      return;
    }

    const { result } = message.payload;
    const resolver = state.pendingTool.get(result.toolCallId);
    if (resolver) {
      state.pendingTool.delete(result.toolCallId);
      resolver(result);
    }
  }

  // --- event emission -------------------------------------------------------

  private emit(
    requestId: string,
    state: ActiveGeneration,
    payload: GenerationEventMessageSchemaPayload,
  ): void {
    state.seq += 1;
    this.send({
      protocolVersion: INFERENCE_PROTOCOL_VERSION,
      kind: 'generation.event',
      requestId,
      seq: state.seq,
      payload,
    });
  }

  /** Emit the run's single terminal event and stop tracking it. */
  private emitTerminal(
    requestId: string,
    state: ActiveGeneration,
    payload: GenerationEventMessageSchemaPayload,
  ): void {
    if (state.terminal) {
      return;
    }

    // Mark terminal before calling the transport: synchronous callbacks
    // must already see the run as closed while the event is being sent.
    state.terminal = true;
    this.emit(requestId, state, payload);
    this.active.delete(requestId);
  }

  private emitFailure(
    requestId: string,
    state: ActiveGeneration,
    code: InferenceError['code'],
    message: string,
  ): void {
    this.emitTerminal(requestId, state, {
      eventKind: 'failed',
      error: { code, message },
    });
  }
}

/**
 * Providers may return JSON as text or as a decoded value. Distinguish
 * unparseable text (`INVALID_RESPONSE`) from a valid JSON value that fails
 * the requested schema (`INVALID_SCHEMA`). Text mode passes through unchanged.
 */
function validateOutput(
  output: string | JsonValue,
  responseFormat: ResponseFormat,
): ValidatedOutput {
  if (!responseFormat || responseFormat.type === 'text') {
    return { ok: true, value: output };
  }

  const parsed: JsonValue | undefined =
    typeof output === 'string' ? safeParseJson(output) : output;
  if (parsed === undefined) {
    return {
      ok: false,
      error: {
        code: 'INVALID_RESPONSE',
        message: 'Structured output was not valid JSON.',
      },
    };
  }

  const result = validateAgainstJsonSchema(parsed, responseFormat.schema);
  if (!result.ok) {
    return {
      ok: false,
      error: {
        code: 'INVALID_SCHEMA',
        message: 'Structured output did not satisfy the requested schema.',
      },
    };
  }

  return { ok: true, value: result.value };
}

/** Clamp a requested tool policy to safe defaults and hard ceilings. */
function resolveToolPolicy(policy: ToolPolicy | undefined): ToolPolicy {
  return {
    maxSteps: Math.min(
      policy?.maxSteps ?? TOOL_LIMITS.defaultMaxSteps,
      TOOL_LIMITS.hardMaxSteps,
    ),
    maxToolCalls: Math.min(
      policy?.maxToolCalls ?? TOOL_LIMITS.defaultMaxToolCalls,
      TOOL_LIMITS.hardMaxToolCalls,
    ),
    // Note: capped at the default, not a hard ceiling (preserved behaviour).
    maxCallsPerTool: Math.min(
      policy?.maxCallsPerTool ?? TOOL_LIMITS.defaultMaxCallsPerTool,
      TOOL_LIMITS.defaultMaxCallsPerTool,
    ),
  };
}

function perToolBudgetExhaustedResult(call: ToolCall): ToolResult {
  return {
    toolCallId: call.toolCallId,
    toolName: call.toolName,
    ok: false,
    error: {
      code: 'LIMIT_EXCEEDED',
      message: 'The per-tool call budget was exhausted.',
    },
    durationMs: 0,
  };
}

/** Render a validated broker result as the tool message content for the model. */
function serialiseToolResult(result: ToolResult): string {
  const payload: JsonValue = result.ok
    ? { ok: true, data: result.data ?? null }
    : { ok: false, error: result.error?.code ?? 'TOOL_FAILED' };
  const text = JSON.stringify(payload);

  return text.length > TOOL_LIMITS.defaultMaxResultBytes
    ? text.slice(0, TOOL_LIMITS.defaultMaxResultBytes)
    : text;
}
