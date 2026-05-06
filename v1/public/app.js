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

const views = [
  { key: "atomic", label: "Atomic View", note: "Every object in the system" },
  { key: "tags", label: "Tags", note: "Tag clusters and curation" },
  { key: "stacks", label: "Stacks", note: "Composable repo groupings" },
  { key: "projects", label: "Projects", note: "Execution-focused collections" },
  { key: "jobs", label: "Jobs", note: "Every import and background run" },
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
      ? `Import started with token for ${trimmedUsername}. Live timeline is open in Jobs view.`
      : `Import started for ${trimmedUsername}. Live timeline is open in Jobs view.`;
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

function statCard(label, value, note) {
  return `
    <div class="stat-card">
      <div class="micro">${escapeHtml(label)}</div>
      <span class="stat-value">${escapeHtml(value)}</span>
      <div class="micro">${escapeHtml(note)}</div>
    </div>
  `;
}

function processBadge(key, value) {
  return `<span class="process-pill ${escapeHtml(value)}">${escapeHtml(key)} · ${escapeHtml(value)}</span>`;
}

function tagButton(tag, active = false) {
  return `<button class="chip-button tag-chip ${active ? "active" : ""}" data-tag="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`;
}

function renderActiveRunCard() {
  if (!state.syncRun) {
    return `
      <div class="sync-mini">
        <div class="card-title">No active jobs</div>
        <div class="micro">Start a GitHub import to watch the live pipeline and then inspect the full history in Jobs view.</div>
      </div>
    `;
  }

  const run = state.syncRun;
  const stats = run.stats;
  const events = run.events || [];
  const latestEvents = events.slice(-4).reverse();

  return `
    <div class="sync-mini">
      <div class="object-header">
        <div>
          <div class="card-title">Live job: ${escapeHtml(run.target)}</div>
          <div class="micro">${escapeHtml(run.phase)} · ${escapeHtml(run.status)}</div>
        </div>
        <div class="note-pill">${escapeHtml(run.progress)}%</div>
      </div>
      <div class="micro" style="margin-top: 8px;">${escapeHtml(run.message || "Working through the pipeline.")}</div>
      <div class="progress-track" style="margin-top: 12px;">
        <div class="progress-bar" style="width:${run.progress}%"></div>
      </div>
      <div class="pills" style="margin-top: 12px;">
        <span class="chip">Fetched ${escapeHtml(stats.fetched)}</span>
        <span class="chip">New ${escapeHtml(stats.newlyStarred)}</span>
        <span class="chip">Updated ${escapeHtml(stats.updated)}</span>
        <span class="chip">Unchanged ${escapeHtml(stats.unchanged)}</span>
        <span class="chip">Discovered ${escapeHtml(stats.discovered)}</span>
        <span class="chip">Processed ${escapeHtml(stats.processed)}</span>
        <span class="chip">Indexed ${escapeHtml(stats.indexed)}</span>
        <span class="chip">Tagged ${escapeHtml(stats.tagged)}</span>
      </div>
      <div class="timeline-list compact" style="margin-top: 12px;">
        ${latestEvents.map((event) => `
          <div class="timeline-item">
            <div class="timeline-dot ${escapeHtml(event.status)}"></div>
            <div>
              <div>${escapeHtml(event.message)}</div>
              <div class="micro">${formatDate(event.createdAt)}</div>
            </div>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function renderSyncBanner() {
  if (!state.syncRun) {
    return "";
  }

  const stats = state.syncRun.stats;

  return `
    <div class="sync-banner">
      <div>
        <div class="card-title">Active import: ${escapeHtml(state.syncRun.target)}</div>
        <div class="micro">
          ${escapeHtml(state.syncRun.message || "Working")}
          · new ${escapeHtml(stats.newlyStarred)}
          · updated ${escapeHtml(stats.updated)}
          · unchanged ${escapeHtml(stats.unchanged)}
          · processed ${escapeHtml(stats.processed)} / ${escapeHtml(stats.discovered)}
          · indexed ${escapeHtml(stats.indexed)}
          · tagged ${escapeHtml(stats.tagged)}
        </div>
      </div>
      <div style="min-width: 220px;">
        <div class="progress-track">
          <div class="progress-bar" style="width:${state.syncRun.progress}%"></div>
        </div>
      </div>
    </div>
  `;
}

function renderObjectCard(item, active) {
  const metadata = item.metadata || {};
  const languages = Object.keys(metadata.languages || {}).slice(0, 3);
  const topTags = item.tags.slice(0, 8);
  const starCount = formatCompactNumber(metadata.stargazers);
  const starredAgo = formatRelativeTime(item.starredAt || item.createdAt);
  const isSelected = state.selectedObjectIds.includes(item.id);

  return `
    <article class="object-card ${active ? "active" : ""} ${isSelected ? "selected" : ""}" data-object-id="${item.id}">
      <div class="object-header">
        <div>
          <label class="object-select-row">
            <input type="checkbox" class="object-select-checkbox" data-select-object-id="${item.id}" ${isSelected ? "checked" : ""} />
            <span class="micro">Select</span>
          </label>
          <div class="code">${escapeHtml(item.sourceKey)} · ${escapeHtml(item.objectType)}</div>
          <h3 class="object-title">${escapeHtml(item.title)}</h3>
        </div>
        <div class="object-card-meta">
          <div class="repo-metric">
            <span class="repo-metric-value">⭐ ${escapeHtml(starCount)}</span>
            <span class="repo-metric-label">Starred ${escapeHtml(starredAgo)}</span>
          </div>
          <div class="mark-row">
          ${item.isFavorite ? '<span class="mark-pill">Favorite</span>' : ""}
          ${item.isLeading ? '<span class="mark-pill">Leading</span>' : ""}
          </div>
        </div>
      </div>
      <p class="muted">${escapeHtml(item.description || "No description available yet.")}</p>
      <div class="pills">
        <span class="chip">Forks ${escapeHtml(formatCompactNumber(metadata.forks))}</span>
      </div>
      <div class="pills" style="margin-top: 10px;">
        ${topTags.map((tag) => `<span class="tag-chip">${escapeHtml(tag)}</span>`).join("")}
      </div>
      <div class="pills" style="margin-top: 10px;">
        ${languages.map((language) => `<span class="chip">${escapeHtml(language)}</span>`).join("")}
      </div>
      <div class="process-pills" style="margin-top: 12px;">
        ${Object.entries(item.process || {}).map(([key, value]) => processBadge(key, value)).join("")}
      </div>
      ${item.readmeExcerpt ? `<p class="micro" style="margin-top: 12px;">${escapeHtml(item.readmeExcerpt)}</p>` : ""}
    </article>
  `;
}

function renderAtomicView() {
  const dashboard = state.dashboard;
  const objects = dashboard?.objects || [];
  const selected = objects.find((item) => item.id === state.selectedObjectId) || null;
  const embeddingsEnabled = Boolean(dashboard?.capabilities.embeddingsEnabled);
  const stacks = state.collectionsDetail.filter((item) => item.collectionType === "stack");
  const projects = state.collectionsDetail.filter((item) => item.collectionType === "project");

  return `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2>Atomic inventory</h2>
          <p>Search imported repos, inspect processing status, and sort the corpus the way you actually triage it.</p>
        </div>
        <div class="toolbar-meta">
          <span class="note-pill">${dashboard?.capabilities.embeddingsEnabled ? "Hybrid search ready" : "Keyword search active"}</span>
          <span class="note-pill">${escapeHtml(objects.length)} objects in current view</span>
        </div>
      </div>
      ${renderSyncBanner()}
      <div class="search-toolbar">
        <div class="field">
          <label>Search across title, metadata, tags, and README content</label>
          <input class="input" id="search-input" placeholder="Try: terminal ai coding agent framework" value="${escapeHtml(state.query)}" />
        </div>
        <div class="field" style="max-width: 220px;">
          <label>Search mode</label>
          <select class="select" id="mode-select">
            <option value="hybrid" ${state.mode === "hybrid" ? "selected" : ""}>Hybrid</option>
            <option value="keyword" ${state.mode === "keyword" ? "selected" : ""}>Keyword</option>
            <option value="semantic" ${state.mode === "semantic" ? "selected" : ""} ${embeddingsEnabled ? "" : "disabled"}>Semantic</option>
          </select>
        </div>
        <div class="field" style="max-width: 240px;">
          <label>Sort objects</label>
          <select class="select" id="sort-select">
            ${sortOptions
              .filter((option) => option.value !== "best_match" || state.query)
              .map((option) => `<option value="${option.value}" ${state.sort === option.value ? "selected" : ""}>${escapeHtml(option.label)}</option>`)
              .join("")}
          </select>
        </div>
      </div>
      <div class="tag-cloud">
        ${(dashboard?.tags || []).slice(0, 20).map((tag) => tagButton(tag.label, state.activeTags.includes(tag.label))).join("")}
      </div>
      <div class="bulk-toolbar">
        <div class="note-pill">${escapeHtml(state.selectedObjectIds.length)} selected</div>
        <div class="button-row">
          <button class="ghost-button" type="button" id="bulk-favorite-button" ${state.selectedObjectIds.length ? "" : "disabled"}>Favorite selected</button>
          <button class="ghost-button" type="button" id="bulk-leading-button" ${state.selectedObjectIds.length ? "" : "disabled"}>Leading selected</button>
          <button class="ghost-button" type="button" id="bulk-clear-selection-button" ${state.selectedObjectIds.length ? "" : "disabled"}>Clear selection</button>
        </div>
        <div class="bulk-grid">
          <div class="field">
            <label>Add tag to selection</label>
            <div class="inline-form">
              <input class="input" id="bulk-tag-input" placeholder="agent-stack or benchmark-candidate" />
              <button class="ghost-button" type="button" id="bulk-tag-button" ${state.selectedObjectIds.length ? "" : "disabled"}>Add tag</button>
            </div>
          </div>
          <div class="field">
            <label>Add selection to stack</label>
            <div class="inline-form">
              <select class="select" id="bulk-stack-select">
                <option value="">Choose a stack</option>
                ${stacks.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}
              </select>
              <button class="ghost-button" type="button" id="bulk-stack-button" ${state.selectedObjectIds.length && stacks.length ? "" : "disabled"}>Add</button>
            </div>
          </div>
          <div class="field">
            <label>Add selection to project</label>
            <div class="inline-form">
              <select class="select" id="bulk-project-select">
                <option value="">Choose a project</option>
                ${projects.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}
              </select>
              <button class="ghost-button" type="button" id="bulk-project-button" ${state.selectedObjectIds.length && projects.length ? "" : "disabled"}>Add</button>
            </div>
          </div>
        </div>
      </div>
      <div class="object-list">
        ${objects.length ? objects.map((item) => renderObjectCard(item, selected?.id === item.id)).join("") : '<div class="empty-state">Import a GitHub user to start building the object graph.</div>'}
      </div>
    </div>
  `;
}

function renderTagsView() {
  const tags = state.dashboard?.tags || [];

  return `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2>Tag graph</h2>
          <p>Auto-tags are the first intelligence layer. Click a tag to pivot Atomic View around that cluster.</p>
        </div>
      </div>
      <div class="collection-grid">
        ${tags.length ? tags.map((tag) => `
          <button class="tag-card" data-tag="${escapeHtml(tag.label)}">
            <div class="object-header">
              <div>
                <div class="code">tag</div>
                <h3 class="object-title">${escapeHtml(tag.label)}</h3>
              </div>
              <div class="stat-value" style="font-size: 1.4rem;">${escapeHtml(tag.count)}</div>
            </div>
            <p class="muted">System assignments: ${escapeHtml(tag.systemCount)}</p>
          </button>
        `).join("") : '<div class="empty-state">No tags yet. Import repos first.</div>'}
      </div>
    </div>
  `;
}

function renderCollectionsView(type) {
  const collections = state.collectionsDetail.filter((item) => item.collectionType === type);
  const label = type === "stack" ? "Stacks" : "Projects";
  const description = type === "stack"
    ? "Group repos that work well together for a specific build pattern."
    : "Attach repos to actual or virtual projects so curation turns into execution.";

  return `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2>${label}</h2>
          <p>${description}</p>
        </div>
      </div>
      <form class="field-grid" id="create-${type}-form">
        <div class="field">
          <label>${type === "stack" ? "New stack name" : "New project name"}</label>
          <input class="input" name="name" placeholder="${type === "stack" ? "Terminal AI coding stack" : "Agent memory research project"}" />
        </div>
        <div class="field">
          <label>Description</label>
          <textarea class="textarea" name="description" placeholder="What this collection is for and how you plan to use it."></textarea>
        </div>
        <div class="button-row">
          <button class="button" type="submit">Create ${type}</button>
        </div>
      </form>
      <div class="collection-grid" style="margin-top: 18px;">
        ${collections.length ? collections.map((collection) => `
          <section class="collection-card">
            <div class="collection-header">
              <div>
                <div class="code">${escapeHtml(collection.collectionType)}</div>
                <h3 class="object-title">${escapeHtml(collection.name)}</h3>
              </div>
              <div class="stat-value" style="font-size: 1.2rem;">${escapeHtml(collection.itemCount)}</div>
            </div>
            <p class="muted">${escapeHtml(collection.description || "No description yet.")}</p>
            <div class="collection-items">
              ${collection.items.length ? collection.items.map((item) => `<a class="tag-chip detail-link" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">${escapeHtml(item.title)}</a>`).join("") : '<span class="micro">Add objects from the detail pane.</span>'}
            </div>
          </section>
        `).join("") : `<div class="empty-state">No ${label.toLowerCase()} yet. Create one and attach selected repos from the detail pane.</div>`}
      </div>
    </div>
  `;
}

function renderJobCard(run, active) {
  return `
    <article class="job-card ${active ? "active" : ""}" data-job-id="${run.id}">
      <div class="object-header">
        <div>
          <div class="code">${escapeHtml(run.sourceKey)} · ${escapeHtml(run.phase)}</div>
          <h3 class="object-title">${escapeHtml(run.target)}</h3>
        </div>
        <div class="note-pill">${escapeHtml(run.progress)}%</div>
      </div>
      <p class="muted">${escapeHtml(run.message || "No job message yet.")}</p>
      <div class="progress-track" style="margin-top: 12px;">
        <div class="progress-bar" style="width:${run.progress}%"></div>
      </div>
      <div class="pills" style="margin-top: 12px;">
        <span class="chip">Status ${escapeHtml(run.status)}</span>
        <span class="chip">New ${escapeHtml(run.stats.newlyStarred)}</span>
        <span class="chip">Updated ${escapeHtml(run.stats.updated)}</span>
        <span class="chip">Unchanged ${escapeHtml(run.stats.unchanged)}</span>
        <span class="chip">Discovered ${escapeHtml(run.stats.discovered)}</span>
        <span class="chip">Processed ${escapeHtml(run.stats.processed)}</span>
        <span class="chip">Failed ${escapeHtml(run.stats.failed)}</span>
      </div>
    </article>
  `;
}

function renderJobsView() {
  const runs = state.syncRuns || [];
  const expanded = runs.find((run) => run.id === state.expandedJobId) || runs[0] || null;

  return `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2>Jobs</h2>
          <p>Every import run lives here, with live progress, phase changes, and a durable event timeline.</p>
        </div>
        <div class="toolbar-meta">
          <span class="note-pill">${escapeHtml(runs.length)} total jobs</span>
          <span class="note-pill">${escapeHtml(runs.filter((run) => run.status === "running").length)} running</span>
        </div>
      </div>
      <div class="jobs-layout">
        <div class="job-list">
          ${runs.length ? runs.map((run) => renderJobCard(run, expanded?.id === run.id)).join("") : '<div class="empty-state">No jobs yet. Start an import from the hero card.</div>'}
        </div>
        <div class="job-detail">
          ${expanded ? renderJobDetail(expanded) : '<div class="empty-state">Select a job to inspect its event timeline.</div>'}
        </div>
      </div>
    </div>
  `;
}

function renderJobDetail(run) {
  return `
    <div class="panel panel-nested">
      <div class="detail-header">
        <div class="code">${escapeHtml(run.sourceKey)} · run #${escapeHtml(run.id)}</div>
        <h3>${escapeHtml(run.target)}</h3>
        <p>${escapeHtml(run.message || "No detail yet.")}</p>
      </div>
      <div class="pills" style="margin-top: 12px;">
        <span class="chip">Status ${escapeHtml(run.status)}</span>
        <span class="chip">Fetched ${escapeHtml(run.stats.fetched)}</span>
        <span class="chip">New ${escapeHtml(run.stats.newlyStarred)}</span>
        <span class="chip">Updated ${escapeHtml(run.stats.updated)}</span>
        <span class="chip">Started ${escapeHtml(formatDate(run.startedAt))}</span>
        <span class="chip">Updated ${escapeHtml(formatDate(run.updatedAt))}</span>
      </div>
      <div class="timeline-list" style="margin-top: 16px;">
        ${run.events.slice().reverse().map((event) => `
          <div class="timeline-item">
            <div class="timeline-dot ${escapeHtml(event.status)}"></div>
            <div>
              <div>${escapeHtml(event.message)}</div>
              <div class="micro">${escapeHtml(event.phase)} · ${escapeHtml(formatDate(event.createdAt))}</div>
            </div>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function renderRelationCard(item) {
  return `
    <article class="relation-card">
      <div class="object-header">
        <div>
          <div class="code">${escapeHtml(item.relationType)}</div>
          <h4 class="object-title">${escapeHtml(item.title)}</h4>
        </div>
        <div class="object-card-meta">
          <div class="repo-metric">
            <span class="repo-metric-value">⭐ ${escapeHtml(formatCompactNumber(item.metadata?.stargazers))}</span>
            <span class="repo-metric-label">Starred ${escapeHtml(formatRelativeTime(item.starredAt || item.createdAt))}</span>
          </div>
        </div>
      </div>
      <p class="muted">${escapeHtml(item.description || "No description available.")}</p>
      <div class="pills">
        <span class="chip">Forks ${escapeHtml(formatCompactNumber(item.metadata?.forks))}</span>
        <span class="chip">Updated ${escapeHtml(formatRelativeTime(item.metadata?.sourceUpdatedAt || item.updatedAt))}</span>
      </div>
      <div class="pills" style="margin-top: 10px;">
        ${item.tags.slice(0, 6).map((tag) => `<span class="tag-chip">${escapeHtml(tag)}</span>`).join("")}
      </div>
      <div class="button-row" style="margin-top: 12px;">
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
      <div class="panel">
        <div class="detail-header">
          <h3>Object detail</h3>
          <p>Select a repo from Atomic View to inspect metadata, tags, and collection actions.</p>
        </div>
      </div>
    `;
  }

  const metadata = selected.metadata || {};
  const languages = Object.entries(metadata.languages || {}).slice(0, 5);
  const stacks = state.collectionsDetail.filter((item) => item.collectionType === "stack");
  const projects = state.collectionsDetail.filter((item) => item.collectionType === "project");
  const altRelations = (selected.relations || []).filter((item) => item.relationType === "ALT_OF");
  const altCandidates = objects.filter((item) => item.id !== selected.id);

  return `
    <div class="panel">
      <div class="detail-header">
        <div class="code">${escapeHtml(selected.sourceKey)} · ${escapeHtml(selected.objectType)}</div>
        <h3>${escapeHtml(selected.title)}</h3>
        <p>${escapeHtml(selected.description || "No description available.")}</p>
      </div>
      <div class="button-row" style="margin-top: 14px;">
        <button class="ghost-button" data-mark="favorite" data-value="${selected.isFavorite ? "0" : "1"}" data-object-id="${selected.id}">
          ${selected.isFavorite ? "Unfavorite" : "Favorite"}
        </button>
        <button class="ghost-button" data-mark="leading" data-value="${selected.isLeading ? "0" : "1"}" data-object-id="${selected.id}">
          ${selected.isLeading ? "Unset leading" : "Set leading"}
        </button>
        <a class="button" href="${escapeHtml(selected.url)}" target="_blank" rel="noreferrer">Open GitHub</a>
      </div>
      <div class="detail-meta" style="margin-top: 18px;">
        <section>
          <div class="card-title">Tags</div>
          <div class="pills">${selected.tags.map((tag) => tagButton(tag, state.activeTags.includes(tag))).join("")}</div>
        </section>
        <section>
          <div class="card-title">Process status</div>
          <div class="process-pills">${Object.entries(selected.process || {}).map(([key, value]) => processBadge(key, value)).join("")}</div>
        </section>
        <section class="meta-list">
          <div class="card-title">Metadata</div>
          <div class="meta-row"><span>Owner</span><span>${escapeHtml(metadata.owner || "unknown")}</span></div>
          <div class="meta-row"><span>Starred at</span><span>${escapeHtml(formatDate(metadata.starredAt))}</span></div>
          <div class="meta-row"><span>Primary language</span><span>${escapeHtml(metadata.primaryLanguage || "n/a")}</span></div>
          <div class="meta-row"><span>Stars / forks</span><span>${escapeHtml(formatCompactNumber(metadata.stargazers))} / ${escapeHtml(formatCompactNumber(metadata.forks))}</span></div>
          <div class="meta-row"><span>Last commit</span><span>${escapeHtml(formatDate(metadata.pushedAt))}</span></div>
          <div class="meta-row"><span>Topics</span><span>${escapeHtml((metadata.topics || []).slice(0, 5).join(", ") || "n/a")}</span></div>
        </section>
        <section>
          <div class="card-title">Languages</div>
          <div class="pills">${languages.length ? languages.map(([name, bytes]) => `<span class="chip">${escapeHtml(name)} · ${escapeHtml(bytes)}</span>`).join("") : '<span class="micro">No language breakdown fetched.</span>'}</div>
        </section>
        <section>
          <div class="card-title">README excerpt</div>
          <div class="readme-box">${escapeHtml(selected.readmeExcerpt || "README content not available yet.")}</div>
        </section>
        <section>
          <div class="card-title">ALT / comparison workflow</div>
          <form class="field-grid" id="alt-link-form">
            <div class="field">
              <label>Link another repo as an ALT</label>
              <select class="select" id="alt-target-select">
                <option value="">Choose a repo from the current view</option>
                ${altCandidates.map((item) => `<option value="${item.id}">${escapeHtml(item.title)}</option>`).join("")}
              </select>
            </div>
            <div class="button-row">
              <button class="ghost-button" type="submit">Add ALT relation</button>
            </div>
          </form>
          <div class="relation-grid" style="margin-top: 14px;">
            ${altRelations.length ? altRelations.map(renderRelationCard).join("") : '<div class="empty-state">No ALT relations yet. Link competing repos here to compare them side by side.</div>'}
          </div>
        </section>
        <section>
          <div class="card-title">Add to stack</div>
          <div class="stack-actions">
            ${stacks.length ? stacks.map((item) => `<button class="chip-button" data-collection-id="${item.id}" data-object-id="${selected.id}">${escapeHtml(item.name)}</button>`).join("") : '<span class="micro">Create a stack first.</span>'}
          </div>
        </section>
        <section>
          <div class="card-title">Add to project</div>
          <div class="stack-actions">
            ${projects.length ? projects.map((item) => `<button class="chip-button" data-collection-id="${item.id}" data-object-id="${selected.id}">${escapeHtml(item.name)}</button>`).join("") : '<span class="micro">Create a project first.</span>'}
          </div>
        </section>
      </div>
    </div>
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

function renderDetailPane() {
  if (state.view === "jobs") {
    return `
      <div class="panel">
        <div class="detail-header">
          <h3>Operational note</h3>
          <p>Jobs use the center panel for timeline detail so the full event history has enough room. Keep this pane for context while the job view is open.</p>
        </div>
        <div class="pills" style="margin-top: 12px;">
          <span class="chip">${escapeHtml(state.syncRuns.length)} recorded jobs</span>
          <span class="chip">${escapeHtml(state.syncRuns.filter((run) => run.status === "running").length)} running now</span>
        </div>
      </div>
    `;
  }

  return renderObjectDetail();
}

function render() {
  const app = document.querySelector("#app");
  const dashboard = state.dashboard;
  const focusState = captureFocusState();
  const recentTargets = [...new Set((state.syncRuns || []).map((run) => run.target).filter(Boolean))].slice(0, 4);
  const selectedBackup = state.backups.find((backup) => backup.fileName === state.selectedBackup) || null;
  const hasSavedToken = Boolean(getSavedImportToken());

  app.innerHTML = `
    <div class="shell">
      <section class="hero">
        <div class="hero-grid">
          <div class="hero-copy">
            <div>
              <div class="eyebrow">gh-stars-advanced v1</div>
              <h1>Object intelligence for GitHub stars.</h1>
              <p>
                Import a GitHub user, treat starred repositories as durable objects, enrich them with README indexing and auto-tags,
                then curate them into stacks and projects instead of losing them in a flat favorites list.
              </p>
            </div>
            <div class="hero-notes">
              <span class="note-pill">Atomic inventory</span>
              <span class="note-pill">README search</span>
              <span class="note-pill">Auto-tagging</span>
              <span class="note-pill">Jobs timeline</span>
            </div>
          </div>
          <div class="hero-side">
            <form class="import-card" id="import-form">
              <h2 class="card-title">Import stars</h2>
              <p class="card-subtitle">Bring a GitHub account into the system. Username-only works for public stars. A token mainly improves GitHub API limits and import reliability.</p>
              <div class="field-grid">
                <div class="field">
                  <label>GitHub username</label>
                  <input class="input" id="import-username" placeholder="octocat" value="${escapeHtml(state.importUsername)}" />
                </div>
                <div class="field">
                  <label>Token override</label>
                  <input class="input" id="import-token" type="password" placeholder="Uses GITHUB_TOKEN if left blank" value="${escapeHtml(state.importToken)}" />
                </div>
                <div class="button-row">
                  <button class="button" type="submit">${state.syncRun?.status === "running" ? "Import running..." : "Start import"}</button>
                  ${recentTargets[0] ? `<button class="ghost-button" type="button" id="reimport-last-button" data-username="${escapeHtml(recentTargets[0])}">Re-import ${escapeHtml(recentTargets[0])}</button>` : ""}
                  ${hasSavedToken ? '<button class="ghost-button" type="button" id="reimport-saved-token-button">Re-import with saved token</button>' : ""}
                  <button class="ghost-button" type="button" id="refresh-button">Refresh view</button>
                  <a class="ghost-button auth-link-button" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Open GitHub token page</a>
                </div>
                <div class="helper-card">
                  <div class="card-title">GitHub token guide</div>
                  <div class="micro">1. Open the GitHub token page. 2. Create a fine-grained personal access token. 3. Save it and paste it here when you want a one-off authenticated import.</div>
                  <div class="micro">For this app today, username-only import already works for public stars. Adding a token mainly gives you higher API rate limits and makes README/language fetching more reliable on large imports.</div>
                  <div class="micro">This token field does not yet change the import into a GitHub OAuth sign-in flow, and it does not currently unlock private-star ingestion by itself.</div>
                  <div class="micro">${hasSavedToken ? "A saved token is available in this browser for quick re-imports." : "Paste a token once and it will be saved in this browser for quick re-imports."}</div>
                </div>
                <div class="helper-card">
                  <div class="card-title">Backup and reset</div>
                  <div class="micro">Create a JSON snapshot of the current local database, restore from a saved snapshot, or clear the local system to test a fresh-state run.</div>
                  <div class="field">
                    <label>Saved backups</label>
                    <select class="select" id="backup-select">
                      <option value="" ${state.selectedBackup ? "" : "selected"}>${state.backups.length ? "Choose a backup" : "No backups yet"}</option>
                      ${state.backups.map((backup) => `<option value="${escapeHtml(backup.fileName)}" ${state.selectedBackup === backup.fileName ? "selected" : ""}>${escapeHtml(backup.fileName)}</option>`).join("")}
                    </select>
                  </div>
                  ${selectedBackup ? `<div class="micro">Selected backup from ${escapeHtml(formatDate(selectedBackup.updatedAt))} · ${escapeHtml(formatCompactNumber(selectedBackup.size))} bytes</div>` : ""}
                  <div class="button-row">
                    <button class="ghost-button" type="button" id="create-backup-button">Create backup</button>
                    <button class="ghost-button" type="button" id="restore-backup-button" ${state.selectedBackup ? "" : "disabled"}>Restore backup</button>
                    <button class="ghost-button danger-button" type="button" id="clear-system-button">Clear system</button>
                  </div>
                </div>
                ${recentTargets.length ? `
                  <div class="pills">
                    ${recentTargets.map((target) => `<button class="chip-button" type="button" data-reimport-username="${escapeHtml(target)}">${escapeHtml(target)}</button>`).join("")}
                  </div>
                ` : ""}
                ${state.message ? `<div class="micro">${escapeHtml(state.message)}</div>` : ""}
              </div>
            </form>
            ${renderActiveRunCard()}
          </div>
        </div>
      </section>

      <div class="stats-grid">
        ${statCard("Objects", dashboard?.stats.objectCount || 0, "Generic items in the graph")}
        ${statCard("Tags", dashboard?.stats.tagCount || 0, "Discovered classification handles")}
        ${statCard("Favorites / Leading", `${dashboard?.stats.favoriteCount || 0} / ${dashboard?.stats.leadingCount || 0}`, "Current curation signals")}
        ${statCard("Stacks / Projects", `${dashboard?.stats.stackCount || 0} / ${dashboard?.stats.projectCount || 0}`, "Reusable execution groupings")}
      </div>

      <section class="main-grid">
        <aside class="sidebar">
          <div class="panel">
            <div class="panel-header">
              <div>
                <h2>Views</h2>
                <p>Same graph, five operating modes.</p>
              </div>
            </div>
            <div class="nav-stack">
              ${views.map((view) => `
                <button class="nav-button ${state.view === view.key ? "active" : ""}" data-view="${view.key}">
                  <div>
                    <div>${escapeHtml(view.label)}</div>
                    <div class="nav-kicker">${escapeHtml(view.note)}</div>
                  </div>
                </button>
              `).join("")}
            </div>
          </div>
        </aside>
        <main>${renderMainPanel()}</main>
        <aside class="detail-pane">${renderDetailPane()}</aside>
      </section>
    </div>
  `;

  attachEvents();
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
    }
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      loadData();
    }, 250);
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

    element.onclick = () => {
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
