// Child-process runner and bounded parallel scheduler for the tuning dashboard.
//
// Every experiment and every world run executes as a separate Node child process
// so unsaved tuning numbers pass strictly through SIM_TUNING_OVERRIDES
// in a temporary file that is deleted as soon as the process finishes or is killed.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { OVERRIDES_ENV, TUNING_FILES } from '../../tools/tuning-overrides.mjs';
import { inspectTuningChanges } from './tuning-store.mjs';

const MAX_RUN_HISTORY = 30;

export function defaultMaxWorkers() {
  const cores = typeof availableParallelism === 'function' ? availableParallelism() : cpus().length;
  return Math.max(1, cores - 1);
}

export function loadExperimentsManifest(rootDir) {
  const raw = readFileSync(join(rootDir, 'tools', 'experiments.json'), 'utf8');
  return JSON.parse(raw);
}

/**
 * Validates and builds CLI arguments for an experiment from tools/experiments.json.
 */
export function buildExperimentArgs(experiment, inputArgs = {}, inputFlags = {}) {
  const argv = [];
  const resolvedArgs = {};
  const resolvedFlags = {};

  for (const spec of experiment.args ?? []) {
    const raw = inputArgs[spec.name] !== undefined ? inputArgs[spec.name] : spec.default;
    if (spec.kind === 'integer') {
      const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
      if (typeof n !== 'number' || !Number.isInteger(n)) {
        throw new Error(`Argument "${spec.name}" must be a whole number.`);
      }
      if (spec.min !== undefined && n < spec.min) {
        throw new Error(`Argument "${spec.name}" must be at least ${spec.min}.`);
      }
      if (spec.max !== undefined && n > spec.max) {
        throw new Error(`Argument "${spec.name}" must be at most ${spec.max}.`);
      }
      resolvedArgs[spec.name] = n;
      argv.push(String(n));
    } else if (spec.kind === 'text') {
      const s = String(raw ?? '').trim();
      if (!s) throw new Error(`Argument "${spec.name}" cannot be empty.`);
      resolvedArgs[spec.name] = s;
      argv.push(s);
    } else if (spec.kind === 'text-list') {
      const items = Array.isArray(raw)
        ? raw.map((x) => String(x).trim()).filter(Boolean)
        : String(raw ?? '')
            .split(/[\n,]+/)
            .map((x) => x.trim())
            .filter(Boolean);
      if (items.length === 0) throw new Error(`Argument "${spec.name}" needs at least one entry.`);
      resolvedArgs[spec.name] = items;
      argv.push(...items);
    } else {
      const s = String(raw ?? '');
      resolvedArgs[spec.name] = s;
      argv.push(s);
    }
  }

  for (const spec of experiment.flags ?? []) {
    const raw = inputFlags[spec.name];
    if (!spec.kind) {
      const enabled = Boolean(raw);
      resolvedFlags[spec.name] = enabled;
      if (enabled) argv.push(spec.name);
    } else if (spec.kind === 'integer') {
      const val = raw !== undefined && raw !== '' && raw !== null ? Number(raw) : spec.default;
      if (typeof val !== 'number' || !Number.isInteger(val)) {
        throw new Error(`Flag "${spec.name}" must be a whole number.`);
      }
      if (spec.min !== undefined && val < spec.min) {
        throw new Error(`Flag "${spec.name}" must be at least ${spec.min}.`);
      }
      if (spec.max !== undefined && val > spec.max) {
        throw new Error(`Flag "${spec.name}" must be at most ${spec.max}.`);
      }
      resolvedFlags[spec.name] = val;
      argv.push(spec.name, String(val));
    } else {
      const s = String(raw ?? spec.default ?? '').trim();
      resolvedFlags[spec.name] = s;
      if (s) argv.push(spec.name, s);
    }
  }

  return { argv, resolvedArgs, resolvedFlags };
}

/**
 * Strips unchanged values and validates proposed overrides against disk tuning files.
 * Returns { overrides, diffs } where `overrides` only contains actually changed integer values.
 */
