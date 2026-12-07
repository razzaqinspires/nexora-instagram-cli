const PROVIDERS = new Set(['auto', 'node', 'python']);

export function getRequestedAuthProvider(args = []) {
  const index = args.indexOf('--provider');
  if (index < 0) return 'auto';
  const provider = args[index + 1];
  if (!PROVIDERS.has(provider)) {
    throw new Error('Nilai --provider harus auto, node, atau python.');
  }
  return provider;
}

export function getAuthUsername(args = []) {
  for (let index = 1; index < args.length; index += 1) {
    const value = args[index];
    if (value === '--provider' || value === '--session-file') {
      index += 1;
      continue;
    }
    if (value.startsWith('--')) continue;
    return value;
  }
  return '';
}

export function resolveVerificationProvider({
  requested = 'auto',
  activeProvider = null,
  nodeSessionExists = false,
  pythonSessionExists = false
} = {}) {
  if (!PROVIDERS.has(requested)) {
    throw new Error('Provider verifikasi harus auto, node, atau python.');
  }
  if (requested === 'node' || requested === 'python') {
    const exists = requested === 'node' ? nodeSessionExists : pythonSessionExists;
    if (!exists) throw new Error('Session provider ' + requested + ' tidak ditemukan.');
    return requested;
  }
  if (activeProvider === 'node' && nodeSessionExists) return 'node';
  if (activeProvider === 'python' && pythonSessionExists) return 'python';
  if (nodeSessionExists && pythonSessionExists) {
    throw new Error('Session Node.js dan Python sama-sama ada, tetapi registry tidak menentukan provider aktif. Jalankan auth verify --provider node atau auth verify --provider python.');
  }
  if (nodeSessionExists) return 'node';
  if (pythonSessionExists) return 'python';
  return null;
}
