import {
  app,
  autoUpdater,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  MenuItem,
  session,
  shell,
} from 'electron';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import started from 'electron-squirrel-startup';
import {
  createAppDispatcher,
  type AppServices,
  type DocumentsPlatform,
} from './core/registry';
import { openStorage, type Storage } from './core/storage';
import {
  finishPendingReset,
  requestStorageReset,
  validateResetTargets,
} from './core/storage-maintenance';
import { AppError } from './ipc/errors';
import { resolveDataDir, resolveStorageLayout } from './core/paths';
import { preserveStorageIdentity } from './core/app-identity';
import { AppUpdates } from './core/app-updates';
import { ProviderManager } from './modules/inference/provider-manager';
import { WorkerSupervisor } from './modules/inference/worker-supervisor';
import { UtilityProcessTransport } from './modules/inference/utility-transport';
import { InferenceService } from './modules/inference/inference.service';
import { InferenceSettingsRepository } from './modules/inference/settings.repository';
import { MOCK_PROVIDER_ID } from './modules/inference/mock-provider';
import { ToolRegistry } from './core/tools/tool-registry';
import { ToolBroker } from './core/tools/tool-broker';
import { registerExampleTools } from './core/tools/example-tools';
import {
  OLLAMA_DEFAULT_ENDPOINT,
  OLLAMA_PROVIDER_ID,
} from './modules/inference/ollama-provider';
import { JsonlLogger } from './modules/telemetry/jsonl-log';
import { TelemetryRepository } from './modules/telemetry/telemetry.repository';
import { TelemetryService } from './modules/telemetry/telemetry.service';
import { createDefaultWebService } from './modules/web/composition';
import { createDiscoveryDependencies } from './discovery-dependencies';
import { windowChromeFor } from './window-chrome';
import { DroppedFiles } from './core/dropped-files';
import {
  buildFailure,
  coerceCorrelationId,
  type Dispatcher,
} from './ipc/dispatcher';
import {
  isAuthorisedSender,
  senderInfoFromEvent,
} from './ipc/sender-validation';
import {
  allowedUrlPrefixes as computeAllowedUrlPrefixes,
  contentSecurityPolicy,
  navigationDecision,
  resolveWindowOpen,
} from './security/web-policy';

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit();
}

const REQUEST_CHANNEL = 'career:request';
const DROP_CHANNEL = 'career:drop';

/** Files dropped on the window, by single-use token (see DroppedFiles). */
const droppedFiles = new DroppedFiles();
const takeDroppedFile = (token: string) => droppedFiles.take(token);
const RESET_DRAIN_TIMEOUT_MS = 15_000;
const RESET_DRAIN_POLL_INTERVAL_MS = 100;
const RESET_RESTART_DELAY_MS = 150;
const WORKER_STATUS_TIMEOUT_MS = 6_000;

const DEV_SERVER_URL = MAIN_WINDOW_VITE_DEV_SERVER_URL ?? undefined;
const IS_DEV = Boolean(DEV_SERVER_URL);
declare const KOMPAS_UPDATE_REPOSITORY: string | null;

// Electron previously derived this from productName (already "Kompas"). Pin
// it independently of future display branding; retain explicit smoke profiles.
preserveStorageIdentity(app);

// SQLite already uses a separate development identity. Keep Chromium's default
// session in that same identity too, so clearing dev session data cannot touch
// an installed app's Electron session under its ordinary userData directory.
if (!app.isPackaged) {
  const devDataDir = resolveDataDir(app.getPath('userData'), false);
  fs.mkdirSync(devDataDir, { recursive: true });
  validateResetTargets(devDataDir);
  app.setPath('sessionData', devDataDir);
}

let mainWindow: BrowserWindow | null = null;
let activeStorage: Storage | null = null;
let storageReady = false;
let dispatcher: Dispatcher | null = null;
let activeRequests = 0;

