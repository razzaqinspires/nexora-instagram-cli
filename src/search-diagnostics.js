const NETWORK_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENETUNREACH',
  'EHOSTUNREACH', 'EAI_AGAIN', 'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'TIMEOUT', 'NETWORK_ERROR'
]);

export function classifySearchError(error) {
  const rawCode = String(error?.code || error?.cause?.code || '').toUpperCase();
  if (rawCode === 'NO_RESULTS') return { status: 'no_results', code: rawCode };
  if (/^HTTP_[1-5]\\d{2}$/.test(rawCode)) {
    const statusCode = Number(rawCode.slice(5));
    return { status: 'source_unavailable', code: rawCode, statusCode };
  }
  if (NETWORK_CODES.has(rawCode) || error?.name === 'TimeoutError') {
    return { status: 'network_error', code: rawCode || 'TIMEOUT' };
  }
  return { status: 'network_error', code: rawCode || 'NETWORK_ERROR' };
}

export function summarizeSearchAttempts(attempts) {
  const entries = Array.isArray(attempts) ? attempts : [];
  if (entries.some(item => item?.status === 'found')) return 'found';
  if (entries.some(item => item?.status === 'no_results')) return 'no_results';
  if (entries.length && entries.every(item => item?.status === 'source_unavailable')) return 'source_unavailable';
  if (entries.length && entries.every(item => item?.status === 'network_error')) return 'network_error';
  if (entries.length && entries.every(item => item?.status === 'source_unavailable' || item?.status === 'network_error')) return 'source_unavailable';
  return 'network_error';
}
