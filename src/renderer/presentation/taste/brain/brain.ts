import {
  getProviderHealth,
  getInferenceHardware,
  getInferenceSettings,
  listInferenceModels,
  updateInferenceSettings,
} from '../../../api';

/** The inference provider the brain runs on, for now. */
const OLLAMA_PROVIDER_ID = 'ollama';

/** Below this much memory the lighter model is the safer suggestion. */
const ROOMY_MEMORY_GB = 16;

export type BrainState = 'ready' | 'no-ollama' | 'no-model' | 'wrong-model';

/** What the check found: the state, Ollama's version, the models it has. */
export type BrainCheck = {
  state: BrainState;
  version: string | null;
  installed: string[];
};

export type MachineHints = {
  windows: boolean;
  model: string;
};

/**
 * The local models Kompas supports. Any of these counts as a brain; with
 * only other models, setup says so and offers to use one anyway.
 */
export const SUPPORTED_MODELS = [
  'qwen3.5:0.8b',
  'qwen3.5:4b',
  'qwen3.5:9b',
  'gemma4:e2b',
  'gemma4:e4b',
  'gemma4:12b',
] as const;

/**
 * What setup suggests with room to spare, and when it can't tell how much
 * memory there is.
 */
export const DEFAULT_MODEL = 'qwen3.5:4b';

/** What setup suggests on a machine with less memory. */
const LIGHT_MODEL = 'qwen3.5:0.8b';

/** Download sizes of the models setup suggests, from ollama.com. */
export const MODEL_SIZES: Record<string, string> = {
  [LIGHT_MODEL]: 'about 1.3 GB',
  [DEFAULT_MODEL]: 'about 3.4 GB',
};

/** Which install steps to show first, and which model to suggest. */
export async function machineHints(): Promise<MachineHints> {
  try {
    const hardware = await getInferenceHardware();
    const memoryGb = hardware.totalMemoryBytes / 1024 ** 3;
    return {
      windows: hardware.platform === 'win32',
      model: memoryGb >= ROOMY_MEMORY_GB ? DEFAULT_MODEL : LIGHT_MODEL,
    };
  } catch {
    return { windows: false, model: DEFAULT_MODEL };
  }
}

/** A supported model, also under a tag with its quantisation (`…-q4_K_M`). */
const isSupported = (id: string) =>
  SUPPORTED_MODELS.some((model) => id === model || id.startsWith(`${model}-`));

/**
 * Checks Ollama is running and has a model Kopi can use (the suggested
 * one, or another supported model), and picks it. With other models only,
 * says so (`wrong-model`); `useAnyway` then picks one of those instead.
 */
export async function connectBrain(
  suggested: string,
  useAnyway = false,
): Promise<BrainCheck> {
  let version: string | null = null;
  try {
    const health = await getProviderHealth(OLLAMA_PROVIDER_ID);
    version = health.runtimeVersion ?? null;
  } catch {
    version = null;
  }

  let models;
  try {
    models = await listInferenceModels(OLLAMA_PROVIDER_ID);
  } catch {
    return { state: 'no-ollama', version, installed: [] };
  }

  const local = models
    .filter((model) => model.installed && model.locality === 'local')
    .map((model) => model.id);
  if (!local.length)
    return {
      state: version ? 'no-model' : 'no-ollama',
      version,
      installed: [],
    };

  const pick =
    local.find((id) => id === suggested) ??
    local.find(isSupported) ??
    (useAnyway ? local[0] : null);
  if (!pick) return { state: 'wrong-model', version, installed: local };

  const current = await getInferenceSettings();
  if (
    current.settings.modelId !== pick ||
    current.settings.providerId !== OLLAMA_PROVIDER_ID
  )
    await updateInferenceSettings({
      mode: 'local_only',
      providerId: OLLAMA_PROVIDER_ID,
      modelId: pick,
    });
  return { state: 'ready', version, installed: local };
}
