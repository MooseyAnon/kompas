import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { RequestInput } from '../shared/contracts';

const REQUEST_CHANNEL = 'career:request';
const DROP_CHANNEL = 'career:drop';

/**
 * The single, narrow API exposed to the sandboxed renderer. No raw ipcRenderer,
 * Node, filesystem, process or SQL access is exposed. The requestId (a UUID
 * correlation id) is generated here so the renderer cannot spoof it.
 */
const careerBridge = {
  request: (input: RequestInput) => {
    const envelope = {
      requestId: globalThis.crypto.randomUUID(),
      module: String(input?.module ?? ''),
      version: Number(input?.version),
      action: String(input?.action ?? ''),
      payload: input?.payload ?? {},
    };
    return ipcRenderer.invoke(REQUEST_CHANNEL, envelope);
  },
  /**
   * A dropped file's path is read here, in the preload, and goes straight to
   * the main process, which keeps it and returns a single-use token. Files
   * the page makes itself have no path, so only real drops get through.
   */
  dropFile: async (file: File): Promise<string | null> => {
    const path = file instanceof File ? webUtils.getPathForFile(file) : '';
    if (!path) return null;
    const token = await ipcRenderer.invoke(DROP_CHANNEL, path);
    return typeof token === 'string' ? token : null;
  },
};

contextBridge.exposeInMainWorld('career', careerBridge);