export function normalizeOverrides(tuningDir, rawOverrides = {}) {
  if (!rawOverrides || typeof rawOverrides !== 'object') {
    return { overrides: {}, diffs: [] };
  }
  const plan = inspectTuningChanges(tuningDir, { changes: rawOverrides, hashes: {} }, { requireHashes: false });
  if (plan.errors.length > 0) {
    throw new Error(plan.errors.join(' '));
  }
  const overrides = {};
  for (const [name, entry] of plan.byFile.entries()) {
    if (Object.keys(entry.values).length === 0) continue;
    if (!TUNING_FILES.includes(name)) {
      throw new Error(
        `Tuning file "${name}.json" is not registered in TUNING_FILES in tools/tuning-overrides.mjs yet, so unsaved overrides for it cannot reach child-process runs.`,
      );
    }
    overrides[name] = entry.values;
  }
  return { overrides, diffs: plan.diffs };
}

function writeOverridesTempFile(overrides) {
  const dir = mkdtempSync(join(tmpdir(), 'sim-dashboard-'));
  const file = join(dir, 'overrides.json');
  writeFileSync(file, JSON.stringify(overrides), 'utf8');
  return {
    file,
    cleanup() {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    },
  };
}

export class DashboardRunner {
  constructor({ rootDir, tuningDir, maxWorkers = defaultMaxWorkers() }) {
    this.rootDir = rootDir;
    this.tuningDir = tuningDir ?? join(rootDir, 'data', 'tuning');
    this.maxWorkers = Math.max(1, maxWorkers);
    this.activeWorkers = 0;
    this.queue = [];
    this.runs = new Map();
    this.runOrder = [];
    this.listeners = new Map(); // runId -> Set<fn>
    this.globalListeners = new Set();
    this.seq = 0;
  }

  getQueueStats() {
    return {
      maxWorkers: this.maxWorkers,
      activeWorkers: this.activeWorkers,
      queuedJobs: this.queue.length,
    };
  }

  subscribe(runId, listener) {
    if (!this.listeners.has(runId)) this.listeners.set(runId, new Set());
    this.listeners.get(runId).add(listener);
    return () => {
      const set = this.listeners.get(runId);
      if (set) {
        set.delete(listener);
        if (set.size === 0) this.listeners.delete(runId);
      }
    };
  }

  _emit(runId, event) {
    const set = this.listeners.get(runId);
    if (set) {
      for (const fn of set) {
        try {
          fn(event);
        } catch {}
      }
    }
    for (const fn of this.globalListeners) {
      try {
        fn({ runId, ...event });
      } catch {}
    }
  }

  _registerRun(run) {
    this.runs.set(run.id, run);
    this.runOrder.push(run.id);
    while (this.runOrder.length > MAX_RUN_HISTORY) {
      const oldestId = this.runOrder.find((id) => {
        const r = this.runs.get(id);
        return r && r.status !== 'queued' && r.status !== 'running';
      });
      if (!oldestId) break;
      this.runOrder = this.runOrder.filter((id) => id !== oldestId);
      this.runs.delete(oldestId);
      this.listeners.delete(oldestId);
    }
  }

  listRuns() {
    return this.runOrder
      .slice()
      .reverse()
      .map((id) => this.serializeRunSummary(this.runs.get(id)))
      .filter(Boolean);
  }

  getRun(runId) {
    const run = this.runs.get(runId);
    return run ? this.serializeRun(run) : null;
  }

  serializeRunSummary(run) {
    if (!run) return null;
    const now = Date.now();
    return {
      id: run.id,
      kind: run.kind,
      status: run.status,
      title: run.title,
      experimentId: run.experimentId ?? null,
      seed: run.seed ?? null,
      years: run.years ?? null,
      mode: run.mode ?? null,
      changeCount: run.diffs.length,
      createdAt: run.createdAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      elapsedMs: run.finishedAt ? run.finishedAt - (run.startedAt ?? run.createdAt) : run.startedAt ? now - run.startedAt : 0,
      error: run.error,
    };
  }

  serializeRun(run) {
    if (!run) return null;
    const base = this.serializeRunSummary(run);
    if (run.kind === 'experiment') {
      return {
        ...base,
        scriptFile: run.scriptFile,
        args: run.args,
        flags: run.flags,
        argv: run.argv,
        overrides: run.overrides,
        diffs: run.diffs,
        saved: serializeBranch(run.branches.saved),
        changed: run.branches.changed ? serializeBranch(run.branches.changed) : null,
      };
    }
    return {
      ...base,
      stepYears: run.stepYears,
      overrides: run.overrides,
      diffs: run.diffs,
      saved: run.branches.saved ? serializeWorldBranch(run.branches.saved) : null,
      changed: run.branches.changed ? serializeWorldBranch(run.branches.changed) : null,
    };
  }