let inferenceService: InferenceService | null = null;
let webService: ReturnType<typeof createDefaultWebService> | null = null;
let webShutdownStarted = false;
let quitShutdown: Promise<void> | null = null;
let quitRequested = false;
let updateRestartPending = false;
let appUpdates: AppUpdates | null = null;

let resetPending = false;
let resetBootFailed = false;
const busyChecks: Array<() => boolean> = [];

function createFallbackLogger(dataDir: string): JsonlLogger | undefined {
  try {
    const layout = resolveStorageLayout(dataDir);
    fs.mkdirSync(layout.logsDir, { recursive: true });

    return new JsonlLogger(layout.appLogFile);
  } catch {
    // No writable log location; telemetry degrades to a no-op.
    return undefined;
  }
}

/**
 * Initialise durable local storage and telemetry on boot. Storage readiness is
 * reported honestly: if initialisation fails, the app still runs with
 * `storageReady = false` and the failure is recorded to the JSONL log.
 */
function bootStorageAndTelemetry(): TelemetryService {
  const dataDir = resolveDataDir(app.getPath('userData'), app.isPackaged);
  const startedMs = Date.now();

  try {
    if (resetBootFailed) {
      throw new Error('Pending reset could not be completed');
    }

    const storage = openStorage(dataDir);
    activeStorage = storage;
    storageReady = true;

    const telemetry = new TelemetryService({
      repository: new TelemetryRepository(storage.db),
      logger: new JsonlLogger(storage.layout.appLogFile),
    });
    telemetry.recordBoot('success', {
      durationMs: Date.now() - startedMs,
      detail: {
        schemaVersion: storage.migration.currentVersion,
        migrationsApplied: storage.migration.appliedVersions.length,
      },
    });

    return telemetry;
  } catch {
    storageReady = false;

    if (resetBootFailed) {
      return new TelemetryService({});
    }

    const logger = createFallbackLogger(dataDir);
    const telemetry = new TelemetryService({ logger });
    telemetry.recordBoot('failure', {
      durationMs: Date.now() - startedMs,
      errorCode: 'IO_ERROR',
    });

    return telemetry;
  }
}

/** URL prefixes that identify our own application origin. */
function allowedUrlPrefixes(): string[] {
  return computeAllowedUrlPrefixes(DEV_SERVER_URL);
}

/** Content Security Policy. Production is strict; dev relaxes for Vite HMR only. */
function appContentSecurityPolicy(): string {
  return contentSecurityPolicy(IS_DEV);
}

function installContentSecurityPolicy(): void {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [appContentSecurityPolicy()],
      },
    });
  });
}

/**
 * Permission policy for privileged web capabilities. Only microphone capture is
 * ever granted, only to our own trusted window, and only when the renderer
 * explicitly requests it (on the user's Record action). Camera, geolocation,
 * notifications and every other capability are denied. This is the OS-facing
 * gate that complements the per-call IPC sender validation.
 */
function isMicrophoneRequest(
  contents: Electron.WebContents,
  permission: string,
  mediaTypes: string[] | undefined,
): boolean {
  if (contents.id !== mainWindow?.webContents.id) {
    return false;
  }

  if (permission !== 'media' && permission !== 'audioCapture') {
    return false;
  }

  // For a generic `media` request the caller must ask for audio only.
  if (mediaTypes && mediaTypes.includes('video')) {
    return false;
  }

  return true;
}

function installMediaPermissionHandlers(): void {
  session.defaultSession.setPermissionRequestHandler(
    (contents, permission, callback, details) => {
      const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes;
      callback(isMicrophoneRequest(contents, permission, mediaTypes));
    },
  );
  session.defaultSession.setPermissionCheckHandler(
    (contents, permission, _origin, details) => {
      if (!contents) {
        return false;
      }

      const mediaType = details.mediaType;
      const mediaTypes = mediaType === 'video' ? ['video'] : undefined;

      return isMicrophoneRequest(contents, permission, mediaTypes);
    },
  );
}

