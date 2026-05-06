import { db } from "./db";
import { hasEmbeddings } from "./config";
import { embedText } from "./embeddings";
import type {
  BucketNode,
  CollectionSummary,
  CollectionType,
  DashboardResponse,
  ImportStats,
  ManualSortDetail,
  ManualSortFilters,
  ManualSortSummary,
  ObjectDetail,
  ObjectSort,
  ObjectSummary,
  ProcessMap,
  RelatedObjectSummary,
  RelationType,
  SearchMode,
  SyncRunEvent,
  SyncRunSummary,
  TagSummary,
} from "./types";
import { cosineSimilarity, excerpt, ftsQuery, nowIso, safeJsonParse } from "./utils";

type MarkType = "favorite" | "leading";

interface ObjectRow {
  id: number;
  source_key: string;
  object_type: string;
  external_id: string;
  canonical_title: string;
  canonical_url: string;
  description: string;
  status: string;
  is_favorite: number;
  is_leading: number;
  raw_metadata: string;
  created_at: string;
  updated_at: string;
}

interface RelationRow {
  relation_id: number;
  relation_type: string;
  id: number;
  source_key: string;
  object_type: string;
  external_id: string;
  canonical_title: string;
  canonical_url: string;
  description: string;
  status: string;
  is_favorite: number;
  is_leading: number;
  raw_metadata: string;
  created_at: string;
  updated_at: string;
}

interface HydratedMaps {
  tagsByObjectId: Map<number, string[]>;
  bucketsByObjectId: Map<number, string[]>;
  processByObjectId: Map<number, ProcessMap>;
  readmeByObjectId: Map<number, string>;
}

interface BucketRow {
  id: number;
  parent_id: number | null;
  name: string;
  full_path: string;
}

interface ManualSortRow {
  id: number;
  name: string;
  status: "active" | "paused" | "completed";
  filters_json: string;
  current_index: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  total_count: number;
  completed_count: number;
  current_object_id: number | null;
}

function defaultImportStats(): ImportStats {
  return {
    fetched: 0,
    discovered: 0,
    newlyStarred: 0,
    updated: 0,
    unchanged: 0,
    processed: 0,
    indexed: 0,
    tagged: 0,
    embedded: 0,
    failed: 0,
  };
}

