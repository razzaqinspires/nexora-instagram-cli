/**
 * Decide whether downloaded media should be published to Instagram.
 * Explicit --upload remains a force-enable; --no-upload disables config-driven
 * auto-publishing for one invocation.
 */
export function getDownloadPublishMode(config, {
  requested = false,
  disabled = false
} = {}) {
  const configuredAutoUpload = config?.download?.uploadAfterDownload === true;
  return {
    shouldUpload: requested || (!disabled && configuredAutoUpload),
    automatic: !disabled && configuredAutoUpload
  };
}
