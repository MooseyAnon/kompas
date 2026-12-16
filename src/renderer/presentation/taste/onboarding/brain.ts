import {
  getInferenceHardware,
  getInferenceSettings,
  listInferenceModels,
  updateInferenceSettings,
} from '../../../api';

const OLLAMA = 'ollama';
/** Below this much memory the lighter model is the safer suggestion. */
const ROOMY_MEMORY_GB = 16;

export type BrainState = 'ready' | 'no-ollama' | 'no-model';

export type MachineHints = {
  windows: boolean;
  model: string;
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

/**
 * Checks Kopi has a local model to think with. If Ollama is running with a
 * model installed but none is chosen yet, the suggested one (or the first
 * local one) is chosen, so "Done" is all the person has to press.
 */
export async function connectBrain(suggested: string): Promise<BrainState> {
  const current = await getInferenceSettings();
  const resolved = current.resolvedModel;
  if (
    current.settings.modelId &&
    resolved?.installed &&
    resolved.locality === 'local'
  )
    return 'ready';

  let models;
  try {
    models = await listInferenceModels(OLLAMA);
  } catch {
    return 'no-ollama';
  }

  const local = models.filter(
    (model) => model.installed && model.locality === 'local',
  );
  if (!local.length) return 'no-model';

  const pick = local.find((model) => model.id === suggested) ?? local[0];
  await updateInferenceSettings({
    mode: 'local_only',
    providerId: OLLAMA,
    modelId: pick.id,
  });
  return 'ready';
}
