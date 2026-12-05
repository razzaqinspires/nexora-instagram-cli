import fs from 'node:fs';
import path from 'node:path';

/**
 * Ensure the per-install config exists without ever overwriting user settings.
 * The tracked template is copied only on first launch; the runtime config is
 * intentionally ignored by Git so normal pulls do not conflict with settings.
 */
export function ensureLocalConfig(configPath, templatePath) {
  const resolvedConfig = path.resolve(configPath);
  const resolvedTemplate = path.resolve(templatePath);

  if (resolvedConfig === resolvedTemplate) {
    throw new Error('Path konfigurasi lokal tidak boleh sama dengan template.');
  }

  const templateStat = fs.lstatSync(resolvedTemplate);
  if (!templateStat.isFile() || templateStat.isSymbolicLink()) {
    throw new Error('Template konfigurasi harus berupa file biasa, bukan symlink.');
  }

  if (fs.existsSync(resolvedConfig)) {
    const currentStat = fs.lstatSync(resolvedConfig);
    if (!currentStat.isFile() || currentStat.isSymbolicLink()) {
      throw new Error('File konfigurasi lokal harus berupa file biasa, bukan symlink.');
    }
    return { created: false, path: resolvedConfig };
  }

  fs.mkdirSync(path.dirname(resolvedConfig), { recursive: true, mode: 0o700 });
  try {
    fs.copyFileSync(resolvedTemplate, resolvedConfig, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    if (error?.code === 'EEXIST') {
      const currentStat = fs.lstatSync(resolvedConfig);
      if (!currentStat.isFile() || currentStat.isSymbolicLink()) {
        throw new Error('File konfigurasi lokal harus berupa file biasa, bukan symlink.');
      }
      return { created: false, path: resolvedConfig };
    }
    throw error;
  }

  try {
    fs.chmodSync(resolvedConfig, 0o600);
  } catch {
    // Permission hardening is best-effort on filesystems that do not support it.
  }
  return { created: true, path: resolvedConfig };
}
