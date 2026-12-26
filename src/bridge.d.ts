export type NexoraCommand =
  | 'help'
  | 'saved-reels'
  | 'doctor'
  | 'auth'
  | 'permission'
  | 'target'
  | 'pipeline'
  | 'autopilot'
  | 'queue'
  | 'download'
  | 'upload'
  | 'search'
  | 'config'
  | 'config:set';

export interface NexoraLogContext {
  command: string;
  runId: string;
}

export interface NexoraCommandResult<T = unknown> {
  ok: boolean;
  command: string;
  args: string[];
  exitCode: number;
  runId: string;
  durationMs: number;
  data: T | null;
  logs: string[];
}

export interface NexoraBridgeErrorOptions {
  command?: string | null;
  logs?: string[];
  cause?: unknown;
}

export class NexoraBridgeError extends Error {
  command: string | null;
  logs: string[];
  constructor(message: string, options?: NexoraBridgeErrorOptions);
}

export interface NexoraBridgeOptions {
  /**
   * Path relative to the NEXORA checkout. Runtime config/data stays inside
   * the NEXORA checkout; a host application must not point this outside it.
   */
  configPath?: string;
  logger?: (line: string, context: NexoraLogContext) => void;
  /** Explicitly load the NEXORA checkout's local .env into the host process. */
  loadEnvFile?: boolean;
  /** Broad opt-in for generic commands; convenience publish methods still require their own confirmation. */
  allowPublishing?: boolean;
}

export interface NexoraExecuteOptions {
  configPath?: string;
  logger?: (line: string, context: NexoraLogContext) => void;
  loadEnvFile?: boolean;
  /** Explicit opt-in for commands that can publish or grant publication permissions. */
  allowPublishing?: boolean;
}

export interface NexoraBridge {
  readonly name: 'NEXORA';
  readonly version: string;
  readonly mode: 'embedded';
  readonly root: string;
  readonly commands: readonly NexoraCommand[];

  execute<T = unknown>(
    command: NexoraCommand,
    args?: string[],
    options?: NexoraExecuteOptions
  ): Promise<NexoraCommandResult<T>>;
  run<T = unknown>(
    command: NexoraCommand,
    args?: string[],
    options?: NexoraExecuteOptions
  ): Promise<NexoraCommandResult<T>>;

  search<T = unknown>(
    query: string,
    options?: { type?: 'all' | 'reel' | 'post' | 'profile' }
  ): Promise<NexoraCommandResult<T>>;

  auth: {
    status(): Promise<NexoraCommandResult>;
    verify(provider?: 'auto' | 'python' | 'node'): Promise<NexoraCommandResult>;
    diagnose(options?: { probe?: boolean }): Promise<NexoraCommandResult>;
    pythonStatus(): Promise<NexoraCommandResult>;
    pythonDiagnose(): Promise<NexoraCommandResult>;
    pythonLogin(options?: {
      username?: string;
      twoFactor?: boolean;
      loadEnvFile?: boolean;
    }): Promise<NexoraCommandResult>;
    logout(options?: { localOnly?: boolean }): Promise<NexoraCommandResult>;
  };

  permission: {
    status(): Promise<NexoraCommandResult>;
    enable(): Promise<NexoraCommandResult>;
    disable(options?: { allowPermissionBypass?: boolean }): Promise<NexoraCommandResult>;
    approve(
      url: string,
      options: {
        evidence: string;
        approvedBy: string;
        allowPermissionGrant?: boolean;
      }
    ): Promise<NexoraCommandResult>;
    revoke(url: string): Promise<NexoraCommandResult>;
  };

  queue: {
    list(): Promise<NexoraCommandResult>;
    ready(): Promise<NexoraCommandResult<unknown[]>>;
    status(): Promise<NexoraCommandResult>;
    add(
      job: {
        editedFile: string;
        rawFile: string;
        sourceUrl: string;
        after: string;
        caption?: string;
        keepFiles?: boolean;
      },
      options?: { confirmPublish?: boolean }
    ): Promise<NexoraCommandResult>;
    approve(jobId: string, options?: { confirmPublish?: boolean }): Promise<NexoraCommandResult>;
    reject(jobId: string): Promise<NexoraCommandResult>;
    uploadNow(jobId: string, options?: { confirmPublish?: boolean }): Promise<NexoraCommandResult>;
  };

  media: {
    download(
      url: string,
      options?: {
        caption?: string;
        cover?: string;
        upload?: boolean;
        confirmPublish?: boolean;
      }
    ): Promise<NexoraCommandResult>;
    upload(
      file: string,
      options?: {
        caption?: string;
        cover?: string;
        confirmPublish?: boolean;
      }
    ): Promise<NexoraCommandResult>;
  };

  savedReels: {
    /** Read the current Saved Reels snapshot without queueing or downloading media. */
    refresh(): Promise<NexoraCommandResult>;
  };

  autopilot: {
    status(): Promise<NexoraCommandResult>;
    dryRunOnce(): Promise<NexoraCommandResult>;
    dryRun(): Promise<NexoraCommandResult>;
    liveOnce(options?: { confirmPublish?: boolean }): Promise<NexoraCommandResult>;
    queueOnce(options?: { confirmPublish?: boolean }): Promise<NexoraCommandResult>;
  };

  config: {
    show(): Promise<NexoraCommandResult>;
    set(
      key: string,
      value: unknown,
      options?: { allowPublishingChanges?: boolean }
    ): Promise<NexoraCommandResult>;
  };

  doctor(): Promise<NexoraCommandResult>;
  help(): Promise<NexoraCommandResult>;
  /** Disables this bridge instance only; does not stop the host server or delete data. */
  close(): void;
  dispose(): void;
}

export const NEXORA_VERSION: string;
export const NEXORA_COMMANDS: readonly NexoraCommand[];

export function createNexoraBridge(options?: NexoraBridgeOptions): NexoraBridge;
