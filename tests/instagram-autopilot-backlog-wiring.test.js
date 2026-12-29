import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const cliPath = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const cli = fs.readFileSync(cliPath, 'utf8');

test('CLI imports the missed-backlog selector used by continuous Autopilot', () => {
  assert.match(cli, /import\s*\{[^}]*getMissedQueueDrainJobs[^}]*\}\s*from\s*['"]\.\/instagram-queue-drain\.js['"]/);
  assert.match(cli, /getMissedQueueDrainJobs\(queue\.data\.jobs,\s*Date\.now\(\),\s*config\.scheduler\.windowMinutes\)/);
});

test('menu 7 continuous Autopilot drains missed jobs before discovery only', () => {
  assert.match(cli, /const continuousAutopilot = !once && !queueOnly && !dryRun && !queueDrain/);
  assert.match(cli, /continuousAutopilot && phase === ['"]before-discovery['"]/);
  assert.match(cli, /drainMissedQueued:\s*true/);
  assert.match(cli, /drainAllQueued:\s*queueDrain/);
  assert.match(cli, /7\. Autopilot LIVE berkelanjutan \(backlog terlewat \+ hashtag \+ Saved Reels\)/);
});

test('explicit menu 12 remains a separate all-QUEUED manual drain', () => {
  assert.match(cli, /if \(drainAllQueued\)\s*\{\s*due = getQueueDrainJobs\(queue\.data\.jobs\)/);
  assert.match(cli, /runAutopilot\(config,\s*\[['"]--queue-drain['"]\]\)/);
});

test('continuous Autopilot does not reconcile missed slots before its initial backlog phase', () => {
  const runStart = cli.indexOf('async function runAutopilot(config, args = []) {');
  const runEnd = cli.indexOf('\nasync function getAvailableProviders', runStart);
  assert.ok(runStart >= 0 && runEnd > runStart);
  const runSource = cli.slice(runStart, runEnd);
  assert.ok(runSource.indexOf('drainMissedQueued: true') >= 0);
  assert.doesNotMatch(runSource, /queue\.data\.jobs = rescheduleMissedJobs/);
});


test('Queue Backlog Drain treats Permission Gate DISABLED as an unconditional permission bypass', () => {
  const drainStart = cli.indexOf("} else if (sub === '12') {");
  const drainEnd = cli.indexOf("\n        } else if (sub === '10')", drainStart);
  assert.ok(drainStart >= 0 && drainEnd > drainStart);
  const menuDrain = cli.slice(drainStart, drainEnd);
  assert.doesNotMatch(menuDrain, /config\.permission\.enabled\s*!==\s*true/);
  assert.match(menuDrain, /refreshPermissionGateState\(config\)/);
  assert.match(menuDrain, /DISABLED: seluruh pemeriksaan izin per-Reel dan approval/);

  assert.doesNotMatch(cli, /if\s*\(queueDrain\s*&&\s*!permissionGateEnabled\)/);
  assert.match(cli, /function assertVideoPermissionForUse[\s\S]*?if\s*\(!refreshPermissionGateState\(config\)\)[\s\S]*?return\s*\{\s*approved:\s*true,\s*bypassed:\s*true/);
  assert.match(cli, /const queueDrainPublishingStillEnabled\s*=\s*\(\)\s*=>/);
  assert.doesNotMatch(cli, /config\.permission\?\.enabled\s*!==\s*true\s*\|\|\s*config\.publish/);
});

test('Queue Backlog Drain retains strict per-Reel permission checks when Permission Gate is ENABLED', () => {
  const publisherStart = cli.indexOf('async function publishDueQueueJobs(');
  const publisherEnd = cli.indexOf('\nasync function ', publisherStart + 10);
  assert.ok(publisherStart >= 0 && publisherEnd > publisherStart);
  const publisher = cli.slice(publisherStart, publisherEnd);
  assert.match(publisher, /assertVideoPermissionForUse\(config,\s*job\.url,\s*'scheduled_upload'\)/);
  assert.match(publisher, /job\.status\s*=\s*'pending_approval'/);
  assert.match(publisher, /queueDrainPublishingStillEnabled\(\)/);
});


test('Permission Gate DISABLED does not block direct download upload, Saved Reels backfill, or LIVE controls', () => {
  assert.doesNotMatch(cli, /bypass hanya untuk debugging tanpa publikasi/);
  assert.doesNotMatch(cli, /Saved Reels backfill diblokir: aktifkan Permission Gate/);
  assert.doesNotMatch(cli, /Backfill diblokir: aktifkan Permission Gate/);
  assert.doesNotMatch(cli, /Tidak dapat mengaktifkan LIVE: aktifkan Permission Gate/);
  assert.doesNotMatch(cli, /Tidak dapat mengaktifkan kontrol LIVE: Permission Gate harus ENABLED/);
  const liveControlStart = cli.indexOf("} else if (controlChoice === '2') {");
  const liveControlEnd = cli.indexOf("\n          } else if (['3', '4', '5', '7', '8', '9']", liveControlStart);
  assert.ok(liveControlStart >= 0 && liveControlEnd > liveControlStart);
  assert.doesNotMatch(cli.slice(liveControlStart, liveControlEnd), /config\.permission\.enabled\s*!==\s*true/);

  const queueAddStart = cli.indexOf('function scheduleLocalUpload(');
  const queueAddEnd = cli.indexOf('\nfunction cleanupUploadedJob', queueAddStart);
  assert.ok(queueAddStart >= 0 && queueAddEnd > queueAddStart);
  const queueAdd = cli.slice(queueAddStart, queueAddEnd);
  assert.match(queueAdd, /status:\s*'queued'/);
  assert.doesNotMatch(queueAdd, /status:\s*sourcePermission\.bypassed\s*\?/);

  const backfillStart = cli.indexOf('async function runSavedReelsBackfill(config)');
  const backfillEnd = cli.indexOf('\nfunction getReadyQueueJobs', backfillStart);
  assert.ok(backfillStart >= 0 && backfillEnd > backfillStart);
  assert.match(cli.slice(backfillStart, backfillEnd), /refreshPermissionGateState\(config\)/);
});


test('daily publishing quota is checked by the queue worker and shared upload entry point', () => {
  const upload = fs.readFileSync(fileURLToPath(new URL('../src/instagram-upload.js', import.meta.url)), 'utf8');
  const quota = fs.readFileSync(fileURLToPath(new URL('../src/instagram-publishing-quota.js', import.meta.url)), 'utf8');
  assert.match(cli, /getDailyPublishingQuota\(\{[\s\S]*?dailyPublishLimit/);
  assert.match(cli, /DAILY_PUBLISH_LIMIT_REACHED/);
  assert.match(upload, /reserveDailyPublishingAttempt\(\{/);
  assert.match(quota, /DEFAULT_DAILY_PUBLISH_LIMIT = 5/);
});


test('continuous Autopilot uses persisted three-hour pre-slot preparation instead of interval discovery', () => {
  const runStart = cli.indexOf('async function runAutopilot(config, args = []) {');
  const runEnd = cli.indexOf('\nasync function getAvailableProviders', runStart);
  assert.ok(runStart >= 0 && runEnd > runStart);
  const runSource = cli.slice(runStart, runEnd);
  assert.match(runSource, /getDuePreparationSlot\(now/);
  assert.match(runSource, /leadMinutes:\s*config\.scheduler\.prepareLeadMinutes\s*\?\?\s*180/);
  assert.match(runSource, /targetSlot:\s*preparationSlot/);
  assert.match(runSource, /includeSavedReels:\s*config\.discovery\.savedReels\.enabled\s*===\s*true\s*&&\s*config\.discovery\.savedReels\.watchEnabled\s*!==\s*false/);
  assert.match(runSource, /preparationState\s*=\s*loadPreparationState\(config\)/);
  assert.match(cli, /function reconcileAndMigrateQueue\([\s\S]*?migrateLegacyBacklogJobs/);
  assert.match(cli, /reconcileAndMigrateQueue\(queue, history, config, 'startup'\)/);
});
