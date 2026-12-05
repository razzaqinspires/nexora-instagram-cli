/** Compare semantic version triplets without adding a runtime dependency. */
export function compareVersions(left, right) {
  const parse = value => String(value).split('.').map(part => Number.parseInt(part, 10) || 0);
  const a = parse(left);
  const b = parse(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

/** Apply the package version to the local config and report whether it changed. */
export function applyApplicationVersion(config, currentVersion) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('Config harus berupa object.');
  }
  if (!/^\d+\.\d+\.\d+$/.test(String(currentVersion))) {
    throw new TypeError(`Versi aplikasi tidak valid: ${currentVersion}`);
  }
  const previousVersion = config.app?.version || '0.0.0';
  config.app ??= {};
  config.app.version = currentVersion;
  return {
    previousVersion,
    currentVersion,
    changed: compareVersions(previousVersion, currentVersion) !== 0,
    upgraded: compareVersions(previousVersion, currentVersion) < 0
  };
}
