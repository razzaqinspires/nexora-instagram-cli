export function shouldUsePublicHashtagFallback(group, results) {
  if (Array.isArray(results) && results.length > 0) return false;
  if (!group || typeof group !== 'object') return true;

  const status = String(group.status || 'empty').trim().toLowerCase();
  return status === 'empty' || status === 'filtered';
}
