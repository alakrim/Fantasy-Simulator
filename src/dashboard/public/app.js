// Main browser application for the simulation's tuning dashboard.
// Pure ES modules, zero dependencies, zero external network calls.

import { escapeHtml, renderMarkdown } from './markdown.js';
import { renderBarChart, renderLineChart } from './charts.js';
import { computeShareGroupSum, formatProbabilityReadout, isProbabilityParam } from './probabilities.js';

const DRAFT_STORAGE_KEY = 'sim-dashboard-draft-v1';
const STATIC_BUNDLE = typeof window !== 'undefined' && window.__DASHBOARD_STATIC__ ? window.__DASHBOARD_STATIC__ : null;

// One colour per rank, lowest first; ranks past the list reuse its last colours.
const RANK_COLORS = ['#5c5346', '#7a6e5d', '#2b6b84', '#2f7d4d', '#c2781a', '#b33a2c', '#5a3d7a', '#3c4b6e', '#7b3b6b'];
const rankColor = (r) => RANK_COLORS[Math.min(r, RANK_COLORS.length - 1)];

const DEATH_COLORS = {
  age: '#787166',
  illness: '#c2781a',
  battle: '#b33a2c',
  trial: '#2b6b84',
  duel: '#7b3b6b',
  coup: '#9e4b2b',
  executed: '#3c4b6e',
};
const FALLBACK_COLORS = ['#3b7a6c', '#a85a32', '#4c5f8a', '#7c6f2f', '#8f3f5f'];

const NOTABILITY_LABELS = {
  0: 'Quiet',
  1: 'Local',
  2: 'Regional',
  3: 'Great',
};

const state = {
  activeTab: 'numbers',
  tuning: null, // { order, files, totals }
  draft: {}, // { [fileName]: { [paramId]: integerValue } }
  selectedFile: 'sim', // fileName or 'all'
  selectedGroup: null,
  searchQuery: '',
  filterMode: 'all', // all | placeholder | tuned | calibrated | hidden | changed

  experiments: [],
  selectedExperimentId: null,
  experimentForms: {}, // { [expId]: { args, flags } }
  experimentRuns: {}, // { [expId]: runObject }
  experimentRawMode: {}, // { [expId]: boolean }

  worldRun: null,
  worldLastHashBySeed: {}, // { [seed]: { hash, mode, years } }
  worldCompareView: 'overlay', // overlay | changed | saved
  worldChronicle: {
    minNotability: 1,
    kind: 'all',
    query: '',
    source: 'primary', // primary | saved | changed
    limit: 200,
  },
  chartHiddenKeys: {
    trained: new Set(),
    populace: new Set(),
    factions: new Set(),
    share: new Set(),
    wars: new Set(),
    deaths: new Set(),
  },

  queue: { maxWorkers: 1, activeWorkers: 0, queuedJobs: 0 },
  streams: new Map(), // runId -> EventSource
  tickTimer: null,
};

// ------------------------------------------------------------------ Helpers

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

function formatDuration(ms) {
  if (!ms || ms < 0) return '0.0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatDelta(delta) {
  return delta > 0 ? `+${delta}` : String(delta);
}

function showToast(message, variant = 'info') {
  const region = document.getElementById('toast-region');
  const node = document.createElement('div');
  node.className = `toast${variant === 'error' ? ' is-error' : variant === 'success' ? ' is-success' : ''}`;
  node.textContent = message;
  region.appendChild(node);
  setTimeout(() => {
    node.remove();
  }, 4200);
}

function setBanner(html, isError = false) {
  const el = document.getElementById('global-banner');
  if (!html) {
    el.hidden = true;
    el.innerHTML = '';
    el.classList.remove('is-error');
    return;
  }
  el.hidden = false;
  el.classList.toggle('is-error', isError);
  el.innerHTML = html;
}

// ------------------------------------------------------------------ Draft & tuned state

function loadDraftFromStorage() {
  try {
    const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveDraftToStorage() {
  try {
    const clean = getCleanOverrides();
    if (Object.keys(clean).length === 0) localStorage.removeItem(DRAFT_STORAGE_KEY);
    else localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(clean));
  } catch {}
}

function isParamTuned(_fileName, _id, param) {
  return param?.status === 'tuned';
}

function countTunedInFile(fileName) {
  if (!state.tuning) return 0;
  const files = fileName === 'all' ? state.tuning.order : [fileName];
  let count = 0;
  for (const name of files) {
    const f = state.tuning.files[name];
    for (const id of f.order) {
      if (isParamTuned(name, id, f.params[id])) count++;
    }
  }
  return count;
}

function reconcileDraftAgainstTuning(rawDraft) {
  const next = {};
  let dropped = 0;
  for (const [fileName, entries] of Object.entries(rawDraft ?? {})) {
    const file = state.tuning?.files?.[fileName];
    if (!file || !entries || typeof entries !== 'object') continue;
    for (const [id, val] of Object.entries(entries)) {
      const param = file.params[id];
      if (!param || typeof val !== 'number' || !Number.isInteger(val) || val < param.min || val > param.max) {
        dropped++;
        continue;
      }
      if (val !== param.value) {
        if (!next[fileName]) next[fileName] = {};
        next[fileName][id] = val;
      }
    }
  }
  state.draft = next;
  saveDraftToStorage();
  return dropped;
}

function getEffectiveValue(fileName, id) {
  const d = state.draft[fileName]?.[id];
  if (d !== undefined) return d;
  return state.tuning.files[fileName].params[id].value;
}

function isParamChanged(fileName, id) {
  const d = state.draft[fileName]?.[id];
  if (d === undefined) return false;
  return d !== state.tuning.files[fileName].params[id].value;
}

function setDraftValue(fileName, id, newValue) {
  const param = state.tuning?.files?.[fileName]?.params?.[id];
  if (!param) return false;
  if (typeof newValue !== 'number' || !Number.isInteger(newValue)) return false;
  if (newValue < param.min || newValue > param.max) return false;

  if (newValue === param.value) {
    if (state.draft[fileName]) {
      delete state.draft[fileName][id];
      if (Object.keys(state.draft[fileName]).length === 0) delete state.draft[fileName];
    }
  } else {
    if (!state.draft[fileName]) state.draft[fileName] = {};
    state.draft[fileName][id] = newValue;
  }
  saveDraftToStorage();
  updateUnsavedUi();
  return true;
}

function getCleanOverrides() {
  const out = {};
  for (const [fileName, entries] of Object.entries(state.draft)) {
    const file = state.tuning?.files?.[fileName];
    if (!file) continue;
    for (const [id, val] of Object.entries(entries)) {
      const param = file.params[id];
      if (param && val !== param.value) {
        if (!out[fileName]) out[fileName] = {};
        out[fileName][id] = val;
      }
    }
  }
  return out;
}

function getChangedList() {
  const list = [];
  if (!state.tuning) return list;
  for (const fileName of state.tuning.order) {
    const file = state.tuning.files[fileName];
    const edits = state.draft[fileName];
    if (!edits) continue;
    for (const id of file.order) {
      if (edits[id] === undefined) continue;
      const p = file.params[id];
      if (edits[id] === p.value) continue;
      list.push({
        file: fileName,
        path: file.path,
        id,
        label: p.label,
        unit: p.unit ?? '',
        min: p.min,
        max: p.max,
        oldValue: p.value,
        newValue: edits[id],
        delta: edits[id] - p.value,
      });
    }
  }
  return list;
}

function getCurrentHashes() {
  const hashes = {};
  if (!state.tuning) return hashes;
  for (const name of state.tuning.order) {
    hashes[name] = state.tuning.files[name].hash;
  }
  return hashes;
}

function countFileChanges(fileName) {
  if (fileName === 'all') return getChangedList().length;
  return Object.keys(state.draft[fileName] ?? {}).length;
}

function updateUnsavedUi() {
  const changes = getChangedList();
  const badge = document.getElementById('unsaved-badge');
  badge.textContent = String(changes.length);
  badge.classList.toggle('is-zero', changes.length === 0);

  const resetAllBtn = document.getElementById('btn-reset-all');
  resetAllBtn.hidden = changes.length === 0;

  const resetFileBtn = document.getElementById('btn-reset-file');
  const fileChangeCount = countFileChanges(state.selectedFile);
  resetFileBtn.hidden = state.selectedFile === 'all' || fileChangeCount === 0;
  if (!resetFileBtn.hidden) {
    resetFileBtn.textContent = `Reset ${state.selectedFile}.json (${fileChangeCount})`;
  }

  renderFileSidebar();
  renderGroupSidebar();
  renderWorldOverridesStrip();
  if (state.activeTab === 'experiments') {
    renderExperimentHeaderActions();
  }
}

function updateWorkerStatus(queue) {
  if (queue) state.queue = queue;
  const pill = document.getElementById('worker-status');
  const text = document.getElementById('worker-status-text');
  const { activeWorkers, maxWorkers, queuedJobs } = state.queue;
  const busy = activeWorkers > 0 || queuedJobs > 0;
  pill.classList.toggle('is-busy', busy);
  if (!busy) {
    text.textContent = `Idle (${maxWorkers} ${maxWorkers === 1 ? 'slot' : 'slots'})`;
  } else {
    text.textContent = queuedJobs > 0
      ? `Running ${activeWorkers}/${maxWorkers} · ${queuedJobs} queued`
      : `Running ${activeWorkers}/${maxWorkers}`;
  }
}

// ------------------------------------------------------------------ Tabs

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    const active = panel.id === `panel-${tab}`;
    panel.hidden = !active;
    panel.classList.toggle('is-active', active);
  });

  if (tab === 'experiments') {
    renderExperimentSidebar();
    renderExperimentDetail();
  } else if (tab === 'world') {
    renderWorldOverridesStrip();
    syncDefaultWorldMode();
    if (state.worldRun) renderWorldOutput();
  }
}

// ------------------------------------------------------------------ Tab 1: Numbers

