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

test('missed-backlog selection is performed before regular missed-slot reconciliation', () => {
  const backlogCall = cli.indexOf('drainMissedQueued: true');
  const routineReconciliation = cli.indexOf('queue.data.jobs = rescheduleMissedJobs(queue.data.jobs, now');
  assert.ok(backlogCall >= 0);
  assert.ok(routineReconciliation > backlogCall);
});