  startExperiment({ experimentId, args = {}, flags = {}, overrides: rawOverrides = {}, forceCompare = false }) {
    const manifest = loadExperimentsManifest(this.rootDir);
    const experiment = manifest.experiments.find((e) => e.id === experimentId);
    if (!experiment) {
      const err = new Error(`Unknown experiment "${experimentId}".`);
      err.statusCode = 404;
      throw err;
    }

    const { argv, resolvedArgs, resolvedFlags } = buildExperimentArgs(experiment, args, flags);
    const { overrides, diffs } = normalizeOverrides(this.tuningDir, rawOverrides);
    const hasChanges = diffs.length > 0;
    const runChanged = hasChanges || Boolean(forceCompare);

    const id = `exp-${++this.seq}-${Date.now().toString(36)}`;
    const run = {
      id,
      kind: 'experiment',
      status: 'queued',
      title: experiment.title,
      experimentId: experiment.id,
      scriptFile: experiment.file,
      args: resolvedArgs,
      flags: resolvedFlags,
      argv,
      overrides,
      diffs,
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      error: null,
      cancelled: false,
      branches: {
        saved: createBranchState('saved'),
        changed: runChanged ? createBranchState('changed') : null,
      },
      jobs: [],
    };
    this._registerRun(run);

    this._enqueueBranchJob(run, 'saved', {
      scriptPath: join(this.rootDir, experiment.file),
      argv,
      overrides: null,
      mode: 'markdown',
    });

    if (runChanged) {
      this._enqueueBranchJob(run, 'changed', {
        scriptPath: join(this.rootDir, experiment.file),
        argv,
        overrides: hasChanges ? overrides : null,
        mode: 'markdown',
      });
    }

    return this.serializeRun(run);
  }

  startWorld({ seed = 'Crimson Winter', years = 300, stepYears = 10, mode = 'saved', overrides: rawOverrides = {} }) {
    const cleanSeed = String(seed ?? '').trim();
    if (!cleanSeed) {
      const err = new Error('Seed cannot be empty.');
      err.statusCode = 400;
      throw err;
    }
    const cleanYears = Number(years);
    if (!Number.isInteger(cleanYears) || cleanYears < 1 || cleanYears > 1000) {
      const err = new Error('Years must be a whole number between 1 and 1000.');
      err.statusCode = 400;
      throw err;
    }
    const cleanStep = Number(stepYears);
    if (!Number.isInteger(cleanStep) || cleanStep < 1 || cleanStep > 100) {
      const err = new Error('Step years must be a whole number between 1 and 100.');
      err.statusCode = 400;
      throw err;
    }
    if (!['saved', 'changed', 'compare'].includes(mode)) {
      const err = new Error(`Invalid world mode "${mode}". Use "saved", "changed", or "compare".`);
      err.statusCode = 400;
      throw err;
    }

    const { overrides, diffs } = normalizeOverrides(this.tuningDir, rawOverrides);
    const hasChanges = diffs.length > 0;
    const effectiveMode = mode;

    const id = `world-${++this.seq}-${Date.now().toString(36)}`;
    const run = {
      id,
      kind: 'world',
      status: 'queued',
      title: `World "${cleanSeed}" (${cleanYears}y)`,
      seed: cleanSeed,
      years: cleanYears,
      stepYears: cleanStep,
      mode: effectiveMode,
      overrides,
      diffs,
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      error: null,
      cancelled: false,
      branches: {
        saved: effectiveMode === 'saved' || effectiveMode === 'compare' ? createWorldBranchState('saved') : null,
        changed: effectiveMode === 'changed' || effectiveMode === 'compare' ? createWorldBranchState('changed') : null,
      },
      jobs: [],
    };
    this._registerRun(run);

    const scriptPath = join(this.rootDir, 'src', 'dashboard', 'world-runner.ts');
    const argv = [cleanSeed, String(cleanYears), String(cleanStep)];

    if (run.branches.saved) {
      this._enqueueBranchJob(run, 'saved', {
        scriptPath,
        argv,
        overrides: null,
        mode: 'world',
      });
    }
    if (run.branches.changed) {
      this._enqueueBranchJob(run, 'changed', {
        scriptPath,
        argv,
        overrides: hasChanges ? overrides : null,
        mode: 'world',
      });
    }

    return this.serializeRun(run);
  }