function renderFileSidebar() {
  const list = document.getElementById('file-list');
  if (!state.tuning) return;

  const totalChanged = getChangedList().length;
  const totalTuned = countTunedInFile('all');
  const formatMeta = (total, placeholders, tunedCount) =>
    tunedCount > 0
      ? `${total} numbers · ${tunedCount} tuned`
      : `${total} numbers · ${placeholders} placeholders`;

  const items = [
    {
      key: 'all',
      name: 'All files',
      meta: formatMeta(state.tuning.totals.total, state.tuning.totals.placeholders, totalTuned),
      changed: totalChanged,
    },
    ...state.tuning.order.map((name) => {
      const f = state.tuning.files[name];
      return {
        key: name,
        name: `${name}.json`,
        meta: formatMeta(f.stats.total, f.stats.placeholders, countTunedInFile(name)),
        changed: countFileChanges(name),
      };
    }),
  ];

  list.innerHTML = items
    .map(
      (item) => `
      <li>
        <button type="button" class="file-btn${state.selectedFile === item.key ? ' is-active' : ''}" data-file="${escapeHtml(item.key)}" role="option" aria-selected="${state.selectedFile === item.key}">
          <span class="file-btn-top">
            <span class="file-btn-name">${escapeHtml(item.name)}</span>
            ${item.changed > 0 ? `<span class="changed-pill" title="${item.changed} unsaved changes">${item.changed}</span>` : ''}
          </span>
          <span class="file-btn-meta">${escapeHtml(item.meta)}</span>
        </button>
      </li>`,
    )
    .join('');

  list.querySelectorAll('.file-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedFile = btn.dataset.file;
      state.selectedGroup = null;
      renderNumbersTab();
    });
  });
}

function getVisibleGroupsForSidebar() {
  if (!state.tuning) return [];
  const fileNames = state.selectedFile === 'all' ? state.tuning.order : [state.selectedFile];
  const groups = [];
  for (const fileName of fileNames) {
    const f = state.tuning.files[fileName];
    for (const g of f.groups) {
      const changed = g.params.filter((id) => isParamChanged(fileName, id)).length;
      groups.push({
        key: `${fileName}:${g.id}`,
        fileName,
        groupId: g.id,
        count: g.params.length,
        changed,
      });
    }
  }
  return groups;
}

function renderGroupSidebar() {
  const ul = document.getElementById('group-list');
  const countLabel = document.getElementById('group-count-label');
  const groups = getVisibleGroupsForSidebar();
  countLabel.textContent = `${groups.length}`;

  ul.innerHTML =
    `<li>
      <button type="button" class="group-btn${state.selectedGroup === null ? ' is-active' : ''}" data-group="">
        <span class="group-btn-label">All groups</span>
        <span class="muted-small">${groups.reduce((a, g) => a + g.count, 0)}</span>
      </button>
    </li>` +
    groups
      .map(
        (g) => `
      <li>
        <button type="button" class="group-btn${state.selectedGroup === g.key ? ' is-active' : ''}" data-group="${escapeHtml(g.key)}">
          <span class="group-btn-label">${escapeHtml(state.selectedFile === 'all' ? `${g.fileName}.${g.groupId}` : g.groupId)}</span>
          <span class="group-btn-right">
            ${g.changed > 0 ? '<span class="dot-changed" title="Has unsaved changes"></span>' : ''}
            <span class="muted-small mono">${g.count}</span>
          </span>
        </button>
      </li>`,
      )
      .join('');

  ul.querySelectorAll('.group-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedGroup = btn.dataset.group || null;
      renderGroupSidebar();
      renderNumbersList();
    });
  });
}

function matchesFilter(fileName, id, param) {
  const tuned = isParamTuned(fileName, id, param);
  const calibrated = param.status === 'calibrated';
  if (state.filterMode === 'probability' && !isProbabilityParam(id, param)) return false;
  if (state.filterMode === 'placeholder' && (calibrated || tuned)) return false;
  if (state.filterMode === 'tuned' && !tuned) return false;
  if (state.filterMode === 'calibrated' && !calibrated) return false;
  if (state.filterMode === 'hidden' && !param.hidden) return false;
  if (state.filterMode === 'changed' && !isParamChanged(fileName, id)) return false;

  const q = state.searchQuery.trim().toLowerCase();
  if (!q) return true;
  const hay = `${fileName} ${id} ${param.label} ${param.hint ?? ''} ${param.note ?? ''} ${param.unit ?? ''}`.toLowerCase();
  return q.split(/\s+/).every((term) => hay.includes(term));
}

