const VALID_STATUSES = new Set([
  'queued',
  'pending_approval',
  'uploading',
  'published',
  'needs_review',
  'cancelled'
]);

/**
 * Reconciles local queue records against durable upload history.
 * Only confirmed local evidence is used; an ambiguous job without a matching
 * uploaded-history URL remains needs_review and is never retried automatically.
 */
export function reconcilePublishingQueue(jobs = [], uploadedUrls = [], { now = Date.now() } = {}) {
  if (!Array.isArray(jobs)) throw new TypeError('jobs must be an array.');
  if (!Array.isArray(uploadedUrls)) throw new TypeError('uploadedUrls must be an array.');
  if (!Number.isFinite(now) || now < 0) throw new TypeError('now must be a non-negative finite timestamp.');
  const uploaded = new Set(uploadedUrls.filter(url => typeof url === 'string'));
  const reconciled = new Set(uploaded);
  const report = {
    changed: false,
    publishedFromHistory: 0,
    restoredHistoryFromQueue: 0,
    unresolvedAmbiguous: 0
  };

  for (const job of jobs) {
    if (!job || !VALID_STATUSES.has(job.status) || job.status === 'cancelled') continue;
    const historyConfirms = uploaded.has(job.url);
    const queueConfirms = job.status === 'published' || Number.isFinite(Date.parse(job.publishedAt || ''));
    if (historyConfirms && job.status !== 'published') {
      job.status = 'published';
      job.reconciledAt = new Date(now).toISOString();
      job.reconciliationReason = 'uploaded_history_match';
      if (job.backlogOriginalSlotAt) {
        job.backlogRecoveryStatus = 'published';
        job.backlogDrained = true;
      }
      delete job.manualPublishRequestId;
      delete job.manualPublishRequestedAt;
      job.lastError = '';
      report.changed = true;
      report.publishedFromHistory += 1;
    } else if (queueConfirms && !historyConfirms) {
      if (job.status !== 'published') {
        job.status = 'published';
        report.publishedFromHistory += 1;
      }
      reconciled.add(job.url);
      job.reconciledAt = new Date(now).toISOString();
      job.reconciliationReason = 'queue_published_history_restored';
      if (job.backlogOriginalSlotAt) {
        job.backlogRecoveryStatus = 'published';
        job.backlogDrained = true;
      }
      report.changed = true;
      report.restoredHistoryFromQueue += 1;
    } else if (job.status === 'uploading' || job.status === 'needs_review') {
      if (!historyConfirms && !queueConfirms) report.unresolvedAmbiguous += 1;
    }
    if (job.status === 'published' && job.backlogOriginalSlotAt && job.backlogRecoveryStatus !== 'published') {
      job.backlogRecoveryStatus = 'published';
      job.backlogDrained = true;
      report.changed = true;
    }
  }

  return {
    ...report,
    jobs,
    uploadedUrls: [...reconciled].slice(-20000)
  };
}