  _enqueueBranchJob(run, branchKey, spec) {
    const job = {
      run,
      branchKey,
      spec,
      child: null,
      tempFile: null,
      killTimer: null,
      cancelled: false,
      finished: false,
    };
    run.jobs.push(job);
    this.queue.push(job);
    this._pump();
  }

  _pump() {
    while (this.activeWorkers < this.maxWorkers && this.queue.length > 0) {
      const job = this.queue.shift();
      if (job.cancelled || job.run.cancelled) continue;
      this._launchJob(job);
    }
  }

  _launchJob(job) {
    const { run, branchKey, spec } = job;
    const branch = run.branches[branchKey];

    this.activeWorkers++;
    const now = Date.now();
    if (!run.startedAt) run.startedAt = now;
    if (run.status === 'queued') run.status = 'running';
    branch.status = 'running';
    branch.startedAt = now;

    this._emit(run.id, { type: 'status', branch: branchKey, runStatus: run.status, branchStatus: branch.status });

    const env = { ...process.env };
    delete env[OVERRIDES_ENV];

    if (spec.overrides && Object.keys(spec.overrides).length > 0) {
      job.tempFile = writeOverridesTempFile(spec.overrides);
      env[OVERRIDES_ENV] = job.tempFile.file;
    }

    const child = spawn(process.execPath, [spec.scriptPath, ...spec.argv], {
      cwd: this.rootDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    job.child = child;

    let stdoutBuf = '';
    let stderrBuf = '';

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk) => {
      if (spec.mode === 'markdown') {
        stdoutBuf += chunk;
      } else {
        stdoutBuf += chunk;
        let idx;
        while ((idx = stdoutBuf.indexOf('\n')) >= 0) {
          const line = stdoutBuf.slice(0, idx).trim();
          stdoutBuf = stdoutBuf.slice(idx + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            this._handleWorldMessage(run, branchKey, msg);
          } catch (e) {
            stderrBuf += `Malformed world sample line: ${e.message}\n`;
          }
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk;
    });

    const finalize = (code, signal, spawnErr) => {
      if (job.finished) return;
      job.finished = true;
      if (job.killTimer) {
        clearTimeout(job.killTimer);
        job.killTimer = null;
      }
      if (job.tempFile) {
        job.tempFile.cleanup();
        job.tempFile = null;
      }
      job.child = null;
      this.activeWorkers = Math.max(0, this.activeWorkers - 1);

      branch.finishedAt = Date.now();
      branch.elapsedMs = branch.finishedAt - (branch.startedAt ?? branch.finishedAt);

      if (spec.mode === 'markdown') {
        branch.stdout = stdoutBuf;
      } else if (stdoutBuf.trim()) {
        try {
          this._handleWorldMessage(run, branchKey, JSON.parse(stdoutBuf.trim()));
        } catch {}
      }
      branch.stderr = stderrBuf;
      branch.exitCode = code;

      if (job.cancelled || run.cancelled) {
        branch.status = 'cancelled';
      } else if (spawnErr) {
        branch.status = 'error';
        branch.error = spawnErr.message;
      } else if (code !== 0) {
        branch.status = 'error';
        branch.error = stderrBuf.trim() || `Process exited with code ${code ?? 'null'}${signal ? ` (${signal})` : ''}`;
      } else {
        branch.status = 'done';
      }

      this._updateRunAggregateState(run);
      this._emit(run.id, {
        type: 'branch-done',
        branch: branchKey,
        branchStatus: branch.status,
        runStatus: run.status,
      });

      if (run.status === 'done' || run.status === 'error' || run.status === 'cancelled') {
        this._emit(run.id, { type: 'complete', runStatus: run.status });
      }

      this._pump();
    };

    child.on('error', (err) => finalize(null, null, err));
    child.on('close', (code, signal) => finalize(code, signal, null));
  }

  _handleWorldMessage(run, branchKey, msg) {
    const branch = run.branches[branchKey];
    if (!branch) return;
    if (msg.type === 'meta') {
      branch.meta = msg;
      this._emit(run.id, { type: 'meta', branch: branchKey, data: msg });
    } else if (msg.type === 'sample') {
      branch.samples.push(msg);
      branch.latestYear = msg.year;
      this._emit(run.id, { type: 'sample', branch: branchKey, data: msg });
    } else if (msg.type === 'done') {
      branch.summary = msg;
      this._emit(run.id, { type: 'world-done', branch: branchKey, finalHash: msg.finalHash, years: msg.years });
    }
  }

  _updateRunAggregateState(run) {
    const activeBranches = Object.values(run.branches).filter(Boolean);
    if (run.cancelled) {
      if (activeBranches.every((b) => b.status === 'cancelled' || b.status === 'done' || b.status === 'error')) {
        run.status = 'cancelled';
        if (!run.finishedAt) run.finishedAt = Date.now();
      }
      return;
    }

    const allDone = activeBranches.every((b) => b.status === 'done' || b.status === 'error' || b.status === 'cancelled');
    if (!allDone) {
      if (activeBranches.some((b) => b.status === 'running')) run.status = 'running';
      return;
    }

    run.finishedAt = Date.now();
    const errored = activeBranches.find((b) => b.status === 'error');
    if (errored) {
      run.status = 'error';
      run.error = errored.error;
    } else if (activeBranches.every((b) => b.status === 'done')) {
      run.status = 'done';
    } else {
      run.status = 'cancelled';
    }
  }

  cancel(runId) {
    const run = this.runs.get(runId);
    if (!run) return null;
    if (run.status === 'done' || run.status === 'error' || run.status === 'cancelled') {
      return this.serializeRun(run);
    }

    run.cancelled = true;
    run.status = 'cancelled';
    run.finishedAt = Date.now();

    for (const job of run.jobs) {
      job.cancelled = true;
      const qIdx = this.queue.indexOf(job);
      if (qIdx >= 0) {
        this.queue.splice(qIdx, 1);
        const branch = run.branches[job.branchKey];
        if (branch && branch.status === 'queued') {
          branch.status = 'cancelled';
          branch.finishedAt = Date.now();
        }
      }
      if (job.child && !job.finished) {
        try {
          job.child.kill('SIGTERM');
        } catch {}
        job.killTimer = setTimeout(() => {
          if (job.child && !job.finished) {
            try {
              job.child.kill('SIGKILL');
            } catch {}
          }
        }, 1200);
        job.killTimer.unref();
      }
      if (job.tempFile && !job.child) {
        job.tempFile.cleanup();
        job.tempFile = null;
      }
    }

    this._emit(run.id, { type: 'complete', runStatus: 'cancelled' });
    this._pump();
    return this.serializeRun(run);
  }

  cancelAll() {
    for (const runId of this.runs.keys()) {
      this.cancel(runId);
    }
  }
}

function createBranchState(key) {
  return {
    key,
    status: 'queued',
    startedAt: null,
    finishedAt: null,
    elapsedMs: 0,
    stdout: '',
    stderr: '',
    exitCode: null,
    error: null,
  };
}

function createWorldBranchState(key) {
  return {
    key,
    status: 'queued',
    startedAt: null,
    finishedAt: null,
    elapsedMs: 0,
    meta: null,
    latestYear: 0,
    samples: [],
    summary: null,
    stderr: '',
    exitCode: null,
    error: null,
  };
}

function serializeBranch(b) {
  if (!b) return null;
  return {
    key: b.key,
    status: b.status,
    startedAt: b.startedAt,
    finishedAt: b.finishedAt,
    elapsedMs: b.status === 'running' && b.startedAt ? Date.now() - b.startedAt : b.elapsedMs,
    stdout: b.stdout,
    stderr: b.stderr,
    exitCode: b.exitCode,
    error: b.error,
  };
}

function serializeWorldBranch(b) {
  if (!b) return null;
  return {
    key: b.key,
    status: b.status,
    startedAt: b.startedAt,
    finishedAt: b.finishedAt,
    elapsedMs: b.status === 'running' && b.startedAt ? Date.now() - b.startedAt : b.elapsedMs,
    meta: b.meta,
    latestYear: b.latestYear,
    samples: b.samples,
    summary: b.summary,
    stderr: b.stderr,
    exitCode: b.exitCode,
    error: b.error,
  };
}