function renderNumbersList() {
  const container = document.getElementById('numbers-list');
  const summaryEl = document.getElementById('numbers-summary');
  const docBar = document.getElementById('file-doc-bar');
  if (!state.tuning) return;

  const hasQuery = state.searchQuery.trim().length > 0;
  const globalFilter =
    state.filterMode === 'probability' ||
    state.filterMode === 'tuned' ||
    state.filterMode === 'calibrated' ||
    state.filterMode === 'hidden' ||
    state.filterMode === 'changed';
  const spanAllFiles = hasQuery || globalFilter || state.selectedFile === 'all';
  if (state.selectedFile !== 'all' && !hasQuery && !globalFilter) {
    const f = state.tuning.files[state.selectedFile];
    docBar.hidden = false;
    const overrideNote =
      f.supportsOverrides === false
        ? `<div class="muted-small">Worker note: add <code>"${escapeHtml(f.name)}"</code> to <code>TUNING_FILES</code> in <code>tools/tuning-overrides.mjs</code> so unsaved edits reach experiments.</div>`
        : '';
    docBar.innerHTML = `
      <div><strong>${escapeHtml(f.title)}</strong> <span class="muted-small">· <code>${escapeHtml(f.path)}</code></span>${overrideNote}</div>
      ${f.doc ? `<div class="muted-small">Explained in <code>${escapeHtml(f.doc)}</code></div>` : ''}
    `;
  } else {
    docBar.hidden = true;
  }

  const fileNames = spanAllFiles ? state.tuning.order : [state.selectedFile];
  const matchedGroups = [];
  let shownParams = 0;
  let totalInScope = 0;

  for (const fileName of fileNames) {
    const file = state.tuning.files[fileName];
    for (const g of file.groups) {
      const groupKey = `${fileName}:${g.id}`;
      if (!hasQuery && !globalFilter && state.selectedGroup && state.selectedGroup !== groupKey) continue;
      totalInScope += g.params.length;
      const matchedIds = g.params.filter((id) => matchesFilter(fileName, id, file.params[id]));
      if (matchedIds.length > 0) {
        shownParams += matchedIds.length;
        matchedGroups.push({ fileName, file, groupId: g.id, allGroupIds: g.params, ids: matchedIds });
      }
    }
  }

  summaryEl.textContent =
    hasQuery || globalFilter
      ? `Showing ${shownParams} matches across all ${state.tuning.order.length} files`
      : `Showing ${shownParams} of ${totalInScope} numbers`;

  if (matchedGroups.length === 0) {
    const canBroaden = state.selectedFile !== 'all' || state.selectedGroup !== null || state.filterMode !== 'all';
    container.innerHTML = `
      <div class="card empty-state">
        <p>No tuning numbers match your current filter${state.searchQuery ? ` for “${escapeHtml(state.searchQuery)}”` : ''}.</p>
        ${canBroaden ? '<button id="btn-broaden-search" type="button" class="btn btn-subtle">Search across all files &amp; reset filters</button>' : ''}
      </div>
    `;
    const broadenBtn = document.getElementById('btn-broaden-search');
    if (broadenBtn) {
      broadenBtn.addEventListener('click', () => {
        state.selectedFile = 'all';
        state.selectedGroup = null;
        state.filterMode = 'all';
        document.querySelectorAll('.filter-row .chip').forEach((c) => {
          c.classList.toggle('is-active', c.dataset.filter === 'all');
        });
        renderNumbersTab();
      });
    }
    return;
  }

  container.innerHTML = matchedGroups
    .map(({ fileName, file, groupId, allGroupIds, ids }) => {
      const groupChanged = ids.filter((id) => isParamChanged(fileName, id)).length;
      const shareSum = computeShareGroupSum(file, allGroupIds, (gid) => getEffectiveValue(fileName, gid));
      const shareSumHtml = shareSum
        ? `<span class="share-sum-pill${shareSum.balanced ? '' : ' is-unbalanced'}">Shares total: ${shareSum.currentSum}%${shareSum.balanced ? '' : ' (target 100%)'}</span>`
        : '';

      const rowsHtml = ids
        .map((id) => {
          const p = file.params[id];
          const val = getEffectiveValue(fileName, id);
          const changed = val !== p.value;
          const calibrated = p.status === 'calibrated';
          const tuned = !calibrated && isParamTuned(fileName, id, p);
          const isPlaceholder = !calibrated && !tuned;
          const rowClasses = ['param-row'];
          if (isPlaceholder) rowClasses.push('is-placeholder');
          if (tuned) rowClasses.push('is-tuned');
          if (changed) rowClasses.push('is-changed');
          const unitHtml = p.unit ? `<span class="tag tag-unit">${escapeHtml(p.unit)}</span>` : '';
          const statusTag = calibrated
            ? '<span class="tag tag-calibrated">Calibrated</span>'
            : tuned
              ? '<span class="tag tag-tuned" title="Saved by you">Tuned</span>'
              : '<span class="tag tag-placeholder">Placeholder</span>';
          const hiddenTag = p.hidden ? '<span class="tag tag-hidden">Hidden law</span>' : '';
          const probText = formatProbabilityReadout(id, p, val);
          const probTag = probText ? `<span class="prob-readout">${escapeHtml(probText)}</span>` : '<span class="prob-readout" hidden></span>';
          const hintText = p.hint ?? p.note ?? '';
          const hintHtml = hintText ? `<div class="param-hint">${escapeHtml(hintText)}</div>` : '';
          const delta = val - p.value;

          return `
            <div class="${rowClasses.join(' ')}" data-file="${escapeHtml(fileName)}" data-id="${escapeHtml(id)}">
              <div class="param-info">
                <div class="param-label">${escapeHtml(p.label)}</div>
                ${hintHtml}
                <div class="param-meta">
                  <span class="param-id">${escapeHtml(id)}</span>
                  ${statusTag}
                  ${hiddenTag}
                  ${probTag}
                  ${unitHtml}
                </div>
              </div>
              <div class="param-controls">
                <div class="param-control-main">
                  <input class="param-slider" type="range" min="${p.min}" max="${p.max}" step="1" value="${val}" aria-label="${escapeHtml(p.label)} slider">
                  <input class="input input-num param-number" type="number" min="${p.min}" max="${p.max}" step="1" value="${val}" aria-label="${escapeHtml(p.label)} value">
                  <button type="button" class="btn btn-ghost btn-sm btn-row-reset" ${changed ? '' : 'hidden'}>Reset</button>
                </div>
                <div class="param-control-foot">
                  <span class="mono">Range ${p.min} to ${p.max}${p.unit ? ` ${escapeHtml(p.unit)}` : ''}</span>
                  <span class="param-diff-pill" ${changed ? '' : 'hidden'}>Saved ${p.value} (${formatDelta(delta)})</span>
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      return `
        <section class="param-group" data-group-file="${escapeHtml(fileName)}" data-group-id="${escapeHtml(groupId)}">
          <div class="param-group-header">
            <h3 class="param-group-title">
              <span class="param-group-id">${escapeHtml(groupId)}.*</span>
              <span class="param-group-file">${escapeHtml(file.path)} · ${ids.length}</span>
              ${shareSumHtml}
            </h3>
            <button type="button" class="btn btn-subtle btn-sm btn-group-reset" ${groupChanged > 0 ? '' : 'hidden'}>Reset group (${groupChanged})</button>
          </div>
          <div class="param-rows">${rowsHtml}</div>
        </section>
      `;
    })
    .join('');

  // Wire up interactive slider, number box and reset controls cleanly without full re-render flicker.
  container.querySelectorAll('.param-row').forEach((row) => {
    const fileName = row.dataset.file;
    const id = row.dataset.id;
    const param = state.tuning.files[fileName].params[id];
    const slider = row.querySelector('.param-slider');
    const numInput = row.querySelector('.param-number');
    const resetBtn = row.querySelector('.btn-row-reset');
    const diffPill = row.querySelector('.param-diff-pill');
    const probPill = row.querySelector('.prob-readout');

    const syncRowUi = (val) => {
      const changed = val !== param.value;
      row.classList.toggle('is-changed', changed);
      resetBtn.hidden = !changed;
      diffPill.hidden = !changed;
      if (changed) {
        diffPill.textContent = `Saved ${param.value} (${formatDelta(val - param.value)})`;
      }
      if (probPill) {
        const nextProb = formatProbabilityReadout(id, param, val);
        probPill.hidden = !nextProb;
        if (nextProb) probPill.textContent = nextProb;
      }
      numInput.classList.remove('is-invalid');
      updateGroupResetButton(row.closest('.param-group'));
    };

    slider.addEventListener('input', () => {
      const val = Number(slider.value);
      numInput.value = String(val);
      if (setDraftValue(fileName, id, val)) syncRowUi(val);
    });

    numInput.addEventListener('input', () => {
      const raw = numInput.value.trim();
      if (raw === '' || raw === '-') {
        numInput.classList.add('is-invalid');
        return;
      }
      const val = Number(raw);
      if (!Number.isInteger(val) || val < param.min || val > param.max) {
        numInput.classList.add('is-invalid');
        return;
      }
      slider.value = String(val);
      if (setDraftValue(fileName, id, val)) syncRowUi(val);
    });

    numInput.addEventListener('blur', () => {
      const raw = numInput.value.trim();
      const parsed = Number(raw);
      if (raw === '' || !Number.isFinite(parsed)) {
        const cur = getEffectiveValue(fileName, id);
        numInput.value = String(cur);
        numInput.classList.remove('is-invalid');
        return;
      }
      const clamped = Math.max(param.min, Math.min(param.max, Math.round(parsed)));
      numInput.value = String(clamped);
      slider.value = String(clamped);
      if (setDraftValue(fileName, id, clamped)) syncRowUi(clamped);
    });

    resetBtn.addEventListener('click', () => {
      slider.value = String(param.value);
      numInput.value = String(param.value);
      setDraftValue(fileName, id, param.value);
      syncRowUi(param.value);
      if (state.filterMode === 'changed') renderNumbersList();
    });
  });

  container.querySelectorAll('.btn-group-reset').forEach((btn) => {
    btn.addEventListener('click', () => {
      const section = btn.closest('.param-group');
      const fileName = section.dataset.groupFile;
      const groupId = section.dataset.groupId;
      const group = state.tuning.files[fileName].groups.find((g) => g.id === groupId);
      if (!group) return;
      for (const id of group.params) {
        setDraftValue(fileName, id, state.tuning.files[fileName].params[id].value);
      }
      renderNumbersList();
    });
  });
}

function updateGroupResetButton(section) {
  if (!section) return;
  const fileName = section.dataset.groupFile;
  const groupId = section.dataset.groupId;
  const file = state.tuning.files[fileName];
  const group = file.groups.find((g) => g.id === groupId);
  const btn = section.querySelector('.btn-group-reset');
  if (!group || !btn) return;
  const count = group.params.filter((id) => isParamChanged(fileName, id)).length;
  btn.hidden = count === 0;
  btn.textContent = `Reset group (${count})`;

  const sharePill = section.querySelector('.share-sum-pill');
  if (sharePill) {
    const sum = computeShareGroupSum(file, group.params, (gid) => getEffectiveValue(fileName, gid));
    if (sum) {
      sharePill.classList.toggle('is-unbalanced', !sum.balanced);
      sharePill.textContent = `Shares total: ${sum.currentSum}%${sum.balanced ? '' : ' (target 100%)'}`;
    }
  }
}

function renderNumbersTab() {
  updateUnsavedUi();
  renderNumbersList();
}

// ------------------------------------------------------------------ Tab 2: Experiments

function getExperimentFormValues(exp) {
  if (!state.experimentForms[exp.id]) {
    const args = {};
    for (const a of exp.args ?? []) {
      args[a.name] = a.kind === 'text-list' && Array.isArray(a.default) ? a.default.join(', ') : a.default;
    }
    const flags = {};
    for (const f of exp.flags ?? []) {
      flags[f.name] = f.kind ? f.default : false;
    }
    state.experimentForms[exp.id] = { args, flags };
  }
  return state.experimentForms[exp.id];
}

function renderExperimentSidebar() {
  const ul = document.getElementById('experiment-list');
  ul.innerHTML = state.experiments
    .map((exp) => {
      const run = state.experimentRuns[exp.id];
      const statusHtml = run
        ? `<span class="status-pill status-${escapeHtml(run.status)}">${escapeHtml(run.status)}</span>`
        : '';
      return `
        <li>
          <button type="button" class="exp-btn${state.selectedExperimentId === exp.id ? ' is-active' : ''}" data-exp-id="${escapeHtml(exp.id)}">
            <span class="exp-btn-top">
              <span class="exp-btn-title">${escapeHtml(exp.title)}</span>
              ${statusHtml}
            </span>
            <span class="exp-btn-desc">${escapeHtml(exp.measures)}</span>
            <span class="exp-btn-meta">
              <span class="mono">${escapeHtml(exp.id)}</span>
              <span>~${exp.seconds}s</span>
            </span>
          </button>
        </li>
      `;
    })
    .join('');

  ul.querySelectorAll('.exp-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedExperimentId = btn.dataset.expId;
      renderExperimentSidebar();
      renderExperimentDetail();
    });
  });
}

function renderOverridesStripHtml(diffs, prefixLabel = 'Changes in effect:') {
  if (!diffs || diffs.length === 0) return '';
  const shown = diffs.slice(0, 12);
  const more = diffs.length - shown.length;
  return `
    <strong>${escapeHtml(prefixLabel)}</strong>
    ${shown.map((d) => `<span class="override-chip">${escapeHtml(d.file)}.${escapeHtml(d.id)}: ${d.oldValue} → ${d.newValue}</span>`).join('')}
    ${more > 0 ? `<span class="muted-small">+${more} more</span>` : ''}
  `;
}

function renderExperimentHeaderActions() {
  const btnRun = document.getElementById('btn-exp-run');
  if (!btnRun) return;
  const changes = getChangedList();
  btnRun.textContent = changes.length > 0 ? `Run Saved vs Changed (${changes.length})` : 'Run Saved';
}

function renderExperimentDetail() {
  const pane = document.getElementById('experiment-detail');
  const exp = state.experiments.find((e) => e.id === state.selectedExperimentId);
  if (!exp) {
    pane.innerHTML = '<div class="card empty-state">Select an experiment on the left to configure and run it.</div>';
    return;
  }

  const formVals = getExperimentFormValues(exp);
  const run = state.experimentRuns[exp.id] ?? null;
  const isRunning = run && (run.status === 'queued' || run.status === 'running');
  const changes = getChangedList();
  const rawMode = Boolean(state.experimentRawMode[exp.id]);

  const argsHtml = (exp.args ?? [])
    .map((a) => {
      const val = formVals.args[a.name] ?? '';
      if (a.kind === 'integer') {
        return `
          <div class="field field-sm">
            <label for="exp-arg-${escapeHtml(a.name)}">${escapeHtml(a.name)} <span class="muted-small">(${a.min}–${a.max})</span></label>
            <input id="exp-arg-${escapeHtml(a.name)}" class="input input-num exp-arg-input" data-arg="${escapeHtml(a.name)}" data-kind="integer" type="number" min="${a.min}" max="${a.max}" step="1" value="${escapeHtml(val)}">
          </div>
        `;
      }
      if (a.kind === 'text-list') {
        return `
          <div class="field field-wide">
            <label for="exp-arg-${escapeHtml(a.name)}">${escapeHtml(a.name)} <span class="muted-small">(comma-separated)</span></label>
            <input id="exp-arg-${escapeHtml(a.name)}" class="input exp-arg-input" data-arg="${escapeHtml(a.name)}" data-kind="text-list" type="text" value="${escapeHtml(val)}">
          </div>
        `;
      }
      return `
        <div class="field">
          <label for="exp-arg-${escapeHtml(a.name)}">${escapeHtml(a.name)}</label>
          <input id="exp-arg-${escapeHtml(a.name)}" class="input exp-arg-input" data-arg="${escapeHtml(a.name)}" data-kind="text" type="text" value="${escapeHtml(val)}">
        </div>
      `;
    })
    .join('');

  const flagsHtml = (exp.flags ?? [])
    .map((f) => {
      const val = formVals.flags[f.name];
      if (!f.kind) {
        return `
          <div class="field">
            <label>&nbsp;</label>
            <label class="checkbox-field" title="${escapeHtml(f.meaning ?? '')}">
              <input type="checkbox" class="exp-flag-input" data-flag="${escapeHtml(f.name)}" data-kind="bool" ${val ? 'checked' : ''}>
              <span><code>${escapeHtml(f.name)}</code> ${escapeHtml(f.meaning ?? '')}</span>
            </label>
          </div>
        `;
      }
      return `
        <div class="field field-sm">
          <label for="exp-flag-${escapeHtml(f.name)}" title="${escapeHtml(f.meaning ?? '')}">${escapeHtml(f.name)} <span class="muted-small">(${f.min}–${f.max})</span></label>
          <input id="exp-flag-${escapeHtml(f.name)}" class="input input-num exp-flag-input" data-flag="${escapeHtml(f.name)}" data-kind="integer" type="number" min="${f.min}" max="${f.max}" step="1" value="${escapeHtml(val ?? f.default)}">
        </div>
      `;
    })
    .join('');

  const activeStripHtml =
    changes.length > 0
      ? `<div class="overrides-strip">${renderOverridesStripHtml(changes, 'Your unsaved edits will be tested side-by-side:')}</div>`
      : `<div class="alert" style="margin-top:12px">No unsaved changes right now. Change any number in the <strong>Numbers</strong> tab to compare Saved vs Changed side by side.</div>`;

  pane.innerHTML = `
    <div class="card">
      <div class="exp-header">
        <div>
          <h2 class="section-title">${escapeHtml(exp.title)}</h2>
          <p class="section-desc">${escapeHtml(exp.measures)}</p>
          <p class="muted-small" style="margin:6px 0 0">
            Script: <code>${escapeHtml(exp.file)}</code> · Doc: <code>${escapeHtml(exp.doc)}</code> · Typical time: ~${exp.seconds}s per side
          </p>
        </div>
        <div class="toolbar-meta-actions">
          <button id="btn-exp-defaults" class="btn btn-ghost btn-sm" type="button">Reset args</button>
          <button id="btn-exp-cancel" class="btn btn-danger-ghost" type="button" ${isRunning ? '' : 'hidden'}>Cancel run</button>
          <button id="btn-exp-run" class="btn btn-primary" type="button" ${isRunning || STATIC_BUNDLE ? 'disabled' : ''} ${STATIC_BUNDLE ? 'title="Live script runs require the local Node dashboard or an AI worker"' : ''}>
            ${STATIC_BUNDLE ? 'Run locally or via AI' : changes.length > 0 ? `Run Saved vs Changed (${changes.length})` : 'Run Saved'}
          </button>
        </div>
      </div>

      ${argsHtml || flagsHtml ? `<form id="exp-args-form" class="exp-args-form">${argsHtml}${flagsHtml}</form>` : ''}
      ${activeStripHtml}
    </div>

    <div id="exp-results-region">${STATIC_BUNDLE ? `<div class="card"><div class="alert"><strong>Standalone link mode:</strong> This view lists all ${state.experiments.length} experiments and their arguments from <code>tools/experiments.json</code>. To run <code>${escapeHtml(exp.file)}</code> with your changed numbers, click <strong>Review &amp; Export</strong> and paste your changes to an AI worker, or double-click <code>Open-Tuning-Dashboard.bat</code> / <code>.command</code> locally.</div></div>` : renderExperimentRunHtml(exp, run, rawMode)}</div>
  `;

  pane.querySelectorAll('.exp-arg-input').forEach((input) => {
    input.addEventListener('input', () => {
      formVals.args[input.dataset.arg] = input.dataset.kind === 'integer' ? Number(input.value) : input.value;
    });
  });

  pane.querySelectorAll('.exp-flag-input').forEach((input) => {
    input.addEventListener('change', () => {
      formVals.flags[input.dataset.flag] = input.dataset.kind === 'bool' ? input.checked : Number(input.value);
    });
  });

  const argsForm = document.getElementById('exp-args-form');
  if (argsForm) {
    argsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!isRunning) startSelectedExperiment(exp);
    });
  }

  document.getElementById('btn-exp-defaults').addEventListener('click', () => {
    delete state.experimentForms[exp.id];
    renderExperimentDetail();
  });

  document.getElementById('btn-exp-run').addEventListener('click', () => startSelectedExperiment(exp));

  const cancelBtn = document.getElementById('btn-exp-cancel');
  cancelBtn.addEventListener('click', () => {
    if (run) cancelRun(run.id);
  });

  const rawToggle = document.getElementById('btn-exp-raw-toggle');
  if (rawToggle) {
    rawToggle.addEventListener('click', () => {
      state.experimentRawMode[exp.id] = !state.experimentRawMode[exp.id];
      renderExperimentDetail();
    });
  }
}

function renderExperimentRunHtml(exp, run, rawMode) {
  if (!run) {
    return `<div class="card empty-state">Click <strong>Run</strong> above to run <code>${escapeHtml(exp.file)}</code>. You can start several experiments in parallel and switch between them.</div>`;
  }

  const hasChanged = Boolean(run.changed);
  const runOverridesBanner =
    run.diffs && run.diffs.length > 0
      ? `<div class="overrides-strip" style="margin:0">${renderOverridesStripHtml(run.diffs, 'Overrides used in this run:')}</div>`
      : '';

  const renderBranchPane = (label, branch, compareBranch) => {
    const status = branch.status;
    const timeStr = formatDuration(branch.elapsedMs);
    let bodyHtml = '';
    if (status === 'queued') {
      bodyHtml = '<div class="empty-state">Queued — waiting for an open worker slot…</div>';
    } else if (status === 'running') {
      bodyHtml = `<div class="empty-state">Running script… <span class="mono">${timeStr}</span></div>`;
    } else if (status === 'cancelled') {
      bodyHtml = '<div class="alert alert-warning">Run cancelled.</div>';
    } else if (status === 'error') {
      bodyHtml = `<div class="alert alert-danger"><strong>Run failed</strong><pre class="md-pre">${escapeHtml(branch.error || branch.stderr || 'Unknown error')}</pre></div>`;
    } else if (rawMode) {
      bodyHtml = `<pre class="md-pre">${escapeHtml(branch.stdout || '(no output)')}</pre>`;
    } else {
      const compareMd = compareBranch && compareBranch.status === 'done' ? compareBranch.stdout : null;
      bodyHtml = renderMarkdown(branch.stdout || '(no output)', compareMd);
    }

    return `
      <div class="result-pane">
        <div class="result-pane-header">
          <div class="result-pane-title">
            <span>${escapeHtml(label)}</span>
            <span class="status-pill status-${escapeHtml(status)}">${escapeHtml(status)}</span>
          </div>
          <span class="mono muted-small">${timeStr}</span>
        </div>
        <div class="result-pane-body">${bodyHtml}</div>
      </div>
    `;
  };

  return `
    ${runOverridesBanner}
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <div class="muted-small">
        Run <span class="mono">${escapeHtml(run.id)}</span> · Status: <strong>${escapeHtml(run.status)}</strong> · Total elapsed: <span class="mono">${formatDuration(run.elapsedMs)}</span>
        ${hasChanged && run.saved.status === 'done' && run.changed.status === 'done' ? ' · Changed table cells are highlighted.' : ''}
      </div>
      <button id="btn-exp-raw-toggle" type="button" class="btn btn-ghost btn-sm">${rawMode ? 'Show rendered tables' : 'Show raw markdown'}</button>
    </div>
    <div class="compare-grid${hasChanged ? '' : ' is-single'}">
      ${renderBranchPane('Saved (on disk)', run.saved, null)}
      ${hasChanged ? renderBranchPane('Changed (with your edits)', run.changed, run.saved) : ''}
    </div>
  `;
}

async function startSelectedExperiment(exp) {
  const formVals = getExperimentFormValues(exp);
  try {
    const res = await apiJson('/api/experiments/run', {
      method: 'POST',
      body: JSON.stringify({
        experimentId: exp.id,
        args: formVals.args,
        flags: formVals.flags,
        overrides: getCleanOverrides(),
      }),
    });
    state.experimentRuns[exp.id] = res.run;
    updateWorkerStatus(res.queue);
    renderExperimentSidebar();
    renderExperimentDetail();
    subscribeToRun(res.run.id, 'experiment', exp.id);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ------------------------------------------------------------------ Tab 3: One World

function syncDefaultWorldMode() {
  const select = document.getElementById('world-mode');
  if (!select || select.dataset.userTouched === '1') return;
  const hasChanges = getChangedList().length > 0;
  select.value = hasChanges ? 'compare' : 'saved';
}

function renderWorldOverridesStrip() {
  const strip = document.getElementById('world-overrides-strip');
  if (!strip) return;
  const changes = getChangedList();
  if (changes.length === 0) {
    strip.hidden = true;
    strip.innerHTML = '';
    return;
  }
  strip.hidden = false;
  strip.innerHTML = renderOverridesStripHtml(changes, 'Unsaved edits ready for Changed / Compare mode:');
}

async function startWorldRun(ev) {
  ev.preventDefault();
  const seed = document.getElementById('world-seed').value.trim();
  const years = Number(document.getElementById('world-years').value);
  const mode = document.getElementById('world-mode').value;

  try {
    const res = await apiJson('/api/world/run', {
      method: 'POST',
      body: JSON.stringify({
        seed,
        years,
        stepYears: 10,
        mode,
        overrides: mode === 'saved' ? {} : getCleanOverrides(),
      }),
    });
    state.worldRun = res.run;
    state.worldChronicle.limit = 200;
    state.worldChronicle.kind = 'all';
    updateWorkerStatus(res.queue);
    updateWorldRunControls();
    renderWorldOutput();
    subscribeToRun(res.run.id, 'world', null);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function updateWorldRunControls() {
  const run = state.worldRun;
  const active = run && (run.status === 'queued' || run.status === 'running');
  document.getElementById('btn-world-run').disabled = Boolean(active);
  document.getElementById('btn-world-cancel').hidden = !active;

  const progWrap = document.getElementById('world-progress-wrap');
  const progLabel = document.getElementById('world-progress-label');
  const progTime = document.getElementById('world-progress-time');
  const progBar = document.getElementById('world-progress-bar');

  if (!run || !active) {
    progWrap.hidden = true;
    return;
  }
  progWrap.hidden = false;
  const branches = [run.saved, run.changed].filter(Boolean);
  const pct =
    branches.reduce((acc, b) => acc + Math.min(1, (b.latestYear ?? 0) / Math.max(1, run.years)), 0) /
    Math.max(1, branches.length);
  const maxYear = Math.max(...branches.map((b) => b.latestYear ?? 0));
  progLabel.textContent =
    run.status === 'queued'
      ? 'Queued — waiting for worker slot…'
      : `Simulating "${run.seed}" · Year ${maxYear} of ${run.years}…`;
  progTime.textContent = formatDuration(run.elapsedMs);
  progBar.style.width = `${Math.round(pct * 100)}%`;
}

function getPrimaryWorldBranch(run) {
  if (!run) return null;
  if (run.mode === 'compare') {
    return run.changed ?? run.saved;
  }
  return run.changed ?? run.saved;
}

function renderWorldOutput() {
  const root = document.getElementById('world-output');
  const run = state.worldRun;
  if (!run) {
    root.innerHTML = '<div class="card empty-state">Run a world above to see its rank pyramid, factions, wars, deaths by cause, chronicle and state hash.</div>';
    return;
  }

  if (run.status === 'error') {
    root.innerHTML = `<div class="card"><div class="alert alert-danger"><strong>World run failed:</strong> ${escapeHtml(run.error || 'Unknown error')}</div></div>`;
    return;
  }

  const primary = getPrimaryWorldBranch(run);
  const compareSaved = run.mode === 'compare' ? run.saved : null;
  const isCompare = Boolean(run.mode === 'compare' && run.saved && run.changed);

  const samples = primary?.samples ?? [];
  const latest = samples[samples.length - 1] ?? null;
  const savedLatest = compareSaved?.samples?.[compareSaved.samples.length - 1] ?? null;
  const rankNames = primary?.meta?.rankNames ?? ['Untrained', 'Novice', 'Trained', 'Adept', 'Expert', 'Master', 'Grandmaster'];

  const hash = primary?.summary?.finalHash ?? latest?.hash ?? null;
  const savedHash = compareSaved?.summary?.finalHash ?? savedLatest?.hash ?? null;

  let hashBadge = '';
  if (hash && run.status === 'done') {
    if (isCompare && savedHash) {
      hashBadge =
        hash === savedHash
          ? '<span class="tag tag-calibrated">Saved and Changed hashes match (identical world)</span>'
          : '<span class="tag tag-placeholder">Hashes differ (your edits changed history)</span>';
    } else if (run.prevHashCheck === 'match') {
      hashBadge = '<span class="tag tag-calibrated">Matches previous run hash ✓</span>';
    } else if (run.prevHashCheck === 'diff') {
      hashBadge = '<span class="tag tag-placeholder">Differs from previous run on this seed</span>';
    }
  }

  const deltaNote = (cur, prev, suffix = '') => {
    if (!isCompare || prev === null || prev === undefined || cur === null || cur === undefined) return '';
    const d = cur - prev;
    return ` (Saved: ${prev}${suffix}, ${formatDelta(d)}${suffix})`;
  };

  root.innerHTML = `
    ${run.diffs?.length ? `<div class="overrides-strip" style="margin:0">${renderOverridesStripHtml(run.diffs, 'Overrides active in Changed run:')}</div>` : ''}

    <div class="hash-bar">
      <div class="hash-group">
        <strong>World "${escapeHtml(run.seed)}"</strong>
        <span class="muted-small">${run.years} years · ${isCompare ? 'Saved vs Changed' : run.mode === 'changed' ? 'Changed numbers' : 'Saved numbers'}</span>
        <span class="status-pill status-${escapeHtml(run.status)}">${escapeHtml(run.status)}</span>
      </div>
      <div class="hash-group">
        ${isCompare && savedHash ? `<span class="muted-small">Saved hash:</span> <code class="hash-code">${escapeHtml(savedHash)}</code>` : ''}
        <span class="muted-small">${isCompare ? 'Changed hash:' : 'Last state hash:'}</span>
        <code id="world-hash-code" class="hash-code">${escapeHtml(hash ?? 'pending…')}</code>
        ${hash ? '<button id="btn-copy-hash" type="button" class="btn btn-ghost btn-sm">Copy</button>' : ''}
        ${hashBadge}
      </div>
    </div>

    ${
      latest
        ? `
      <div class="kpi-strip">
        <div class="kpi-card">
          <div class="kpi-label">Ranked Alive (Y${latest.year})</div>
          <div class="kpi-value">${latest.rankedAlive.toLocaleString()}</div>
          <div class="kpi-sub">${escapeHtml(rankNames[latest.trainedRank] ?? 'Trained')}: ${latest.ranks[latest.trainedRank]}${deltaNote(latest.ranks[latest.trainedRank], savedLatest?.ranks?.[latest.trainedRank])}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Unranked Alive</div>
          <div class="kpi-value">${latest.ranks[0].toLocaleString()}</div>
          <div class="kpi-sub">Total people: ${latest.totalAlive.toLocaleString()}${deltaNote(latest.totalAlive, savedLatest?.totalAlive)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Factions Alive</div>
          <div class="kpi-value">${latest.factions.total}</div>
          <div class="kpi-sub">${latest.factions.family} families · ${latest.factions.order} orders · ${latest.factions.company} companies</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Largest County Share</div>
          <div class="kpi-value">${latest.counties.largestShare}%</div>
          <div class="kpi-sub">${escapeHtml(latest.counties.largestFaction ?? 'None')} (${latest.counties.largest}/${latest.counties.total})${deltaNote(latest.counties.largestShare, savedLatest?.counties?.largestShare, '%')}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Above ${escapeHtml(rankNames[latest.trainedRank] ?? 'Trained')}</div>
          <div class="kpi-value">${latest.ranks.slice(latest.trainedRank + 1).reduce((a, b) => a + b, 0)}</div>
          <div class="kpi-sub">${latest.ranks.map((n, r) => (r > latest.trainedRank ? `${escapeHtml(rankNames[r] ?? String(r))} ${n}` : '')).filter(Boolean).join(' · ')}</div>
        </div>
      </div>
    `
        : ''
    }

    <div class="charts-grid">
      <div id="chart-ranked" class="chart-card is-wide"></div>
      <div id="chart-unranked" class="chart-card"></div>
      <div id="chart-factions" class="chart-card"></div>
      <div id="chart-share" class="chart-card"></div>
      <div id="chart-wars" class="chart-card"></div>
      <div id="chart-deaths" class="chart-card is-wide"></div>
    </div>

    <div id="world-factions-card" class="card" hidden></div>
    <div id="world-chronicle-card" class="card" hidden></div>
  `;

  const copyBtn = document.getElementById('btn-copy-hash');
  if (copyBtn && hash) {
    copyBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(hash).then(
        () => showToast(`Copied state hash ${hash}`, 'success'),
        () => showToast(`State hash: ${hash}`),
      );
    });
  }

  renderWorldCharts(run, primary, compareSaved, rankNames);
  renderWorldFactionsTable(primary, compareSaved, rankNames);
  renderWorldChronicle(run, primary, compareSaved);
}

function renderWorldCharts(run, primary, compareSaved, rankNames) {
  const samples = primary?.samples ?? [];
  const savedSamples = compareSaved?.samples ?? [];
  const xValues = samples.map((s) => s.year);
  const isCompare = Boolean(compareSaved && savedSamples.length > 0);
  const latest = samples[samples.length - 1];

  // 1. Rank pyramid: ranks 1 and up (rank 0 kept apart: it outnumbers the rest)
  const rankSeries = [];
  for (let r = 1; r < (latest ? latest.ranks.length : rankNames.length); r++) {
    rankSeries.push({
      key: `rank-${r}`,
      label: rankNames[r],
      color: rankColor(r),
      values: samples.map((s) => s.ranks[r]),
      latest: latest ? latest.ranks[r] : null,
    });
    if (isCompare) {
      const sLast = savedSamples[savedSamples.length - 1];
      rankSeries.push({
        key: `saved-rank-${r}`,
        label: `${rankNames[r]} (Saved)`,
        color: rankColor(r),
        dashed: true,
        values: xValues.map((yr) => savedSamples.find((s) => s.year === yr)?.ranks[r] ?? null),
        latest: sLast ? sLast.ranks[r] : null,
      });
    }
  }
  renderLineChart(
    document.getElementById('chart-ranked'),
    {
      title: 'Rank Pyramid',
      subtitle: isCompare
        ? 'Solid = Changed · Dashed = Saved · Click any rank in the legend to isolate it'
        : 'People alive at each rank every 10 years (rank 0 shown separately below)',
      xValues,
      series: rankSeries,
      yLabel: 'People',
      height: 260,
    },
    state.chartHiddenKeys.trained,
  );

  // 2. Rank 0 (kept separate because it outnumbers the ranked)
  const unrankedSeries = [
    {
      key: 'unranked',
      label: isCompare ? 'Unranked (Changed)' : 'Unranked',
      color: rankColor(0),
      values: samples.map((s) => s.ranks[0]),
      latest: latest ? latest.ranks[0] : null,
    },
  ];
  if (isCompare) {
    const sLast = savedSamples[savedSamples.length - 1];
    unrankedSeries.push({
      key: 'unranked-saved',
      label: 'Unranked (Saved)',
      color: rankColor(0),
      dashed: true,
      values: xValues.map((yr) => savedSamples.find((s) => s.year === yr)?.ranks[0] ?? null),
      latest: sLast ? sLast.ranks[0] : null,
    });
  }
  renderLineChart(
    document.getElementById('chart-unranked'),
    {
      title: 'Unranked People',
      subtitle: 'People at rank 0 alive in households',
      xValues,
      series: unrankedSeries,
      yLabel: 'People',
      height: 225,
    },
    state.chartHiddenKeys.populace,
  );

  // 3. Factions & families alive
  const factionSeries = [
    {
      key: 'factions-total',
      label: isCompare ? 'All factions (Changed)' : 'All factions',
      color: '#1e1c18',
      values: samples.map((s) => s.factions.total),
      latest: latest ? latest.factions.total : null,
    },
    {
      key: 'factions-family',
      label: isCompare ? 'Families (Changed)' : 'Families',
      color: '#2f7d4d',
      values: samples.map((s) => s.factions.family),
      latest: latest ? latest.factions.family : null,
    },
    {
      key: 'factions-order',
      label: 'Orders',
      color: '#2b6b84',
      values: samples.map((s) => s.factions.order),
      latest: latest ? latest.factions.order : null,
    },
    {
      key: 'factions-merc',
      label: 'Companies',
      color: '#c2781a',
      values: samples.map((s) => s.factions.company),
      latest: latest ? latest.factions.company : null,
    },
  ];
  if (isCompare) {
    const sLast = savedSamples[savedSamples.length - 1];
    factionSeries.push(
      {
        key: 'saved-factions-total',
        label: 'All factions (Saved)',
        color: '#1e1c18',
        dashed: true,
        values: xValues.map((yr) => savedSamples.find((s) => s.year === yr)?.factions.total ?? null),
        latest: sLast ? sLast.factions.total : null,
      },
      {
        key: 'saved-factions-family',
        label: 'Families (Saved)',
        color: '#2f7d4d',
        dashed: true,
        values: xValues.map((yr) => savedSamples.find((s) => s.year === yr)?.factions.family ?? null),
        latest: sLast ? sLast.factions.family : null,
      },
    );
  }
  renderLineChart(
    document.getElementById('chart-factions'),
    {
      title: 'Factions and Families Alive',
      subtitle: 'Active organizations over time',
      xValues,
      series: factionSeries,
      yLabel: 'Factions',
      height: 225,
    },
    state.chartHiddenKeys.factions,
  );

  // 4. Largest faction's share of counties (%)
  const shareSeries = [
    {
      key: 'largest-share',
      label: isCompare ? 'Largest faction share (Changed)' : 'Largest faction share',
      color: '#b33a2c',
      values: samples.map((s) => s.counties.largestShare),
      latest: latest ? `${latest.counties.largestShare}%` : null,
    },
  ];
  if (isCompare) {
    const sLast = savedSamples[savedSamples.length - 1];
    shareSeries.push({
      key: 'saved-largest-share',
      label: 'Largest faction share (Saved)',
      color: '#b33a2c',
      dashed: true,
      values: xValues.map((yr) => savedSamples.find((s) => s.year === yr)?.counties.largestShare ?? null),
      latest: sLast ? `${sLast.counties.largestShare}%` : null,
    });
  }
  renderLineChart(
    document.getElementById('chart-share'),
    {
      title: "Largest Faction's Share of Counties",
      subtitle: 'Percent of all counties held by the single largest power (60%+ is hegemony)',
      xValues,
      series: shareSeries,
      yLabel: 'Share',
      yUnit: '%',
      forcedYMax: 100,
      height: 225,
    },
    state.chartHiddenKeys.share,
  );

  // 5. Wars declared & counties taken per decade
  const decadeSamples = samples.filter((s) => s.windowYears > 0);
  const decadeLabels = decadeSamples.map((s) => s.year);
  renderBarChart(
    document.getElementById('chart-wars'),
    {
      title: 'Wars Declared & Counties Taken per Decade',
      subtitle: isCompare ? 'Showing Changed run per 10-year window' : 'Per 10-year window',
      labels: decadeLabels,
      stacked: false,
      series: [
        {
          key: 'wars',
          label: 'Wars declared',
          color: '#b33a2c',
          values: decadeSamples.map((s) => s.decadeWars),
          latest: decadeSamples.reduce((a, s) => a + s.decadeWars, 0),
        },
        {
          key: 'counties-taken',
          label: 'Counties taken',
          color: '#c2781a',
          values: decadeSamples.map((s) => s.decadeCountiesTaken),
          latest: decadeSamples.reduce((a, s) => a + s.decadeCountiesTaken, 0),
        },
      ],
      yLabel: 'Count',
      height: 225,
    },
    state.chartHiddenKeys.wars,
  );

  // 6. Deaths by cause per decade
  const causeSet = new Set();
  for (const s of decadeSamples) {
    for (const c of Object.keys(s.decadeDeaths ?? {})) causeSet.add(c);
  }
  const causes = [...causeSet].sort((a, b) => {
    const order = ['age', 'illness', 'battle', 'trial', 'duel', 'coup', 'executed'];
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.localeCompare(b);
  });
  const deathSeries = causes.map((cause, idx) => ({
    key: `death-${cause}`,
    label: cause[0].toUpperCase() + cause.slice(1),
    color: DEATH_COLORS[cause] ?? FALLBACK_COLORS[idx % FALLBACK_COLORS.length],
    values: decadeSamples.map((s) => s.decadeDeaths?.[cause] ?? 0),
    latest: decadeSamples.reduce((a, s) => a + (s.decadeDeaths?.[cause] ?? 0), 0),
  }));

  renderBarChart(
    document.getElementById('chart-deaths'),
    {
      title: 'Deaths by Cause per Decade',
      subtitle: isCompare
        ? 'Showing Changed run stacked deaths per decade (click a cause in the legend to toggle it)'
        : 'Stacked deaths per 10-year window (click any cause in the legend to toggle it)',
      labels: decadeLabels,
      stacked: true,
      series: deathSeries,
      yLabel: 'Deaths',
      height: 250,
    },
    state.chartHiddenKeys.deaths,
  );
}

function renderWorldFactionsTable(primary, compareSaved, rankNames) {
  const card = document.getElementById('world-factions-card');
  const summary = primary?.summary;
  if (!summary) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const totalCounties = primary.meta?.counties ?? 75;
  const rows = summary.factions
    .map((f) => {
      const share = totalCounties > 0 ? Math.floor((f.counties * 100) / totalCounties) : 0;
      const wars = f.atWarWith.length ? escapeHtml(f.atWarWith.join(', ')) : '<span class="muted-small">—</span>';
      return `
        <tr>
          <td><strong>${escapeHtml(f.name)}</strong></td>
          <td>${escapeHtml(f.kind)}</td>
          <td class="align-right">${f.founded}</td>
          <td class="align-right">${f.counties} (${share}%)</td>
          <td class="align-right">${f.members}</td>
          <td>${escapeHtml(rankNames[f.bestRank] ?? String(f.bestRank))}</td>
          <td>${escapeHtml(f.leaderName)}</td>
          <td>${wars}</td>
        </tr>
      `;
    })
    .join('');

  card.innerHTML = `
    <div class="chart-header" style="margin-bottom:10px">
      <h3 class="chart-title">Active Factions at Year ${summary.years}</h3>
      <p class="chart-subtitle">${summary.factions.length} surviving · ${summary.endedFactionsCount} fallen during the run${compareSaved?.summary ? ` (Saved had ${compareSaved.summary.factions.length} surviving)` : ''}</p>
    </div>
    <div class="md-table-wrap">
      <table class="md-table">
        <thead>
          <tr>
            <th>Faction</th>
            <th>Kind</th>
            <th class="align-right">Founded</th>
            <th class="align-right">Counties</th>
            <th class="align-right">Members</th>
            <th>Highest Rank</th>
            <th>Leader</th>
            <th>At War With</th>
          </tr>
        </thead>
        <tbody>${rows || '<tr><td colspan="8" class="empty-state">No surviving factions.</td></tr>'}</tbody>
      </table>
    </div>
  `;
}

function renderWorldChronicle(run, primary, compareSaved) {
  const card = document.getElementById('world-chronicle-card');
  const summary = primary?.summary;
  if (!summary) {
    card.hidden = true;
    return;
  }
  card.hidden = false;

  const activeBranch =
    run.mode === 'compare' && state.worldChronicle.source === 'saved' && compareSaved?.summary
      ? compareSaved
      : primary;
  const activeSummary = activeBranch.summary;
  const allEvents = activeSummary.chronicle ?? [];

  const q = state.worldChronicle.query.trim().toLowerCase();
  const minN = state.worldChronicle.minNotability;
  const kindFilter = state.worldChronicle.kind;

  const filtered = allEvents.filter((e) => {
    if (e.notability < minN) return false;
    if (kindFilter !== 'all' && e.kind !== kindFilter) return false;
    if (q) {
      const hay = `year ${e.year} ${e.kind} ${e.text} ${e.why}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const visible = filtered.slice(0, state.worldChronicle.limit);
  const kindOptions = [
    `<option value="all"${kindFilter === 'all' ? ' selected' : ''}>All event kinds (${allEvents.length})</option>`,
    ...(activeSummary.chronicleKinds ?? []).map(
      (k) => `<option value="${escapeHtml(k.kind)}"${kindFilter === k.kind ? ' selected' : ''}>${escapeHtml(k.kind)} (${k.count})</option>`,
    ),
  ].join('');

  const sourceToggleHtml =
    run.mode === 'compare' && compareSaved?.summary
      ? `
      <select id="chronicle-source" class="input select" style="width:auto" aria-label="Choose chronicle run">
        <option value="primary"${state.worldChronicle.source !== 'saved' ? ' selected' : ''}>Changed chronicle</option>
        <option value="saved"${state.worldChronicle.source === 'saved' ? ' selected' : ''}>Saved chronicle</option>
      </select>
    `
      : '';

  const listHtml = visible
    .map(
      (e) => `
      <li class="chronicle-item">
        <span class="chronicle-year">Year ${e.year}</span>
        <span class="chronicle-kind" title="${escapeHtml(e.kind)}">${escapeHtml(e.kind)}</span>
        <span class="chronicle-text">
          ${escapeHtml(e.text)}
          ${e.why ? `<span class="chronicle-why">(${escapeHtml(e.why)})</span>` : ''}
        </span>
        <span class="notability-tag notability-${e.notability}">${escapeHtml(NOTABILITY_LABELS[e.notability] ?? `L${e.notability}`)}</span>
      </li>
    `,
    )
    .join('');

  card.innerHTML = `
    <div class="chart-header">
      <h3 class="chart-title">The Chronicle</h3>
      <p class="chart-subtitle">${filtered.length.toLocaleString()} matching of ${allEvents.length.toLocaleString()} recorded events</p>
    </div>

    <div class="chronicle-toolbar">
      ${sourceToggleHtml}
      <div class="filter-row" role="group" aria-label="Minimum notability">
        <button type="button" class="chip chip-sm${minN === 0 ? ' is-active' : ''}" data-notability="0">All (0+)</button>
        <button type="button" class="chip chip-sm${minN === 1 ? ' is-active' : ''}" data-notability="1">Local (1+)</button>
        <button type="button" class="chip chip-sm${minN === 2 ? ' is-active' : ''}" data-notability="2">Regional (2+)</button>
        <button type="button" class="chip chip-sm${minN === 3 ? ' is-active' : ''}" data-notability="3">Great (3)</button>
      </div>
      <select id="chronicle-kind" class="input select" style="width:auto;min-width:190px" aria-label="Filter by event kind">
        ${kindOptions}
      </select>
      <input id="chronicle-search" class="input chronicle-search" type="search" placeholder="Search chronicle text, names, reasons, years…" value="${escapeHtml(state.worldChronicle.query)}">
    </div>

    ${visible.length ? `<ul class="chronicle-list">${listHtml}</ul>` : '<div class="empty-state">No chronicle events match these filters.</div>'}

    <div class="chronicle-pager">
      <span class="muted-small">Showing ${visible.length.toLocaleString()} of ${filtered.length.toLocaleString()} matching events</span>
      <div class="toolbar-meta-actions">
        ${filtered.length > visible.length ? `<button id="btn-chronicle-more" type="button" class="btn btn-subtle btn-sm">Show 200 more</button>` : ''}
        ${filtered.length > visible.length && filtered.length <= 2500 ? `<button id="btn-chronicle-all" type="button" class="btn btn-ghost btn-sm">Show all ${filtered.length}</button>` : ''}
      </div>
    </div>
  `;

  card.querySelectorAll('[data-notability]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.worldChronicle.minNotability = Number(btn.dataset.notability);
      state.worldChronicle.limit = 200;
      renderWorldChronicle(run, primary, compareSaved);
    });
  });

  document.getElementById('chronicle-kind').addEventListener('change', (ev) => {
    state.worldChronicle.kind = ev.target.value;
    state.worldChronicle.limit = 200;
    renderWorldChronicle(run, primary, compareSaved);
  });

  const searchInput = document.getElementById('chronicle-search');
  searchInput.addEventListener('input', () => {
    state.worldChronicle.query = searchInput.value;
    state.worldChronicle.limit = 200;
    const pos = searchInput.selectionStart;
    renderWorldChronicle(run, primary, compareSaved);
    const nextInput = document.getElementById('chronicle-search');
    if (nextInput) {
      nextInput.focus();
      if (pos !== null) nextInput.setSelectionRange(pos, pos);
    }
  });

  const srcSelect = document.getElementById('chronicle-source');
  if (srcSelect) {
    srcSelect.addEventListener('change', () => {
      state.worldChronicle.source = srcSelect.value;
      state.worldChronicle.kind = 'all';
      state.worldChronicle.limit = 200;
      renderWorldChronicle(run, primary, compareSaved);
    });
  }

  const moreBtn = document.getElementById('btn-chronicle-more');
  if (moreBtn) {
    moreBtn.addEventListener('click', () => {
      state.worldChronicle.limit += 200;
      renderWorldChronicle(run, primary, compareSaved);
    });
  }
  const allBtn = document.getElementById('btn-chronicle-all');
  if (allBtn) {
    allBtn.addEventListener('click', () => {
      state.worldChronicle.limit = filtered.length;
      renderWorldChronicle(run, primary, compareSaved);
    });
  }
}

// ------------------------------------------------------------------ Live Run Streams & Cancel

function subscribeToRun(runId, kind, experimentId) {
  closeRunStream(runId);
  const es = new EventSource(`/api/runs/${encodeURIComponent(runId)}/stream`);
  state.streams.set(runId, es);

  const refreshFullRun = async () => {
    try {
      const data = await apiJson(`/api/runs/${encodeURIComponent(runId)}`);
      updateWorkerStatus(data.queue);
      if (kind === 'experiment') {
        state.experimentRuns[experimentId] = data.run;
        renderExperimentSidebar();
        if (state.activeTab === 'experiments' && state.selectedExperimentId === experimentId) {
          renderExperimentDetail();
        }
      } else if (kind === 'world' && state.worldRun?.id === runId) {
        const prevHashCheck = state.worldRun.prevHashCheck ?? null;
        state.worldRun = data.run;
        if (prevHashCheck) state.worldRun.prevHashCheck = prevHashCheck;

        if (data.run.status === 'done' && !state.worldRun.prevHashCheck) {
          const p = getPrimaryWorldBranch(data.run);
          const finalHash = p?.summary?.finalHash ?? null;
          if (finalHash) {
            const prev = state.worldLastHashBySeed[data.run.seed];
            if (prev && prev.runId !== data.run.id && prev.years === data.run.years) {
              state.worldRun.prevHashCheck = prev.hash === finalHash ? 'match' : 'diff';
            }
            if (!prev || prev.runId !== data.run.id) {
              state.worldLastHashBySeed[data.run.seed] = {
                runId: data.run.id,
                hash: finalHash,
                years: data.run.years,
              };
            }
          }
        }
        updateWorldRunControls();
        renderWorldOutput();
      }
    } catch {}
  };

  es.addEventListener('snapshot', (ev) => {
    const payload = JSON.parse(ev.data);
    updateWorkerStatus(payload.queue);
    if (kind === 'experiment') {
      state.experimentRuns[experimentId] = payload.run;
      renderExperimentSidebar();
      if (state.activeTab === 'experiments' && state.selectedExperimentId === experimentId) {
        renderExperimentDetail();
      }
    } else if (kind === 'world' && state.worldRun?.id === runId) {
      state.worldRun = payload.run;
      updateWorldRunControls();
      renderWorldOutput();
    }
  });

  es.addEventListener('status', (ev) => {
    const payload = JSON.parse(ev.data);
    updateWorkerStatus(payload.queue);
    refreshFullRun();
  });

  es.addEventListener('meta', (ev) => {
    const payload = JSON.parse(ev.data);
    if (kind === 'world' && state.worldRun?.id === runId) {
      const branch = state.worldRun[payload.branch];
      if (branch) branch.meta = payload.data;
    }
  });

  es.addEventListener('sample', (ev) => {
    const payload = JSON.parse(ev.data);
    updateWorkerStatus(payload.queue);
    if (kind === 'world' && state.worldRun?.id === runId) {
      const branch = state.worldRun[payload.branch];
      if (branch) {
        if (!branch.samples.some((s) => s.year === payload.data.year)) {
          branch.samples.push(payload.data);
        }
        branch.latestYear = payload.data.year;
        state.worldRun.status = 'running';
        state.worldRun.elapsedMs = Date.now() - (state.worldRun.startedAt ?? state.worldRun.createdAt);
        updateWorldRunControls();
        renderWorldOutput();
      }
    }
  });

  es.addEventListener('branch-done', (ev) => {
    const payload = JSON.parse(ev.data);
    updateWorkerStatus(payload.queue);
    refreshFullRun();
  });

  es.addEventListener('complete', (ev) => {
    const payload = JSON.parse(ev.data);
    updateWorkerStatus(payload.queue);
    closeRunStream(runId);
    refreshFullRun();
  });

  es.onerror = () => {
    closeRunStream(runId);
    refreshFullRun();
  };
}

function closeRunStream(runId) {
  const es = state.streams.get(runId);
  if (es) {
    es.close();
    state.streams.delete(runId);
  }
}

async function cancelRun(runId) {
  try {
    const res = await apiJson(`/api/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' });
    closeRunStream(runId);
    updateWorkerStatus(res.queue);
    if (res.run.kind === 'experiment') {
      state.experimentRuns[res.run.experimentId] = res.run;
      renderExperimentSidebar();
      if (state.activeTab === 'experiments' && state.selectedExperimentId === res.run.experimentId) {
        renderExperimentDetail();
      }
    } else if (res.run.kind === 'world' && state.worldRun?.id === runId) {
      state.worldRun = res.run;
      updateWorldRunControls();
      renderWorldOutput();
    }
    showToast('Run cancelled.');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ------------------------------------------------------------------ Save & Diff Modal

async function openSaveModal() {
  const backdrop = document.getElementById('save-modal-backdrop');
  const body = document.getElementById('save-modal-body');
  const saveBtn = document.getElementById('btn-modal-confirm-save');
  const reloadKeepBtn = document.getElementById('btn-modal-reload-keep');

  backdrop.hidden = false;
  saveBtn.disabled = true;
  reloadKeepBtn.hidden = true;

  if (STATIC_BUNDLE) {
    const diffs = getChangedList();
    renderSaveModalPreview({ ok: true, diffs, errors: [], staleFiles: [] });
    return;
  }

  body.innerHTML = '<div class="empty-state">Checking your changes against the files on disk…</div>';

  const changes = getCleanOverrides();
  const hashes = getCurrentHashes();

  try {
    const preview = await apiJson('/api/tuning/diff', {
      method: 'POST',
      body: JSON.stringify({ changes, hashes }),
    });
    renderSaveModalPreview(preview);
  } catch (err) {
    body.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
  }
}

function buildChangesExportText(diffs) {
  const lines = [
    'Tuning changes to apply:',
    ...diffs.map(
      (d) => `- ${d.path} | ${d.id}: ${d.oldValue} -> ${d.newValue}${d.unit ? ` ${d.unit}` : ''} (${d.label})`,
    ),
    '',
    'Overrides JSON:',
    JSON.stringify(getCleanOverrides(), null, 2),
  ];
  return lines.join('\n');
}

function renderSaveModalPreview(preview) {
  const body = document.getElementById('save-modal-body');
  const saveBtn = document.getElementById('btn-modal-confirm-save');
  const reloadKeepBtn = document.getElementById('btn-modal-reload-keep');
  const copyBtn = document.getElementById('btn-modal-copy-diff');

  const staleHtml =
    preview.staleFiles?.length > 0
      ? `
      <div class="alert alert-warning">
        <strong>Files changed on disk since you loaded this page:</strong>
        ${preview.staleFiles.map((s) => `<code>${escapeHtml(s.path)}</code>`).join(', ')}.
        Saving is blocked so nothing on disk is overwritten. Click <strong>Reload disk &amp; keep my edits</strong> to review against the newest saved values first.
      </div>
    `
      : '';

  const errorsHtml =
    preview.errors?.length > 0
      ? `<div class="alert alert-danger">${preview.errors.map((e) => `<div>${escapeHtml(e)}</div>`).join('')}</div>`
      : '';

  if (preview.diffs.length === 0 && !staleHtml && !errorsHtml) {
    body.innerHTML = `
      <div class="alert">
        You have no unsaved changes. Every number currently matches the saved files in <code>data/tuning/</code>.
      </div>
    `;
    saveBtn.disabled = true;
    reloadKeepBtn.hidden = true;
    if (copyBtn) copyBtn.hidden = true;
    return;
  }

  const byFile = new Map();
  for (const d of preview.diffs) {
    if (!byFile.has(d.path)) byFile.set(d.path, []);
    byFile.get(d.path).push(d);
  }

  const tablesHtml = Array.from(byFile.entries())
    .map(([path, items]) => {
      const rows = items
        .map(
          (d) => `
          <tr>
            <td>
              <div>${escapeHtml(d.label)}</div>
              <div class="mono muted-small">${escapeHtml(d.id)}</div>
            </td>
            <td class="align-right"><span class="diff-value-old">${d.oldValue}</span>${d.unit ? ` ${escapeHtml(d.unit)}` : ''}</td>
            <td class="align-right"><span class="diff-value-new">${d.newValue}</span>${d.unit ? ` ${escapeHtml(d.unit)}` : ''}</td>
            <td class="align-right">${formatDelta(d.delta)}</td>
          </tr>
        `,
        )
        .join('');
      return `
        <div>
          <div style="font-weight:700;margin-bottom:6px"><code>${escapeHtml(path)}</code> <span class="muted-small">(${items.length} ${items.length === 1 ? 'line' : 'lines'} will change)</span></div>
          <div class="md-table-wrap">
            <table class="md-table">
              <thead>
                <tr>
                  <th>Parameter</th>
                  <th class="align-right">Saved</th>
                  <th class="align-right">New</th>
                  <th class="align-right">Change</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
      `;
    })
    .join('');

  const standaloneNote = STATIC_BUNDLE
    ? `<div class="alert"><strong>Standalone link mode:</strong> Copy the changes below and paste them to your AI worker to save and run simulations on them, or open the local dashboard on your computer to save directly to disk.</div><pre class="md-pre">${escapeHtml(buildChangesExportText(preview.diffs))}</pre>`
    : '';

  body.innerHTML = `${staleHtml}${errorsHtml}${tablesHtml}${standaloneNote}`;
  reloadKeepBtn.hidden = Boolean(STATIC_BUNDLE) || !(preview.staleFiles?.length > 0);
  if (copyBtn) copyBtn.hidden = Boolean(STATIC_BUNDLE) || preview.diffs.length === 0;
  saveBtn.disabled = !preview.ok || preview.diffs.length === 0;
  saveBtn.textContent = STATIC_BUNDLE
    ? `Copy ${preview.diffs.length} ${preview.diffs.length === 1 ? 'Change' : 'Changes'} for AI`
    : `Save ${preview.diffs.length} ${preview.diffs.length === 1 ? 'Change' : 'Changes'} to Disk`;
}

function copyChangesSummary() {
  const diffs = getChangedList();
  if (diffs.length === 0) return;
  const text = buildChangesExportText(diffs);
  navigator.clipboard?.writeText(text).then(
    () => showToast(`Copied ${diffs.length} ${diffs.length === 1 ? 'change' : 'changes'} to clipboard.`, 'success'),
    () => showToast('Select and copy the text box above (clipboard blocked by browser).'),
  );
}

async function confirmSaveToDisk() {
  if (STATIC_BUNDLE) {
    copyChangesSummary();
    return;
  }
  const saveBtn = document.getElementById('btn-modal-confirm-save');
  saveBtn.disabled = true;
  saveBtn.textContent = 'Saving…';

  try {
    const res = await apiJson('/api/tuning/save', {
      method: 'POST',
      body: JSON.stringify({
        changes: getCleanOverrides(),
        hashes: getCurrentHashes(),
      }),
    });
    state.tuning = res.tuning;
    reconcileDraftAgainstTuning(state.draft);
    renderNumbersTab();
    closeSaveModal();
    const fileCount = res.savedFiles.length;
    showToast(`Saved ${res.savedCount} ${res.savedCount === 1 ? 'change' : 'changes'} across ${fileCount} ${fileCount === 1 ? 'file' : 'files'}. Status updated to "tuned" on disk.`, 'success');
  } catch (err) {
    if (err.status === 409 && err.payload?.code === 'STALE_FILE') {
      renderSaveModalPreview({
        ok: false,
        diffs: getChangedList(),
        errors: [],
        staleFiles: err.payload.staleFiles ?? [],
      });
    } else {
      const body = document.getElementById('save-modal-body');
      body.insertAdjacentHTML('afterbegin', `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`);
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Changes to Disk';
    }
  }
}

function closeSaveModal() {
  document.getElementById('save-modal-backdrop').hidden = true;
}

async function reloadFromDisk(keepDraft = true) {
  if (STATIC_BUNDLE) return;
  const savedDraft = keepDraft ? structuredClone(state.draft) : {};
  try {
    const data = await apiJson('/api/tuning');
    state.tuning = data;
    reconcileDraftAgainstTuning(savedDraft);
    document.getElementById('nav-numbers-count').textContent = String(data.totals.total);
    renderNumbersTab();
    showToast(keepDraft ? 'Reloaded latest saved files and kept your unsaved edits.' : 'Reloaded saved files from disk.', 'success');
    if (!document.getElementById('save-modal-backdrop').hidden) {
      openSaveModal();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ------------------------------------------------------------------ Boot

async function boot() {
  // Navigation tabs
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Search & filters
  const searchInput = document.getElementById('numbers-search');
  const clearBtn = document.getElementById('numbers-search-clear');
  searchInput.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    clearBtn.hidden = !state.searchQuery;
    renderNumbersList();
  });
  clearBtn.addEventListener('click', () => {
    state.searchQuery = '';
    searchInput.value = '';
    clearBtn.hidden = true;
    renderNumbersList();
    searchInput.focus();
  });

  document.querySelectorAll('.filter-row .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.filterMode = chip.dataset.filter;
      document.querySelectorAll('.filter-row .chip').forEach((c) => c.classList.toggle('is-active', c === chip));
      renderNumbersList();
    });
  });

  document.getElementById('btn-reset-file').addEventListener('click', () => {
    if (state.selectedFile === 'all') return;
    delete state.draft[state.selectedFile];
    saveDraftToStorage();
    renderNumbersTab();
    showToast(`Reset unsaved edits in ${state.selectedFile}.json.`);
  });

  document.getElementById('btn-reset-all').addEventListener('click', () => {
    const count = getChangedList().length;
    if (count === 0) return;
    if (!window.confirm(`Discard all ${count} unsaved tuning changes?`)) return;
    state.draft = {};
    saveDraftToStorage();
    renderNumbersTab();
    showToast('All unsaved changes discarded.');
  });

  // Topbar actions & modal
  document.getElementById('btn-reload-disk').addEventListener('click', () => reloadFromDisk(true));
  document.getElementById('btn-review-save').addEventListener('click', openSaveModal);
  document.getElementById('btn-close-modal').addEventListener('click', closeSaveModal);
  document.getElementById('btn-modal-cancel').addEventListener('click', closeSaveModal);
  document.getElementById('btn-modal-copy-diff').addEventListener('click', copyChangesSummary);
  document.getElementById('btn-modal-confirm-save').addEventListener('click', confirmSaveToDisk);
  document.getElementById('btn-modal-reload-keep').addEventListener('click', () => reloadFromDisk(true));
  document.getElementById('save-modal-backdrop').addEventListener('click', (ev) => {
    if (ev.target === ev.currentTarget) closeSaveModal();
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !document.getElementById('save-modal-backdrop').hidden) {
      closeSaveModal();
    }
  });

  // One World controls
  document.getElementById('world-form').addEventListener('submit', startWorldRun);
  document.getElementById('btn-world-cancel').addEventListener('click', () => {
    if (state.worldRun) cancelRun(state.worldRun.id);
  });
  document.getElementById('world-mode').addEventListener('change', (ev) => {
    ev.target.dataset.userTouched = '1';
  });
  document.querySelectorAll('[data-seed-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('world-seed').value = btn.dataset.seedPreset;
    });
  });
  document.querySelectorAll('[data-years-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('world-years').value = btn.dataset.yearsPreset;
    });
  });

  // Periodic elapsed-time refresh for running jobs
  state.tickTimer = setInterval(() => {
    let anyExpRunning = false;
    for (const run of Object.values(state.experimentRuns)) {
      if (run.status === 'running' && run.startedAt) {
        run.elapsedMs = Date.now() - run.startedAt;
        if (run.saved?.status === 'running' && run.saved.startedAt) run.saved.elapsedMs = Date.now() - run.saved.startedAt;
        if (run.changed?.status === 'running' && run.changed.startedAt) run.changed.elapsedMs = Date.now() - run.changed.startedAt;
        anyExpRunning = true;
      }
    }
    if (anyExpRunning && state.activeTab === 'experiments') {
      const exp = state.experiments.find((e) => e.id === state.selectedExperimentId);
      const run = exp ? state.experimentRuns[exp.id] : null;
      if (run && run.status === 'running') {
        const region = document.getElementById('exp-results-region');
        if (region) {
          region.innerHTML = renderExperimentRunHtml(exp, run, Boolean(state.experimentRawMode[exp.id]));
          const rawToggle = document.getElementById('btn-exp-raw-toggle');
          if (rawToggle) {
            rawToggle.addEventListener('click', () => {
              state.experimentRawMode[exp.id] = !state.experimentRawMode[exp.id];
              renderExperimentDetail();
            });
          }
        }
      }
    }
    if (state.worldRun && state.worldRun.status === 'running' && state.worldRun.startedAt) {
      state.worldRun.elapsedMs = Date.now() - state.worldRun.startedAt;
      updateWorldRunControls();
    }
  }, 500);

  // Fetch initial data (or load embedded snapshot in standalone link mode)
  try {
    const [tuningData, expData] = STATIC_BUNDLE
      ? [STATIC_BUNDLE.tuning, STATIC_BUNDLE.experiments]
      : await Promise.all([apiJson('/api/tuning'), apiJson('/api/experiments')]);
    state.tuning = tuningData;
    state.experiments = expData.experiments ?? [];
    if (state.experiments.length > 0) {
      state.selectedExperimentId =
        state.experiments.find((e) => e.id === 'seclusion')?.id ?? state.experiments[0].id;
    }

    const storedDraft = loadDraftFromStorage();
    reconcileDraftAgainstTuning(storedDraft);
    const restoredCount = getChangedList().length;

    document.getElementById('nav-numbers-count').textContent = String(tuningData.totals.total);
    document.getElementById('nav-experiments-count').textContent = String(state.experiments.length);

    if (STATIC_BUNDLE) {
      document.getElementById('btn-reload-disk').hidden = true;
      document.getElementById('worker-status-text').textContent = 'Standalone view';
      const saveBtnText = document.getElementById('btn-review-save');
      if (saveBtnText && saveBtnText.firstChild?.nodeType === Node.TEXT_NODE) {
        saveBtnText.firstChild.textContent = 'Review & Export ';
      }
      const worldBtn = document.getElementById('btn-world-run');
      if (worldBtn) {
        worldBtn.disabled = true;
        worldBtn.title = 'Live world runs require the local Node dashboard or browser-bundled simulation';
      }
      const worldOutput = document.getElementById('world-output');
      if (worldOutput) {
        worldOutput.innerHTML =
          '<div class="card"><div class="alert"><strong>Standalone link mode:</strong> You can browse and fine-tune all numbers and probabilities in the <strong>Numbers</strong> tab, then click <strong>Review &amp; Export</strong> to copy your changes straight to an AI worker. Running live 300-year worlds needs either the local launcher (<code>Open-Tuning-Dashboard.bat</code> / <code>.command</code>) or browser-side simulation support from the simulation team.</div></div>';
      }
    } else {
      updateWorkerStatus(expData.queue);
    }

    renderNumbersTab();

    if (restoredCount > 0) {
      setBanner(
        `<span>Restored <strong>${restoredCount}</strong> unsaved ${restoredCount === 1 ? 'change' : 'changes'} from your last browser session. Saved files on disk are untouched.</span><button type="button" class="btn btn-subtle btn-sm" id="btn-dismiss-banner">Dismiss</button>`,
      );
      document.getElementById('btn-dismiss-banner')?.addEventListener('click', () => setBanner(''));
    }
  } catch (err) {
    setBanner(`<strong>Could not load dashboard data:</strong> ${escapeHtml(err.message)}`, true);
  }
}

boot();