/** Deny navigation away from the app origin and block all new windows/webviews. */
function hardenWebContents(contents: Electron.WebContents): void {
  const prefixes = allowedUrlPrefixes();

  contents.on('will-navigate', (event, targetUrl) => {
    if (navigationDecision(targetUrl, prefixes) === 'block') {
      event.preventDefault();
    }
  });

  // Deny in-app windows/webviews. A safe public http(s) link (explicit user
  // click on a search result) is opened in the OS default browser instead.
  contents.setWindowOpenHandler((details) => {
    const decision = resolveWindowOpen(details.url);

    if (decision.externalUrl) {
      void shell.openExternal(decision.externalUrl);
    }

    return { action: 'deny' };
  });

  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    ...windowChromeFor(process.platform),
    width: 1280,
    height: 828,
    // Below this the scaled Taste screens get too small to read.
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Kompas',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  hardenWebContents(mainWindow.webContents);

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  if (DEV_SERVER_URL) {
    // Dev only: `npm run start:onboarding` opens straight onto Taste
    // onboarding (the renderer reads the flag once at start-up).
    mainWindow.loadURL(
      process.env.KOMPAS_START === 'onboarding'
        ? `${DEV_SERVER_URL}?start=onboarding`
        : DEV_SERVER_URL,
    );
  } else {
    // Release builds use the Taste look only; packaged smoke runs check
    // the classic screens, so they open on those.
    mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
      process.env.CAREER_SMOKE === '1' ? { query: { theme: 'classic' } } : {},
    );
  }
}

function registerIpc(): void {
  // The preload sends a dropped file's path; keep it here, hand back a token.
  ipcMain.handle(DROP_CHANNEL, (event, raw) => {
    const expectedId = mainWindow?.webContents.id;
    const authorised =
      expectedId !== undefined &&
      isAuthorisedSender(
        senderInfoFromEvent(
          event,
          mainWindow?.webContents.mainFrame.frameTreeNodeId,
        ),
        {
          expectedWebContentsId: expectedId,
          allowedUrlPrefixes: allowedUrlPrefixes(),
        },
      );
    return authorised ? droppedFiles.offer(raw) : null;
  });

  ipcMain.handle(REQUEST_CHANNEL, async (event, raw) => {
    const expectedId = mainWindow?.webContents.id;
    const expectedMainFrameId =
      mainWindow?.webContents.mainFrame.frameTreeNodeId;

    const authorised =
      expectedId !== undefined &&
      isAuthorisedSender(senderInfoFromEvent(event, expectedMainFrameId), {
        expectedWebContentsId: expectedId,
        allowedUrlPrefixes: allowedUrlPrefixes(),
      });

    if (!authorised) {
      return buildFailure(coerceCorrelationId(raw), 'PERMISSION_DENIED');
    }

    if (!dispatcher) {
      return buildFailure(coerceCorrelationId(raw), 'INTERNAL');
    }

    if (resetPending || updateRestartPending) {
      return buildFailure(
        coerceCorrelationId(raw),
        'CONFLICT',
        'The application is restarting. Please wait.',
      );
    }

    activeRequests += 1;

    try {
      return await dispatcher.dispatch(raw);
    } finally {
      activeRequests -= 1;
    }
  });
}

