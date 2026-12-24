import {
  getProviderHealth,
  getInferenceHardware,
  getInferenceSettings,
  listInferenceModels,
  updateInferenceSettings,
} from '../../../api';

const OLLAMA = 'ollama';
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

/** Download sizes from ollama.com/library/qwen3.5. */
export const MODEL_SIZES: Record<string, string> = {
  'qwen3.5:0.8b': 'about 1.3 GB',
  'qwen3.5:4b': 'about 3.4 GB',
};

/** Which install steps to show first, and which model to suggest. */
export async function machineHints(): Promise<MachineHints> {
  try {
    const hardware = await getInferenceHardware();
    const memoryGb = hardware.totalMemoryBytes / 1024 ** 3;
    return {
      windows: hardware.platform === 'win32',
      model: memoryGb >= ROOMY_MEMORY_GB ? 'qwen3.5:4b' : 'qwen3.5:0.8b',
    };
  } catch {
    return { windows: false, model: 'qwen3.5:4b' };
  }
}

/** Any Qwen 3.5 size does the job; it's the family Kompas is tuned for. */
const isQwen35 = (id: string) => id.startsWith('qwen3.5:');

/**
 * Checks Ollama is running and has the model Kopi needs (the suggested
 * Qwen 3.5 size, or another Qwen 3.5), and picks it. With other models
 * only, says so; `useAnyway` then picks one of those instead.
 */
export async function connectBrain(
  suggested: string,
  useAnyway = false,
): Promise<BrainCheck> {
  let version: string | null = null;
  try {
    const health = await getProviderHealth(OLLAMA);
    version = health.runtimeVersion ?? null;
  } catch {
    version = null;
  }

  let models;
  try {
    models = await listInferenceModels(OLLAMA);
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
    local.find(isQwen35) ??
    (useAnyway ? local[0] : null);
  if (!pick) return { state: 'wrong-model', version, installed: local };

  const current = await getInferenceSettings();
  if (
    current.settings.modelId !== pick ||
    current.settings.providerId !== OLLAMA
  )
    await updateInferenceSettings({
      mode: 'local_only',
      providerId: OLLAMA,
      modelId: pick,
    });
  return { state: 'ready', version, installed: local };
}