function parseDateValue(value: unknown) {
  if (typeof value !== "string" || !value) {
    return 0;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function parseNumberValue(value: unknown) {
  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

function normalizeBucketSegment(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function normalizeBucketPath(value: string) {
  return value
    .split("/")
    .map(normalizeBucketSegment)
    .filter(Boolean)
    .join("/");
}

function normalizeBucketPaths(values: string[]) {
  return [...new Set(values.map(normalizeBucketPath).filter(Boolean))];
}

function defaultManualSortFilters(): ManualSortFilters {
  return {
    timeframeDays: 90,
    bucketFilter: "none",
    tagFilters: [],
    tagMatchMode: "all",
    searchTerms: [],
    searchMatchMode: "all",
  };
}

function getSortValue(object: ObjectSummary, sort: ObjectSort) {
  const metadata = object.metadata || {};

  switch (sort) {
    case "recently_starred":
      return parseDateValue(metadata.starredAt) || parseDateValue(object.createdAt) || parseDateValue(object.updatedAt);
    case "stars_desc":
      return parseNumberValue(metadata.stargazers);
    case "forks_desc":
      return parseNumberValue(metadata.forks);
    case "recently_pushed":
      return parseDateValue(metadata.pushedAt);
    case "recently_updated":
      return parseDateValue(metadata.sourceUpdatedAt) || parseDateValue(object.updatedAt);
    case "title_asc":
      return object.title.toLowerCase();
    case "best_match":
    default:
      return object.score || 0;
  }
}

function compareObjects(left: ObjectSummary, right: ObjectSummary, sort: ObjectSort) {
  if (sort === "title_asc") {
    return String(getSortValue(left, sort)).localeCompare(String(getSortValue(right, sort)));
  }

  if (sort === "best_match") {
    return (right.score || 0) - (left.score || 0);
  }

  const leftValue = Number(getSortValue(left, sort));
  const rightValue = Number(getSortValue(right, sort));
  return rightValue - leftValue;
}

function deriveProgress(run: {
  status: string;
  stats: ImportStats;
  events: SyncRunEvent[];
}) {
  if (run.status === "completed" || run.status === "completed_with_errors") {
    return 100;
  }

  if (run.status === "failed") {
    return 100;
  }

  const latest = run.events.at(-1);
  const discovered = run.stats.discovered;
  const processed = run.stats.processed;

  if (discovered > 0) {
    const processingProgress = Math.round((processed / discovered) * 70);
    return Math.min(96, 24 + processingProgress);
  }

  if (!latest) {
    return 4;
  }

  if (latest.phase === "queued") {
    return 4;
  }

  if (latest.phase === "fetching_stars") {
    return 12;
  }

  if (latest.phase === "discovered") {
    return 24;
  }

  return 18;
}

function getLatestEvent(events: SyncRunEvent[]) {
  return events.at(-1) || null;
}

export function ensureSource(sourceKey: string, name: string) {
  const timestamp = nowIso();
  db.query(
    `
      INSERT INTO sources (source_key, name, created_at)
      VALUES (?, ?, ?)
      ON CONFLICT(source_key) DO NOTHING
    `,
  ).run(sourceKey, name, timestamp);

  const row = db.query("SELECT id FROM sources WHERE source_key = ?").get(sourceKey) as { id: number } | null;
  if (!row) {
    throw new Error(`Unable to resolve source ${sourceKey}`);
  }

  return row.id;
}

export function listSourceObjects(sourceId: number) {
  const rows = db.query(
    `
      SELECT id, external_id, raw_metadata
      FROM objects
      WHERE source_id = ?
    `,
  ).all(sourceId) as Array<{
    id: number;
    external_id: string;
    raw_metadata: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    externalId: row.external_id,
    metadata: safeJsonParse<Record<string, unknown>>(row.raw_metadata, {}),
  }));
}

export function touchObject(objectId: number) {
  db.query(
    `
      UPDATE objects
      SET last_seen_at = ?,
          updated_at = updated_at
      WHERE id = ?
    `,
  ).run(nowIso(), objectId);
}

export function upsertObject(input: {
  sourceId: number;
  objectType: string;
  externalId: string;
  title: string;
  url: string;
  description: string;
  metadata: Record<string, unknown>;
}) {
  const timestamp = nowIso();
  const row = db.query(
    `
      INSERT INTO objects (
        source_id, object_type, external_id, canonical_title, canonical_url, description,
        raw_metadata, created_at, updated_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id, external_id) DO UPDATE SET
        canonical_title = excluded.canonical_title,
        canonical_url = excluded.canonical_url,
        description = excluded.description,
        raw_metadata = excluded.raw_metadata,
        updated_at = excluded.updated_at,
        last_seen_at = excluded.last_seen_at
      RETURNING id
    `,
  ).get(
    input.sourceId,
    input.objectType,
    input.externalId,
    input.title,
    input.url,
    input.description,
    JSON.stringify(input.metadata),
    timestamp,
    timestamp,
    timestamp,
  ) as { id: number } | null;

  if (!row) {
    throw new Error(`Failed to upsert object ${input.externalId}`);
  }

  return row.id;
}

export function upsertArtifact(input: {
  objectId: number;
  artifactType: string;
  content: string;
  rawContent: string;
  contentHash: string;
}) {
  const timestamp = nowIso();
  const row = db.query(
    `
      INSERT INTO artifacts (object_id, artifact_type, content, raw_content, content_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(object_id, artifact_type) DO UPDATE SET
        content = excluded.content,
        raw_content = excluded.raw_content,
        content_hash = excluded.content_hash,
        updated_at = excluded.updated_at
      RETURNING id
    `,
  ).get(
    input.objectId,
    input.artifactType,
    input.content,
    input.rawContent,
    input.contentHash,
    timestamp,
    timestamp,
  ) as { id: number } | null;

  if (!row) {
    throw new Error(`Failed to upsert artifact ${input.objectId}:${input.artifactType}`);
  }

  return row.id;
}

export function setProcessStatus(objectId: number, processKey: string, status: string, detail = "") {
  db.query(
    `
      INSERT INTO process_runs (object_id, process_key, status, detail, version, updated_at)
      VALUES (?, ?, ?, ?, 'v1', ?)
      ON CONFLICT(object_id, process_key) DO UPDATE SET
        status = excluded.status,
        detail = excluded.detail,
        updated_at = excluded.updated_at
    `,
  ).run(objectId, processKey, status, detail, nowIso());
}

export function replaceSystemTags(
  objectId: number,
  tags: Array<{ label: string; confidence: number; provenance: string[] }>,
) {
  db.query(
    `
      DELETE FROM object_tags
      WHERE object_id = ?
        AND tag_id IN (SELECT id FROM tags WHERE kind = 'system')
    `,
  ).run(objectId);

  const insertTag = db.query(
    `
      INSERT INTO tags (label, kind, description, created_at)
      VALUES (?, 'system', '', ?)
      ON CONFLICT(label) DO NOTHING
    `,
  );
  const resolveTag = db.query("SELECT id FROM tags WHERE label = ?");
  const linkTag = db.query(
    `
      INSERT INTO object_tags (object_id, tag_id, confidence, provenance, created_at)
      VALUES (?, ?, ?, ?, ?)
    `,
  );

  const timestamp = nowIso();

  for (const tag of tags) {
    insertTag.run(tag.label, timestamp);
    const row = resolveTag.get(tag.label) as { id: number } | null;
    if (!row) {
      continue;
    }

    linkTag.run(objectId, row.id, tag.confidence, JSON.stringify(tag.provenance), timestamp);
  }
}

export function upsertEmbedding(artifactId: number, model: string, vector: number[]) {
  db.query(
    `
      INSERT INTO embeddings (artifact_id, model, vector_json, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(artifact_id) DO UPDATE SET
        model = excluded.model,
        vector_json = excluded.vector_json,
        updated_at = excluded.updated_at
    `,
  ).run(artifactId, model, JSON.stringify(vector), nowIso());
}

export function rebuildObjectIndex(objectId: number) {
  const row = db.query(
    `
      SELECT
        objects.id,
        objects.canonical_title,
        objects.description,
        objects.raw_metadata,
        artifacts.content AS readme
      FROM objects
      LEFT JOIN artifacts
        ON artifacts.object_id = objects.id
       AND artifacts.artifact_type = 'readme'
      WHERE objects.id = ?
    `,
  ).get(objectId) as {
    id: number;
    canonical_title: string;
    description: string;
    raw_metadata: string;
    readme: string | null;
  } | null;

  if (!row) {
    return;
  }

  const metadata = safeJsonParse<Record<string, unknown>>(row.raw_metadata, {});
  const tags = (db.query(
    `
      SELECT tags.label
      FROM object_tags
      JOIN tags ON tags.id = object_tags.tag_id
      WHERE object_tags.object_id = ?
      ORDER BY tags.label ASC
    `,
  ).all(objectId) as Array<{ label: string }>).map((item) => item.label);

  db.query("DELETE FROM fts_objects WHERE object_id = ?").run(objectId);
  db.query(
    `
      INSERT INTO fts_objects (object_id, title, description, topics, readme, tags)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
  ).run(
    objectId,
    row.canonical_title,
    row.description || "",
    Array.isArray(metadata.topics) ? metadata.topics.join(" ") : "",
    row.readme || "",
    tags.join(" "),
  );
}

export function appendSyncRunEvent(
  runId: number,
  phase: string,
  status: string,
  message: string,
  meta: Record<string, unknown> = {},
) {
  db.query(
    `
      INSERT INTO sync_run_events (sync_run_id, phase, status, message, meta_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
  ).run(runId, phase, status, message, JSON.stringify(meta), nowIso());
}

function getSyncRunEvents(runId: number) {
  const rows = db.query(
    `
      SELECT id, phase, status, message, meta_json, created_at
      FROM sync_run_events
      WHERE sync_run_id = ?
      ORDER BY created_at ASC, id ASC
    `,
  ).all(runId) as Array<{
    id: number;
    phase: string;
    status: string;
    message: string;
    meta_json: string;
    created_at: string;
  }>;

  return rows.map<SyncRunEvent>((row) => ({
    id: row.id,
    phase: row.phase,
    status: row.status,
    message: row.message,
    createdAt: row.created_at,
    meta: safeJsonParse<Record<string, unknown>>(row.meta_json, {}),
  }));
}

export function createSyncRun(sourceKey: string, target: string) {
  const timestamp = nowIso();
  const stats = defaultImportStats();
  const row = db.query(
    `
      INSERT INTO sync_runs (source_key, target, status, stats_json, started_at, updated_at)
      VALUES (?, ?, 'running', ?, ?, ?)
      RETURNING id
    `,
  ).get(sourceKey, target, JSON.stringify(stats), timestamp, timestamp) as { id: number } | null;

  if (!row) {
    throw new Error("Unable to create sync run");
  }

  appendSyncRunEvent(row.id, "queued", "running", "Job created and waiting to begin.");
  return row.id;
}

export function updateSyncRun(runId: number, input: {
  status?: string;
  stats?: ImportStats;
  error?: string | null;
  finished?: boolean;
}) {
  const current = getSyncRun(runId);
  if (!current) {
    return;
  }

  const timestamp = nowIso();
  db.query(
    `
      UPDATE sync_runs
      SET status = ?,
          stats_json = ?,
          error = ?,
          updated_at = ?,
          finished_at = ?
      WHERE id = ?
    `,
  ).run(
    input.status || current.status,
    JSON.stringify(input.stats || current.stats),
    input.error === undefined ? current.error : input.error,
    timestamp,
    input.finished ? timestamp : current.finishedAt,
    runId,
  );
}

function mapSyncRunRow(row: {
  id: number;
  source_key: string;
  target: string;
  status: string;
  stats_json: string;
  error: string | null;
  started_at: string;
  updated_at: string;
  finished_at: string | null;
}): SyncRunSummary {
  const stats = {
    ...defaultImportStats(),
    ...safeJsonParse<Partial<ImportStats>>(row.stats_json, {}),
  };
  const events = getSyncRunEvents(row.id);
  const latest = getLatestEvent(events);

  return {
    id: row.id,
    sourceKey: row.source_key,
    target: row.target,
    status: row.status,
    stats,
    error: row.error,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
    phase: latest?.phase || row.status,
    message: latest?.message || row.error || (row.status === "running" ? "Job is running." : "No detailed timeline captured for this run."),
    progress: deriveProgress({ status: row.status, stats, events }),
    events,
  };
}

export function getSyncRun(runId: number): SyncRunSummary | null {
  const row = db.query(
    `
      SELECT id, source_key, target, status, stats_json, error, started_at, updated_at, finished_at
      FROM sync_runs
      WHERE id = ?
    `,
  ).get(runId) as {
    id: number;
    source_key: string;
    target: string;
    status: string;
    stats_json: string;
    error: string | null;
    started_at: string;
    updated_at: string;
    finished_at: string | null;
  } | null;

  return row ? mapSyncRunRow(row) : null;
}

export function listSyncRuns() {
  const rows = db.query(
    `
      SELECT id, source_key, target, status, stats_json, error, started_at, updated_at, finished_at
      FROM sync_runs
      ORDER BY started_at DESC
      LIMIT 100
    `,
  ).all() as Array<{
    id: number;
    source_key: string;
    target: string;
    status: string;
    stats_json: string;
    error: string | null;
    started_at: string;
    updated_at: string;
    finished_at: string | null;
  }>;

  return rows.map(mapSyncRunRow);
}

export function getActiveSyncRun() {
  const row = db.query(
    "SELECT id FROM sync_runs WHERE status = 'running' ORDER BY started_at DESC LIMIT 1",
  ).get() as { id: number } | null;
  return row ? getSyncRun(row.id) : null;
}

export function toggleObjectMark(objectId: number, mark: MarkType, value: boolean) {
  const column = mark === "favorite" ? "is_favorite" : "is_leading";
  db.query(`UPDATE objects SET ${column} = ?, updated_at = ? WHERE id = ?`).run(value ? 1 : 0, nowIso(), objectId);
}

export function bulkToggleObjectMark(objectIds: number[], mark: MarkType, value: boolean) {
  if (!objectIds.length) {
    return;
  }

  const column = mark === "favorite" ? "is_favorite" : "is_leading";
  const placeholders = objectIds.map(() => "?").join(", ");
  db.query(
    `
      UPDATE objects
      SET ${column} = ?, updated_at = ?
      WHERE id IN (${placeholders})
    `,
  ).run(value ? 1 : 0, nowIso(), ...objectIds);
}

export function createCollection(input: {
  name: string;
  collectionType: CollectionType;
  description?: string;
}) {
  const timestamp = nowIso();
  const row = db.query(
    `
      INSERT INTO collections (name, collection_type, description, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      RETURNING id
    `,
  ).get(input.name, input.collectionType, input.description || "", timestamp, timestamp) as { id: number } | null;

  if (!row) {
    throw new Error("Failed to create collection");
  }

  return row.id;
}

export function addObjectToCollection(collectionId: number, objectId: number) {
  db.query(
    `
      INSERT INTO collection_items (collection_id, object_id, position, note, created_at)
      VALUES (?, ?, 0, '', ?)
      ON CONFLICT(collection_id, object_id) DO NOTHING
    `,
  ).run(collectionId, objectId, nowIso());

  db.query("UPDATE collections SET updated_at = ? WHERE id = ?").run(nowIso(), collectionId);
}

export function addObjectsToCollection(collectionId: number, objectIds: number[]) {
  if (!objectIds.length) {
    return;
  }

  const statement = db.query(
    `
      INSERT INTO collection_items (collection_id, object_id, position, note, created_at)
      VALUES (?, ?, 0, '', ?)
      ON CONFLICT(collection_id, object_id) DO NOTHING
    `,
  );
  const timestamp = nowIso();

  for (const objectId of objectIds) {
    statement.run(collectionId, objectId, timestamp);
  }

  db.query("UPDATE collections SET updated_at = ? WHERE id = ?").run(timestamp, collectionId);
}

export function addUserTagToObjects(objectIds: number[], label: string) {
  const trimmedLabel = label.trim().toLowerCase();
  if (!objectIds.length || !trimmedLabel) {
    return;
  }

  const timestamp = nowIso();
  db.query(
    `
      INSERT INTO tags (label, kind, description, created_at)
      VALUES (?, 'user', '', ?)
      ON CONFLICT(label) DO NOTHING
    `,
  ).run(trimmedLabel, timestamp);

  const tagRow = db.query("SELECT id FROM tags WHERE label = ?").get(trimmedLabel) as { id: number } | null;
  if (!tagRow) {
    throw new Error("Unable to resolve tag");
  }

  const statement = db.query(
    `
      INSERT INTO object_tags (object_id, tag_id, confidence, provenance, created_at)
      VALUES (?, ?, 1, '[]', ?)
      ON CONFLICT(object_id, tag_id) DO NOTHING
    `,
  );

  for (const objectId of objectIds) {
    statement.run(objectId, tagRow.id, timestamp);
    rebuildObjectIndex(objectId);
  }
}

export function createBucket(bucketPath: string) {
  const normalizedPath = normalizeBucketPath(bucketPath);
  if (!normalizedPath) {
    throw new Error("Bucket path is required");
  }

  const timestamp = nowIso();
  let parentId: number | null = null;
  let currentPath = "";

  for (const segment of normalizedPath.split("/")) {
    currentPath = currentPath ? `${currentPath}/${segment}` : segment;
    const existing = db.query(
      `
        SELECT id, name
        FROM buckets
        WHERE full_path = ?
      `,
    ).get(currentPath) as { id: number; name: string } | null;

    if (existing) {
      parentId = existing.id;
      continue;
    }

    const row = db.query(
      `
        INSERT INTO buckets (parent_id, name, full_path, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        RETURNING id
      `,
    ).get(parentId, segment, currentPath, timestamp, timestamp) as { id: number } | null;

    if (!row) {
      throw new Error(`Failed to create bucket ${currentPath}`);
    }

    parentId = row.id;
  }

  return parentId!;
}

export function addObjectToBuckets(objectId: number, bucketPaths: string[]) {
  const normalizedPaths = normalizeBucketPaths(bucketPaths);
  if (!Number.isFinite(objectId) || !normalizedPaths.length) {
    return;
  }

  const statement = db.query(
    `
      INSERT INTO object_buckets (object_id, bucket_id, created_at)
      VALUES (?, ?, ?)
      ON CONFLICT(object_id, bucket_id) DO NOTHING
    `,
  );
  const timestamp = nowIso();

  for (const bucketPath of normalizedPaths) {
    const bucketId = createBucket(bucketPath);
    statement.run(objectId, bucketId, timestamp);
  }

  rebuildObjectIndex(objectId);
}

export function removeObjectFromBucket(objectId: number, bucketId: number) {
  db.query(
    `
      DELETE FROM object_buckets
      WHERE object_id = ? AND bucket_id = ?
    `,
  ).run(objectId, bucketId);

  rebuildObjectIndex(objectId);
}

export function listBucketTree(): BucketNode[] {
  const bucketRows = db.query(
    `
      SELECT id, parent_id, name, full_path
      FROM buckets
      ORDER BY full_path ASC
    `,
  ).all() as BucketRow[];

  if (!bucketRows.length) {
    return [];
  }

  const directObjectRows = db.query(
    `
      SELECT
        object_buckets.bucket_id,
        objects.id,
        objects.canonical_title,
        objects.canonical_url,
        objects.description
      FROM object_buckets
      JOIN objects ON objects.id = object_buckets.object_id
      ORDER BY objects.canonical_title ASC
    `,
  ).all() as Array<{
    bucket_id: number;
    id: number;
    canonical_title: string;
    canonical_url: string;
    description: string;
  }>;

  const directIdsByBucket = new Map<number, Set<number>>();
  const directObjectIds = new Set<number>();
  for (const row of directObjectRows) {
    const existing = directIdsByBucket.get(row.bucket_id) || new Set<number>();
    existing.add(row.id);
    directIdsByBucket.set(row.bucket_id, existing);
    directObjectIds.add(row.id);
  }

  const directObjectMaps = hydrateMaps([...directObjectIds]);
  const directObjectsByBucket = new Map<number, BucketNode["directObjects"]>();
  for (const row of directObjectRows) {
    const existing = directObjectsByBucket.get(row.bucket_id) || [];
    existing.push({
      id: row.id,
      title: row.canonical_title,
      url: row.canonical_url,
      description: row.description || "",
      bucketPaths: directObjectMaps.bucketsByObjectId.get(row.id) || [],
    });
    directObjectsByBucket.set(row.bucket_id, existing);
  }

  const nodes = new Map<number, BucketNode>();
  for (const row of bucketRows) {
    nodes.set(row.id, {
      id: row.id,
      name: row.name,
      fullPath: row.full_path,
      parentId: row.parent_id,
      directObjectCount: directIdsByBucket.get(row.id)?.size || 0,
      objectCount: 0,
      directObjects: directObjectsByBucket.get(row.id) || [],
      children: [],
    });
  }

  const roots: BucketNode[] = [];
  for (const node of nodes.values()) {
    if (node.parentId && nodes.has(node.parentId)) {
      nodes.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const sortNodes = (items: BucketNode[]) => {
    items.sort((left, right) => left.fullPath.localeCompare(right.fullPath));
    items.forEach((item) => sortNodes(item.children));
  };
  sortNodes(roots);

  const fillCounts = (node: BucketNode): Set<number> => {
    const objectIds = new Set<number>(directIdsByBucket.get(node.id) || []);
    for (const child of node.children) {
      for (const objectId of fillCounts(child)) {
        objectIds.add(objectId);
      }
    }
    node.objectCount = objectIds.size;
    return objectIds;
  };

  for (const root of roots) {
    fillCounts(root);
  }

  return roots;
}

function getBucketRowById(bucketId: number) {
  return db.query(
    `
      SELECT id, parent_id, name, full_path
      FROM buckets
      WHERE id = ?
    `,
  ).get(bucketId) as BucketRow | null;
}

function getBucketDescendantRows(bucketId: number) {
  const bucket = getBucketRowById(bucketId);
  if (!bucket) {
    return [];
  }

  return db.query(
    `
      SELECT id, parent_id, name, full_path
      FROM buckets
      WHERE full_path = ?
         OR full_path LIKE ?
      ORDER BY LENGTH(full_path) ASC, full_path ASC
    `,
  ).all(bucket.full_path, `${bucket.full_path}/%`) as BucketRow[];
}

export function renameBucket(bucketId: number, nextName: string) {
  const bucket = getBucketRowById(bucketId);
  if (!bucket) {
    throw new Error("Bucket not found");
  }

  const normalizedName = normalizeBucketSegment(nextName);
  if (!normalizedName) {
    throw new Error("Bucket name is required");
  }

  const parent = bucket.parent_id ? getBucketRowById(bucket.parent_id) : null;
  const nextFullPath = parent ? `${parent.full_path}/${normalizedName}` : normalizedName;
  if (normalizeBucketPath(nextFullPath) === bucket.full_path) {
    return bucket.id;
  }

  const descendants = getBucketDescendantRows(bucketId);
  const timestamp = nowIso();
  for (const row of descendants) {
    const updatedPath = row.full_path === bucket.full_path
      ? nextFullPath
      : row.full_path.replace(`${bucket.full_path}/`, `${nextFullPath}/`);
    const updatedName = row.id === bucket.id ? normalizedName : row.name;

    db.query(
      `
        UPDATE buckets
        SET name = ?,
            full_path = ?,
            updated_at = ?
        WHERE id = ?
      `,
    ).run(updatedName, updatedPath, timestamp, row.id);
  }

  return bucket.id;
}

export function moveBucket(bucketId: number, nextParentId: number | null) {
  const bucket = getBucketRowById(bucketId);
  if (!bucket) {
    throw new Error("Bucket not found");
  }

  if (nextParentId === bucket.id) {
    throw new Error("A bucket cannot be its own parent");
  }

  const descendants = getBucketDescendantRows(bucketId);
  if (nextParentId && descendants.some((row) => row.id === nextParentId)) {
    throw new Error("A bucket cannot be moved into one of its descendants");
  }

  const nextParent = nextParentId ? getBucketRowById(nextParentId) : null;
  if (nextParentId && !nextParent) {
    throw new Error("Target parent bucket not found");
  }

  const nextFullPath = nextParent ? `${nextParent.full_path}/${bucket.name}` : bucket.name;
  const timestamp = nowIso();
  for (const row of descendants) {
    const updatedPath = row.full_path === bucket.full_path
      ? nextFullPath
      : row.full_path.replace(`${bucket.full_path}/`, `${nextFullPath}/`);
    const updatedParentId = row.id === bucket.id ? nextParentId : row.parent_id;

    db.query(
      `
        UPDATE buckets
        SET parent_id = ?,
            full_path = ?,
            updated_at = ?
        WHERE id = ?
      `,
    ).run(updatedParentId, updatedPath, timestamp, row.id);
  }

  return bucket.id;
}

function sanitizeManualSortFilters(input: Partial<ManualSortFilters> = {}): ManualSortFilters {
  const defaults = defaultManualSortFilters();
  const timeframeDays = Math.max(1, Math.round(Number(input.timeframeDays || defaults.timeframeDays)));

  return {
    timeframeDays,
    bucketFilter: input.bucketFilter === "all" ? "all" : defaults.bucketFilter,
    tagFilters: [...new Set((input.tagFilters || []).map((tag) => tag.trim().toLowerCase()).filter(Boolean))],
    tagMatchMode: input.tagMatchMode === "any" ? "any" : defaults.tagMatchMode,
    searchTerms: [...new Set((input.searchTerms || []).map((term) => term.trim().toLowerCase()).filter(Boolean))],
    searchMatchMode: input.searchMatchMode === "any" ? "any" : defaults.searchMatchMode,
  };
}

function listObjectRows() {
  return db.query(
    `
      SELECT
        objects.id,
        sources.source_key,
        objects.object_type,
        objects.external_id,
        objects.canonical_title,
        objects.canonical_url,
        objects.description,
        objects.status,
        objects.is_favorite,
        objects.is_leading,
        objects.raw_metadata,
        objects.created_at,
        objects.updated_at
      FROM objects
      JOIN sources ON sources.id = objects.source_id
    `,
  ).all() as ObjectRow[];
}

function matchesManualSortTerms(text: string, terms: string[], mode: "all" | "any") {
  if (!terms.length) {
    return true;
  }

  return mode === "all"
    ? terms.every((term) => text.includes(term))
    : terms.some((term) => text.includes(term));
}

function getObjectsForManualSort(filters: ManualSortFilters) {
  const rows = listObjectRows();
  const maps = hydrateMaps(rows.map((row) => row.id));
  const threshold = Date.now() - filters.timeframeDays * 24 * 60 * 60 * 1000;

  return rows
    .map((row) => rowToObjectSummary(row, maps, null))
    .filter((object) => {
      const starredTimestamp = Date.parse(object.starredAt || object.createdAt);
      if (!Number.isFinite(starredTimestamp) || starredTimestamp < threshold) {
        return false;
      }

      if (filters.bucketFilter === "none" && object.bucketPaths.length > 0) {
        return false;
      }

      if (filters.tagFilters.length) {
        const objectTags = object.tags.map((tag) => tag.toLowerCase());
        const tagMatch = filters.tagMatchMode === "all"
          ? filters.tagFilters.every((tag) => objectTags.includes(tag))
          : filters.tagFilters.some((tag) => objectTags.includes(tag));

        if (!tagMatch) {
          return false;
        }
      }

      const readme = maps.readmeByObjectId.get(object.id) || "";
      const searchHaystack = [
        object.title,
        object.description,
        object.tags.join(" "),
        object.bucketPaths.join(" "),
        readme,
      ].join("\n").toLowerCase();

      return matchesManualSortTerms(searchHaystack, filters.searchTerms, filters.searchMatchMode);
    })
    .sort((left, right) => compareObjects(left, right, "recently_starred"));
}

function buildManualSortName(filters: ManualSortFilters) {
  const parts = [`Last ${filters.timeframeDays}d`];
  if (filters.bucketFilter === "none") {
    parts.push("Unbucketed");
  }
  if (filters.tagFilters.length) {
    parts.push(`Tags ${filters.tagMatchMode}: ${filters.tagFilters.join(", ")}`);
  }
  if (filters.searchTerms.length) {
    parts.push(`Search ${filters.searchMatchMode}: ${filters.searchTerms.join(", ")}`);
  }
  return parts.join(" · ");
}

function getObjectsForManualSortIds(objectIds: number[]) {
  if (!objectIds.length) {
    return [];
  }

  const uniqueIds = [...new Set(objectIds.map(Number).filter(Number.isFinite))];
  const placeholders = uniqueIds.map(() => "?").join(", ");
  const rows = db.query(
    `
      SELECT
        objects.id,
        sources.source_key,
        objects.object_type,
        objects.external_id,
        objects.canonical_title,
        objects.canonical_url,
        objects.description,
        objects.status,
        objects.is_favorite,
        objects.is_leading,
        objects.raw_metadata,
        objects.created_at,
        objects.updated_at
      FROM objects
      JOIN sources ON sources.id = objects.source_id
      WHERE objects.id IN (${placeholders})
    `,
  ).all(...uniqueIds) as ObjectRow[];

  const maps = hydrateMaps(rows.map((row) => row.id));
  const byId = new Map(rows.map((row) => [row.id, rowToObjectSummary(row, maps, null)]));
  return uniqueIds
    .map((id) => byId.get(id))
    .filter((object): object is ObjectSummary => Boolean(object));
}

function getCurrentManualSortObjectId(sortId: number, currentIndex: number) {
  const row = db.query(
    `
      SELECT object_id
      FROM manual_sort_items
      WHERE manual_sort_id = ?
      ORDER BY sort_order ASC
      LIMIT 1 OFFSET ?
    `,
  ).get(sortId, Math.max(0, currentIndex)) as { object_id: number } | null;

  return row?.object_id ?? null;
}

function getManualSortRow(sortId: number) {
  const row = db.query(
    `
      SELECT
        manual_sorts.id,
        manual_sorts.name,
        manual_sorts.status,
        manual_sorts.filters_json,
        manual_sorts.current_index,
        manual_sorts.created_at,
        manual_sorts.updated_at,
        manual_sorts.completed_at,
        COUNT(manual_sort_items.object_id) AS total_count,
        SUM(CASE WHEN manual_sort_items.completed_at IS NOT NULL THEN 1 ELSE 0 END) AS completed_count
      FROM manual_sorts
      LEFT JOIN manual_sort_items
        ON manual_sort_items.manual_sort_id = manual_sorts.id
      WHERE manual_sorts.id = ?
      GROUP BY manual_sorts.id
    `,
  ).get(sortId) as Omit<ManualSortRow, "current_object_id"> | null;

  if (!row) {
    return null;
  }

  return {
    ...row,
    current_object_id: getCurrentManualSortObjectId(row.id, Number(row.current_index || 0)),
  };
}

function mapManualSortRow(row: ManualSortRow): ManualSortSummary {
  const filters = sanitizeManualSortFilters(safeJsonParse<Partial<ManualSortFilters>>(row.filters_json, {}));
  const totalCount = Number(row.total_count || 0);
  const completedCount = Number(row.completed_count || 0);

  return {
    id: row.id,
    name: row.name,
    status: row.status,
    filters,
    totalCount,
    completedCount,
    remainingCount: Math.max(0, totalCount - completedCount),
    currentIndex: Math.max(0, Number(row.current_index || 0)),
    currentObjectId: row.current_object_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

export function listManualSorts(): ManualSortSummary[] {
  const rows = db.query(
    `
      SELECT
        manual_sorts.id,
        manual_sorts.name,
        manual_sorts.status,
        manual_sorts.filters_json,
        manual_sorts.current_index,
        manual_sorts.created_at,
        manual_sorts.updated_at,
        manual_sorts.completed_at,
        COUNT(manual_sort_items.object_id) AS total_count,
        SUM(CASE WHEN manual_sort_items.completed_at IS NOT NULL THEN 1 ELSE 0 END) AS completed_count
      FROM manual_sorts
      LEFT JOIN manual_sort_items
        ON manual_sort_items.manual_sort_id = manual_sorts.id
      GROUP BY manual_sorts.id
      ORDER BY manual_sorts.updated_at DESC, manual_sorts.id DESC
    `,
  ).all() as Array<Omit<ManualSortRow, "current_object_id">>;

  return rows.map((row) => mapManualSortRow({
    ...row,
    current_object_id: getCurrentManualSortObjectId(row.id, Number(row.current_index || 0)),
  }));
}

export function createManualSort(input: {
  name?: string;
  filters?: Partial<ManualSortFilters>;
  objectIds?: number[];
  sourceLabel?: string;
}) {
  const filters = sanitizeManualSortFilters(input.filters);
  const objects = input.objectIds?.length
    ? getObjectsForManualSortIds(input.objectIds)
    : getObjectsForManualSort(filters);
  const timestamp = nowIso();
  const status = objects.length ? "active" : "completed";
  const row = db.query(
    `
      INSERT INTO manual_sorts (name, status, filters_json, current_index, created_at, updated_at, completed_at)
      VALUES (?, ?, ?, 0, ?, ?, ?)
      RETURNING id
    `,
  ).get(
    input.name?.trim() || input.sourceLabel?.trim() || buildManualSortName(filters),
    status,
    JSON.stringify(filters),
    timestamp,
    timestamp,
    status === "completed" ? timestamp : null,
  ) as { id: number } | null;

  if (!row) {
    throw new Error("Failed to create manual sort");
  }

  if (objects.length) {
    const statement = db.query(
      `
        INSERT INTO manual_sort_items (manual_sort_id, object_id, sort_order, completed_at, created_at)
        VALUES (?, ?, ?, NULL, ?)
      `,
    );

    objects.forEach((object, index) => {
      statement.run(row.id, object.id, index, timestamp);
    });
  }

  return row.id;
}

export function pauseManualSort(sortId: number) {
  db.query(
    `
      UPDATE manual_sorts
      SET status = CASE WHEN status = 'completed' THEN status ELSE 'paused' END,
          updated_at = ?
      WHERE id = ?
    `,
  ).run(nowIso(), sortId);
}

export function resumeManualSort(sortId: number) {
  db.query(
    `
      UPDATE manual_sorts
      SET status = CASE WHEN status = 'completed' THEN status ELSE 'active' END,
          updated_at = ?
      WHERE id = ?
    `,
  ).run(nowIso(), sortId);
}

function markManualSortItemCompleted(sortId: number, objectId: number) {
  db.query(
    `
      UPDATE manual_sort_items
      SET completed_at = COALESCE(completed_at, ?)
      WHERE manual_sort_id = ?
        AND object_id = ?
    `,
  ).run(nowIso(), sortId, objectId);
}

function updateManualSortCompletion(sortId: number, nextIndex?: number) {
  const row = db.query(
    `
      SELECT
        COUNT(*) AS total_count,
        SUM(CASE WHEN completed_at IS NOT NULL THEN 1 ELSE 0 END) AS completed_count
      FROM manual_sort_items
      WHERE manual_sort_id = ?
    `,
  ).get(sortId) as { total_count: number; completed_count: number | null };

  const totalCount = Number(row.total_count || 0);
  const completedCount = Number(row.completed_count || 0);
  const timestamp = nowIso();
  const currentIndex = Math.min(Math.max(0, nextIndex ?? 0), Math.max(0, totalCount - 1));
  const status = totalCount > 0 && completedCount >= totalCount ? "completed" : "active";

  db.query(
    `
      UPDATE manual_sorts
      SET status = CASE WHEN status = 'paused' AND ? != 'completed' THEN 'paused' ELSE ? END,
          current_index = ?,
          updated_at = ?,
          completed_at = ?
      WHERE id = ?
    `,
  ).run(status, status, totalCount ? currentIndex : 0, timestamp, status === "completed" ? timestamp : null, sortId);
}

export function advanceManualSort(sortId: number, objectId: number, direction: "next" | "previous" = "next") {
  const sort = getManualSortRow(sortId);
  if (!sort) {
    throw new Error("Manual sort not found");
  }

  const currentObjectId = getCurrentManualSortObjectId(sortId, Number(sort.current_index || 0));
  if (!currentObjectId || currentObjectId !== objectId) {
    throw new Error("That repo is not the current repo in this manual sort");
  }

  const totalCount = Number(sort.total_count || 0);
  if (direction === "previous") {
    updateManualSortCompletion(sortId, Math.max(0, Number(sort.current_index || 0) - 1));
    return;
  }

  markManualSortItemCompleted(sortId, objectId);
  const nextIndex = Math.min(Number(sort.current_index || 0) + 1, Math.max(0, totalCount - 1));
  updateManualSortCompletion(sortId, nextIndex);
}

export function jumpManualSortToIndex(sortId: number, nextIndex: number) {
  const sort = getManualSortRow(sortId);
  if (!sort) {
    throw new Error("Manual sort not found");
  }

  updateManualSortCompletion(sortId, nextIndex);
}

export function getManualSort(sortId: number): ManualSortDetail | null {
  const row = getManualSortRow(sortId);
  if (!row) {
    return null;
  }

  const summary = mapManualSortRow(row);
  return {
    ...summary,
    currentObject: summary.currentObjectId ? getObjectById(summary.currentObjectId) : null,
  };
}

export function listCollections() {
  const rows = db.query(
    `
      SELECT
        collections.id,
        collections.name,
        collections.collection_type,
        collections.description,
        collections.updated_at,
        COUNT(collection_items.object_id) AS item_count
      FROM collections
      LEFT JOIN collection_items ON collection_items.collection_id = collections.id
      GROUP BY collections.id
      ORDER BY collections.updated_at DESC, collections.name ASC
    `,
  ).all() as Array<{
    id: number;
    name: string;
    collection_type: CollectionType;
    description: string;
    updated_at: string;
    item_count: number;
  }>;

  return rows.map<CollectionSummary>((row) => ({
    id: row.id,
    name: row.name,
    collectionType: row.collection_type,
    description: row.description,
    itemCount: row.item_count,
    updatedAt: row.updated_at,
  }));
}

export function listCollectionDetails() {
  const collections = listCollections();
  const items = db.query(
    `
      SELECT
        collection_items.collection_id,
        objects.id,
        objects.canonical_title,
        objects.description,
        objects.canonical_url,
        objects.is_favorite,
        objects.is_leading
      FROM collection_items
      JOIN objects ON objects.id = collection_items.object_id
      ORDER BY objects.canonical_title ASC
    `,
  ).all() as Array<{
    collection_id: number;
    id: number;
    canonical_title: string;
    description: string;
    canonical_url: string;
    is_favorite: number;
    is_leading: number;
  }>;

  return collections.map((collection) => ({
    ...collection,
    items: items
      .filter((item) => item.collection_id === collection.id)
      .map((item) => ({
        id: item.id,
        title: item.canonical_title,
        description: item.description,
        url: item.canonical_url,
        isFavorite: Boolean(item.is_favorite),
        isLeading: Boolean(item.is_leading),
      })),
  }));
}

function hydrateMaps(objectIds: number[]): HydratedMaps {
  if (objectIds.length === 0) {
    return {
      tagsByObjectId: new Map(),
      bucketsByObjectId: new Map(),
      processByObjectId: new Map(),
      readmeByObjectId: new Map(),
    };
  }

  const placeholders = objectIds.map(() => "?").join(", ");

  const tagsByObjectId = new Map<number, string[]>();
  const tagRows = db.query(
    `
      SELECT object_tags.object_id, tags.label
      FROM object_tags
      JOIN tags ON tags.id = object_tags.tag_id
      WHERE object_tags.object_id IN (${placeholders})
      ORDER BY tags.label ASC
    `,
  ).all(...objectIds) as Array<{ object_id: number; label: string }>;

  for (const row of tagRows) {
    const existing = tagsByObjectId.get(row.object_id) || [];
    existing.push(row.label);
    tagsByObjectId.set(row.object_id, existing);
  }

  const bucketsByObjectId = new Map<number, string[]>();
  const bucketRows = db.query(
    `
      SELECT object_buckets.object_id, buckets.full_path
      FROM object_buckets
      JOIN buckets ON buckets.id = object_buckets.bucket_id
      WHERE object_buckets.object_id IN (${placeholders})
      ORDER BY buckets.full_path ASC
    `,
  ).all(...objectIds) as Array<{ object_id: number; full_path: string }>;

  for (const row of bucketRows) {
    const existing = bucketsByObjectId.get(row.object_id) || [];
    existing.push(row.full_path);
    bucketsByObjectId.set(row.object_id, existing);
  }

  const processByObjectId = new Map<number, ProcessMap>();
  const processRows = db.query(
    `
      SELECT object_id, process_key, status
      FROM process_runs
      WHERE object_id IN (${placeholders})
    `,
  ).all(...objectIds) as Array<{ object_id: number; process_key: string; status: string }>;

  for (const row of processRows) {
    const existing = processByObjectId.get(row.object_id) || {};
    existing[row.process_key] = row.status as ProcessMap[string];
    processByObjectId.set(row.object_id, existing);
  }

  const readmeByObjectId = new Map<number, string>();
  const readmeRows = db.query(
    `
      SELECT object_id, content
      FROM artifacts
      WHERE artifact_type = 'readme'
        AND object_id IN (${placeholders})
    `,
  ).all(...objectIds) as Array<{ object_id: number; content: string }>;

  for (const row of readmeRows) {
    readmeByObjectId.set(row.object_id, row.content || "");
  }

  return { tagsByObjectId, bucketsByObjectId, processByObjectId, readmeByObjectId };
}

function getKeywordRanks(query: string) {
  const expression = ftsQuery(query);
  if (!expression) {
    return new Map<number, number>();
  }

  const rows = db.query(
    `
      SELECT object_id
      FROM fts_objects
      WHERE fts_objects MATCH ?
      ORDER BY bm25(fts_objects)
      LIMIT 250
    `,
  ).all(expression) as Array<{ object_id: number }>;

  const scores = new Map<number, number>();
  rows.forEach((row, index) => {
    scores.set(row.object_id, 1 / (index + 1));
  });

  return scores;
}

async function getSemanticRanks(query: string) {
  if (!query || !hasEmbeddings) {
    return new Map<number, number>();
  }

  const embedding = await embedText(query);
  if (!embedding?.vector.length) {
    return new Map<number, number>();
  }

  const rows = db.query(
    `
      SELECT objects.id AS object_id, embeddings.vector_json
      FROM embeddings
      JOIN artifacts ON artifacts.id = embeddings.artifact_id
      JOIN objects ON objects.id = artifacts.object_id
      WHERE artifacts.artifact_type = 'readme'
    `,
  ).all() as Array<{ object_id: number; vector_json: string }>;

  const scored = rows
    .map((row) => ({
      objectId: row.object_id,
      score: cosineSimilarity(embedding.vector, safeJsonParse<number[]>(row.vector_json, [])),
    }))
    .filter((item) => item.score > 0.15)
    .sort((left, right) => right.score - left.score)
    .slice(0, 250);

  const ranks = new Map<number, number>();
  scored.forEach((item, index) => {
    ranks.set(item.objectId, 1 / (index + 1));
  });

  return ranks;
}

function rowToObjectSummary(row: ObjectRow, maps: HydratedMaps, score: number | null): ObjectSummary {
  const metadata = safeJsonParse<Record<string, unknown>>(row.raw_metadata, {});

  return {
    id: row.id,
    sourceKey: row.source_key,
    objectType: row.object_type,
    externalId: row.external_id,
    title: row.canonical_title,
    url: row.canonical_url,
    description: row.description || "",
    status: row.status,
    isFavorite: Boolean(row.is_favorite),
    isLeading: Boolean(row.is_leading),
    tags: maps.tagsByObjectId.get(row.id) || [],
    bucketPaths: maps.bucketsByObjectId.get(row.id) || [],
    metadata,
    process: maps.processByObjectId.get(row.id) || {},
    readmeExcerpt: excerpt(maps.readmeByObjectId.get(row.id) || ""),
    starredAt: typeof metadata.starredAt === "string" ? metadata.starredAt : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    score,
  };
}

function relationRowToSummary(row: RelationRow, maps: HydratedMaps): RelatedObjectSummary {
  const metadata = safeJsonParse<Record<string, unknown>>(row.raw_metadata, {});

  return {
    id: row.id,
    relationType: row.relation_type,
    title: row.canonical_title,
    url: row.canonical_url,
    description: row.description || "",
    isFavorite: Boolean(row.is_favorite),
    isLeading: Boolean(row.is_leading),
    tags: maps.tagsByObjectId.get(row.id) || [],
    metadata,
    starredAt: typeof metadata.starredAt === "string" ? metadata.starredAt : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function setRelation(fromObjectId: number, toObjectId: number, relationType: RelationType | string, value: boolean) {
  if (!Number.isFinite(fromObjectId) || !Number.isFinite(toObjectId)) {
    throw new Error("Both relation objects are required");
  }

  if (fromObjectId === toObjectId) {
    throw new Error("A relation needs two different objects");
  }

  let leftId = fromObjectId;
  let rightId = toObjectId;

  if (relationType === "ALT_OF" && leftId > rightId) {
    leftId = toObjectId;
    rightId = fromObjectId;
  }

  if (value) {
    db.query(
      `
        INSERT INTO relations (from_object_id, to_object_id, relation_type, note, created_at)
        VALUES (?, ?, ?, '', ?)
        ON CONFLICT(from_object_id, to_object_id, relation_type) DO NOTHING
      `,
    ).run(leftId, rightId, relationType, nowIso());
    return;
  }

  db.query(
    `
      DELETE FROM relations
      WHERE from_object_id = ? AND to_object_id = ? AND relation_type = ?
    `,
  ).run(leftId, rightId, relationType);
}

export function listObjectRelations(objectId: number, relationType?: RelationType | string) {
  const rows = db.query(
    `
      SELECT
        relations.id AS relation_id,
        relations.relation_type,
        objects.id,
        sources.source_key,
        objects.object_type,
        objects.external_id,
        objects.canonical_title,
        objects.canonical_url,
        objects.description,
        objects.status,
        objects.is_favorite,
        objects.is_leading,
        objects.raw_metadata,
        objects.created_at,
        objects.updated_at
      FROM relations
      JOIN objects
        ON objects.id = CASE
          WHEN relations.from_object_id = ? THEN relations.to_object_id
          ELSE relations.from_object_id
        END
      JOIN sources ON sources.id = objects.source_id
      WHERE (relations.from_object_id = ? OR relations.to_object_id = ?)
        AND (? IS NULL OR relations.relation_type = ?)
      ORDER BY relations.created_at DESC, objects.canonical_title ASC
    `,
  ).all(objectId, objectId, objectId, relationType || null, relationType || null) as RelationRow[];

  return rows.map((row) => relationRowToSummary(row, hydrateMaps([row.id])));
}

export async function getDashboard(input: {
  query?: string;
  tags?: string[];
  mode?: SearchMode;
  sort?: ObjectSort;
}): Promise<DashboardResponse> {
  const query = (input.query || "").trim();
  const activeTags = (input.tags || []).filter(Boolean);
  const requestedMode = input.mode || "hybrid";
  const mode = requestedMode === "semantic" && !hasEmbeddings ? "keyword" : requestedMode;
  const requestedSort = input.sort || (query ? "best_match" : "recently_starred");
  const sort = query && requestedSort === "best_match" ? "best_match" : requestedSort;

  const keywordRanks = query && mode !== "semantic" ? getKeywordRanks(query) : new Map<number, number>();
  const semanticRanks = query && mode !== "keyword" ? await getSemanticRanks(query) : new Map<number, number>();
  const candidateIds = new Set<number>();

  for (const id of keywordRanks.keys()) {
    candidateIds.add(id);
  }
  for (const id of semanticRanks.keys()) {
    candidateIds.add(id);
  }

  let objectRows: ObjectRow[];

  if (query && candidateIds.size > 0) {
    const ids = [...candidateIds];
    const placeholders = ids.map(() => "?").join(", ");
    objectRows = db.query(
      `
        SELECT
          objects.id,
          sources.source_key,
          objects.object_type,
          objects.external_id,
          objects.canonical_title,
          objects.canonical_url,
          objects.description,
          objects.status,
          objects.is_favorite,
          objects.is_leading,
          objects.raw_metadata,
          objects.created_at,
          objects.updated_at
        FROM objects
        JOIN sources ON sources.id = objects.source_id
        WHERE objects.id IN (${placeholders})
      `,
    ).all(...ids) as ObjectRow[];
  } else if (!query) {
    objectRows = db.query(
      `
        SELECT
          objects.id,
          sources.source_key,
          objects.object_type,
          objects.external_id,
          objects.canonical_title,
          objects.canonical_url,
          objects.description,
          objects.status,
          objects.is_favorite,
          objects.is_leading,
          objects.raw_metadata,
          objects.created_at,
          objects.updated_at
        FROM objects
        JOIN sources ON sources.id = objects.source_id
      `,
    ).all() as ObjectRow[];
  } else {
    objectRows = [];
  }

  const maps = hydrateMaps(objectRows.map((row) => row.id));
  const objects = objectRows
    .map((row) => {
      const score = query
        ? 0.65 * (keywordRanks.get(row.id) || 0) + 0.35 * (semanticRanks.get(row.id) || 0)
        : null;

      return rowToObjectSummary(row, maps, score);
    })
    .filter((object) => activeTags.every((tag) => object.tags.includes(tag)))
    .sort((left, right) => {
      if (sort === "best_match") {
        return compareObjects(left, right, "best_match");
      }

      const markDelta = Number(right.isLeading) - Number(left.isLeading) || Number(right.isFavorite) - Number(left.isFavorite);
      if (markDelta !== 0 && !query) {
        return markDelta;
      }

      const comparator = compareObjects(left, right, sort);
      if (comparator !== 0) {
        return comparator;
      }

      return right.updatedAt.localeCompare(left.updatedAt);
    });

  const tagRows = db.query(
    `
      SELECT
        tags.label,
        COUNT(object_tags.object_id) AS count,
        SUM(CASE WHEN tags.kind = 'system' THEN 1 ELSE 0 END) AS system_count
      FROM tags
      JOIN object_tags ON object_tags.tag_id = tags.id
      GROUP BY tags.id
      ORDER BY count DESC, tags.label ASC
      LIMIT 120
    `,
  ).all() as Array<{ label: string; count: number; system_count: number }>;

  const tags = tagRows.map<TagSummary>((row) => ({
    label: row.label,
    count: row.count,
    systemCount: row.system_count,
  }));

  const countRow = db.query(
    `
      SELECT
        COUNT(*) AS object_count,
        SUM(CASE WHEN is_favorite = 1 THEN 1 ELSE 0 END) AS favorite_count,
        SUM(CASE WHEN is_leading = 1 THEN 1 ELSE 0 END) AS leading_count
      FROM objects
    `,
  ).get() as {
    object_count: number;
    favorite_count: number | null;
    leading_count: number | null;
  };

  const tagCountRow = db.query("SELECT COUNT(*) AS tag_count FROM tags").get() as { tag_count: number };
  const bucketCountRow = db.query("SELECT COUNT(*) AS bucket_count FROM buckets").get() as { bucket_count: number };
  const manualSortCountRow = db.query(
    "SELECT COUNT(*) AS manual_sort_count FROM manual_sorts",
  ).get() as { manual_sort_count: number };
  const indexedRow = db.query(
    `
      SELECT COUNT(DISTINCT object_id) AS indexed_count
      FROM process_runs
      WHERE process_key = 'fts_indexed' AND status = 'completed'
    `,
  ).get() as { indexed_count: number };

  const collections = listCollections();

  return {
    stats: {
      objectCount: countRow.object_count,
      tagCount: tagCountRow.tag_count,
      favoriteCount: countRow.favorite_count || 0,
      leadingCount: countRow.leading_count || 0,
      stackCount: collections.filter((item) => item.collectionType === "stack").length,
      projectCount: collections.filter((item) => item.collectionType === "project").length,
      indexedCount: indexedRow.indexed_count,
      bucketCount: bucketCountRow.bucket_count,
      manualSortCount: manualSortCountRow.manual_sort_count,
    },
    objects,
    tags,
    collections,
    activeSync: getActiveSyncRun(),
    capabilities: {
      embeddingsEnabled: hasEmbeddings,
    },
  };
}

export function getCollectionDetails() {
  return listCollectionDetails();
}

export function getObjectById(objectId: number): ObjectDetail | null {
  const row = db.query(
    `
      SELECT
        objects.id,
        sources.source_key,
        objects.object_type,
        objects.external_id,
        objects.canonical_title,
        objects.canonical_url,
        objects.description,
        objects.status,
        objects.is_favorite,
        objects.is_leading,
        objects.raw_metadata,
        objects.created_at,
        objects.updated_at
      FROM objects
      JOIN sources ON sources.id = objects.source_id
      WHERE objects.id = ?
    `,
  ).get(objectId) as ObjectRow | null;

  if (!row) {
    return null;
  }

  return {
    ...rowToObjectSummary(row, hydrateMaps([objectId]), null),
    relations: listObjectRelations(objectId),
  };
}
