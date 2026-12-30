import type { z } from 'zod';
import type { CvTailoringIssue } from '../../../../shared/contracts/cv-tailoring';
import {
  INFERENCE_LIMITS,
  type GenerationLimits,
  type JsonSchemaObject,
  type ModelDetails,
} from '../../../../shared/contracts/inference';
import type { GenerationEntry } from '../../inference/generation-scheduler';
import type { InferenceService } from '../../inference/inference.service';
import {
  rewriteOutput,
  rewriteSchema,
  selectionOutput,
  selectionSchema,
  toRewriteInput,
  validRewrite,
  validSelection,
  type Rewrite,
  type RewriteInput,
  type Selection,
  type SelectionInput,
} from './tailoring-evidence';
import { rewritePrompt, selectionPrompt } from './tailoring-prompts';

const TARGET_CONTEXT_TOKENS = 18_000;
const MIN_GENERATION_TOKENS = 2_048;
const MAX_DIRECT_OUTPUT_TOKENS = 2_048;
const FRAMING_TOKENS = 256;
const ESTIMATED_BYTES_PER_TOKEN = 2;
const ENABLE_THINKING = true;

export class TailoringPassError extends Error {
  constructor(readonly issue: CvTailoringIssue) {
    super(issue);
  }
}

type Inference = Pick<
  InferenceService,
  'getSettingsSnapshot' | 'getModelDetails' | 'generate'
>;
type PassActivity = 'queued' | 'started';
type PassPhase = 'selecting' | 'rewriting';

export interface TailoringModel {
  runEntry(
    input: SelectionInput,
    checkpoint: TailoringCheckpoint,
    run: EntryRun,
  ): Promise<string[]>;
}

export interface TailoringCheckpoint {
  nextPass: number;
  rewriteInput?: RewriteInput;
  bullets?: string[];
}

interface EntryRun {
  signal: AbortSignal;
  onActivity: (activity: PassActivity, phase: PassPhase) => void;
}

interface PassRun {
  signal: AbortSignal;
  onActivity: (activity: PassActivity) => void;
}

interface SelectedModel {
  providerId: string;
  modelId: string;
  details: ModelDetails;
  timeoutMs: number;
}

interface Pass<Input, Output> {
  version: string;
  instructions: string;
  schema: JsonSchemaObject;
  output: z.ZodType<Output>;
  valid: (input: Input, output: Output) => boolean;
}

interface EntryPassContext {
  inference: Inference;
  model: SelectedModel;
  input: SelectionInput;
  checkpoint: TailoringCheckpoint;
}

type PassOutcome = 'continue' | 'unchanged';

interface EntryPass {
  phase: PassPhase;
  execute: (context: EntryPassContext, run: PassRun) => Promise<PassOutcome>;
}

type PassPrompt = Pick<Pass<unknown, unknown>, 'version' | 'instructions'>;

type PassContract<Input, Output> = Pick<
  Pass<Input, Output>,
  'output' | 'valid'
> & {
  schema: (input: Input) => JsonSchemaObject;
};

interface PassFlow<Input, Output> {
  getInput: (context: EntryPassContext) => Input;
  applyOutput: (context: EntryPassContext, output: Output) => PassOutcome;
}

async function selectedModel(
  inference: Inference | undefined,
): Promise<SelectedModel> {
  if (!inference) throw new TailoringPassError('model');

  const { settings, resolvedModel } = await inference.getSettingsSnapshot();
  const { providerId, modelId, generationTimeoutMs } = settings;
  if (
    !providerId ||
    !modelId ||
    !resolvedModel?.installed ||
    resolvedModel.locality !== 'local' ||
    resolvedModel.id !== modelId ||
    resolvedModel.providerId !== providerId
  ) {
    throw new TailoringPassError('model');
  }

  const details = await inference.getModelDetails(providerId, modelId);
  if (!details) throw new TailoringPassError('limit');

  return {
    providerId,
    modelId,
    details,
    timeoutMs: generationTimeoutMs ?? INFERENCE_LIMITS.defaultTimeoutMs,
  };
}