async function startReset(): Promise<void> {
  if (resetPending || busyChecks.some((check) => check())) {
    throw new AppError(
      'CONFLICT',
      'Another operation or recording is active. Finish it before resetting.',
    );
  }

  const dataDir = resolveDataDir(app.getPath('userData'), app.isPackaged);

  try {
    validateResetTargets(dataDir);
  } catch {
    throw new AppError(
      'CONFLICT',
      'Storage ownership or permissions could not be verified. Reset was refused.',
    );
  }

  resetPending = true;
  appUpdates?.dispose();

  try {
    // The reset request itself must remain active. Keep the wait inline so an
    // already-drained reset reaches shutdown without an extra async boundary.
    const deadline = Date.now() + RESET_DRAIN_TIMEOUT_MS;

    while (activeRequests !== 1 && Date.now() < deadline) {
      await new Promise((resolve) =>
        setTimeout(resolve, RESET_DRAIN_POLL_INTERVAL_MS),
      );
    }

    if (activeRequests !== 1 || busyChecks.some((check) => check())) {
      throw new AppError(
        'CONFLICT',
        'Another operation is still active. Finish it and try again.',
      );
    }

    await webService?.shutdown();
    webShutdownStarted = true;
    await inferenceService?.stop();
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
    requestStorageReset(dataDir);
    activeStorage?.close();
    activeStorage = null;
    storageReady = false;
  } catch (error) {
    resetPending = false;

    if (error instanceof AppError) {
      throw error;
    }

    throw new AppError(
      'IO_ERROR',
      'Reset could not safely stop storage. Restart the app and try again.',
    );
  }

  setTimeout(() => {
    app.relaunch();
    app.quit();
  }, RESET_RESTART_DELAY_MS);
}

app.on('web-contents-created', (_event, contents) => {
  hardenWebContents(contents);
});

/**
 * Locate the bundled, trusted offline speech-to-text resources (the pinned
 * `whisper-cli` executable, the `ggml-base.bin` model and their manifest). In
 * the packaged app these live outside the ASAR under `Contents/Resources/
 * whisper`; in development they are the repo's `resources/whisper`. The path is
 * always app-controlled and never depends on the current working directory.
 */
function resolveWhisperResourcesDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'whisper')
    : path.join(app.getAppPath(), 'resources', 'whisper');
}

/**
 * Native picker/opener for the documents module. The main process owns file
 * selection and opening; the renderer never supplies or receives a path.
 *
 * Smoke-test seam: when `CAREER_SMOKE=1` the picker returns a pre-set absolute
 * path (`CAREER_SMOKE_PICK_FILE`) instead of showing a GUI dialog, and `openPath`
 * verifies the managed file exists without launching an external application, so
 * the stage-004 packaged smoke test can run unattended. This never widens the
 * renderer boundary: the renderer still cannot supply or read any path, and the
 * env flag is only honoured for the local, developer-launched smoke harness.
 */
function createDocumentsPlatform(): DocumentsPlatform {
  if (process.env.CAREER_SMOKE === '1') {
    return {
      async pickFile(): Promise<string | null> {
        const file = process.env.CAREER_SMOKE_PICK_FILE;

        return file && fs.existsSync(file) ? file : null;
      },

      async openPath(absolutePath: string): Promise<string> {
        return fs.existsSync(absolutePath) ? '' : 'missing managed file';
      },
    };
  }

  return {
    takeDroppedFile,

    async pickFile(): Promise<string | null> {
      if (!mainWindow) {
        return null;
      }

      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Import a document',
        properties: ['openFile'],
        filters: [{ name: 'Documents', extensions: ['pdf', 'docx'] }],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }

      return result.filePaths[0];
    },

    openPath(absolutePath: string): Promise<string> {
      return shell.openPath(absolutePath);
    },

    async chooseSavePath(suggestedName: string): Promise<string | null> {
      if (!mainWindow) return null;
      const extension = path.extname(suggestedName).slice(1);
      const result = await dialog.showSaveDialog(mainWindow, {
        title: 'Save a copy',
        defaultPath: path.join(app.getPath('downloads'), suggestedName),
        filters: extension
          ? [{ name: extension.toUpperCase(), extensions: [extension] }]
          : [],
      });
      return result.canceled || !result.filePath ? null : result.filePath;
    },

    renderPdf,
  };
}

/**
 * Prints a generated CV (self-contained HTML, no scripts or remote content)
 * to an A4 PDF in a hidden, sandboxed window with JavaScript off and its
 * own in-memory session. The window never shows and is destroyed after.
 */
