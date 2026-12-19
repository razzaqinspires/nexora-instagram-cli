const NETWORK_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENETUNREACH',
  'EHOSTUNREACH', 'EAI_AGAIN', 'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'TIMEOUT', 'NETWORK_ERROR'
]);

export function classifySearchError(error) {
  const rawCode = String(error?.code || error?.cause?.code || '').toUpperCase();
  if (rawCode === 'NO_RESULTS') return { status: 'no_results', code: rawCode };
  if (rawCode === 'NO_EXTRACTABLE_RESULTS') return { status: 'no_extractable_results', code: rawCode };
  if (/^HTTP_[1-5]\d{2}$/.test(rawCode)) {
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
  const statuses = entries.map(item => item?.status).filter(Boolean);
  if (statuses.includes('found')) return 'found';
  if (statuses.length && statuses.every(status => status === 'no_results')) return 'no_results';
  if (statuses.length && statuses.every(status => status === 'no_extractable_results')) return 'no_extractable_results';
  if (statuses.length && statuses.every(status => status === 'network_error')) return 'network_error';
  if (statuses.length && statuses.every(status => status === 'source_unavailable')) return 'source_unavailable';
  if (statuses.length && statuses.every(status => ['no_extractable_results', 'network_error', 'source_unavailable'].includes(status))) {
    return 'partial_unavailable';
  }
  return 'network_error';
}