function budget(
  model: SelectedModel,
  messages: GenerationEntry['messages'],
  schema: JsonSchemaObject,
  thinking: boolean,
): GenerationLimits {
  const { supportsContextOverride, configuredContextTokens, maxContextTokens } =
    model.details;
  const capacity = supportsContextOverride
    ? (maxContextTokens ?? configuredContextTokens)
    : configuredContextTokens;
  if (!capacity) throw new TailoringPassError('limit');

  const window = Math.min(
    capacity,
    maxContextTokens ?? capacity,
    TARGET_CONTEXT_TOKENS,
  );
  if (
    messages.some(
      ({ content }): boolean =>
        content.length > INFERENCE_LIMITS.maxMessageChars,
    )
  ) {
    throw new TailoringPassError('limit');
  }

  const inputBytes = new TextEncoder().encode(
    messages.map(({ content }): string => content).join('\n') +
      JSON.stringify(schema),
  ).length;
  const available =
    window - FRAMING_TOKENS - Math.ceil(inputBytes / ESTIMATED_BYTES_PER_TOKEN);
  if (available < MIN_GENERATION_TOKENS) throw new TailoringPassError('limit');

  return {
    contextTokens: supportsContextOverride ? window : undefined,
    maxOutputTokens: thinking ? available : MAX_DIRECT_OUTPUT_TOKENS,
    timeoutMs: model.timeoutMs,
  };
}

function entryFor<Input, Output>(
  model: SelectedModel,
  pass: Pass<Input, Output>,
  input: Input,
  run: PassRun,
): GenerationEntry {
  const messages: GenerationEntry['messages'] = [
    { role: 'system', content: pass.instructions },
    { role: 'user', content: JSON.stringify(input) },
  ];
  const thinking = ENABLE_THINKING && model.details.supportsThinking === true;

  return {
    callerModule: 'cvTailoring',
    telemetryOperation: `tailoring.${pass.version}`,
    providerId: model.providerId,
    modelId: model.modelId,
    execution: {
      priority: 'interactive',
      signal: run.signal,
      retry: { maxRetries: 0 },
      onEvent: ({ kind }): void => {
        if (kind === 'started' && !run.signal.aborted)
          run.onActivity('started');
      },
    },
    messages,
    responseFormat: { type: 'json_schema', schema: pass.schema },
    thinking: model.details.supportsThinking ? thinking : undefined,
    toolNames: [],
    limits: budget(model, messages, pass.schema, thinking),
  };
}

async function generatePass<Input, Output>(
  inference: Inference,
  model: SelectedModel,
  pass: Pass<Input, Output>,
  input: Input,
  run: PassRun,
): Promise<Output> {
  const entry = entryFor(model, pass, input, run);

  // The queue owns invalid JSON/wire retries. This retry is for completed
  // responses that fail the stricter domain schema or evidence checks.
  //
  // TODO: After prompt evals, compare this same-prompt retry with one that
  // tells the model which validation check its previous response failed.
  // Replace the current retry if that improves recovery at acceptable latency.
  for (let attempt = 0; attempt < 2; attempt++) {
    run.signal.throwIfAborted();
    run.onActivity('queued');
    const result = await inference.generate(entry);
    run.signal.throwIfAborted();

    if (result.status !== 'completed') {
      const code = result.error?.code;
      if (code === 'INVALID_RESPONSE' || code === 'INVALID_SCHEMA') {
        throw new TailoringPassError('invalid_output');
      }
      throw new TailoringPassError('inference');
    }
    if (result.toolCalls.length) throw new TailoringPassError('invalid_output');

    const parsed = pass.output.safeParse(result.output);
    if (parsed.success && pass.valid(input, parsed.data)) return parsed.data;
  }

  throw new TailoringPassError('invalid_output');
}

