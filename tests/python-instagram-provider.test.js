import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getPythonSessionPath, runPythonInstagram } from '../src/python-instagram-provider.js';

const root = process.cwd();

function makeFakePython(directory, source) {
  const executable = path.join(directory, 'fake-python');
  fs.writeFileSync(executable, `#!/usr/bin/env node\n${source}\n`, { mode: 0o700 });
  fs.chmodSync(executable, 0o700);
  return executable;
}

test('Python session path is shared by the CLI auth and operation adapters', () => {
  assert.equal(getPythonSessionPath('/workspace/nexora'), '/workspace/nexora/auth_ig/instagrapi-settings.json');
});

test('Python provider parses structured operation results', async t => {
  if (process.platform === 'win32') return t.skip('POSIX fake interpreter fixture');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-provider-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const python = makeFakePython(directory, `process.stdout.write('NEXORA_RESULT:{"username":"xarvionex","files":[]}\\n');`);
  const result = await runPythonInstagram('status', [], {
    root,
    timeoutMs: 5000,
    env: { NEXORA_PYTHON: python },
    operation: 'test status'
  });
  assert.deepEqual(result, { username: 'xarvionex', files: [] });
});

test('Python provider does not treat a zero exit without a result as a successful operation', async t => {
  if (process.platform === 'win32') return t.skip('POSIX fake interpreter fixture');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-provider-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const python = makeFakePython(directory, `process.stdout.write('diagnostic only\\n');`);
  await assert.rejects(
    runPythonInstagram('download', [], { root, timeoutMs: 5000, env: { NEXORA_PYTHON: python } }),
    /without returning a structured result/
  );
});

test('Python provider treats upload setup errors as safe to retry', async t => {
  if (process.platform === 'win32') return t.skip('POSIX fake interpreter fixture');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-provider-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const python = makeFakePython(directory, `process.stderr.write('[ERROR] rejected\\n'); process.exit(2);`);
  await assert.rejects(
    runPythonInstagram('upload', [], { root, timeoutMs: 5000, env: { NEXORA_PYTHON: python } }),
    error => error.code === 'PYTHON_EXIT_2' && error.publishRequestStarted === false
  );
});

test('Python provider marks an upload as ambiguous only after publication starts', async t => {
  if (process.platform === 'win32') return t.skip('POSIX fake interpreter fixture');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-provider-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const python = makeFakePython(directory, `process.stdout.write('NEXORA_UPLOAD_REQUEST_STARTED\\n'); process.stderr.write('[ERROR] network lost\\n'); process.exit(2);`);
  await assert.rejects(
    runPythonInstagram('upload', [], { root, timeoutMs: 5000, env: { NEXORA_PYTHON: python } }),
    error => error.code === 'PYTHON_EXIT_2' && error.publishRequestStarted === true
  );
});
