import { Database } from "bun:sqlite";
import fs from "node:fs";
import { config } from "./config";

fs.mkdirSync(config.dataDir, { recursive: true });

export const db = new Database(config.dbPath, { create: true });

db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

db.exec(`
  CREATE TABLE IF NOT EXISTS sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS objects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_key TEXT NOT NULL DEFAULT 'default',
    source_id INTEGER NOT NULL,
    object_type TEXT NOT NULL,
    external_id TEXT NOT NULL,
    canonical_title TEXT NOT NULL,
    canonical_url TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    raw_metadata TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'active',
    is_favorite INTEGER NOT NULL DEFAULT 0,
    is_leading INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    UNIQUE(source_id, external_id),
    FOREIGN KEY (source_id) REFERENCES sources(id)
  );

  CREATE TABLE IF NOT EXISTS artifacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    object_id INTEGER NOT NULL,
    artifact_type TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    raw_content TEXT NOT NULL DEFAULT '',
    content_hash TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(object_id, artifact_type),
    FOREIGN KEY (object_id) REFERENCES objects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL DEFAULT 'system',
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS object_tags (
    object_id INTEGER NOT NULL,
    tag_id INTEGER NOT NULL,
    confidence REAL NOT NULL DEFAULT 1,
    provenance TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    PRIMARY KEY (object_id, tag_id),
    FOREIGN KEY (object_id) REFERENCES objects(id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_object_id INTEGER NOT NULL,
    to_object_id INTEGER NOT NULL,
    relation_type TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE(from_object_id, to_object_id, relation_type),
    FOREIGN KEY (from_object_id) REFERENCES objects(id) ON DELETE CASCADE,
    FOREIGN KEY (to_object_id) REFERENCES objects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    collection_type TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS collection_items (
    collection_id INTEGER NOT NULL,
    object_id INTEGER NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (collection_id, object_id),
    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
    FOREIGN KEY (object_id) REFERENCES objects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS buckets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    parent_id INTEGER,
    name TEXT NOT NULL,
    full_path TEXT NOT NULL COLLATE NOCASE UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (parent_id) REFERENCES buckets(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS object_buckets (
    object_id INTEGER NOT NULL,
    bucket_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (object_id, bucket_id),
    FOREIGN KEY (object_id) REFERENCES objects(id) ON DELETE CASCADE,
    FOREIGN KEY (bucket_id) REFERENCES buckets(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS manual_sorts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    filters_json TEXT NOT NULL DEFAULT '{}',
    current_index INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS manual_sort_items (
    manual_sort_id INTEGER NOT NULL,
    object_id INTEGER NOT NULL,
    sort_order INTEGER NOT NULL,
    completed_at TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (manual_sort_id, object_id),
    FOREIGN KEY (manual_sort_id) REFERENCES manual_sorts(id) ON DELETE CASCADE,
    FOREIGN KEY (object_id) REFERENCES objects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS process_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    object_id INTEGER NOT NULL,
    process_key TEXT NOT NULL,
    status TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT 'v1',
    updated_at TEXT NOT NULL,
    UNIQUE(object_id, process_key),
    FOREIGN KEY (object_id) REFERENCES objects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sync_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_key TEXT NOT NULL,
    target TEXT NOT NULL,
    status TEXT NOT NULL,
    stats_json TEXT NOT NULL DEFAULT '{}',
    error TEXT,
    started_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finished_at TEXT
  );

  CREATE TABLE IF NOT EXISTS sync_run_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sync_run_id INTEGER NOT NULL,
    phase TEXT NOT NULL,
    status TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY (sync_run_id) REFERENCES sync_runs(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS embeddings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    artifact_id INTEGER NOT NULL UNIQUE,
    model TEXT NOT NULL,
    vector_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (artifact_id) REFERENCES artifacts(id) ON DELETE CASCADE
  );

  CREATE VIRTUAL TABLE IF NOT EXISTS fts_objects USING fts5(
    object_id UNINDEXED,
    title,
    description,
    topics,
    readme,
    tags
  );

  CREATE INDEX IF NOT EXISTS idx_objects_source_external ON objects(source_id, external_id);
  CREATE INDEX IF NOT EXISTS idx_process_runs_object ON process_runs(object_id);
  CREATE INDEX IF NOT EXISTS idx_collection_items_object ON collection_items(object_id);
  CREATE INDEX IF NOT EXISTS idx_object_buckets_bucket ON object_buckets(bucket_id, object_id);
  CREATE INDEX IF NOT EXISTS idx_manual_sort_items_sort ON manual_sort_items(manual_sort_id, sort_order);
  CREATE INDEX IF NOT EXISTS idx_sync_run_events_run ON sync_run_events(sync_run_id, created_at);
`);

function tableHasColumn(tableName: string, columnName: string) {
  const rows = db.query(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === columnName);
}

if (!tableHasColumn("manual_sorts", "current_index")) {
  db.exec("ALTER TABLE manual_sorts ADD COLUMN current_index INTEGER NOT NULL DEFAULT 0;");
}
