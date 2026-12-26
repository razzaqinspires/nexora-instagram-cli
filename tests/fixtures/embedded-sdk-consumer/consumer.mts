import {
  createNexoraBridge,
  NEXORA_COMMANDS,
  type NexoraBridge,
  type NexoraBridgeOptions,
  type NexoraCommand,
  type NexoraCommandResult
} from 'nexora-instagram-cli';
import {
  createNexoraBridge as createBridgeSubpath,
  type NexoraBridge as SubpathNexoraBridge
} from 'nexora-instagram-cli/bridge';

const options: NexoraBridgeOptions = {
  configPath: 'config/config.json',
  logger: (line, context) => {
    const message: string = line;
    const command: string = context.command;
    const runId: string = context.runId;
    void [message, command, runId];
  }
};

const rootBridge: NexoraBridge = createNexoraBridge(options);
const subpathBridge: SubpathNexoraBridge = createBridgeSubpath(options);
const command: NexoraCommand = NEXORA_COMMANDS[0];

const queueResult: Promise<NexoraCommandResult<unknown[]>> = rootBridge.queue.ready();
const genericResult: Promise<NexoraCommandResult<string>> = rootBridge.execute<string>('help', []);
const searchResult: Promise<NexoraCommandResult> = rootBridge.search('cats', { type: 'reel' });
const savedReelsResult: Promise<NexoraCommandResult> = rootBridge.savedReels.refresh();
const guardedUpload: Promise<NexoraCommandResult> = rootBridge.queue.uploadNow(
  '00000000-0000-4000-8000-000000000000',
  { confirmPublish: true }
);
const pythonLogin: Promise<NexoraCommandResult> = rootBridge.auth.pythonLogin({
  username: 'test-account',
  twoFactor: true,
  loadEnvFile: false
});

void [
  subpathBridge,
  command,
  queueResult,
  genericResult,
  searchResult,
  guardedUpload,
  pythonLogin
];
