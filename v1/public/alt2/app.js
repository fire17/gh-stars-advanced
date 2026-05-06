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
  selectedBackup: "",
  isLoading: false,
  syncRun: null,
  message: "",
};

let syncPollTimer = null;
let searchTimer = null;
let shortcutsBound = false;

const views = [
  { key: "atomic", label: "Atomic", note: "Inventory and triage" },
  { key: "tags", label: "Tags", note: "Tag clusters and filters" },
  { key: "stacks", label: "Stacks", note: "Composable groups" },
  { key: "projects", label: "Projects", note: "Execution context" },
  { key: "jobs", label: "Jobs", note: "Sync timelines" },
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
  return String(value || "")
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

async function startImport(username, token = "") {
  const trimmedUsername = String(username || "").trim();
  const trimmedToken = String(token || "").trim();

  if (!trimmedUsername) {
    state.message = "GitHub username is required.";
    render();
    return;
  }

  state.importUsername = trimmedUsername;
  state.importToken = trimmedToken;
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
      }),
    });

    const syncRunsPayload = await api("/api/sync-runs");
    state.syncRuns = syncRunsPayload.runs || [];
    state.syncRun = state.syncRuns.find((run) => run.id === payload.runId) || state.syncRuns[0] || null;
    state.expandedJobId = payload.runId;
    state.view = "jobs";
    state.message = trimmedToken
      ? `Import started with token for ${trimmedUsername}. The live run is open in Jobs.`
      : `Import started for ${trimmedUsername}. The live run is open in Jobs.`;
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
    const [dashboard, collectionsPayload, syncRunsPayload, backupsPayload] = await Promise.all([
      api(`/api/dashboard?${params.toString()}`),
      api("/api/collections/details"),
      api("/api/sync-runs"),
      api("/api/backups"),
    ]);

    state.dashboard = dashboard;
    state.collectionsDetail = collectionsPayload.collections || [];
    state.syncRuns = syncRunsPayload.runs || [];
    state.backups = backupsPayload.backups || [];
    state.syncRun = dashboard.activeSync || state.syncRuns.find((run) => run.status === "running") || null;

    if (!state.selectedBackup || !state.backups.some((backup) => backup.fileName === state.selectedBackup)) {
      state.selectedBackup = state.backups[0]?.fileName || "";
    }

    const objectIds = dashboard.objects.map((item) => item.id);
    if (!objectIds.includes(state.selectedObjectId)) {
      state.selectedObjectId = objectIds[0] || null;
      state.objectDetail = null;
    }
    state.selectedObjectIds = state.selectedObjectIds.filter((id) => objectIds.includes(id));

    const jobIds = state.syncRuns.map((run) => run.id);
    if (!jobIds.includes(state.expandedJobId)) {
      state.expandedJobId = jobIds[0] || null;
    }

    if (state.query && state.sort === "recently_starred") {
      state.sort = "best_match";
    }

    manageSyncPolling();
    if (state.selectedObjectId) {
      void loadObjectDetail(state.selectedObjectId);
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

function metricCard(label, value, note) {
  return `
    <article class="metric-card">
      <div class="metric-label">${escapeHtml(label)}</div>
      <div class="metric-value">${escapeHtml(value)}</div>
      <div class="metric-note">${escapeHtml(note)}</div>
    </article>
  `;
}

function processBadge(key, value) {
  return `<span class="process-pill ${escapeHtml(value)}">${escapeHtml(key)} · ${escapeHtml(value)}</span>`;
}

function tagButton(tag, active = false) {
  return `<button class="tag-chip ${active ? "active" : ""}" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`;
}

function renderSyncPulse() {
  if (!state.syncRun) {
    return `
      <section class="deck-card sync-card">
        <div class="section-kicker">Live pipeline</div>
        <h2>No active jobs</h2>
        <p>Imports and enrichment timelines will appear here as soon as a GitHub sync starts.</p>
        <div class="chip-row">
          <span class="meta-chip">Jobs history stays visible</span>
          <span class="meta-chip">Polling enabled during active sync</span>
        </div>
      </section>
    `;
  }

  const run = state.syncRun;
  const stats = run.stats || {};
  const events = (run.events || []).slice(-4).reverse();

  return `
    <section class="deck-card sync-card">
      <div class="section-kicker">Live pipeline</div>
      <div class="sync-header">
        <div>
          <h2>${escapeHtml(run.target)}</h2>
          <p>${escapeHtml(run.message || "Working through the import pipeline.")}</p>
        </div>
        <span class="status-pill ${statusTone(run.status)}">${escapeHtml(run.phase)} · ${escapeHtml(run.progress)}%</span>
      </div>
      <div class="progress-track"><div class="progress-bar" style="width:${run.progress}%"></div></div>
      <div class="sync-stat-grid">
        <div><strong>${escapeHtml(stats.newlyStarred)}</strong><span>new</span></div>
        <div><strong>${escapeHtml(stats.updated)}</strong><span>updated</span></div>
        <div><strong>${escapeHtml(stats.unchanged)}</strong><span>unchanged</span></div>
        <div><strong>${escapeHtml(stats.processed)} / ${escapeHtml(stats.discovered)}</strong><span>processed</span></div>
      </div>
      <div class="timeline-list compact">
        ${events.map((event) => `
          <div class="timeline-item">
            <span class="timeline-dot ${escapeHtml(event.status)}"></span>
            <div>
              <div class="timeline-title">${escapeHtml(event.message)}</div>
              <div class="timeline-meta">${escapeHtml(formatDate(event.createdAt))}</div>
            </div>
          </div>
        `).join("")}
      </div>
    </section>
  `;
}

function renderCommandDeck() {
  const recentTargets = [...new Set((state.syncRuns || []).map((run) => run.target).filter(Boolean))].slice(0, 4);
  const hasSavedToken = Boolean(getSavedImportToken());
  const selectedBackup = state.backups.find((backup) => backup.fileName === state.selectedBackup) || null;

  return `
    <section class="command-deck">
      <div class="deck-column">
        <section class="deck-card">
          <div class="section-kicker">Import control</div>
          <div class="deck-head">
            <div>
              <h1>gh-stars-advanced / alt2</h1>
              <p>
                A cleaner operating surface for importing GitHub stars, inspecting system state, and curating repos into
                tags, stacks, projects, and ALT comparisons without touching the current homepage.
              </p>
            </div>
            <div class="deck-actions">
              <a class="ghost-button" href="/" target="_blank" rel="noreferrer">Open current homepage</a>
            </div>
          </div>
          <form class="import-form" id="import-form">
            <div class="field-grid two-up">
              <label class="field">
                <span>GitHub username</span>
                <input class="input" id="import-username" placeholder="octocat" value="${escapeHtml(state.importUsername)}" />
              </label>
              <label class="field">
                <span>Token override</span>
                <input class="input" id="import-token" type="password" placeholder="Uses GITHUB_TOKEN if left blank" value="${escapeHtml(state.importToken)}" />
              </label>
            </div>
            <div class="button-row">
              <button class="button" type="submit">${state.syncRun?.status === "running" ? "Import running..." : "Start import"}</button>
              ${recentTargets[0] ? `<button class="ghost-button" type="button" id="reimport-last-button" data-username="${escapeHtml(recentTargets[0])}">Re-import ${escapeHtml(recentTargets[0])}</button>` : ""}
              ${hasSavedToken ? '<button class="ghost-button" type="button" id="reimport-saved-token-button">Use saved token</button>' : ""}
              <button class="ghost-button" type="button" id="refresh-button">Refresh data</button>
              <a class="ghost-button" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">GitHub token page</a>
            </div>
            <div class="helper-grid">
              <div class="helper-card">
                <strong>Token behavior</strong>
                <span>Username-only imports public stars. A token mainly improves GitHub rate limits and README/language fetch reliability.</span>
              </div>
              <div class="helper-card">
                <strong>Saved token</strong>
                <span>${hasSavedToken ? "A token is already saved in this browser for quick re-imports." : "Paste a token once and alt2 will save it in this browser for quick re-imports."}</span>
              </div>
            </div>
            ${recentTargets.length ? `
              <div class="chip-row">
                ${recentTargets.map((target) => `<button class="tag-chip subtle" type="button" data-reimport-username="${escapeHtml(target)}">${escapeHtml(target)}</button>`).join("")}
              </div>
            ` : ""}
          </form>
        </section>

        <section class="deck-card">
          <div class="section-kicker">Local admin</div>
          <div class="field-grid two-up">
            <label class="field">
              <span>Saved backups</span>
              <select class="select" id="backup-select">
                <option value="" ${state.selectedBackup ? "" : "selected"}>${state.backups.length ? "Choose a backup" : "No backups yet"}</option>
                ${state.backups.map((backup) => `<option value="${escapeHtml(backup.fileName)}" ${state.selectedBackup === backup.fileName ? "selected" : ""}>${escapeHtml(backup.fileName)}</option>`).join("")}
              </select>
            </label>
            <div class="helper-card">
              <strong>Backup state</strong>
              <span>${selectedBackup ? `Selected ${escapeHtml(selectedBackup.fileName)} from ${escapeHtml(formatDate(selectedBackup.updatedAt))}.` : "Create snapshots before risky sync or schema work."}</span>
            </div>
          </div>
          <div class="button-row">
            <button class="ghost-button" type="button" id="create-backup-button">Create backup</button>
            <button class="ghost-button" type="button" id="restore-backup-button" ${state.selectedBackup ? "" : "disabled"}>Restore backup</button>
            <button class="ghost-button danger-button" type="button" id="clear-system-button">Clear system</button>
          </div>
        </section>
      </div>
      ${renderSyncPulse()}
    </section>
  `;
}

function renderStatusLine() {
  const content = state.message
    ? escapeHtml(state.message)
    : state.isLoading
      ? "Refreshing dashboard state."
      : "Slash focuses search. Escape clears the current repo selection.";

  return `
    <section class="status-strip ${state.message ? "has-message" : ""}">
      <span class="status-dot ${state.message ? "info" : state.isLoading ? "working" : "quiet"}"></span>
      <span>${content}</span>
    </section>
  `;
}

function renderSidebar() {
  const tags = (state.dashboard?.tags || []).slice(0, 10);
  const stats = state.dashboard?.stats || {};

  return `
    <aside class="workspace-rail">
      <section class="panel rail-panel">
        <div class="section-kicker">Modes</div>
        <div class="nav-stack">
          ${views.map((view) => `
            <button class="nav-button ${state.view === view.key ? "active" : ""}" data-view="${view.key}">
              <span>${escapeHtml(view.label)}</span>
              <small>${escapeHtml(view.note)}</small>
            </button>
          `).join("")}
        </div>
      </section>

      <section class="panel rail-panel">
        <div class="section-kicker">Working set</div>
        <div class="mini-list">
          <div><strong>${escapeHtml(stats.objectCount || 0)}</strong><span>objects</span></div>
          <div><strong>${escapeHtml(stats.tagCount || 0)}</strong><span>tags</span></div>
          <div><strong>${escapeHtml(stats.stackCount || 0)}</strong><span>stacks</span></div>
          <div><strong>${escapeHtml(stats.projectCount || 0)}</strong><span>projects</span></div>
        </div>
        ${state.activeTags.length || state.query ? `
          <div class="active-filter-block">
            <div class="block-label">Active filters</div>
            <div class="chip-row">
              ${state.query ? `<span class="meta-chip">Query · ${escapeHtml(state.query)}</span>` : ""}
              ${state.activeTags.map((tag) => `<button class="tag-chip active" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`).join("")}
            </div>
            <button class="ghost-button compact" type="button" data-clear-filters>Clear filters</button>
          </div>
        ` : ""}
      </section>

      <section class="panel rail-panel">
        <div class="section-kicker">Popular tags</div>
        <div class="chip-row">
          ${tags.length ? tags.map((tag) => tagButton(tag.label, state.activeTags.includes(tag.label))).join("") : '<span class="empty-inline">Import repos to build categories.</span>'}
        </div>
      </section>
    </aside>
  `;
}

function renderAtomicToolbar(objects) {
  const embeddingsEnabled = Boolean(state.dashboard?.capabilities.embeddingsEnabled);
  const activeTags = state.activeTags.length
    ? state.activeTags.map((tag) => `<button class="tag-chip active" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`).join("")
    : '<span class="empty-inline">No tag filters applied.</span>';

  return `
    <section class="panel command-panel">
      <div class="panel-head">
        <div>
          <div class="section-kicker">Atomic inventory</div>
          <h2>Search, sort, bulk-triage, then inspect detail without losing your place.</h2>
        </div>
        <div class="headline-meta">
          <span class="meta-chip">${embeddingsEnabled ? "Hybrid search ready" : "Keyword search active"}</span>
          <span class="meta-chip">${escapeHtml(objects.length)} visible objects</span>
        </div>
      </div>
      ${state.syncRun ? `
        <div class="inline-run">
          <span class="status-pill ${statusTone(state.syncRun.status)}">Active import</span>
          <span>${escapeHtml(state.syncRun.target)} · ${escapeHtml(state.syncRun.progress)}%</span>
          <div class="progress-track small"><div class="progress-bar" style="width:${state.syncRun.progress}%"></div></div>
        </div>
      ` : ""}
      <div class="toolbar-grid">
        <label class="field search-field">
          <span>Search title, metadata, tags, and README text</span>
          <div class="search-input-wrap">
            <input class="input" id="search-input" placeholder="Try terminal ai coding agent framework" value="${escapeHtml(state.query)}" />
            ${state.query ? '<button class="clear-button" type="button" id="clear-search-button">Clear</button>' : ""}
          </div>
        </label>
        <label class="field">
          <span>Search mode</span>
          <select class="select" id="mode-select">
            <option value="hybrid" ${state.mode === "hybrid" ? "selected" : ""}>Hybrid</option>
            <option value="keyword" ${state.mode === "keyword" ? "selected" : ""}>Keyword</option>
            <option value="semantic" ${state.mode === "semantic" ? "selected" : ""} ${embeddingsEnabled ? "" : "disabled"}>Semantic</option>
          </select>
        </label>
        <label class="field">
          <span>Sort</span>
          <select class="select" id="sort-select">
            ${sortOptions
              .filter((option) => option.value !== "best_match" || state.query)
              .map((option) => `<option value="${option.value}" ${state.sort === option.value ? "selected" : ""}>${escapeHtml(option.label)}</option>`)
              .join("")}
          </select>
        </label>
      </div>
      <div class="filter-row">
        <div>
          <div class="block-label">Tag filters</div>
          <div class="chip-row">${activeTags}</div>
        </div>
        <div class="chip-row">
          <button class="ghost-button compact" type="button" id="select-visible-button" ${objects.length ? "" : "disabled"}>Select visible</button>
          <button class="ghost-button compact" type="button" id="bulk-clear-selection-button" ${state.selectedObjectIds.length ? "" : "disabled"}>Clear selection</button>
          <button class="ghost-button compact" type="button" data-clear-filters ${(state.query || state.activeTags.length) ? "" : "disabled"}>Reset search</button>
        </div>
      </div>
    </section>
  `;
}

function renderObjectCard(item, active) {
  const metadata = item.metadata || {};
  const languages = Object.keys(metadata.languages || {}).slice(0, 4);
  const topTags = item.tags.slice(0, 6);
  const isSelected = state.selectedObjectIds.includes(item.id);

  return `
    <article class="repo-card ${active ? "active" : ""} ${isSelected ? "selected" : ""}" data-object-id="${item.id}">
      <div class="repo-topline">
        <label class="selection-pill">
          <input type="checkbox" class="object-select-checkbox" data-select-object-id="${item.id}" ${isSelected ? "checked" : ""} />
          <span>${isSelected ? "Selected" : "Select"}</span>
        </label>
        <span class="meta-chip">${escapeHtml(item.sourceKey)} · ${escapeHtml(item.objectType)}</span>
      </div>
      <div class="repo-head">
        <div>
          <h3>${escapeHtml(item.title)}</h3>
          <p>${escapeHtml(item.description || "No description available yet.")}</p>
        </div>
        <div class="repo-score">
          <strong>⭐ ${escapeHtml(formatCompactNumber(metadata.stargazers))}</strong>
          <span>starred ${escapeHtml(formatRelativeTime(item.starredAt || item.createdAt))}</span>
        </div>
      </div>
      <div class="repo-stats">
        <span>Forks ${escapeHtml(formatCompactNumber(metadata.forks))}</span>
        <span>Updated ${escapeHtml(formatRelativeTime(metadata.sourceUpdatedAt || item.updatedAt))}</span>
        <span>Primary ${escapeHtml(metadata.primaryLanguage || "n/a")}</span>
      </div>
      <div class="chip-row">
        ${item.isFavorite ? '<span class="meta-chip accent">Favorite</span>' : ""}
        ${item.isLeading ? '<span class="meta-chip gold">Leading</span>' : ""}
        ${languages.map((language) => `<span class="meta-chip subtle">${escapeHtml(language)}</span>`).join("")}
      </div>
      <div class="chip-row tags">
        ${topTags.map((tag) => `<span class="tag-chip passive">${escapeHtml(tag)}</span>`).join("")}
      </div>
      <div class="process-row">
        ${Object.entries(item.process || {}).map(([key, value]) => processBadge(key, value)).join("")}
      </div>
      ${item.readmeExcerpt ? `<div class="repo-excerpt">${escapeHtml(item.readmeExcerpt)}</div>` : ""}
    </article>
  `;
}

function renderBulkPanel() {
  const stacks = state.collectionsDetail.filter((item) => item.collectionType === "stack");
  const projects = state.collectionsDetail.filter((item) => item.collectionType === "project");

  return `
    <section class="panel bulk-panel">
      <div class="panel-head tight">
        <div>
          <div class="section-kicker">Bulk actions</div>
          <h2>${escapeHtml(state.selectedObjectIds.length)} selected</h2>
        </div>
        <div class="headline-meta">
          <span class="meta-chip">Favorite, lead, tag, stack, project</span>
        </div>
      </div>
      <div class="bulk-grid">
        <div class="action-cluster">
          <button class="ghost-button" type="button" id="bulk-favorite-button" ${state.selectedObjectIds.length ? "" : "disabled"}>Favorite selected</button>
          <button class="ghost-button" type="button" id="bulk-leading-button" ${state.selectedObjectIds.length ? "" : "disabled"}>Leading selected</button>
        </div>
        <div class="field inline-field">
          <span>Add tag</span>
          <div class="inline-form">
            <input class="input" id="bulk-tag-input" placeholder="agent-stack or benchmark-candidate" />
            <button class="ghost-button" type="button" id="bulk-tag-button" ${state.selectedObjectIds.length ? "" : "disabled"}>Apply</button>
          </div>
        </div>
        <div class="field inline-field">
          <span>Add to stack</span>
          <div class="inline-form">
            <select class="select" id="bulk-stack-select">
              <option value="">Choose a stack</option>
              ${stacks.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}
            </select>
            <button class="ghost-button" type="button" id="bulk-stack-button" ${state.selectedObjectIds.length && stacks.length ? "" : "disabled"}>Add</button>
          </div>
        </div>
        <div class="field inline-field">
          <span>Add to project</span>
          <div class="inline-form">
            <select class="select" id="bulk-project-select">
              <option value="">Choose a project</option>
              ${projects.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}
            </select>
            <button class="ghost-button" type="button" id="bulk-project-button" ${state.selectedObjectIds.length && projects.length ? "" : "disabled"}>Add</button>
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderAtomicView() {
  const objects = state.dashboard?.objects || [];
  const selected = objects.find((item) => item.id === state.selectedObjectId) || null;

  return `
    <div class="content-stack">
      ${renderAtomicToolbar(objects)}
      ${renderBulkPanel()}
      <section class="repo-grid">
        ${objects.length ? objects.map((item) => renderObjectCard(item, selected?.id === item.id)).join("") : `
          <div class="empty-state large">
            <h3>No objects in this view</h3>
            <p>Import a GitHub user, remove some filters, or switch search modes to repopulate the workspace.</p>
          </div>
        `}
      </section>
    </div>
  `;
}

function renderTagsView() {
  const tags = state.dashboard?.tags || [];

  return `
    <div class="content-stack">
      <section class="panel command-panel">
        <div class="panel-head">
          <div>
            <div class="section-kicker">Tags</div>
            <h2>Pivot the entire workspace around tags and confidence-bearing machine classifications.</h2>
          </div>
          <div class="headline-meta">
            <span class="meta-chip">${escapeHtml(tags.length)} tags in the current dataset</span>
          </div>
        </div>
      </section>
      <section class="tag-grid">
        ${tags.length ? tags.map((tag) => `
          <button class="tag-card ${state.activeTags.includes(tag.label) ? "active" : ""}" data-tag="${escapeHtml(tag.label)}">
            <div class="tag-card-top">
              <span class="meta-chip">tag</span>
              <strong>${escapeHtml(tag.count)}</strong>
            </div>
            <h3>${escapeHtml(tag.label)}</h3>
            <p>${escapeHtml(tag.systemCount)} system assignments. Click to pivot Atomic View around this category.</p>
          </button>
        `).join("") : '<div class="empty-state large"><h3>No tags yet</h3><p>Import repos first so the tagging layer has something to classify.</p></div>'}
      </section>
    </div>
  `;
}

function renderCollectionsView(type) {
  const collections = state.collectionsDetail.filter((item) => item.collectionType === type);
  const label = type === "stack" ? "Stacks" : "Projects";
  const description = type === "stack"
    ? "Group repos that work well together for a repeatable build pattern."
    : "Attach repos to real or virtual projects so curation turns into execution.";

  return `
    <div class="content-stack">
      <section class="panel command-panel">
        <div class="panel-head">
          <div>
            <div class="section-kicker">${escapeHtml(label)}</div>
            <h2>${escapeHtml(description)}</h2>
          </div>
        </div>
        <form class="collection-form" id="create-${type}-form">
          <div class="field-grid two-up">
            <label class="field">
              <span>${type === "stack" ? "Stack name" : "Project name"}</span>
              <input class="input" name="name" placeholder="${type === "stack" ? "Terminal AI coding stack" : "Agent memory research project"}" />
            </label>
            <label class="field">
              <span>Description</span>
              <textarea class="textarea" name="description" placeholder="What this collection is for and how you plan to use it."></textarea>
            </label>
          </div>
          <div class="button-row">
            <button class="button" type="submit">Create ${type}</button>
          </div>
        </form>
      </section>
      <section class="collection-grid">
        ${collections.length ? collections.map((collection) => `
          <article class="collection-card">
            <div class="collection-top">
              <span class="meta-chip">${escapeHtml(collection.collectionType)}</span>
              <strong>${escapeHtml(collection.itemCount)}</strong>
            </div>
            <h3>${escapeHtml(collection.name)}</h3>
            <p>${escapeHtml(collection.description || "No description yet.")}</p>
            <div class="chip-row">
              ${collection.items.length
                ? collection.items.map((item) => `<a class="tag-chip passive" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">${escapeHtml(item.title)}</a>`).join("")
                : '<span class="empty-inline">Add repos from the inspector or bulk actions.</span>'}
            </div>
          </article>
        `).join("") : `<div class="empty-state large"><h3>No ${label.toLowerCase()} yet</h3><p>Create one here, then attach repos from the inventory and detail pane.</p></div>`}
      </section>
    </div>
  `;
}

function renderJobCard(run, active) {
  return `
    <article class="job-card ${active ? "active" : ""}" data-job-id="${run.id}">
      <div class="job-card-top">
        <span class="meta-chip">${escapeHtml(run.sourceKey)} · run #${escapeHtml(run.id)}</span>
        <span class="status-pill ${statusTone(run.status)}">${escapeHtml(run.progress)}%</span>
      </div>
      <h3>${escapeHtml(run.target)}</h3>
      <p>${escapeHtml(run.message || "No job message yet.")}</p>
      <div class="progress-track"><div class="progress-bar" style="width:${run.progress}%"></div></div>
      <div class="chip-row">
        <span class="meta-chip subtle">New ${escapeHtml(run.stats.newlyStarred)}</span>
        <span class="meta-chip subtle">Updated ${escapeHtml(run.stats.updated)}</span>
        <span class="meta-chip subtle">Processed ${escapeHtml(run.stats.processed)}</span>
        <span class="meta-chip subtle">Failed ${escapeHtml(run.stats.failed)}</span>
      </div>
    </article>
  `;
}

function renderJobDetail(run) {
  return `
    <section class="panel inspector-panel">
      <div class="panel-head">
        <div>
          <div class="section-kicker">Job detail</div>
          <h2>${escapeHtml(run.target)}</h2>
          <p>${escapeHtml(run.message || "No detail yet.")}</p>
        </div>
        <span class="status-pill ${statusTone(run.status)}">${escapeHtml(run.status)}</span>
      </div>
      <div class="meta-grid">
        <div><span>Started</span><strong>${escapeHtml(formatDate(run.startedAt))}</strong></div>
        <div><span>Updated</span><strong>${escapeHtml(formatDate(run.updatedAt))}</strong></div>
        <div><span>Fetched</span><strong>${escapeHtml(run.stats.fetched)}</strong></div>
        <div><span>Processed</span><strong>${escapeHtml(run.stats.processed)}</strong></div>
      </div>
      <div class="timeline-list">
        ${run.events.slice().reverse().map((event) => `
          <div class="timeline-item">
            <span class="timeline-dot ${escapeHtml(event.status)}"></span>
            <div>
              <div class="timeline-title">${escapeHtml(event.message)}</div>
              <div class="timeline-meta">${escapeHtml(event.phase)} · ${escapeHtml(formatDate(event.createdAt))}</div>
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
    <div class="content-stack">
      <section class="panel command-panel">
        <div class="panel-head">
          <div>
            <div class="section-kicker">Jobs</div>
            <h2>Every import run stays inspectable with phase changes, delta stats, and a durable event timeline.</h2>
          </div>
          <div class="headline-meta">
            <span class="meta-chip">${escapeHtml(runs.length)} total jobs</span>
            <span class="meta-chip">${escapeHtml(runs.filter((run) => run.status === "running").length)} running</span>
          </div>
        </div>
      </section>
      <section class="jobs-layout">
        <div class="job-list">
          ${runs.length ? runs.map((run) => renderJobCard(run, expanded?.id === run.id)).join("") : '<div class="empty-state large"><h3>No jobs yet</h3><p>Start an import from the command deck to populate the timeline.</p></div>'}
        </div>
        <div>${expanded ? renderJobDetail(expanded) : '<div class="empty-state large"><h3>No job selected</h3><p>Select a run to inspect its timeline.</p></div>'}</div>
      </section>
    </div>
  `;
}

function renderRelationCard(item) {
  return `
    <article class="relation-card">
      <div class="relation-top">
        <span class="meta-chip">${escapeHtml(item.relationType)}</span>
        <span class="meta-chip subtle">⭐ ${escapeHtml(formatCompactNumber(item.metadata?.stargazers))}</span>
      </div>
      <h4>${escapeHtml(item.title)}</h4>
      <p>${escapeHtml(item.description || "No description available.")}</p>
      <div class="chip-row">
        <span class="meta-chip subtle">Forks ${escapeHtml(formatCompactNumber(item.metadata?.forks))}</span>
        <span class="meta-chip subtle">Updated ${escapeHtml(formatRelativeTime(item.metadata?.sourceUpdatedAt || item.updatedAt))}</span>
      </div>
      <div class="chip-row tags">
        ${item.tags.slice(0, 6).map((tag) => `<span class="tag-chip passive">${escapeHtml(tag)}</span>`).join("")}
      </div>
      <div class="button-row">
        <a class="ghost-button" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">Open GitHub</a>
        <button class="ghost-button" data-relation-action="remove" data-relation-type="${escapeHtml(item.relationType)}" data-related-object-id="${item.id}">Remove relation</button>
      </div>
    </article>
  `;
}

function renderObjectDetail() {
  const objects = state.dashboard?.objects || [];
  const selected = state.objectDetail || objects.find((item) => item.id === state.selectedObjectId);

  if (!selected) {
    return `
      <section class="panel inspector-panel">
        <div class="panel-head">
          <div>
            <div class="section-kicker">Inspector</div>
            <h2>Select a repo</h2>
            <p>Use Atomic view to inspect metadata, process state, ALT relations, and stack or project actions.</p>
          </div>
        </div>
      </section>
    `;
  }

  const metadata = selected.metadata || {};
  const languages = Object.entries(metadata.languages || {}).slice(0, 5);
  const stacks = state.collectionsDetail.filter((item) => item.collectionType === "stack");
  const projects = state.collectionsDetail.filter((item) => item.collectionType === "project");
  const altRelations = (selected.relations || []).filter((item) => item.relationType === "ALT_OF");
  const altCandidates = objects.filter((item) => item.id !== selected.id);

  return `
    <section class="panel inspector-panel">
      <div class="panel-head">
        <div>
          <div class="section-kicker">${escapeHtml(selected.sourceKey)} · ${escapeHtml(selected.objectType)}</div>
          <h2>${escapeHtml(selected.title)}</h2>
          <p>${escapeHtml(selected.description || "No description available.")}</p>
        </div>
      </div>

      <div class="button-row">
        <button class="ghost-button" data-mark="favorite" data-value="${selected.isFavorite ? "0" : "1"}" data-object-id="${selected.id}">
          ${selected.isFavorite ? "Unfavorite" : "Favorite"}
        </button>
        <button class="ghost-button" data-mark="leading" data-value="${selected.isLeading ? "0" : "1"}" data-object-id="${selected.id}">
          ${selected.isLeading ? "Unset leading" : "Set leading"}
        </button>
        <a class="button" href="${escapeHtml(selected.url)}" target="_blank" rel="noreferrer">Open GitHub</a>
      </div>

      <div class="inspector-section">
        <div class="block-label">Tags</div>
        <div class="chip-row">${selected.tags.map((tag) => tagButton(tag, state.activeTags.includes(tag))).join("")}</div>
      </div>

      <div class="inspector-section">
        <div class="block-label">Process status</div>
        <div class="process-row">${Object.entries(selected.process || {}).map(([key, value]) => processBadge(key, value)).join("")}</div>
      </div>

      <div class="meta-grid">
        <div><span>Owner</span><strong>${escapeHtml(metadata.owner || "unknown")}</strong></div>
        <div><span>Starred</span><strong>${escapeHtml(formatDate(metadata.starredAt))}</strong></div>
        <div><span>Primary language</span><strong>${escapeHtml(metadata.primaryLanguage || "n/a")}</strong></div>
        <div><span>Stars / forks</span><strong>${escapeHtml(formatCompactNumber(metadata.stargazers))} / ${escapeHtml(formatCompactNumber(metadata.forks))}</strong></div>
        <div><span>Last commit</span><strong>${escapeHtml(formatDate(metadata.pushedAt))}</strong></div>
        <div><span>Topics</span><strong>${escapeHtml((metadata.topics || []).slice(0, 5).join(", ") || "n/a")}</strong></div>
      </div>

      <div class="inspector-section">
        <div class="block-label">Languages</div>
        <div class="chip-row">
          ${languages.length ? languages.map(([name, bytes]) => `<span class="meta-chip subtle">${escapeHtml(name)} · ${escapeHtml(bytes)}</span>`).join("") : '<span class="empty-inline">No language breakdown fetched.</span>'}
        </div>
      </div>

      <div class="inspector-section">
        <div class="block-label">README excerpt</div>
        <pre class="readme-box">${escapeHtml(selected.readmeExcerpt || "README content not available yet.")}</pre>
      </div>

      <div class="inspector-section">
        <div class="block-label">ALT workflow</div>
        <form class="field-grid" id="alt-link-form">
          <label class="field">
            <span>Link another repo as an ALT</span>
            <select class="select" id="alt-target-select">
              <option value="">Choose a repo from the current view</option>
              ${altCandidates.map((item) => `<option value="${item.id}">${escapeHtml(item.title)}</option>`).join("")}
            </select>
          </label>
          <div class="button-row">
            <button class="ghost-button" type="submit">Add ALT relation</button>
          </div>
        </form>
        <div class="relation-grid">
          ${altRelations.length ? altRelations.map(renderRelationCard).join("") : '<div class="empty-state"><p>No ALT relations yet. Link competing repos here to compare them side by side.</p></div>'}
        </div>
      </div>

      <div class="inspector-section">
        <div class="block-label">Add to stack</div>
        <div class="chip-row">
          ${stacks.length ? stacks.map((item) => `<button class="tag-chip subtle" data-collection-id="${item.id}" data-object-id="${selected.id}">${escapeHtml(item.name)}</button>`).join("") : '<span class="empty-inline">Create a stack first.</span>'}
        </div>
      </div>

      <div class="inspector-section">
        <div class="block-label">Add to project</div>
        <div class="chip-row">
          ${projects.length ? projects.map((item) => `<button class="tag-chip subtle" data-collection-id="${item.id}" data-object-id="${selected.id}">${escapeHtml(item.name)}</button>`).join("") : '<span class="empty-inline">Create a project first.</span>'}
        </div>
      </div>
    </section>
  `;
}

function renderMainPanel() {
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

function renderInspector() {
  if (state.view === "jobs") {
    return `
      <section class="panel inspector-panel">
        <div class="panel-head">
          <div>
            <div class="section-kicker">Operational context</div>
            <h2>Jobs occupy the main workspace</h2>
            <p>The right rail stays reserved for repo inspection on the other views, so Jobs uses the center column for the full timeline.</p>
          </div>
        </div>
        <div class="meta-grid">
          <div><span>Recorded jobs</span><strong>${escapeHtml(state.syncRuns.length)}</strong></div>
          <div><span>Running now</span><strong>${escapeHtml(state.syncRuns.filter((run) => run.status === "running").length)}</strong></div>
        </div>
      </section>
    `;
  }

  return renderObjectDetail();
}

function render() {
  const app = document.querySelector("#app");
  const dashboard = state.dashboard;
  const focusState = captureFocusState();

  app.innerHTML = `
    <div class="app-shell">
      <div class="ambient ambient-a"></div>
      <div class="ambient ambient-b"></div>
      <header class="topbar">
        <div class="brand-lockup">
          <span class="brand-mark">gs</span>
          <div>
            <div class="brand-name">gh-stars-advanced</div>
            <div class="brand-note">alt2 frontend experiment</div>
          </div>
        </div>
        <div class="topbar-meta">
          <span class="meta-chip">${dashboard?.capabilities?.embeddingsEnabled ? "Embeddings on" : "Keyword mode only"}</span>
          <span class="meta-chip">${escapeHtml(state.view)}</span>
        </div>
      </header>

      ${renderCommandDeck()}
      ${renderStatusLine()}

      <section class="metrics-row">
        ${metricCard("Objects", dashboard?.stats.objectCount || 0, "Generic items in the graph")}
        ${metricCard("Tags", dashboard?.stats.tagCount || 0, "Classification handles")}
        ${metricCard("Favorites / Leading", `${dashboard?.stats.favoriteCount || 0} / ${dashboard?.stats.leadingCount || 0}`, "Current curation signals")}
        ${metricCard("Stacks / Projects", `${dashboard?.stats.stackCount || 0} / ${dashboard?.stats.projectCount || 0}`, "Reusable execution groupings")}
      </section>

      <section class="workspace-grid">
        ${renderSidebar()}
        <main class="workspace-main">${renderMainPanel()}</main>
        <aside class="workspace-inspector">${renderInspector()}</aside>
      </section>
    </div>
  `;

  attachEvents();
  bindGlobalShortcuts();
  restoreFocusState(focusState);
}

function attachEvents() {
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.onclick = () => {
      state.view = button.dataset.view;
      render();
    };
  });

  document.querySelector("#refresh-button")?.addEventListener("click", async () => {
    state.message = "";
    await loadData();
  });

  document.querySelector("#import-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await startImport(
      document.querySelector("#import-username").value,
      document.querySelector("#import-token").value,
    );
  });

  document.querySelector("#import-token")?.addEventListener("input", (event) => {
    state.importToken = event.target.value;
    setSavedImportToken(state.importToken.trim());
  });

  document.querySelector("#reimport-last-button")?.addEventListener("click", async (event) => {
    const username = event.currentTarget.dataset.username;
    await startImport(username, document.querySelector("#import-token")?.value || "");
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

    document.querySelector("#import-token").value = token;
    await startImport(username, token);
  });

  document.querySelectorAll("[data-reimport-username]").forEach((button) => {
    button.onclick = async () => {
      const username = button.dataset.reimportUsername;
      document.querySelector("#import-username").value = username || "";
      await startImport(username, document.querySelector("#import-token")?.value || "");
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
    await loadData();
  });

  document.querySelectorAll("[data-clear-filters]").forEach((button) => {
    button.addEventListener("click", async () => {
      state.query = "";
      state.activeTags = [];
      if (state.sort === "best_match") {
        state.sort = "recently_starred";
      }
      await loadData();
    });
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

  document.querySelectorAll("[data-object-id]").forEach((element) => {
    if (element.dataset.mark || element.dataset.collectionId) {
      return;
    }

    element.onclick = (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("a, button, input, select, textarea, label")) {
        return;
      }

      state.selectedObjectId = Number(element.dataset.objectId);
      state.objectDetail = null;
      render();
      void loadObjectDetail(state.selectedObjectId);
    };
  });

  document.querySelectorAll("[data-select-object-id]").forEach((checkbox) => {
    checkbox.addEventListener("click", (event) => {
      event.stopPropagation();
    });

    checkbox.addEventListener("change", (event) => {
      const objectId = Number(event.currentTarget.dataset.selectObjectId);
      if (!objectId) {
        return;
      }

      state.selectedObjectIds = event.currentTarget.checked
        ? [...new Set([...state.selectedObjectIds, objectId])]
        : state.selectedObjectIds.filter((id) => id !== objectId);
      render();
    });
  });

  document.querySelector("#select-visible-button")?.addEventListener("click", () => {
    const objectIds = (state.dashboard?.objects || []).map((item) => item.id);
    state.selectedObjectIds = [...new Set([...state.selectedObjectIds, ...objectIds])];
    render();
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

  document.querySelectorAll("[data-collection-id]").forEach((button) => {
    button.onclick = async () => {
      try {
        await api(`/api/collections/${button.dataset.collectionId}/items`, {
          method: "POST",
          body: JSON.stringify({
            objectId: Number(button.dataset.objectId),
          }),
        });
        state.message = "Object added to collection.";
        await loadData();
      } catch (error) {
        state.message = error.message;
        render();
      }
    };
  });

  document.querySelector("#bulk-favorite-button")?.addEventListener("click", async () => {
    await runBulkAction({ action: "mark", mark: "favorite", value: true }, "Selected repos marked as favorite.");
  });

  document.querySelector("#bulk-leading-button")?.addEventListener("click", async () => {
    await runBulkAction({ action: "mark", mark: "leading", value: true }, "Selected repos marked as leading.");
  });

  document.querySelector("#bulk-clear-selection-button")?.addEventListener("click", () => {
    state.selectedObjectIds = [];
    render();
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

    if (event.key === "/" && !isTypingTarget) {
      event.preventDefault();
      document.querySelector("#search-input")?.focus();
      return;
    }

    if (event.key === "Escape" && !isTypingTarget) {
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