/**
 * Creates an executable tailoring pass for a single experience. The pass
 * reads its input from the entry context, runs inference, and applies the
 * validated output before the next pass runs.
 *
 * @param phase - Progress phase reported while the pass is running.
 * @param prompt - Version and instructions sent to the model.
 * @param contract - Builds the response schema from the pass input, parses
 * the model output, and validates it against that input.
 * @param flow - Chooses the input from the entry context and applies the
 * validated output to the checkpoint, or stops when no tailoring is needed.
 * @returns A pass ready to add to the ordered `passes` array.
 */
function tailoringPass<Input, Output>(
  phase: PassPhase,
  prompt: PassPrompt,
  { schema, output, valid }: PassContract<Input, Output>,
  flow: PassFlow<Input, Output>,
): EntryPass {
  return {
    phase,
    // Build the pass's input and response schema from the current entry context.
    // Run inference, then let the flow apply the validated result and decide
    // whether to continue to the next pass or keep the original bullets.
    async execute(context, run): Promise<PassOutcome> {
      const { inference, model } = context;
      const input = flow.getInput(context);
      const pass = { ...prompt, schema: schema(input), output, valid };
      const result = await generatePass(inference, model, pass, input, run);
      return flow.applyOutput(context, result);
    },
  };
}

const selectionContract: PassContract<SelectionInput, Selection> = {
  schema: selectionSchema,
  output: selectionOutput,
  valid: validSelection,
};

const selectionFlow: PassFlow<SelectionInput, Selection> = {
  getInput: ({ input }): SelectionInput => input,
  applyOutput({ input, checkpoint }, selection): PassOutcome {
    const rewriteInput = toRewriteInput(input, selection);
    const { selectedStories, experienceEvidence } = rewriteInput;
    if (!selectedStories.length && !experienceEvidence.length)
      return 'unchanged';

    checkpoint.rewriteInput = rewriteInput;
    return 'continue';
  },
};

const rewriteContract: PassContract<RewriteInput, Rewrite> = {
  schema: (): JsonSchemaObject => rewriteSchema,
  output: rewriteOutput,
  valid: validRewrite,
};

const rewriteFlow: PassFlow<RewriteInput, Rewrite> = {
  getInput({ checkpoint }): RewriteInput {
    const { rewriteInput } = checkpoint;
    if (!rewriteInput) throw new Error('Rewrite requires selected evidence.');
    return rewriteInput;
  },
  applyOutput({ checkpoint }, rewrite): PassOutcome {
    checkpoint.bullets = rewrite.bullets.map(({ text }): string => text);
    return 'continue';
  },
};

// Execution order per experience: later passes depend on earlier outputs.
const passes: readonly EntryPass[] = [
  tailoringPass('selecting', selectionPrompt, selectionContract, selectionFlow),
  tailoringPass('rewriting', rewritePrompt, rewriteContract, rewriteFlow),
];

async function runPasses(
  context: EntryPassContext,
  { signal, onActivity }: EntryRun,
): Promise<string[]> {
  const { checkpoint } = context;
  for (let index = checkpoint.nextPass; index < passes.length; index++) {
    const { phase, execute } = passes[index];
    signal.throwIfAborted();
    const outcome = await execute(context, {
      signal,
      onActivity: (activity): void => onActivity(activity, phase),
    });
    signal.throwIfAborted();
    if (outcome === 'unchanged') return [];

    // The service may reject the final bullets; retry that pass if it does.
    if (index < passes.length - 1) checkpoint.nextPass = index + 1;
  }

  if (!checkpoint.bullets)
    throw new Error('Tailoring finished without bullets.');
  return checkpoint.bullets;
}

export async function openTailoringModel(
  inference: Inference | undefined,
): Promise<TailoringModel> {
  if (!inference) throw new TailoringPassError('model');
  const model = await selectedModel(inference);

  return {
    runEntry: (input, checkpoint, run): Promise<string[]> =>
      runPasses({ inference, model, input, checkpoint }, run),
  };
}
