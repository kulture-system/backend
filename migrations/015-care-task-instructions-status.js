/**
 * Migration 015 — tasks (collection `caretasks`): `notes` becomes
 * `instructions`, and `active` becomes `status`.
 *
 * A task now has a description, instructions, a checklist and a status
 * (not_started | active | on_hold | complete). Tasks saved before that
 * hold `notes` and `active`:
 *   notes            → instructions (only where instructions is not set)
 *   active: false    → status 'complete'
 *   active: true     → status 'active'
 * and, for a task imported from Perfex, the same rename inside the snapshot
 * kept for reconciling (`perfexRef.snapshot.notes` → `.instructions`), so the
 * next comparison does not show the instructions as changed.
 *
 * The app reads un-migrated tasks correctly in the meantime, so this can run
 * at any time. Safe/idempotent: only tasks still holding `notes` or `active`
 * are touched; re-running changes nothing.
 *
 * Preview (writes nothing):  node migrations/015-care-task-instructions-status.js --dry-run
 * Apply:                     node migrations/015-care-task-instructions-status.js
 */

const mongoose = require('mongoose');

function dynamicModel(name, collection) {
  if (mongoose.models[name]) return mongoose.models[name];
  const schema = new mongoose.Schema({}, { strict: false, collection });
  return mongoose.model(name, schema);
}

async function up(_models, opts) {
  const dryRun = !!(opts && opts.dryRun);
  const CareTask = dynamicModel('CareTaskMigration015', 'caretasks');
  const pending = await CareTask.find({ $or: [{ notes: { $exists: true } }, { active: { $exists: true } }] }).lean();
  console.log(`[015] ${pending.length} task(s) to update.`);

  for (const task of pending) {
    const $set = {};
    const $unset = { notes: '', active: '' };
    if (task.instructions === undefined && task.notes !== undefined) $set.instructions = task.notes;
    if (task.status === undefined) $set.status = task.active === false ? 'complete' : task.active === true ? 'active' : 'not_started';
    const snapshot = task.perfexRef && task.perfexRef.snapshot;
    if (snapshot && snapshot.notes !== undefined) {
      if (snapshot.instructions === undefined) $set['perfexRef.snapshot.instructions'] = snapshot.notes;
      $unset['perfexRef.snapshot.notes'] = '';
    }
    console.log(`[015] ${dryRun ? 'would update' : 'updating'} ${task.taskId}: set ${Object.keys($set).join(', ') || 'nothing'}; remove notes, active`);
    if (!dryRun) await CareTask.updateOne({ _id: task._id }, { ...(Object.keys($set).length ? { $set } : {}), $unset });
  }

  console.log(`\n[015-care-task-instructions-status] ${dryRun ? 'DRY RUN complete — nothing changed.' : 'done.'}`);
  return { dryRun, updated: pending.length };
}

module.exports = { up };

if (require.main === module) {
  const { connect, disconnect, buildModels } = require('./lib/db');
  const dryRun = process.argv.includes('--dry-run');
  (async () => {
    await connect();
    try {
      await up(buildModels ? buildModels() : {}, { dryRun });
    } finally {
      await disconnect();
    }
  })().catch((err) => {
    console.error('[015-care-task-instructions-status] failed:', err);
    process.exit(1);
  });
}