async function renderPdf(html: string): Promise<Buffer> {
  const window = new BrowserWindow({
    show: false,
    width: 794,
    height: 1123,
    webPreferences: {
      javascript: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      partition: 'cv-render',
    },
  });
  try {
    await window.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(html)}`,
    );
    return await window.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    });
  } finally {
    window.destroy();
  }
}

function createInferenceProviders(devActions: boolean): ProviderManager {
  const providers = new ProviderManager();

  if (devActions) {
    providers.register({
      providerId: MOCK_PROVIDER_ID,
      kind: 'mock',
      configured: true,
      dev: true,
    });
  }

  // The Ollama adapter is always registered; it reports its own health and
  // model inventory and is a no-op clean-slate state when Ollama is absent.
  providers.register({
    providerId: OLLAMA_PROVIDER_ID,
    kind: 'ollama',
    configured: true,
    dev: false,
    endpoint: OLLAMA_DEFAULT_ENDPOINT,
  });

  return providers;
}

/**
 * Build the supervised inference service. The real Electron `utilityProcess`
 * worker is forked from the built sibling bundle (`inference-worker.cjs`). The
 * deterministic mock provider and the dev self-test actions are registered only
 * behind an explicit flag (set by the packaged smoke harness), so ordinary
 * end users see a supervised worker with no selectable mock model.
 */
function createInferenceService(
  telemetry: TelemetryService,
  dataDir: string,
  settingsRepository?: InferenceSettingsRepository,
): { service: InferenceService; devActions: boolean } {
  const devActions =
    process.env.CAREER_SMOKE === '1' ||
    process.env.CAREER_ENABLE_MOCK_PROVIDER === '1';
  const providers = createInferenceProviders(devActions);

  // Tool registry/broker live in the main-process core. Synthetic example tools
  // are registered ONLY behind the dev/smoke flag, so they are unreachable in
  // ordinary production use. No production write/browser/search tools exist.
  const toolRegistry = new ToolRegistry();

  if (devActions) {
    registerExampleTools(toolRegistry);
  }

  const toolBroker = new ToolBroker({ registry: toolRegistry, telemetry });

  const workerPath = path.join(__dirname, 'inference-worker.cjs');
  const supervisor = new WorkerSupervisor({
    createTransport: () =>
      new UtilityProcessTransport({
        workerPath,
        env: devActions ? { CAREER_INFERENCE_DEV: '1' } : {},
      }),
    providerConfigs: providers.workerConfigs(),
    telemetry,
    statusTimeoutMs: WORKER_STATUS_TIMEOUT_MS,
    toolExecutor: toolBroker,
  });

  const service = new InferenceService({
    supervisor,
    providers,
    hardwareProbeDir: dataDir,
    toolBroker,
    settingsRepository,
    diagnostics: telemetry,
    telemetry,
  });

  return { service, devActions };
}

function createMainDispatcher(
  telemetry: TelemetryService,
  dataDir: string,
  inference: ReturnType<typeof createInferenceService>,
  web: NonNullable<AppServices['web']>,
): Dispatcher {
  const storage: AppServices['storage'] = activeStorage
    ? {
        db: activeStorage.db,
        fileStore: activeStorage.fileStore,
        audioFileStore: activeStorage.audioFileStore,
        audioStagingDir: activeStorage.audioStagingDir,
      }
    : undefined;

  const documentsPlatform = createDocumentsPlatform();
  const audioTranscription = { resourcesDir: resolveWhisperResourcesDir() };
  const maintenance: AppServices['maintenance'] =
    !resetBootFailed && activeStorage
      ? {
          dataDir,
          reset: startReset,
          registerBusy: (check) => busyChecks.push(check),
        }
      : undefined;

  return createAppDispatcher({
    getAppVersion: () => app.getVersion(),
    isStorageReady: () => storageReady,
    telemetry,
    storage,
    documentsPlatform,
    inference: { service: inference.service, devActions: inference.devActions },
    audioTranscription,
    web,
    jobDiscovery: createDiscoveryDependencies(web),
    maintenance,
  });
}

function startApplication(): void {
  const dataDir = resolveDataDir(app.getPath('userData'), app.isPackaged);

  try {
    finishPendingReset(dataDir);
  } catch {
    resetBootFailed = true;
  }

  const telemetry = bootStorageAndTelemetry();
  const settingsRepository = activeStorage
    ? new InferenceSettingsRepository(activeStorage.db)
    : undefined;
  const inference = createInferenceService(
    telemetry,
    dataDir,
    settingsRepository,
  );
  inferenceService = inference.service;

  // Start the worker in the background; status is reported honestly as it boots.
  inference.service.start().catch(() => {
    /* worker failures are surfaced via status, never crash the app */
  });

  webService = createDefaultWebService({ telemetry });
  dispatcher = createMainDispatcher(telemetry, dataDir, inference, webService);

  installContentSecurityPolicy();
  installMediaPermissionHandlers();
  registerIpc();
  createWindow();
  startUpdates(telemetry);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}

function updateRestartBlocked(): boolean {
  return (
    resetPending ||
    webShutdownStarted ||
    quitShutdown !== null ||
    activeRequests > 0 ||
    busyChecks.some((check) => check())
  );
}

function shutdownServices(): Promise<void> {
  quitShutdown ??= (async () => {
    await webService?.shutdown();
    await inferenceService?.stop();
    webShutdownStarted = true;
  })();
  return quitShutdown;
}

function startUpdates(telemetry: TelemetryService): void {
  appUpdates = new AppUpdates({
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    testing:
      IS_DEV ||
      process.env.CAREER_SMOKE === '1' ||
      process.env.NODE_ENV === 'test' ||
      Boolean(process.env.VITEST),
    repository: KOMPAS_UPDATE_REPOSITORY,
    version: app.getVersion(),
    verifySignature: async () => {
      const bundle = path.resolve(process.resourcesPath, '../..');
      await promisify(execFile)(
        'codesign',
        [
          '--verify',
          '--deep',
          '--strict',
          '-R',
          '=anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and identifier "com.kompas.kompas"',
          bundle,
        ],
        { timeout: 10_000 },
      );
    },
    updater: autoUpdater,
    telemetry,
    isBusy: updateRestartBlocked,
    prompt: async () => {
      const blocked = updateRestartBlocked();
      const result = await dialog.showMessageBox({
        type: 'info',
        title: 'Kompas update',
        message: 'A new version of Kompas is ready.',
        detail: blocked
          ? 'Finish active work or recording, then choose Install Downloaded ' +
            'Update from the Kompas menu.'
          : 'Restart to install the update. Your local data will be kept. ' +
            'Choose Later to keep working.',
        buttons: blocked ? ['Later'] : ['Restart', 'Later'],
        defaultId: blocked ? 0 : 1,
        cancelId: blocked ? 0 : 1,
        noLink: true,
      });
      return blocked ? 1 : result.response;
    },
    prepareInstall: async () => {
      if (updateRestartBlocked()) throw new Error('Active work');
      updateRestartPending = true;
      try {
        await shutdownServices();
      } catch (error) {
        updateRestartPending = false;
        throw error;
      }
    },
    onReady: () => {
      const applicationMenu = Menu.getApplicationMenu()?.items[0]?.submenu;
      applicationMenu?.append(
        new MenuItem({
          label: 'Install Downloaded Update…',
          click: () => {
            void appUpdates?.promptToInstall();
          },
        }),
      );
    },
  });
  void appUpdates.start();
}

app.whenReady().then(startApplication);

app.on('before-quit', (event) => {
  appUpdates?.dispose();
  if (!webService || webShutdownStarted) {
    return;
  }

  event.preventDefault();
  if (quitRequested) return;
  quitRequested = true;
  void shutdownServices()
    .catch(() => {})
    .finally(() => {
      webShutdownStarted = true;
      app.quit();
    });
});

app.on('will-quit', () => {
  void inferenceService?.stop();
  inferenceService = null;
  activeStorage?.close();
  activeStorage = null;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
