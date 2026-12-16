function findPendingJob(jobs, jobId) {
  if (!Array.isArray(jobs)) throw new Error('Data pekerjaan antrean tidak valid.');
  if (typeof jobId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(jobId)) {
    throw new Error('Masukkan ID pekerjaan lengkap (UUID), bukan ID singkat.');
  }
  const job = jobs.find(item => item?.id === jobId);
  if (!job) throw new Error(`Job tidak ditemukan: ${jobId}`);
  if (job.status !== 'pending_approval') {
    throw new Error(`Job ${jobId} tidak menunggu persetujuan (status: ${job.status}).`);
  }
  return job;
}

export function approvePendingApprovalJob(jobs, jobId, approvedAt = new Date().toISOString()) {
  const job = findPendingJob(jobs, jobId);
  if (typeof approvedAt !== 'string' || !Number.isFinite(Date.parse(approvedAt))) {
    throw new Error('Waktu persetujuan tidak valid.');
  }
  job.status = 'queued';
  job.publicationApprovedAt = approvedAt;
  return job;
}

export function rejectPendingApprovalJob(jobs, jobId, rejectedAt = new Date().toISOString()) {
  const job = findPendingJob(jobs, jobId);
  if (typeof rejectedAt !== 'string' || !Number.isFinite(Date.parse(rejectedAt))) {
    throw new Error('Waktu penolakan tidak valid.');
  }
  job.status = 'cancelled';
  job.publicationRejectedAt = rejectedAt;
  return job;
}
