const IMPORT_TOKEN_STORAGE_KEY = "gh-stars-advanced.import-token";

function getSavedImportToken() {
  try {
    return window.localStorage.getItem(IMPORT_TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function setSavedImportToken(token) {
  try {
    if (token) {
      window.localStorage.setItem(IMPORT_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(IMPORT_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore localStorage failures in restricted contexts.
  }
}

const state = {
  view: "atomic",
  dashboard: null,
  buckets: [],
  manualSorts: [],
  manualSortDetail: null,
  selectedManualSortId: null,
  selectedBucketId: null,
  expandedBucketIds: [],
  syncRuns: [],
  backups: [],
  collectionsDetail: [],
  selectedObjectId: null,
  selectedObjectIds: [],
  objectDetail: null,
  expandedJobId: null,
  query: "",
  mode: "hybrid",
  sort: "recently_starred",
  activeTags: [],
  importUsername: "",
  importToken: getSavedImportToken(),
  importReprocessExisting: false,
  selectedBackup: "",
  isLoading: false,
  syncRun: null,
  message: "",
  isImportModalOpen: false,
  isSettingsModalOpen: false,
  inspectorTab: "overview",
  bucketDraft: "",
  bucketRenameDraft: "",
  manualSortForm: {
    name: "",
    timeframeDays: 90,
    bucketFilter: "none",
    tagFilters: "",
    tagMatchMode: "all",
    searchTerms: "",
    searchMatchMode: "all",
  },
};

let syncPollTimer = null;
let searchTimer = null;
let shortcutsBound = false;

const views = [
  { key: "atomic", label: "Atomic" },
  { key: "buckets", label: "Buckets" },
  { key: "tags", label: "Tags" },
  { key: "stacks", label: "Stacks" },
  { key: "projects", label: "Projects" },
  { key: "jobs", label: "Jobs" },
];

const inspectorTabs = [
  { key: "overview", label: "Overview" },
  { key: "relations", label: "Relations" },
  { key: "process", label: "Process" },
];

const sortOptions = [
  { value: "recently_starred", label: "Recently starred" },
  { value: "stars_desc", label: "Most GitHub stars" },
  { value: "forks_desc", label: "Most forks" },
  { value: "recently_pushed", label: "Recently committed" },
  { value: "recently_updated", label: "Recently updated" },
  { value: "title_asc", label: "Title A-Z" },
  { value: "best_match", label: "Best match" },
];

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatCompactNumber(value) {
  const number = Number(value || 0);
  if (!Number.isFinite(number)) {
    return "0";
  }

  return new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(number);
}

function formatDate(value) {
  if (!value) {
    return "n/a";
  }

  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) {
    return "n/a";
  }

  return date.toLocaleString();
}

function formatRelativeTime(value) {
  if (!value) {
    return "n/a";
  }

  const timestamp = new Date(value).valueOf();
  if (Number.isNaN(timestamp)) {
    return "n/a";
  }

  const diffMs = Date.now() - timestamp;
  if (diffMs <= 45_000) {
    return "now";
  }

  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days}d ago`;
  }

  const months = Math.floor(days / 30);
  if (months < 12) {
    return `${months}mo ago`;
  }

  const years = Math.floor(days / 365);
  return `${years}y ago`;
}

function captureFocusState() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) {
    return null;
  }

  const id = active.id || "";
  if (!id) {
    return null;
  }

  const selectionStart = "selectionStart" in active ? active.selectionStart : null;
  const selectionEnd = "selectionEnd" in active ? active.selectionEnd : null;

  return {
    id,
    selectionStart,
    selectionEnd,
  };
}

function restoreFocusState(snapshot) {
  if (!snapshot?.id) {
    return;
  }

  const nextActive = document.getElementById(snapshot.id);
  if (!(nextActive instanceof HTMLElement)) {
    return;
  }

  nextActive.focus({ preventScroll: true });

  if (
    "setSelectionRange" in nextActive &&
    typeof snapshot.selectionStart === "number" &&
    typeof snapshot.selectionEnd === "number"
  ) {
    nextActive.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
  }
}

function buildSyncSummaryMessage(run) {
  const stats = run?.stats || {};
  const parts = [
    `${Number(stats.newlyStarred || 0)} new`,
    `${Number(stats.updated || 0)} updated`,
    `${Number(stats.unchanged || 0)} unchanged`,
  ];

  return `Sync complete for ${run?.target || "GitHub stars"}: ${parts.join(", ")}.`;
}

function recentImportTarget() {
  return [...new Set((state.syncRuns || []).map((run) => run.target).filter(Boolean))][0] || "";
}

function statusTone(status) {
  if (status === "completed") {
    return "success";
  }

  if (status === "running") {
    return "info";
  }

  if (status === "failed" || status === "completed_with_errors") {
    return "danger";
  }

  return "muted";
}

function flattenBucketNodes(nodes, depth = 0) {
  return (nodes || []).flatMap((node) => [
    { ...node, depth },
    ...flattenBucketNodes(node.children || [], depth + 1),
  ]);
}

function parseBucketInput(value) {
  return [...new Set(
    String(value || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  )];
}

function findBucketNodeById(nodes, bucketId) {
  for (const node of nodes || []) {
    if (node.id === bucketId) {
      return node;
    }

    const childMatch = findBucketNodeById(node.children || [], bucketId);
    if (childMatch) {
      return childMatch;
    }
  }

  return null;
}

function summarizeCurrentAtomicView() {
  const parts = [];
  if (state.query) {
    parts.push(`query ${state.query}`);
  }
  if (state.activeTags.length) {
    parts.push(`tags ${state.activeTags.join(", ")}`);
  }
  if (!parts.length) {
    parts.push("current Atomic view");
  }
  return parts.join(" · ");
}

function summarizeProcess(process) {
  const statuses = Object.values(process || {});

  if (!statuses.length) {
    return { label: "Queued", tone: "muted" };
  }

  if (statuses.some((value) => value === "failed")) {
    return { label: "Needs attention", tone: "danger" };
  }

  if (statuses.some((value) => value === "running" || value === "pending" || value === "stale")) {
    return { label: "Processing", tone: "info" };
  }

  if (statuses.every((value) => value === "completed" || value === "skipped")) {
    return { label: "Ready", tone: "success" };
  }

  return { label: "In progress", tone: "muted" };
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Request failed with ${response.status}`);
  }

  return response.json();
}

async function startImport(username, token = "", reprocessExisting = state.importReprocessExisting) {
  const trimmedUsername = String(username || "").trim();
  const trimmedToken = String(token || "").trim();

  if (!trimmedUsername) {
    state.message = "GitHub username is required.";
    render();
    return;
  }

  state.importUsername = trimmedUsername;
  state.importToken = trimmedToken;
  state.importReprocessExisting = Boolean(reprocessExisting);
  if (trimmedToken) {
    setSavedImportToken(trimmedToken);
  }
  state.message = "";

  try {
    const payload = await api("/api/import/github-stars", {
      method: "POST",
      body: JSON.stringify({
        username: trimmedUsername,
        token: trimmedToken,
        reprocessExisting: Boolean(reprocessExisting),
      }),
    });

    const syncRunsPayload = await api("/api/sync-runs");
    state.syncRuns = syncRunsPayload.runs || [];
    state.syncRun = state.syncRuns.find((run) => run.id === payload.runId) || state.syncRuns[0] || null;
    state.expandedJobId = payload.runId;
    state.view = "jobs";
    state.isImportModalOpen = false;
    state.message = trimmedToken
      ? `Import started with token for ${trimmedUsername}.`
      : `Import started for ${trimmedUsername}.`;
    manageSyncPolling();
    render();
  } catch (error) {
    state.message = error.message;
    render();
  }
}

async function refreshAfterAdminAction(message) {
  state.message = message;
  await loadData();
}

async function loadObjectDetail(objectId = state.selectedObjectId) {
  if (!objectId) {
    state.objectDetail = null;
    render();
    return;
  }

  try {
    state.objectDetail = await api(`/api/objects/${objectId}`);
    render();
  } catch (error) {
    state.message = error.message;
    render();
  }
}

async function loadManualSortDetail(manualSortId = state.selectedManualSortId) {
  if (!manualSortId) {
    state.manualSortDetail = null;
    render();
    return;
  }

  try {
    state.manualSortDetail = await api(`/api/manual-sorts/${manualSortId}`);
    render();
  } catch (error) {
    state.message = error.message;
    render();
  }
}

async function assignBucketsToObject(objectId, bucketPaths) {
  const normalizedPaths = parseBucketInput(bucketPaths.join(","));
  if (!objectId || !normalizedPaths.length) {
    return;
  }

  await api("/api/buckets/assign", {
    method: "POST",
    body: JSON.stringify({
      objectId,
      bucketPaths: normalizedPaths,
    }),
  });
}

async function removeBucketFromObject(objectId, bucketId) {
  await api("/api/buckets/remove", {
    method: "POST",
    body: JSON.stringify({
      objectId,
      bucketId,
    }),
  });
}

async function runBulkAction(payload, successMessage) {
  if (!state.selectedObjectIds.length) {
    state.message = "Select one or more repos first.";
    render();
    return;
  }

  try {
    await api("/api/objects/bulk", {
      method: "POST",
      body: JSON.stringify({
        objectIds: state.selectedObjectIds,
        ...payload,
      }),
    });
    state.message = successMessage;
    await loadData();
  } catch (error) {
    state.message = error.message;
    render();
  }
}

async function addObjectToCollection(collectionId, objectId) {
  try {
    await api(`/api/collections/${collectionId}/items`, {
      method: "POST",
      body: JSON.stringify({ objectId }),
    });
    state.message = "Object added to collection.";
    await loadData();
  } catch (error) {
    state.message = error.message;
    render();
  }
}

async function loadData() {
  state.isLoading = true;
  render();

  const params = new URLSearchParams();
  if (state.query) {
    params.set("query", state.query);
  }
  if (state.activeTags.length) {
    params.set("tags", state.activeTags.join(","));
  }
  params.set("mode", state.mode);
  params.set("sort", state.sort);

  try {
    const [dashboard, collectionsPayload, syncRunsPayload, backupsPayload, bucketsPayload, manualSortsPayload] = await Promise.all([
      api(`/api/dashboard?${params.toString()}`),
      api("/api/collections/details"),
      api("/api/sync-runs"),
      api("/api/backups"),
      api("/api/buckets"),
      api("/api/manual-sorts"),
    ]);

    state.dashboard = dashboard;
    state.collectionsDetail = collectionsPayload.collections || [];
    state.syncRuns = syncRunsPayload.runs || [];
    state.backups = backupsPayload.backups || [];
    state.buckets = bucketsPayload.buckets || [];
    state.manualSorts = manualSortsPayload.manualSorts || [];
    state.syncRun = dashboard.activeSync || state.syncRuns.find((run) => run.status === "running") || null;

    if (!state.selectedBackup || !state.backups.some((backup) => backup.fileName === state.selectedBackup)) {
      state.selectedBackup = state.backups[0]?.fileName || "";
    }

    const objectIds = dashboard.objects.map((item) => item.id);
    if (!objectIds.includes(state.selectedObjectId)) {
      state.selectedObjectId = objectIds[0] || null;
      state.objectDetail = null;
      state.inspectorTab = "overview";
    }
    state.selectedObjectIds = state.selectedObjectIds.filter((id) => objectIds.includes(id));

    const jobIds = state.syncRuns.map((run) => run.id);
    if (!jobIds.includes(state.expandedJobId)) {
      state.expandedJobId = jobIds[0] || null;
    }

    const manualSortIds = state.manualSorts.map((sort) => sort.id);
    if (!manualSortIds.includes(state.selectedManualSortId)) {
      state.selectedManualSortId = state.manualSorts.find((sort) => sort.status === "active")?.id || state.manualSorts[0]?.id || null;
      state.manualSortDetail = null;
    }

    const allBuckets = flattenBucketNodes(state.buckets);
    const bucketIds = allBuckets.map((bucket) => bucket.id);
    if (!bucketIds.includes(state.selectedBucketId)) {
      state.selectedBucketId = state.buckets[0]?.id || null;
      state.bucketRenameDraft = state.buckets[0]?.name || "";
    }
    state.expandedBucketIds = state.expandedBucketIds.filter((id) => bucketIds.includes(id));

    if (state.query && state.sort === "recently_starred") {
      state.sort = "best_match";
    }

    manageSyncPolling();
    if (state.selectedObjectId) {
      void loadObjectDetail(state.selectedObjectId);
    }
    if (state.selectedManualSortId) {
      void loadManualSortDetail(state.selectedManualSortId);
    }
  } catch (error) {
    state.message = error.message;
  } finally {
    state.isLoading = false;
    render();
  }
}

function manageSyncPolling() {
  if (syncPollTimer) {
    clearInterval(syncPollTimer);
    syncPollTimer = null;
  }

  const runningJobs = state.syncRuns.filter((run) => run.status === "running");
  if (runningJobs.length === 0) {
    return;
  }

  syncPollTimer = setInterval(async () => {
    try {
      const trackedRunId = state.expandedJobId;
      const payload = await api("/api/sync-runs");
      state.syncRuns = payload.runs || [];
      state.syncRun = state.syncRuns.find((run) => run.status === "running") || null;
      render();

      if (!state.syncRun) {
        clearInterval(syncPollTimer);
        syncPollTimer = null;
        const completedRun = state.syncRuns.find((run) => run.id === trackedRunId) || state.syncRuns[0] || null;
        if (completedRun) {
          state.message = buildSyncSummaryMessage(completedRun);
        }
        await loadData();
      }
    } catch (error) {
      state.message = error.message;
      render();
    }
  }, 1200);
}

function processBadge(key, value) {
  return `<span class="process-chip ${escapeHtml(value)}">${escapeHtml(key)} · ${escapeHtml(value)}</span>`;
}

function renderHeader() {
  return `
    <header class="app-header">
      <div class="title-block">
        <div class="title-row">
          <h1>gh-stars-advanced</h1>
          <span class="inline-badge muted">alt3</span>
        </div>
        <p>Search, inspect, compare, and curate starred repositories as durable objects.</p>
      </div>
      <div class="header-actions">
        ${state.syncRun ? '<button class="secondary-button" type="button" data-view="jobs">View active job</button>' : ""}
        <button class="secondary-button" type="button" id="refresh-button">${state.isLoading ? "Refreshing..." : "Refresh"}</button>
        <button class="secondary-button" type="button" id="open-settings-button">System</button>
        <button class="primary-button" type="button" id="open-import-button">Import stars</button>
        <a class="text-link" href="/" target="_blank" rel="noreferrer">Current homepage</a>
      </div>
    </header>
  `;
}

function renderViewTabs() {
  return `
    <nav class="view-tabs" aria-label="Views">
      ${views.map((view) => `
        <button class="view-tab ${state.view === view.key ? "active" : ""}" type="button" data-view="${view.key}">
          ${escapeHtml(view.label)}
        </button>
      `).join("")}
    </nav>
  `;
}

function renderSummaryStrip() {
  const stats = state.dashboard?.stats || {};
  const recentTarget = recentImportTarget();

  return `
    <section class="panel summary-strip">
      <div class="summary-cells">
        <div class="summary-cell"><span>Objects</span><strong>${escapeHtml(stats.objectCount || 0)}</strong></div>
        <div class="summary-cell"><span>Tags</span><strong>${escapeHtml(stats.tagCount || 0)}</strong></div>
        <div class="summary-cell"><span>Favorites</span><strong>${escapeHtml(stats.favoriteCount || 0)}</strong></div>
        <div class="summary-cell"><span>Leading</span><strong>${escapeHtml(stats.leadingCount || 0)}</strong></div>
        <div class="summary-cell"><span>Buckets</span><strong>${escapeHtml(stats.bucketCount || 0)}</strong></div>
        <div class="summary-cell"><span>Sorts</span><strong>${escapeHtml(stats.manualSortCount || 0)}</strong></div>
        <div class="summary-cell"><span>Stacks</span><strong>${escapeHtml(stats.stackCount || 0)}</strong></div>
        <div class="summary-cell"><span>Projects</span><strong>${escapeHtml(stats.projectCount || 0)}</strong></div>
      </div>
      <div class="summary-sync">
        ${
          state.syncRun
            ? `
              <button class="sync-cta" type="button" data-view="jobs">
                <div class="sync-copy">
                  <strong>Importing ${escapeHtml(state.syncRun.target)}</strong>
                  <span>${escapeHtml(state.syncRun.progress)}% · ${escapeHtml(state.syncRun.stats.newlyStarred)} new · ${escapeHtml(state.syncRun.stats.updated)} updated</span>
                </div>
                <div class="progress-track small">
                  <div class="progress-bar" style="width:${state.syncRun.progress}%"></div>
                </div>
              </button>
            `
            : `
              <div class="sync-idle">
                <span class="status-dot quiet"></span>
                <div>
                  <strong>No active jobs</strong>
                  <span>${recentTarget ? `Last target ${escapeHtml(recentTarget)}.` : "Open Import stars to sync a GitHub account."}</span>
                </div>
              </div>
            `
        }
      </div>
    </section>
  `;
}

function renderStatusBar() {
  let content = state.message;

  if (!content) {
    if (state.isLoading) {
      content = "Refreshing workspace data.";
    } else if (state.selectedObjectIds.length === 1) {
      content = "1 repo is in the working set. Cmd/Ctrl+click another card to unlock bulk actions.";
    } else {
      content = "Click a repo to inspect it. Cmd/Ctrl+click builds a working set. Press / to focus search.";
    }
  }

  const tone = state.message ? "info" : state.isLoading ? "working" : "quiet";

  return `
    <section class="panel status-bar">
      <span class="status-dot ${tone}"></span>
      <span>${escapeHtml(content)}</span>
    </section>
  `;
}

function renderImportModal() {
  if (!state.isImportModalOpen) {
    return "";
  }

  const recentTargets = [...new Set((state.syncRuns || []).map((run) => run.target).filter(Boolean))].slice(0, 5);
  const hasSavedToken = Boolean(getSavedImportToken());

  return `
    <div class="modal-backdrop" data-modal-backdrop="import">
      <div class="modal" data-modal-surface>
        <div class="modal-header">
          <div>
            <h2>Import stars</h2>
            <p>Start a GitHub sync without dedicating homepage space to setup controls.</p>
          </div>
          <button class="close-button" type="button" data-close-modal="import" aria-label="Close import modal">Close</button>
        </div>
        <form class="modal-body" id="import-form">
          <div class="split-fields">
            <label class="field">
              <span>GitHub username</span>
              <input class="input" id="import-username" placeholder="octocat" value="${escapeHtml(state.importUsername)}" />
            </label>
            <label class="field">
              <span>Token override</span>
              <input class="input" id="import-token" type="password" placeholder="Uses GITHUB_TOKEN if left blank" value="${escapeHtml(state.importToken)}" />
            </label>
          </div>
          <p class="helper-copy">
            Username-only imports public stars. A token mostly improves rate limits and README or language fetch reliability.
          </p>
          <label class="checkbox-row">
            <input type="checkbox" id="import-reprocess-existing" ${state.importReprocessExisting ? "checked" : ""} />
            <span>Reprocess existing starred repos during this import</span>
          </label>
          <div class="button-row">
            <button class="primary-button" type="submit">${state.syncRun?.status === "running" ? "Import running..." : "Start import"}</button>
            ${recentTargets[0] ? `<button class="secondary-button" type="button" id="reimport-last-button" data-username="${escapeHtml(recentTargets[0])}">Re-import ${escapeHtml(recentTargets[0])}</button>` : ""}
            ${hasSavedToken ? '<button class="secondary-button" type="button" id="reimport-saved-token-button">Use saved token</button>' : ""}
            <a class="text-link" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">GitHub token page</a>
          </div>
          ${
            recentTargets.length
              ? `
                <section class="modal-section">
                  <h3>Recent targets</h3>
                  <div class="chip-row">
                    ${recentTargets.map((target) => `<button class="tag-filter-chip passive" type="button" data-reimport-username="${escapeHtml(target)}">${escapeHtml(target)}</button>`).join("")}
                  </div>
                </section>
              `
              : ""
          }
          <p class="helper-copy">
            ${hasSavedToken ? "A token is already saved in this browser for quick re-imports." : "Paste a token once and it will be saved in this browser for quick re-imports."}
          </p>
        </form>
      </div>
    </div>
  `;
}

function renderSettingsModal() {
  if (!state.isSettingsModalOpen) {
    return "";
  }

  const selectedBackup = state.backups.find((backup) => backup.fileName === state.selectedBackup) || null;

  return `
    <div class="modal-backdrop" data-modal-backdrop="settings">
      <div class="modal wide" data-modal-surface>
        <div class="modal-header">
          <div>
            <h2>System</h2>
            <p>Back up, restore, and reset the local SQLite workspace without keeping admin controls on the main screen.</p>
          </div>
          <button class="close-button" type="button" data-close-modal="settings" aria-label="Close settings modal">Close</button>
        </div>
        <div class="modal-body">
          <section class="modal-section">
            <h3>Backups</h3>
            <label class="field">
              <span>Saved backups</span>
              <select class="select" id="backup-select">
                <option value="" ${state.selectedBackup ? "" : "selected"}>${state.backups.length ? "Choose a backup" : "No backups yet"}</option>
                ${state.backups.map((backup) => `<option value="${escapeHtml(backup.fileName)}" ${state.selectedBackup === backup.fileName ? "selected" : ""}>${escapeHtml(backup.fileName)}</option>`).join("")}
              </select>
            </label>
            <p class="helper-copy">
              ${
                selectedBackup
                  ? `Selected backup from ${escapeHtml(formatDate(selectedBackup.updatedAt))} · ${escapeHtml(selectedBackup.size)} bytes.`
                  : "Create snapshots before risky imports, cleanup work, or schema changes."
              }
            </p>
            <div class="button-row">
              <button class="secondary-button" type="button" id="create-backup-button">Create backup</button>
              <button class="secondary-button" type="button" id="restore-backup-button" ${state.selectedBackup ? "" : "disabled"}>Restore backup</button>
            </div>
          </section>
          <section class="modal-section danger-section">
            <h3>Reset</h3>
            <p class="helper-copy">Clear all local objects, tags, jobs, collections, and relations to return the workspace to an empty state.</p>
            <div class="button-row">
              <button class="danger-button" type="button" id="clear-system-button">Clear system</button>
            </div>
          </section>
        </div>
      </div>
    </div>
  `;
}

function renderSelectionPanel() {
  const count = state.selectedObjectIds.length;
  const stacks = state.collectionsDetail.filter((item) => item.collectionType === "stack");
  const projects = state.collectionsDetail.filter((item) => item.collectionType === "project");

  if (count <= 0) {
    return "";
  }

  if (count === 1) {
    return `
      <section class="panel selection-panel">
        <div class="selection-note">
          <strong>1 repo in the working set.</strong>
          <span>Cmd/Ctrl+click another repo to unlock bulk actions.</span>
        </div>
        <button class="secondary-button" type="button" id="bulk-clear-selection-button">Clear selection</button>
      </section>
    `;
  }

  return `
    <section class="panel selection-panel">
      <div class="selection-header">
        <div>
          <h2>${escapeHtml(count)} selected</h2>
          <p>Bulk actions stay hidden until the working set is actually multi-select.</p>
        </div>
        <button class="secondary-button" type="button" id="bulk-clear-selection-button">Clear selection</button>
      </div>
      <div class="bulk-grid">
        <div class="bulk-group">
          <button class="secondary-button" type="button" id="bulk-favorite-button">Favorite selected</button>
          <button class="secondary-button" type="button" id="bulk-leading-button">Leading selected</button>
        </div>
        <label class="field">
          <span>Add tag</span>
          <div class="inline-form">
            <input class="input" id="bulk-tag-input" placeholder="agent-stack or benchmark-candidate" />
            <button class="secondary-button" type="button" id="bulk-tag-button">Apply</button>
          </div>
        </label>
        <label class="field">
          <span>Add to stack</span>
          <div class="inline-form">
            <select class="select" id="bulk-stack-select">
              <option value="">Choose a stack</option>
              ${stacks.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}
            </select>
            <button class="secondary-button" type="button" id="bulk-stack-button" ${stacks.length ? "" : "disabled"}>Add</button>
          </div>
        </label>
        <label class="field">
          <span>Add to project</span>
          <div class="inline-form">
            <select class="select" id="bulk-project-select">
              <option value="">Choose a project</option>
              ${projects.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}
            </select>
            <button class="secondary-button" type="button" id="bulk-project-button" ${projects.length ? "" : "disabled"}>Add</button>
          </div>
        </label>
      </div>
    </section>
  `;
}

function renderObjectRow(item, active) {
  const metadata = item.metadata || {};
  const topTags = item.tags.slice(0, 4);
  const hiddenTagCount = Math.max(0, item.tags.length - topTags.length);
  const topBuckets = item.bucketPaths.slice(0, 3);
  const hiddenBucketCount = Math.max(0, item.bucketPaths.length - topBuckets.length);
  const process = summarizeProcess(item.process);
  const isSelected = state.selectedObjectIds.includes(item.id);

  return `
    <article class="object-row ${active ? "is-active" : ""} ${isSelected ? "is-selected" : ""}" data-object-id="${item.id}" draggable="true">
      <div class="object-row-main">
        <div class="object-row-head">
          <div class="object-title-block">
            <div class="object-kicker">${escapeHtml(item.sourceKey)} · ${escapeHtml(item.objectType)}</div>
            <h3 class="object-title">${escapeHtml(item.title)}</h3>
          </div>
          <div class="badge-row">
            ${item.isFavorite ? '<span class="inline-badge accent">Favorite</span>' : ""}
            ${item.isLeading ? '<span class="inline-badge gold">Leading</span>' : ""}
            ${isSelected ? '<span class="inline-badge selected">Selected</span>' : ""}
            <span class="inline-badge ${escapeHtml(process.tone)}">${escapeHtml(process.label)}</span>
          </div>
        </div>
        <p class="object-description">${escapeHtml(item.description || "No description available yet.")}</p>
        <div class="chip-row">
          ${topTags.map((tag) => `<button class="tag-filter-chip passive" type="button" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`).join("")}
          ${hiddenTagCount ? `<span class="inline-badge muted">+${escapeHtml(hiddenTagCount)} more</span>` : ""}
        </div>
        <div class="chip-row bucket-chip-row">
          ${topBuckets.length
            ? topBuckets.map((bucket) => `<span class="tag-filter-chip bucket-chip">${escapeHtml(bucket)}</span>`).join("")
            : '<span class="tag-filter-chip unsorted-chip">Unsorted</span>'}
          ${hiddenBucketCount ? `<span class="inline-badge muted">+${escapeHtml(hiddenBucketCount)} more buckets</span>` : ""}
        </div>
      </div>
      <dl class="object-stats">
        <div><dt>Stars</dt><dd>${escapeHtml(formatCompactNumber(metadata.stargazers))}</dd></div>
        <div><dt>Forks</dt><dd>${escapeHtml(formatCompactNumber(metadata.forks))}</dd></div>
        <div><dt>Primary</dt><dd>${escapeHtml(metadata.primaryLanguage || "n/a")}</dd></div>
        <div><dt>Starred</dt><dd>${escapeHtml(formatRelativeTime(item.starredAt || item.createdAt))}</dd></div>
      </dl>
    </article>
  `;
}

function renderAtomicView() {
  const objects = state.dashboard?.objects || [];
  const tags = (state.dashboard?.tags || []).slice(0, 24);
  const selected = objects.find((item) => item.id === state.selectedObjectId) || null;
  const embeddingsEnabled = Boolean(state.dashboard?.capabilities.embeddingsEnabled);

  return `
    <div class="content-stack">
      <section class="panel surface-block">
        <div class="toolbar-row">
          <label class="field search-field">
            <span>Search</span>
            <div class="search-input-wrap">
              <input class="input" id="search-input" placeholder="terminal ai coding agent framework" value="${escapeHtml(state.query)}" />
              ${state.query ? '<button class="clear-button" type="button" id="clear-search-button">Clear</button>' : ""}
            </div>
          </label>
          <label class="field compact-field">
            <span>Mode</span>
            <select class="select" id="mode-select">
              <option value="hybrid" ${state.mode === "hybrid" ? "selected" : ""}>Hybrid</option>
              <option value="keyword" ${state.mode === "keyword" ? "selected" : ""}>Keyword</option>
              <option value="semantic" ${state.mode === "semantic" ? "selected" : ""} ${embeddingsEnabled ? "" : "disabled"}>Semantic</option>
            </select>
          </label>
          <label class="field compact-field">
            <span>Sort</span>
            <select class="select" id="sort-select">
              ${sortOptions
                .filter((option) => option.value !== "best_match" || state.query)
                .map((option) => `<option value="${option.value}" ${state.sort === option.value ? "selected" : ""}>${escapeHtml(option.label)}</option>`)
                .join("")}
            </select>
          </label>
          <div class="toolbar-actions">
            <button class="secondary-button" type="button" id="select-visible-button" ${objects.length ? "" : "disabled"}>Select visible</button>
            <button class="secondary-button" type="button" id="start-manual-sort-current-button" ${objects.length ? "" : "disabled"}>Sort current list</button>
            <button class="secondary-button" type="button" id="clear-filters-button" ${(state.query || state.activeTags.length || state.sort === "best_match") ? "" : "disabled"}>Clear filters</button>
          </div>
        </div>
        <details class="filter-disclosure" ${state.activeTags.length ? "open" : ""}>
          <summary>Tag filters ${state.activeTags.length ? `<span>${escapeHtml(state.activeTags.length)}</span>` : ""}</summary>
          <div class="chip-row">
            ${tags.length ? tags.map((tag) => `<button class="tag-filter-chip ${state.activeTags.includes(tag.label) ? "active" : ""}" type="button" data-tag="${escapeHtml(tag.label)}">${escapeHtml(tag.label)}</button>`).join("") : '<span class="muted-copy">Import repos to build category filters.</span>'}
          </div>
        </details>
        <div class="toolbar-footer">
          <div class="results-copy">
            <strong>${escapeHtml(objects.length)}</strong>
            <span>${state.query ? `results for "${escapeHtml(state.query)}"` : "results in the current view"}</span>
          </div>
          <div class="active-filters">
            ${state.query ? `<span class="inline-badge muted">Query · ${escapeHtml(state.query)}</span>` : ""}
            ${state.activeTags.map((tag) => `<button class="tag-filter-chip active" type="button" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`).join("")}
          </div>
        </div>
      </section>

      ${renderSelectionPanel()}

      <section class="panel list-surface">
        <div class="list-header">
          <span>Repositories</span>
          <span>Click to inspect. Cmd/Ctrl+click to add or remove from the working set.</span>
        </div>
        <div class="object-list">
          ${objects.length ? objects.map((item) => renderObjectRow(item, selected?.id === item.id)).join("") : `
            <div class="empty-state">
              <h3>No objects in this view</h3>
              <p>Import a GitHub user or remove some filters to repopulate the workspace.</p>
            </div>
          `}
        </div>
      </section>
    </div>
  `;
}

function renderBucketFolderCard(node, currentObject) {
  const isAssigned = Boolean(currentObject?.bucketPaths?.includes(node.fullPath));
  const isSelected = state.selectedBucketId === node.id;
  const isExpanded = state.expandedBucketIds.includes(node.id);

  return `
    <article
      class="bucket-folder-card ${isSelected ? "selected" : ""} ${isAssigned ? "assigned" : ""}"
      data-open-bucket="${node.id}"
      data-drop-bucket-id="${node.id}"
      draggable="true"
      data-drag-bucket-id="${node.id}"
    >
      <div class="bucket-folder-head">
        <div>
          <div class="object-kicker">Bucket</div>
          <h3>${escapeHtml(node.name)}</h3>
        </div>
        <div class="button-row">
          <button class="secondary-button compact-button" type="button" data-toggle-bucket="${node.id}">
            ${isExpanded ? "Collapse" : "Expand"}
          </button>
          ${currentObject ? `<button class="secondary-button compact-button" type="button" data-assign-current-bucket="${escapeHtml(node.fullPath)}">Drop repo</button>` : ""}
        </div>
      </div>
      <p class="bucket-folder-path">${escapeHtml(node.fullPath)}</p>
      <div class="chip-row">
        <span class="inline-badge muted">${escapeHtml(node.children.length)} subbuckets</span>
        <span class="inline-badge muted">${escapeHtml(node.directObjectCount)} direct repos</span>
        <span class="inline-badge muted">${escapeHtml(node.objectCount)} total repos</span>
        ${isAssigned ? '<span class="inline-badge accent">Current repo here</span>' : ""}
      </div>
      ${isExpanded ? `
        <div class="bucket-folder-preview">
          ${node.children.slice(0, 4).map((child) => `<span class="tag-filter-chip passive">${escapeHtml(child.name)}</span>`).join("")}
          ${node.directObjects.slice(0, 4).map((item) => `<span class="tag-filter-chip bucket-chip">${escapeHtml(item.title)}</span>`).join("")}
          ${!node.children.length && !node.directObjects.length ? '<span class="muted-copy">Empty bucket.</span>' : ""}
        </div>
      ` : ""}
    </article>
  `;
}

function renderBucketRepoChip(item, selectedBucket) {
  const removable = selectedBucket && item.bucketPaths.includes(selectedBucket.fullPath);
  return `
    <article class="bucket-repo-card" draggable="true" data-drag-object-id="${item.id}">
      <div>
        <strong>${escapeHtml(item.title)}</strong>
        <p>${escapeHtml(item.description || "No description available.")}</p>
      </div>
      <div class="button-row">
        <a class="secondary-button compact-button link-button" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">Open</a>
        ${removable ? `<button class="secondary-button compact-button" type="button" data-remove-object-from-selected-bucket="${item.id}">Remove</button>` : ""}
      </div>
    </article>
  `;
}

function renderBucketsView() {
  const manualSorts = state.manualSorts || [];
  const selectedSort = state.manualSortDetail || manualSorts.find((item) => item.id === state.selectedManualSortId) || null;
  const currentObject = state.manualSortDetail?.currentObject || null;
  const buckets = state.buckets || [];
  const activeSortCount = manualSorts.filter((item) => item.status === "active").length;
  const selectedBucket = findBucketNodeById(buckets, state.selectedBucketId) || buckets[0] || null;
  const bucketRenameValue = state.bucketRenameDraft || selectedBucket?.name || "";
  const canGoPrevious = Boolean(selectedSort && selectedSort.currentIndex > 0);
  const canGoNext = Boolean(selectedSort && currentObject && selectedSort.currentIndex < (selectedSort.totalCount - 1));

  return `
    <div class="content-stack">
      <section class="panel surface-block">
        <div class="section-header">
          <div>
            <h2>Buckets</h2>
            <p>Create nested buckets, run resumable manual-sort batches, and place repos quickly with typing or drag and drop.</p>
          </div>
          <div class="section-meta">${escapeHtml(buckets.length)} root buckets · ${escapeHtml(activeSortCount)} active sorts</div>
        </div>
        <div class="bucket-topbar">
          <label class="field">
            <span>Create bucket path</span>
            <div class="inline-form">
              <input class="input" id="bucket-draft-input" placeholder="ai/tools or frontend/react/animation" value="${escapeHtml(state.bucketDraft)}" />
              <button class="secondary-button" type="button" id="create-bucket-button">Create</button>
            </div>
          </label>
          <form class="manual-sort-form" id="manual-sort-create-form">
            <div class="manual-sort-grid">
              <label class="field">
                <span>Sort name</span>
                <input class="input" id="manual-sort-name" placeholder="Optional" value="${escapeHtml(state.manualSortForm.name)}" />
              </label>
              <label class="field compact-field">
                <span>Timeframe (days)</span>
                <input class="input" id="manual-sort-timeframe" type="number" min="1" value="${escapeHtml(state.manualSortForm.timeframeDays)}" />
              </label>
              <label class="field compact-field">
                <span>Bucket filter</span>
                <select class="select" id="manual-sort-bucket-filter">
                  <option value="none" ${state.manualSortForm.bucketFilter === "none" ? "selected" : ""}>No buckets only</option>
                  <option value="all" ${state.manualSortForm.bucketFilter === "all" ? "selected" : ""}>All repos</option>
                </select>
              </label>
              <label class="field">
                <span>Tags</span>
                <input class="input" id="manual-sort-tags" placeholder="terminal, ai" value="${escapeHtml(state.manualSortForm.tagFilters)}" />
              </label>
              <label class="field compact-field">
                <span>Tag match</span>
                <select class="select" id="manual-sort-tag-match">
                  <option value="all" ${state.manualSortForm.tagMatchMode === "all" ? "selected" : ""}>Match all</option>
                  <option value="any" ${state.manualSortForm.tagMatchMode === "any" ? "selected" : ""}>Match any</option>
                </select>
              </label>
              <label class="field">
                <span>Search terms</span>
                <input class="input" id="manual-sort-search-terms" placeholder="agent, terminal ui" value="${escapeHtml(state.manualSortForm.searchTerms)}" />
              </label>
              <label class="field compact-field">
                <span>Search match</span>
                <select class="select" id="manual-sort-search-match">
                  <option value="all" ${state.manualSortForm.searchMatchMode === "all" ? "selected" : ""}>Match all</option>
                  <option value="any" ${state.manualSortForm.searchMatchMode === "any" ? "selected" : ""}>Match any</option>
                </select>
              </label>
            </div>
            <div class="button-row">
              <button class="primary-button" type="submit">Start manual sort</button>
            </div>
          </form>
        </div>
      </section>

      <section class="panel surface-block">
        <div class="section-header">
          <div>
            <h2>Manual sorts</h2>
            <p>Pause, resume, or reopen any batch. Each one keeps its own snapshot of repos to sort.</p>
          </div>
          <div class="section-meta">${escapeHtml(manualSorts.length)} total</div>
        </div>
        <div class="data-list">
          ${manualSorts.length ? manualSorts.map((manualSort) => `
            <article class="data-row manual-sort-row ${state.selectedManualSortId === manualSort.id ? "active" : ""}">
              <button class="data-row-main text-button" type="button" data-open-manual-sort="${manualSort.id}">
                <strong>${escapeHtml(manualSort.name)}</strong>
                <span>${escapeHtml(manualSort.completedCount)} / ${escapeHtml(manualSort.totalCount)} sorted · item ${escapeHtml(Math.min(manualSort.currentIndex + 1, Math.max(1, manualSort.totalCount)))} · ${escapeHtml(manualSort.status)}</span>
              </button>
              <div class="button-row">
                ${manualSort.status === "paused" ? `<button class="secondary-button compact-button" type="button" data-resume-manual-sort="${manualSort.id}">Resume</button>` : ""}
                ${manualSort.status === "active" ? `<button class="secondary-button compact-button" type="button" data-pause-manual-sort="${manualSort.id}">Pause</button>` : ""}
              </div>
            </article>
          `).join("") : `
            <div class="empty-state">
              <h3>No manual sorts yet</h3>
              <p>Create a batch above to start sorting recent stars into buckets.</p>
            </div>
          `}
        </div>
      </section>

      <section class="panel surface-block">
        <div class="section-header">
          <div>
            <h2>Bucket canvas</h2>
            <p>Folders are interactive cards. Click one to open it, rename it, move it, or inspect the repos and subbuckets inside.</p>
          </div>
          <div class="section-meta">${currentObject ? "Repo drag is enabled" : "Drag repos from Atomic or open a manual sort"}</div>
        </div>
        <div class="unsorted-drop-zone" data-drop-unsorted="root">
          <strong>Unsorted</strong>
          <span>Drop a repo here to remove it from the selected bucket.</span>
        </div>
        <div class="bucket-canvas ${currentObject ? "is-ready" : ""}">
          ${buckets.length ? buckets.map((bucket) => renderBucketFolderCard(bucket, currentObject)).join("") : `
            <div class="empty-state compact">
              <p>No buckets yet. Create one above or type bucket paths while sorting.</p>
            </div>
          `}
        </div>
        ${selectedBucket ? `
          <div class="bucket-detail-surface">
            <div class="section-header">
              <div>
                <h2>${escapeHtml(selectedBucket.name)}</h2>
                <p>${escapeHtml(selectedBucket.fullPath)} · ${escapeHtml(selectedBucket.objectCount)} repos across this bucket subtree.</p>
              </div>
              <div class="button-row">
                <button class="secondary-button compact-button" type="button" data-toggle-bucket="${selectedBucket.id}">
                  ${state.expandedBucketIds.includes(selectedBucket.id) ? "Collapse preview" : "Expand preview"}
                </button>
              </div>
            </div>
            <div class="bucket-detail-grid">
              <label class="field">
                <span>Rename bucket</span>
                <div class="inline-form">
                  <input class="input" id="bucket-rename-input" value="${escapeHtml(bucketRenameValue)}" />
                  <button class="secondary-button" type="button" id="rename-bucket-button" data-bucket-id="${selectedBucket.id}">Rename</button>
                </div>
              </label>
              <label class="field">
                <span>Move bucket</span>
                <div class="inline-form">
                  <select class="select" id="move-bucket-parent-select">
                    <option value="">Move to root</option>
                    ${flattenBucketNodes(buckets)
                      .filter((item) => item.id !== selectedBucket.id && !item.fullPath.startsWith(`${selectedBucket.fullPath}/`))
                      .map((item) => `<option value="${item.id}">${escapeHtml(item.fullPath)}</option>`)
                      .join("")}
                  </select>
                  <button class="secondary-button" type="button" id="move-bucket-button" data-bucket-id="${selectedBucket.id}">Move</button>
                </div>
              </label>
            </div>
            <div class="bucket-detail-columns">
              <section class="bucket-detail-column">
                <h3>Subbuckets</h3>
                <div class="bucket-children-grid">
                  ${selectedBucket.children.length
                    ? selectedBucket.children.map((child) => renderBucketFolderCard(child, currentObject)).join("")
                    : '<div class="empty-state compact"><p>No subbuckets here yet.</p></div>'}
                </div>
              </section>
              <section class="bucket-detail-column">
                <h3>Direct repos</h3>
                <div class="bucket-repo-grid">
                  ${selectedBucket.directObjects.length
                    ? selectedBucket.directObjects.map((item) => renderBucketRepoChip(item, selectedBucket)).join("")
                    : '<div class="empty-state compact"><p>No repos directly in this bucket yet.</p></div>'}
                </div>
              </section>
            </div>
          </div>
        ` : ""}
      </section>

      <section class="panel surface-block">
        <div class="section-header">
          <div>
            <h2>Current repo</h2>
            <p>${selectedSort ? `${escapeHtml(selectedSort.remainingCount || 0)} repos remaining · item ${escapeHtml(Math.min(selectedSort.currentIndex + 1, Math.max(1, selectedSort.totalCount)))} of ${escapeHtml(selectedSort.totalCount)}.` : "Select a manual sort to begin."}</p>
          </div>
          <div class="button-row">
            <button class="secondary-button" type="button" id="manual-sort-previous-button" ${(canGoPrevious && currentObject) ? "" : "disabled"}>Previous</button>
            <button class="secondary-button" type="button" id="manual-sort-next-button" ${canGoNext ? "" : "disabled"}>Next</button>
          </div>
        </div>
        ${currentObject ? `
          <div class="manual-sort-current" id="manual-sort-current-card" draggable="true" data-manual-sort-object-id="${currentObject.id}">
            <div class="current-object-head">
              <div>
                <div class="object-kicker">${escapeHtml(currentObject.sourceKey)} · ${escapeHtml(currentObject.objectType)}</div>
                <h3>${escapeHtml(currentObject.title)}</h3>
                <p>${escapeHtml(currentObject.description || "No description available.")}</p>
              </div>
              <a class="primary-button link-button" href="${escapeHtml(currentObject.url)}" target="_blank" rel="noreferrer">Open GitHub</a>
            </div>
            <div class="detail-grid">
              <div class="detail-item"><span>Starred</span><strong>${escapeHtml(formatDate(currentObject.metadata?.starredAt))}</strong></div>
              <div class="detail-item"><span>Primary</span><strong>${escapeHtml(currentObject.metadata?.primaryLanguage || "n/a")}</strong></div>
              <div class="detail-item"><span>Stars</span><strong>${escapeHtml(formatCompactNumber(currentObject.metadata?.stargazers))}</strong></div>
              <div class="detail-item"><span>Forks</span><strong>${escapeHtml(formatCompactNumber(currentObject.metadata?.forks))}</strong></div>
            </div>
            <div class="inspector-section">
              <h3>Assigned buckets</h3>
              <div class="chip-row">
                ${currentObject.bucketPaths.length ? currentObject.bucketPaths.map((path) => {
                  const bucket = flattenBucketNodes(state.buckets).find((item) => item.fullPath === path);
                  return `
                    <button class="tag-filter-chip active" type="button" data-remove-bucket-path="${escapeHtml(path)}" data-remove-bucket-id="${escapeHtml(bucket?.id || "")}">
                      ${escapeHtml(path)} ×
                    </button>
                  `;
                }).join("") : '<span class="muted-copy">No buckets assigned yet.</span>'}
              </div>
            </div>
            <form class="manual-sort-assign-form" id="manual-sort-assign-form">
              <label class="field">
                <span>Assign bucket paths</span>
                <div class="inline-form">
                  <input class="input" id="manual-sort-buckets-input" placeholder="bucket_name, another_bucket/sub_bucket, bucket3" />
                  <button class="secondary-button" type="submit">Apply + next</button>
                </div>
              </label>
              <div class="button-row">
                <button class="secondary-button" type="button" id="manual-sort-assign-only-button">Apply only</button>
                <button class="secondary-button" type="button" id="manual-sort-previous-secondary-button" ${canGoPrevious ? "" : "disabled"}>Previous</button>
                <button class="secondary-button" type="button" id="manual-sort-next-secondary-button">Next without changes</button>
              </div>
            </form>
            <div class="readme-box">${escapeHtml(currentObject.readmeExcerpt || "README content not available yet.")}</div>
          </div>
        ` : `
          <div class="empty-state">
            <h3>${selectedSort ? "This manual sort is complete" : "No manual sort selected"}</h3>
            <p>${selectedSort ? "Open another sort or create a new batch." : "Create a batch above to pull in repos for manual sorting."}</p>
          </div>
        `}
      </section>
    </div>
  `;
}

function renderTagsView() {
  const tags = state.dashboard?.tags || [];

  return `
    <section class="panel surface-block">
      <div class="section-header">
        <div>
          <h2>Tags</h2>
          <p>Use tags to pivot the whole workspace toward the repos that share a theme.</p>
        </div>
        <div class="section-meta">${escapeHtml(tags.length)} tags</div>
      </div>
      <div class="data-list">
        ${tags.length ? tags.map((tag) => `
          <button class="data-row tag-row ${state.activeTags.includes(tag.label) ? "active" : ""}" type="button" data-tag="${escapeHtml(tag.label)}">
            <div class="data-row-main">
              <strong>${escapeHtml(tag.label)}</strong>
              <span>${escapeHtml(tag.systemCount)} system assignments</span>
            </div>
            <div class="data-row-meta">${escapeHtml(tag.count)}</div>
          </button>
        `).join("") : `
          <div class="empty-state">
            <h3>No tags yet</h3>
            <p>Import repos first so the tagging layer has something to classify.</p>
          </div>
        `}
      </div>
    </section>
  `;
}

function renderCollectionComposer(type, collectionCount) {
  const label = type === "stack" ? "stack" : "project";

  return `
    <details class="composer" ${collectionCount ? "" : "open"}>
      <summary>New ${label}</summary>
      <form class="composer-form" id="create-${type}-form">
        <label class="field">
          <span>${type === "stack" ? "Name" : "Name"}</span>
          <input class="input" name="name" placeholder="${type === "stack" ? "Terminal AI coding stack" : "Agent memory research project"}" />
        </label>
        <label class="field">
          <span>Description</span>
          <textarea class="textarea" name="description" placeholder="What this collection is for and how you plan to use it."></textarea>
        </label>
        <div class="button-row">
          <button class="primary-button" type="submit">Create ${label}</button>
        </div>
      </form>
    </details>
  `;
}

function renderCollectionsView(type) {
  const collections = state.collectionsDetail.filter((item) => item.collectionType === type);
  const label = type === "stack" ? "Stacks" : "Projects";
  const description = type === "stack"
    ? "Group repos that belong together as a reusable build pattern."
    : "Attach repos to real or virtual projects so curation turns into execution.";

  return `
    <div class="content-stack">
      <section class="panel surface-block">
        <div class="section-header">
          <div>
            <h2>${escapeHtml(label)}</h2>
            <p>${escapeHtml(description)}</p>
          </div>
          <div class="section-meta">${escapeHtml(collections.length)} ${escapeHtml(label.toLowerCase())}</div>
        </div>
        ${renderCollectionComposer(type, collections.length)}
      </section>
      <section class="panel list-surface">
        <div class="data-list">
          ${collections.length ? collections.map((collection) => `
            <article class="data-row collection-row">
              <div class="data-row-main">
                <strong>${escapeHtml(collection.name)}</strong>
                <span>${escapeHtml(collection.description || "No description yet.")}</span>
                <div class="chip-row collection-preview">
                  ${collection.items.length
                    ? collection.items.slice(0, 6).map((item) => `<a class="tag-filter-chip passive" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">${escapeHtml(item.title)}</a>`).join("")
                    : '<span class="muted-copy">Add repos from the inspector or bulk actions.</span>'}
                </div>
              </div>
              <div class="data-row-meta">${escapeHtml(collection.itemCount)} repos</div>
            </article>
          `).join("") : `
            <div class="empty-state">
              <h3>No ${escapeHtml(label.toLowerCase())} yet</h3>
              <p>Create one here, then attach repos from Atomic view or the detail inspector.</p>
            </div>
          `}
        </div>
      </section>
    </div>
  `;
}

function renderJobRow(run, active) {
  return `
    <article class="job-row ${active ? "active" : ""}" data-job-id="${run.id}">
      <div class="job-row-head">
        <div>
          <strong>${escapeHtml(run.target)}</strong>
          <span>${escapeHtml(run.sourceKey)} · ${escapeHtml(run.phase)}</span>
        </div>
        <span class="inline-badge ${statusTone(run.status)}">${escapeHtml(run.progress)}%</span>
      </div>
      <p>${escapeHtml(run.message || "No job message yet.")}</p>
      <div class="progress-track">
        <div class="progress-bar" style="width:${run.progress}%"></div>
      </div>
      <div class="chip-row">
        <span class="inline-badge muted">New ${escapeHtml(run.stats.newlyStarred)}</span>
        <span class="inline-badge muted">Updated ${escapeHtml(run.stats.updated)}</span>
        <span class="inline-badge muted">Processed ${escapeHtml(run.stats.processed)}</span>
        <span class="inline-badge muted">Failed ${escapeHtml(run.stats.failed)}</span>
      </div>
    </article>
  `;
}

function renderJobDetail(run) {
  return `
    <section class="job-detail-panel">
      <div class="section-header">
        <div>
          <h2>${escapeHtml(run.target)}</h2>
          <p>${escapeHtml(run.message || "No detail yet.")}</p>
        </div>
        <span class="inline-badge ${statusTone(run.status)}">${escapeHtml(run.status)}</span>
      </div>
      <div class="detail-grid">
        <div class="detail-item"><span>Started</span><strong>${escapeHtml(formatDate(run.startedAt))}</strong></div>
        <div class="detail-item"><span>Updated</span><strong>${escapeHtml(formatDate(run.updatedAt))}</strong></div>
        <div class="detail-item"><span>Fetched</span><strong>${escapeHtml(run.stats.fetched)}</strong></div>
        <div class="detail-item"><span>Processed</span><strong>${escapeHtml(run.stats.processed)}</strong></div>
      </div>
      <div class="timeline-list">
        ${run.events.slice().reverse().map((event) => `
          <div class="timeline-item">
            <span class="status-dot ${escapeHtml(statusTone(event.status))}"></span>
            <div>
              <strong>${escapeHtml(event.message)}</strong>
              <span>${escapeHtml(event.phase)} · ${escapeHtml(formatDate(event.createdAt))}</span>
            </div>
          </div>
        `).join("")}
      </div>
    </section>
  `;
}

function renderJobsView() {
  const runs = state.syncRuns || [];
  const expanded = runs.find((run) => run.id === state.expandedJobId) || runs[0] || null;

  return `
    <section class="panel surface-block">
      <div class="section-header">
        <div>
          <h2>Jobs</h2>
          <p>Every import run stays inspectable with its phases, deltas, and full event timeline.</p>
        </div>
        <div class="section-meta">${escapeHtml(runs.length)} total · ${escapeHtml(runs.filter((run) => run.status === "running").length)} running</div>
      </div>
      <div class="jobs-layout">
        <div class="job-list">
          ${runs.length ? runs.map((run) => renderJobRow(run, expanded?.id === run.id)).join("") : `
            <div class="empty-state">
              <h3>No jobs yet</h3>
              <p>Start an import from the header to populate the timeline.</p>
            </div>
          `}
        </div>
        <div class="job-detail">
          ${expanded ? renderJobDetail(expanded) : `
            <div class="empty-state">
              <h3>No job selected</h3>
              <p>Select a run to inspect its full timeline.</p>
            </div>
          `}
        </div>
      </div>
    </section>
  `;
}

function renderRelationRow(item) {
  return `
    <article class="relation-row">
      <div class="relation-row-head">
        <div>
          <strong>${escapeHtml(item.title)}</strong>
          <span>${escapeHtml(item.relationType)} · starred ${escapeHtml(formatRelativeTime(item.starredAt || item.createdAt))}</span>
        </div>
        <span class="inline-badge muted">Stars ${escapeHtml(formatCompactNumber(item.metadata?.stargazers))}</span>
      </div>
      <p>${escapeHtml(item.description || "No description available.")}</p>
      <div class="chip-row">
        <span class="inline-badge muted">Forks ${escapeHtml(formatCompactNumber(item.metadata?.forks))}</span>
        <span class="inline-badge muted">Updated ${escapeHtml(formatRelativeTime(item.metadata?.sourceUpdatedAt || item.updatedAt))}</span>
        ${item.tags.slice(0, 4).map((tag) => `<span class="tag-filter-chip passive">${escapeHtml(tag)}</span>`).join("")}
      </div>
      <div class="button-row">
        <a class="secondary-button link-button" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">Open GitHub</a>
        <button class="secondary-button" type="button" data-relation-action="remove" data-relation-type="${escapeHtml(item.relationType)}" data-related-object-id="${item.id}">Remove relation</button>
      </div>
    </article>
  `;
}

function renderInspectorOverview(selected) {
  const metadata = selected.metadata || {};
  const stacks = state.collectionsDetail.filter((item) => item.collectionType === "stack");
  const projects = state.collectionsDetail.filter((item) => item.collectionType === "project");

  return `
    <div class="inspector-section-stack">
      <div class="detail-grid">
        <div class="detail-item"><span>Owner</span><strong>${escapeHtml(metadata.owner || "unknown")}</strong></div>
        <div class="detail-item"><span>Starred</span><strong>${escapeHtml(formatDate(metadata.starredAt))}</strong></div>
        <div class="detail-item"><span>Primary</span><strong>${escapeHtml(metadata.primaryLanguage || "n/a")}</strong></div>
        <div class="detail-item"><span>Stars / forks</span><strong>${escapeHtml(formatCompactNumber(metadata.stargazers))} / ${escapeHtml(formatCompactNumber(metadata.forks))}</strong></div>
      </div>

      <section class="inspector-section">
        <h3>Tags</h3>
        <div class="chip-row">
          ${selected.tags.length ? selected.tags.map((tag) => `<button class="tag-filter-chip ${state.activeTags.includes(tag) ? "active" : "passive"}" type="button" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`).join("") : '<span class="muted-copy">No tags yet.</span>'}
        </div>
      </section>

      <section class="inspector-section">
        <h3>Buckets</h3>
        <div class="chip-row">
          ${selected.bucketPaths.length ? selected.bucketPaths.map((path) => `<span class="tag-filter-chip passive">${escapeHtml(path)}</span>`).join("") : '<span class="muted-copy">No buckets assigned yet.</span>'}
        </div>
      </section>

      <section class="inspector-section">
        <h3>Organize</h3>
        <div class="organize-grid">
          <label class="field">
            <span>Add to stack</span>
            <div class="inline-form">
              <select class="select" id="detail-stack-select">
                <option value="">Choose a stack</option>
                ${stacks.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}
              </select>
              <button class="secondary-button" type="button" id="detail-stack-button" data-object-id="${selected.id}" ${stacks.length ? "" : "disabled"}>Add</button>
            </div>
          </label>
          <label class="field">
            <span>Add to project</span>
            <div class="inline-form">
              <select class="select" id="detail-project-select">
                <option value="">Choose a project</option>
                ${projects.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}
              </select>
              <button class="secondary-button" type="button" id="detail-project-button" data-object-id="${selected.id}" ${projects.length ? "" : "disabled"}>Add</button>
            </div>
          </label>
        </div>
      </section>

      <section class="inspector-section">
        <h3>README excerpt</h3>
        <div class="readme-box">${escapeHtml(selected.readmeExcerpt || "README content not available yet.")}</div>
      </section>
    </div>
  `;
}

function renderInspectorRelations(selected) {
  const objects = state.dashboard?.objects || [];
  const altRelations = (selected.relations || []).filter((item) => item.relationType === "ALT_OF");
  const altCandidates = objects.filter((item) => item.id !== selected.id);

  return `
    <div class="inspector-section-stack">
      <section class="inspector-section">
        <h3>ALT workflow</h3>
        <form id="alt-link-form">
          <label class="field">
            <span>Link another repo as an ALT</span>
            <div class="inline-form">
              <select class="select" id="alt-target-select">
                <option value="">Choose a repo from the current view</option>
                ${altCandidates.map((item) => `<option value="${item.id}">${escapeHtml(item.title)}</option>`).join("")}
              </select>
              <button class="secondary-button" type="submit">Add ALT</button>
            </div>
          </label>
        </form>
      </section>
      <section class="inspector-section">
        <h3>Linked alternatives</h3>
        <div class="relation-list">
          ${altRelations.length ? altRelations.map(renderRelationRow).join("") : '<div class="empty-state compact"><p>No ALT relations yet. Link competing repos here to compare them without leaving the inspector.</p></div>'}
        </div>
      </section>
    </div>
  `;
}

function renderInspectorProcess(selected) {
  const metadata = selected.metadata || {};
  const languages = Object.entries(metadata.languages || {}).slice(0, 6);
  const topics = (metadata.topics || []).slice(0, 8);

  return `
    <div class="inspector-section-stack">
      <section class="inspector-section">
        <h3>Process state</h3>
        <div class="chip-row">
          ${Object.entries(selected.process || {}).map(([key, value]) => processBadge(key, value)).join("") || '<span class="muted-copy">No process state recorded yet.</span>'}
        </div>
      </section>
      <section class="inspector-section">
        <h3>Metadata</h3>
        <div class="detail-grid">
          <div class="detail-item"><span>Last commit</span><strong>${escapeHtml(formatDate(metadata.pushedAt))}</strong></div>
          <div class="detail-item"><span>Updated</span><strong>${escapeHtml(formatDate(metadata.sourceUpdatedAt || selected.updatedAt))}</strong></div>
          <div class="detail-item"><span>Source</span><strong>${escapeHtml(selected.sourceKey)}</strong></div>
          <div class="detail-item"><span>Object type</span><strong>${escapeHtml(selected.objectType)}</strong></div>
        </div>
      </section>
      <section class="inspector-section">
        <h3>Topics</h3>
        <div class="chip-row">
          ${topics.length ? topics.map((topic) => `<span class="tag-filter-chip passive">${escapeHtml(topic)}</span>`).join("") : '<span class="muted-copy">No topics fetched.</span>'}
        </div>
      </section>
      <section class="inspector-section">
        <h3>Languages</h3>
        <div class="chip-row">
          ${languages.length ? languages.map(([name, bytes]) => `<span class="inline-badge muted">${escapeHtml(name)} · ${escapeHtml(bytes)}</span>`).join("") : '<span class="muted-copy">No language breakdown fetched.</span>'}
        </div>
      </section>
    </div>
  `;
}

function renderObjectDetail() {
  const objects = state.dashboard?.objects || [];
  const selected = state.objectDetail || objects.find((item) => item.id === state.selectedObjectId);

  if (!selected) {
    return `
      <section class="panel inspector-surface">
        <div class="section-header">
          <div>
            <h2>Select a repo</h2>
            <p>Use Atomic view to inspect metadata, process state, relations, and collection actions.</p>
          </div>
        </div>
      </section>
    `;
  }

  let tabContent = renderInspectorOverview(selected);
  if (state.inspectorTab === "relations") {
    tabContent = renderInspectorRelations(selected);
  }
  if (state.inspectorTab === "process") {
    tabContent = renderInspectorProcess(selected);
  }

  return `
    <section class="panel inspector-surface">
      <div class="section-header">
        <div>
          <div class="object-kicker">${escapeHtml(selected.sourceKey)} · ${escapeHtml(selected.objectType)}</div>
          <h2>${escapeHtml(selected.title)}</h2>
          <p>${escapeHtml(selected.description || "No description available.")}</p>
        </div>
      </div>
      <div class="button-row inspector-actions">
        <button class="secondary-button" type="button" data-mark="favorite" data-value="${selected.isFavorite ? "0" : "1"}" data-object-id="${selected.id}">
          ${selected.isFavorite ? "Unfavorite" : "Favorite"}
        </button>
        <button class="secondary-button" type="button" data-mark="leading" data-value="${selected.isLeading ? "0" : "1"}" data-object-id="${selected.id}">
          ${selected.isLeading ? "Unset leading" : "Set leading"}
        </button>
        <a class="primary-button link-button" href="${escapeHtml(selected.url)}" target="_blank" rel="noreferrer">Open GitHub</a>
      </div>
      <div class="tab-row" role="tablist" aria-label="Inspector sections">
        ${inspectorTabs.map((tab) => `
          <button
            class="tab-button ${state.inspectorTab === tab.key ? "active" : ""}"
            type="button"
            data-inspector-tab="${tab.key}"
          >
            ${escapeHtml(tab.label)}
          </button>
        `).join("")}
      </div>
      ${tabContent}
    </section>
  `;
}

function renderMainPanel() {
  if (state.view === "buckets") {
    return renderBucketsView();
  }

  if (state.view === "tags") {
    return renderTagsView();
  }

  if (state.view === "stacks") {
    return renderCollectionsView("stack");
  }

  if (state.view === "projects") {
    return renderCollectionsView("project");
  }

  if (state.view === "jobs") {
    return renderJobsView();
  }

  return renderAtomicView();
}

function render() {
  const app = document.querySelector("#app");
  const focusState = captureFocusState();
  const showInspector = !["jobs", "buckets"].includes(state.view);

  app.innerHTML = `
    <div class="shell">
      ${renderHeader()}
      ${renderViewTabs()}
      ${renderSummaryStrip()}
      ${renderStatusBar()}
      <section class="workspace ${showInspector ? "with-inspector" : "single-pane"}">
        <main class="main-pane">${renderMainPanel()}</main>
        ${showInspector ? `<aside class="inspector-pane">${renderObjectDetail()}</aside>` : ""}
      </section>
      ${renderImportModal()}
      ${renderSettingsModal()}
    </div>
  `;

  document.body.classList.toggle("modal-open", state.isImportModalOpen || state.isSettingsModalOpen);

  attachEvents();
  bindGlobalShortcuts();
  restoreFocusState(focusState);
}

function attachEvents() {
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.onclick = async () => {
      state.view = button.dataset.view;
      render();
    };
  });

  document.querySelector("#open-import-button")?.addEventListener("click", () => {
    state.isImportModalOpen = true;
    render();
  });

  document.querySelector("#open-settings-button")?.addEventListener("click", () => {
    state.isSettingsModalOpen = true;
    render();
  });

  document.querySelectorAll("[data-close-modal]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.closeModal === "import") {
        state.isImportModalOpen = false;
      }
      if (button.dataset.closeModal === "settings") {
        state.isSettingsModalOpen = false;
      }
      render();
    });
  });

  document.querySelectorAll("[data-modal-backdrop]").forEach((backdrop) => {
    backdrop.addEventListener("click", (event) => {
      if (event.target !== event.currentTarget) {
        return;
      }

      if (backdrop.dataset.modalBackdrop === "import") {
        state.isImportModalOpen = false;
      }
      if (backdrop.dataset.modalBackdrop === "settings") {
        state.isSettingsModalOpen = false;
      }
      render();
    });
  });

  document.querySelector("#refresh-button")?.addEventListener("click", async () => {
    state.message = "";
    await loadData();
  });

  document.querySelector("#import-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await startImport(
      document.querySelector("#import-username")?.value || "",
      document.querySelector("#import-token")?.value || "",
      document.querySelector("#import-reprocess-existing")?.checked || false,
    );
  });

  document.querySelector("#import-token")?.addEventListener("input", (event) => {
    state.importToken = event.target.value;
    setSavedImportToken(state.importToken.trim());
  });

  document.querySelector("#import-reprocess-existing")?.addEventListener("change", (event) => {
    state.importReprocessExisting = Boolean(event.target.checked);
  });

  document.querySelector("#reimport-last-button")?.addEventListener("click", async (event) => {
    const username = event.currentTarget.dataset.username;
    await startImport(
      username,
      document.querySelector("#import-token")?.value || "",
      document.querySelector("#import-reprocess-existing")?.checked || false,
    );
  });

  document.querySelector("#reimport-saved-token-button")?.addEventListener("click", async () => {
    const username = document.querySelector("#import-username")?.value.trim() || recentImportTarget();
    const token = getSavedImportToken();

    if (!username) {
      state.message = "Enter a GitHub username or re-import a previous target first.";
      render();
      return;
    }

    if (!token) {
      state.message = "No saved token is available in this browser.";
      render();
      return;
    }

    const tokenInput = document.querySelector("#import-token");
    if (tokenInput) {
      tokenInput.value = token;
    }

    await startImport(username, token, document.querySelector("#import-reprocess-existing")?.checked || false);
  });

  document.querySelectorAll("[data-reimport-username]").forEach((button) => {
    button.onclick = async () => {
      const username = button.dataset.reimportUsername;
      const usernameInput = document.querySelector("#import-username");
      if (usernameInput) {
        usernameInput.value = username || "";
      }
      await startImport(
        username,
        document.querySelector("#import-token")?.value || "",
        document.querySelector("#import-reprocess-existing")?.checked || false,
      );
    };
  });

  document.querySelector("#backup-select")?.addEventListener("change", (event) => {
    state.selectedBackup = event.target.value;
    render();
  });

  document.querySelector("#create-backup-button")?.addEventListener("click", async () => {
    try {
      const payload = await api("/api/backups/create", {
        method: "POST",
        body: "{}",
      });
      state.selectedBackup = payload.backup?.fileName || state.selectedBackup;
      await refreshAfterAdminAction(`Backup created: ${payload.backup?.fileName || "snapshot saved"}.`);
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  document.querySelector("#restore-backup-button")?.addEventListener("click", async () => {
    if (!state.selectedBackup) {
      state.message = "Choose a backup to restore.";
      render();
      return;
    }

    if (!window.confirm(`Restore ${state.selectedBackup}? This replaces the current local state.`)) {
      return;
    }

    try {
      await api("/api/backups/restore", {
        method: "POST",
        body: JSON.stringify({ fileName: state.selectedBackup }),
      });
      state.selectedObjectId = null;
      state.expandedJobId = null;
      await refreshAfterAdminAction(`Backup restored: ${state.selectedBackup}.`);
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  document.querySelector("#clear-system-button")?.addEventListener("click", async () => {
    if (!window.confirm("Clear all local objects, tags, jobs, collections, and relations?")) {
      return;
    }

    try {
      await api("/api/system/clear", {
        method: "POST",
        body: "{}",
      });
      state.selectedObjectId = null;
      state.expandedJobId = null;
      await refreshAfterAdminAction("Local system cleared.");
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  document.querySelector("#bucket-draft-input")?.addEventListener("input", (event) => {
    state.bucketDraft = event.target.value;
  });

  document.querySelector("#create-bucket-button")?.addEventListener("click", async () => {
    const path = document.querySelector("#bucket-draft-input")?.value.trim();
    if (!path) {
      state.message = "Enter a bucket path first.";
      render();
      return;
    }

    try {
      await api("/api/buckets", {
        method: "POST",
        body: JSON.stringify({ path }),
      });
      state.bucketDraft = "";
      await loadData();
      state.message = `Created bucket ${path}.`;
      render();
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  document.querySelectorAll("#manual-sort-name, #manual-sort-timeframe, #manual-sort-bucket-filter, #manual-sort-tags, #manual-sort-tag-match, #manual-sort-search-terms, #manual-sort-search-match").forEach((element) => {
    element.addEventListener("input", () => {
      state.manualSortForm = {
        ...state.manualSortForm,
        name: document.querySelector("#manual-sort-name")?.value || "",
        timeframeDays: Number(document.querySelector("#manual-sort-timeframe")?.value || 90),
        bucketFilter: document.querySelector("#manual-sort-bucket-filter")?.value || "none",
        tagFilters: document.querySelector("#manual-sort-tags")?.value || "",
        tagMatchMode: document.querySelector("#manual-sort-tag-match")?.value || "all",
        searchTerms: document.querySelector("#manual-sort-search-terms")?.value || "",
        searchMatchMode: document.querySelector("#manual-sort-search-match")?.value || "all",
      };
    });
    element.addEventListener("change", () => {
      state.manualSortForm = {
        ...state.manualSortForm,
        name: document.querySelector("#manual-sort-name")?.value || "",
        timeframeDays: Number(document.querySelector("#manual-sort-timeframe")?.value || 90),
        bucketFilter: document.querySelector("#manual-sort-bucket-filter")?.value || "none",
        tagFilters: document.querySelector("#manual-sort-tags")?.value || "",
        tagMatchMode: document.querySelector("#manual-sort-tag-match")?.value || "all",
        searchTerms: document.querySelector("#manual-sort-search-terms")?.value || "",
        searchMatchMode: document.querySelector("#manual-sort-search-match")?.value || "all",
      };
    });
  });

  document.querySelector("#manual-sort-create-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();

    try {
      const payload = await api("/api/manual-sorts", {
        method: "POST",
        body: JSON.stringify({
          name: document.querySelector("#manual-sort-name")?.value.trim() || "",
          filters: {
            timeframeDays: Number(document.querySelector("#manual-sort-timeframe")?.value || 90),
            bucketFilter: document.querySelector("#manual-sort-bucket-filter")?.value || "none",
            tagFilters: parseBucketInput(document.querySelector("#manual-sort-tags")?.value || ""),
            tagMatchMode: document.querySelector("#manual-sort-tag-match")?.value || "all",
            searchTerms: parseBucketInput(document.querySelector("#manual-sort-search-terms")?.value || ""),
            searchMatchMode: document.querySelector("#manual-sort-search-match")?.value || "all",
          },
        }),
      });

      state.selectedManualSortId = payload.manualSortId;
      state.view = "buckets";
      await loadData();
      state.message = "Manual sort created.";
      render();
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  document.querySelector("#search-input")?.addEventListener("input", (event) => {
    const nextValue = event.target.value;
    state.query = nextValue;

    if (state.query && state.sort === "recently_starred") {
      state.sort = "best_match";
    } else if (!state.query && state.sort === "best_match") {
      state.sort = "recently_starred";
    }

    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      loadData();
    }, 250);
  });

  document.querySelector("#clear-search-button")?.addEventListener("click", async () => {
    state.query = "";
    if (state.sort === "best_match") {
      state.sort = "recently_starred";
    }
    await loadData();
  });

  document.querySelector("#clear-filters-button")?.addEventListener("click", async () => {
    state.query = "";
    state.activeTags = [];
    if (state.sort === "best_match") {
      state.sort = "recently_starred";
    }
    await loadData();
  });

  document.querySelector("#start-manual-sort-current-button")?.addEventListener("click", async () => {
    const objectIds = (state.dashboard?.objects || []).map((item) => item.id);
    if (!objectIds.length) {
      state.message = "There are no repos in the current Atomic view.";
      render();
      return;
    }

    try {
      const payload = await api("/api/manual-sorts", {
        method: "POST",
        body: JSON.stringify({
          objectIds,
          sourceLabel: `Atomic view · ${summarizeCurrentAtomicView()}`,
          filters: {
            timeframeDays: Number(state.manualSortForm.timeframeDays || 90),
            bucketFilter: state.manualSortForm.bucketFilter || "none",
            tagFilters: parseBucketInput(state.manualSortForm.tagFilters || ""),
            tagMatchMode: state.manualSortForm.tagMatchMode || "all",
            searchTerms: parseBucketInput(state.manualSortForm.searchTerms || ""),
            searchMatchMode: state.manualSortForm.searchMatchMode || "all",
          },
        }),
      });

      state.selectedManualSortId = payload.manualSortId;
      state.view = "buckets";
      await loadData();
      state.message = "Manual sort created from the current Atomic view.";
      render();
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  document.querySelector("#mode-select")?.addEventListener("change", (event) => {
    state.mode = event.target.value;
    loadData();
  });

  document.querySelector("#sort-select")?.addEventListener("change", (event) => {
    state.sort = event.target.value;
    loadData();
  });

  document.querySelectorAll("[data-tag]").forEach((button) => {
    button.onclick = async () => {
      const tag = button.dataset.tag;
      if (!tag) {
        return;
      }

      state.activeTags = state.activeTags.includes(tag)
        ? state.activeTags.filter((item) => item !== tag)
        : [...state.activeTags, tag];

      state.view = "atomic";
      await loadData();
    };
  });

  document.querySelectorAll("[data-open-manual-sort]").forEach((button) => {
    button.addEventListener("click", async () => {
      state.selectedManualSortId = Number(button.dataset.openManualSort);
      state.view = "buckets";
      await loadManualSortDetail(state.selectedManualSortId);
    });
  });

  document.querySelectorAll("[data-pause-manual-sort]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await api(`/api/manual-sorts/${button.dataset.pauseManualSort}/pause`, {
          method: "POST",
          body: "{}",
        });
        await loadData();
        state.message = "Manual sort paused.";
        render();
      } catch (error) {
        state.message = error.message;
        render();
      }
    });
  });

  document.querySelectorAll("[data-resume-manual-sort]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await api(`/api/manual-sorts/${button.dataset.resumeManualSort}/resume`, {
          method: "POST",
          body: "{}",
        });
        state.selectedManualSortId = Number(button.dataset.resumeManualSort);
        await loadData();
        state.message = "Manual sort resumed.";
        render();
      } catch (error) {
        state.message = error.message;
        render();
      }
    });
  });

  document.querySelectorAll("[data-open-bucket]").forEach((element) => {
    element.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("button, input, select, textarea, a")) {
        return;
      }

      state.selectedBucketId = Number(element.dataset.openBucket);
      const selectedBucket = findBucketNodeById(state.buckets, state.selectedBucketId);
      state.bucketRenameDraft = selectedBucket?.name || "";
      render();
    });
  });

  document.querySelectorAll("[data-toggle-bucket]").forEach((button) => {
    button.addEventListener("click", () => {
      const bucketId = Number(button.dataset.toggleBucket);
      if (!bucketId) {
        return;
      }

      state.expandedBucketIds = state.expandedBucketIds.includes(bucketId)
        ? state.expandedBucketIds.filter((id) => id !== bucketId)
        : [...new Set([...state.expandedBucketIds, bucketId])];
      render();
    });
  });

  document.querySelector("#bucket-rename-input")?.addEventListener("input", (event) => {
    state.bucketRenameDraft = event.target.value;
  });

  document.querySelector("#rename-bucket-button")?.addEventListener("click", async (event) => {
    const bucketId = Number(event.currentTarget.dataset.bucketId || 0);
    const name = document.querySelector("#bucket-rename-input")?.value.trim();
    if (!bucketId || !name) {
      state.message = "Enter a bucket name first.";
      render();
      return;
    }

    try {
      await api("/api/buckets/rename", {
        method: "POST",
        body: JSON.stringify({ bucketId, name }),
      });
      await loadData();
      state.message = `Renamed bucket to ${name}.`;
      render();
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  document.querySelector("#move-bucket-button")?.addEventListener("click", async (event) => {
    const bucketId = Number(event.currentTarget.dataset.bucketId || 0);
    const parentIdValue = document.querySelector("#move-bucket-parent-select")?.value || "";
    if (!bucketId) {
      return;
    }

    try {
      await api("/api/buckets/move", {
        method: "POST",
        body: JSON.stringify({
          bucketId,
          parentId: parentIdValue ? Number(parentIdValue) : null,
        }),
      });
      await loadData();
      state.message = "Bucket moved.";
      render();
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  document.querySelectorAll("[data-assign-current-bucket]").forEach((button) => {
    button.addEventListener("click", async () => {
      const objectId = state.manualSortDetail?.currentObject?.id;
      const bucketPath = button.dataset.assignCurrentBucket;
      if (!objectId || !bucketPath) {
        return;
      }

      try {
        await assignBucketsToObject(objectId, [bucketPath]);
        await loadData();
        state.message = `Assigned ${bucketPath}.`;
        render();
      } catch (error) {
        state.message = error.message;
        render();
      }
    });
  });

  document.querySelectorAll("[data-remove-object-from-selected-bucket]").forEach((button) => {
    button.addEventListener("click", async () => {
      const objectId = Number(button.dataset.removeObjectFromSelectedBucket || 0);
      const selectedBucket = findBucketNodeById(state.buckets, state.selectedBucketId);
      if (!objectId || !selectedBucket) {
        return;
      }

      try {
        await removeBucketFromObject(objectId, selectedBucket.id);
        await loadData();
        state.message = `Removed repo from ${selectedBucket.fullPath}.`;
        render();
      } catch (error) {
        state.message = error.message;
        render();
      }
    });
  });

  document.querySelectorAll("[data-remove-bucket-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      const objectId = state.manualSortDetail?.currentObject?.id;
      const bucketId = Number(button.dataset.removeBucketId || 0);
      const bucketPath = button.dataset.removeBucketPath;
      if (!objectId || !bucketId) {
        return;
      }

      try {
        await removeBucketFromObject(objectId, bucketId);
        await loadData();
        state.message = `Removed ${bucketPath}.`;
        render();
      } catch (error) {
        state.message = error.message;
        render();
      }
    });
  });

  document.querySelector("#manual-sort-assign-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const currentObject = state.manualSortDetail?.currentObject;
    const input = document.querySelector("#manual-sort-buckets-input");
    const bucketPaths = parseBucketInput(input?.value || "");

    if (!currentObject) {
      state.message = "No current repo is loaded for this manual sort.";
      render();
      return;
    }

    try {
      await api(`/api/manual-sorts/${state.selectedManualSortId}/advance`, {
        method: "POST",
        body: JSON.stringify({
          objectId: currentObject.id,
          bucketPaths,
        }),
      });
      if (input) {
        input.value = "";
      }
      await loadData();
      state.message = "Buckets applied and moved to the next repo.";
      render();
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  document.querySelector("#manual-sort-assign-only-button")?.addEventListener("click", async () => {
    const currentObject = state.manualSortDetail?.currentObject;
    const input = document.querySelector("#manual-sort-buckets-input");
    const bucketPaths = parseBucketInput(input?.value || "");

    if (!currentObject || !bucketPaths.length) {
      state.message = "Enter one or more bucket paths first.";
      render();
      return;
    }

    try {
      await assignBucketsToObject(currentObject.id, bucketPaths);
      if (input) {
        input.value = "";
      }
      await loadData();
      state.message = "Bucket assignments saved.";
      render();
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  const moveManualSort = async (direction) => {
    const currentObject = state.manualSortDetail?.currentObject;
    if (!currentObject || !state.selectedManualSortId) {
      state.message = "No current repo is loaded for this manual sort.";
      render();
      return;
    }

    try {
      await api(`/api/manual-sorts/${state.selectedManualSortId}/advance`, {
        method: "POST",
        body: JSON.stringify({ objectId: currentObject.id, bucketPaths: [], direction }),
      });
      await loadData();
      state.message = direction === "previous" ? "Moved to the previous repo." : "Moved to the next repo.";
      render();
    } catch (error) {
      state.message = error.message;
      render();
    }
  };

  document.querySelector("#manual-sort-previous-button")?.addEventListener("click", async () => moveManualSort("previous"));
  document.querySelector("#manual-sort-previous-secondary-button")?.addEventListener("click", async () => moveManualSort("previous"));
  document.querySelector("#manual-sort-next-button")?.addEventListener("click", async () => moveManualSort("next"));
  document.querySelector("#manual-sort-next-secondary-button")?.addEventListener("click", async () => moveManualSort("next"));

  const currentCard = document.querySelector("#manual-sort-current-card");
  currentCard?.addEventListener("dragstart", (event) => {
    const objectId = currentCard.dataset.manualSortObjectId;
    if (!objectId) {
      return;
    }

    event.dataTransfer.setData("application/x-gh-stars-object", objectId);
    event.dataTransfer.effectAllowed = "copy";
  });

  document.querySelectorAll(".object-row, .bucket-repo-card").forEach((element) => {
    element.addEventListener("dragstart", (event) => {
      const objectId = element.dataset.dragObjectId || element.dataset.objectId;
      if (!objectId) {
        return;
      }

      event.dataTransfer.setData("application/x-gh-stars-object", objectId);
      event.dataTransfer.effectAllowed = "move";
    });
  });

  document.querySelectorAll("[data-drag-bucket-id]").forEach((element) => {
    element.addEventListener("dragstart", (event) => {
      const bucketId = element.dataset.dragBucketId;
      if (!bucketId) {
        return;
      }

      event.dataTransfer.setData("application/x-gh-stars-bucket", bucketId);
      event.dataTransfer.effectAllowed = "move";
    });
  });

  document.querySelectorAll("[data-drop-bucket-id]").forEach((element) => {
    element.addEventListener("dragover", (event) => {
      event.preventDefault();
      element.classList.add("is-drop-target");
    });

    element.addEventListener("dragleave", () => {
      element.classList.remove("is-drop-target");
    });

    element.addEventListener("drop", async (event) => {
      event.preventDefault();
      element.classList.remove("is-drop-target");
      const bucketId = Number(element.dataset.dropBucketId || 0);
      const droppedObjectId = Number(event.dataTransfer.getData("application/x-gh-stars-object") || 0);
      const droppedBucketId = Number(event.dataTransfer.getData("application/x-gh-stars-bucket") || 0);
      const bucket = findBucketNodeById(state.buckets, bucketId);
      if (!bucketId || !bucket) {
        return;
      }

      try {
        if (droppedBucketId) {
          await api("/api/buckets/move", {
            method: "POST",
            body: JSON.stringify({ bucketId: droppedBucketId, parentId: bucketId }),
          });
          state.message = `Moved bucket into ${bucket.fullPath}.`;
        } else if (droppedObjectId) {
          await assignBucketsToObject(droppedObjectId, [bucket.fullPath]);
          state.message = `Assigned ${bucket.fullPath}.`;
        } else {
          return;
        }
        await loadData();
        render();
      } catch (error) {
        state.message = error.message;
        render();
      }
    });
  });

  document.querySelectorAll("[data-drop-unsorted]").forEach((element) => {
    element.addEventListener("dragover", (event) => {
      event.preventDefault();
      element.classList.add("is-drop-target");
    });

    element.addEventListener("dragleave", () => {
      element.classList.remove("is-drop-target");
    });

    element.addEventListener("drop", async (event) => {
      event.preventDefault();
      element.classList.remove("is-drop-target");
      const objectId = Number(event.dataTransfer.getData("application/x-gh-stars-object") || 0);
      const selectedBucket = findBucketNodeById(state.buckets, state.selectedBucketId);
      if (!objectId || !selectedBucket) {
        return;
      }

      try {
        await removeBucketFromObject(objectId, selectedBucket.id);
        await loadData();
        state.message = `Removed repo from ${selectedBucket.fullPath}.`;
        render();
      } catch (error) {
        state.message = error.message;
        render();
      }
    });
  });

  document.querySelectorAll("[data-object-id]").forEach((element) => {
    if (element.dataset.mark || element.dataset.collectionId) {
      return;
    }

    element.onclick = (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("a, button, input, select, textarea, label, summary")) {
        return;
      }

      const objectId = Number(element.dataset.objectId);
      if (!objectId) {
        return;
      }

      if (event.metaKey || event.ctrlKey) {
        state.selectedObjectIds = state.selectedObjectIds.includes(objectId)
          ? state.selectedObjectIds.filter((id) => id !== objectId)
          : [...new Set([...state.selectedObjectIds, objectId])];
      }

      state.selectedObjectId = objectId;
      state.objectDetail = null;
      state.inspectorTab = "overview";
      render();
      void loadObjectDetail(state.selectedObjectId);
    };
  });

  document.querySelector("#select-visible-button")?.addEventListener("click", () => {
    const objectIds = (state.dashboard?.objects || []).map((item) => item.id);
    state.selectedObjectIds = [...new Set([...state.selectedObjectIds, ...objectIds])];
    render();
  });

  document.querySelector("#bulk-clear-selection-button")?.addEventListener("click", () => {
    state.selectedObjectIds = [];
    render();
  });

  document.querySelector("#bulk-favorite-button")?.addEventListener("click", async () => {
    await runBulkAction({ action: "mark", mark: "favorite", value: true }, "Selected repos marked as favorite.");
  });

  document.querySelector("#bulk-leading-button")?.addEventListener("click", async () => {
    await runBulkAction({ action: "mark", mark: "leading", value: true }, "Selected repos marked as leading.");
  });

  document.querySelector("#bulk-tag-button")?.addEventListener("click", async () => {
    const tagLabel = document.querySelector("#bulk-tag-input")?.value.trim();
    if (!tagLabel) {
      state.message = "Enter a tag label first.";
      render();
      return;
    }

    await runBulkAction({ action: "tag", tagLabel }, `Added tag "${tagLabel}" to the selection.`);
  });

  document.querySelector("#bulk-stack-button")?.addEventListener("click", async () => {
    const collectionId = Number(document.querySelector("#bulk-stack-select")?.value || 0);
    if (!collectionId) {
      state.message = "Choose a stack first.";
      render();
      return;
    }

    await runBulkAction({ action: "collection", collectionId }, "Selected repos added to the stack.");
  });

  document.querySelector("#bulk-project-button")?.addEventListener("click", async () => {
    const collectionId = Number(document.querySelector("#bulk-project-select")?.value || 0);
    if (!collectionId) {
      state.message = "Choose a project first.";
      render();
      return;
    }

    await runBulkAction({ action: "collection", collectionId }, "Selected repos added to the project.");
  });

  document.querySelectorAll("[data-job-id]").forEach((element) => {
    element.onclick = () => {
      state.expandedJobId = Number(element.dataset.jobId);
      render();
    };
  });

  document.querySelectorAll("[data-mark]").forEach((button) => {
    button.onclick = async () => {
      try {
        await api(`/api/objects/${button.dataset.objectId}/mark`, {
          method: "POST",
          body: JSON.stringify({
            mark: button.dataset.mark,
            value: button.dataset.value === "1",
          }),
        });
        await loadData();
      } catch (error) {
        state.message = error.message;
        render();
      }
    };
  });

  document.querySelector("#detail-stack-button")?.addEventListener("click", async (event) => {
    const collectionId = Number(document.querySelector("#detail-stack-select")?.value || 0);
    const objectId = Number(event.currentTarget.dataset.objectId || 0);

    if (!collectionId || !objectId) {
      state.message = "Choose a stack first.";
      render();
      return;
    }

    await addObjectToCollection(collectionId, objectId);
  });

  document.querySelector("#detail-project-button")?.addEventListener("click", async (event) => {
    const collectionId = Number(document.querySelector("#detail-project-select")?.value || 0);
    const objectId = Number(event.currentTarget.dataset.objectId || 0);

    if (!collectionId || !objectId) {
      state.message = "Choose a project first.";
      render();
      return;
    }

    await addObjectToCollection(collectionId, objectId);
  });

  document.querySelector("#alt-link-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const targetId = Number(document.querySelector("#alt-target-select")?.value || 0);

    if (!targetId || !state.selectedObjectId) {
      state.message = "Choose another repo to link as an ALT.";
      render();
      return;
    }

    try {
      await api("/api/relations", {
        method: "POST",
        body: JSON.stringify({
          fromObjectId: state.selectedObjectId,
          toObjectId: targetId,
          relationType: "ALT_OF",
          value: true,
        }),
      });
      await loadObjectDetail(state.selectedObjectId);
      state.message = "ALT relation added.";
      render();
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  document.querySelectorAll("[data-relation-action='remove']").forEach((button) => {
    button.onclick = async () => {
      try {
        await api("/api/relations", {
          method: "POST",
          body: JSON.stringify({
            fromObjectId: state.selectedObjectId,
            toObjectId: Number(button.dataset.relatedObjectId),
            relationType: button.dataset.relationType,
            value: false,
          }),
        });
        await loadObjectDetail(state.selectedObjectId);
        state.message = "Relation removed.";
        render();
      } catch (error) {
        state.message = error.message;
        render();
      }
    };
  });

  document.querySelectorAll("[data-inspector-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.inspectorTab = button.dataset.inspectorTab || "overview";
      render();
    });
  });

  document.querySelector("#create-stack-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await handleCollectionCreate(event.currentTarget, "stack");
  });

  document.querySelector("#create-project-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await handleCollectionCreate(event.currentTarget, "project");
  });
}

function bindGlobalShortcuts() {
  if (shortcutsBound) {
    return;
  }

  window.addEventListener("keydown", (event) => {
    const target = event.target;
    const isTypingTarget = target instanceof HTMLElement && /input|textarea|select/i.test(target.tagName);

    if (event.key === "/" && !isTypingTarget && !state.isImportModalOpen && !state.isSettingsModalOpen && state.view === "atomic") {
      event.preventDefault();
      document.querySelector("#search-input")?.focus();
      return;
    }

    if (event.key === "Escape") {
      if (state.isImportModalOpen) {
        state.isImportModalOpen = false;
        render();
        return;
      }

      if (state.isSettingsModalOpen) {
        state.isSettingsModalOpen = false;
        render();
        return;
      }

      if (state.selectedObjectIds.length) {
        state.selectedObjectIds = [];
        render();
        return;
      }

      if (state.selectedObjectId) {
        state.selectedObjectId = null;
        state.objectDetail = null;
        render();
      }
    }
  });

  shortcutsBound = true;
}

async function handleCollectionCreate(formElement, collectionType) {
  const formData = new FormData(formElement);
  const name = String(formData.get("name") || "").trim();
  const description = String(formData.get("description") || "").trim();

  if (!name) {
    state.message = "Collection name is required.";
    render();
    return;
  }

  try {
    await api("/api/collections", {
      method: "POST",
      body: JSON.stringify({
        name,
        description,
        collectionType,
      }),
    });
    state.message = `${collectionType} created.`;
    await loadData();
  } catch (error) {
    state.message = error.message;
    render();
  }
}

loadData();
