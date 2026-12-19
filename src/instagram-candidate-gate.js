import { evaluateCandidateRelevance } from './instagram-relevance.js';
import { findVideoPermission } from './instagram-permission.js';

/**
 * Apply the two independent discovery gates in order:
 * topic relevance first, explicit per-Reel reuse permission second.
 * This module is intentionally side-effect free: it never downloads, edits,
 * queues, or publishes media.
 */
export function gateDiscoveryCandidates(candidates, {
  hashtags = [],
  keywords = [],
  minMatches = 1,
  relevanceEnabled = true,
  permissionRecords = [],
  permissionEnabled = true,
  now = Date.now()
} = {}) {
  if (!Array.isArray(candidates)) {
    throw new TypeError('candidates must be an array.');
  }

  const relevanceSummary = { relevant: 0, irrelevant: 0, uncertain: 0 };
  const permissionSummary = { permitted: 0, blocked: 0, bypassed: 0 };
  const relevantCandidates = [];
  const permittedCandidates = [];
  const decisions = [];

  for (const candidate of candidates) {
    const relevance = candidate?.source === 'saved_reels'
      ? { status: 'relevant', reason: 'saved_reels_relevance_bypass', matches: [] }
      : evaluateCandidateRelevance(candidate, {
        hashtags,
        keywords,
        minMatches,
        enabled: relevanceEnabled
      });
    relevanceSummary[relevance.status] += 1;

    if (relevance.status !== 'relevant') {
      decisions.push({ candidate, relevance, permission: null, status: relevance.status });
      continue;
    }

    relevantCandidates.push(candidate);
    if (!permissionEnabled) {
      const permission = { approved: true, reason: 'permission_gate_disabled' };
      permissionSummary.bypassed += 1;
      permittedCandidates.push(candidate);
      decisions.push({ candidate, relevance, permission, status: 'bypassed' });
      continue;
    }
    const permission = findVideoPermission(permissionRecords, candidate?.url, now);
    if (!permission.approved) {
      permissionSummary.blocked += 1;
      decisions.push({ candidate, relevance, permission, status: 'blocked' });
      continue;
    }

    permissionSummary.permitted += 1;
    permittedCandidates.push(candidate);
    decisions.push({ candidate, relevance, permission, status: 'permitted' });
  }

  return {
    decisions,
    relevantCandidates,
    permittedCandidates,
    relevanceSummary,
    permissionSummary
  };
}
