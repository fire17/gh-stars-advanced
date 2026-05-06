import fs from "node:fs";
import path from "node:path";
import { config } from "./config";
import { db } from "./db";
import { rebuildObjectIndex } from "./repository";

const backupDir = path.join(config.dataDir, "backups");

fs.mkdirSync(backupDir, { recursive: true });

const tableOrder = [
  "sources",
  "objects",
  "artifacts",
  "tags",
  "object_tags",
  "relations",
  "collections",
  "collection_items",
  "buckets",
  "object_buckets",
  "manual_sorts",
  "manual_sort_items",
  "process_runs",
  "sync_runs",
  "sync_run_events",
  "embeddings",
] as const;

type BackupTableName = (typeof tableOrder)[number];

interface BackupSnapshot {
  version: "v1";
  createdAt: string;
  tables: Record<BackupTableName, Record<string, unknown>[]>;
}

function nowStamp() {
  return new Date().toISOString().replaceAll(":", "-");
}

function quoteIdentifier(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

function listTableRows(table: BackupTableName) {
  return db.query(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];
}

function insertRows(table: BackupTableName, rows: Record<string, unknown>[]) {
  if (!rows.length) {
    return;
  }

  const columns = Object.keys(rows[0]);
  const quotedColumns = columns.map(quoteIdentifier).join(", ");
  const placeholders = columns.map(() => "?").join(", ");
  const statement = db.query(
    `INSERT INTO ${table} (${quotedColumns}) VALUES (${placeholders})`,
  );

  for (const row of rows) {
    statement.run(...(columns.map((column) => row[column] ?? null) as Array<string | number | bigint | Uint8Array | boolean | null>));
  }
}

function clearAllTables() {
  db.exec("PRAGMA foreign_keys = OFF;");
  db.exec("DELETE FROM fts_objects;");
  db.exec("DELETE FROM sync_run_events;");
  db.exec("DELETE FROM sync_runs;");
  db.exec("DELETE FROM embeddings;");
  db.exec("DELETE FROM process_runs;");
  db.exec("DELETE FROM collection_items;");
  db.exec("DELETE FROM collections;");
  db.exec("DELETE FROM manual_sort_items;");
  db.exec("DELETE FROM manual_sorts;");
  db.exec("DELETE FROM object_buckets;");
  db.exec("DELETE FROM buckets;");
  db.exec("DELETE FROM relations;");
  db.exec("DELETE FROM object_tags;");
  db.exec("DELETE FROM tags;");
  db.exec("DELETE FROM artifacts;");
  db.exec("DELETE FROM objects;");
  db.exec("DELETE FROM sources;");
  db.exec("DELETE FROM sqlite_sequence;");
  db.exec("PRAGMA foreign_keys = ON;");
}

function rebuildSearchIndex() {
  const objectRows = db.query("SELECT id FROM objects ORDER BY id ASC").all() as Array<{ id: number }>;
  db.exec("DELETE FROM fts_objects;");
  for (const row of objectRows) {
    rebuildObjectIndex(row.id);
  }
}

export function listBackups() {
  return fs
    .readdirSync(backupDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => {
      const fullPath = path.join(backupDir, entry.name);
      const stats = fs.statSync(fullPath);
      return {
        fileName: entry.name,
        path: fullPath,
        size: stats.size,
        updatedAt: stats.mtime.toISOString(),
      };
    })
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function createBackup() {
  const snapshot: BackupSnapshot = {
    version: "v1",
    createdAt: new Date().toISOString(),
    tables: tableOrder.reduce(
      (accumulator, table) => {
        accumulator[table] = listTableRows(table);
        return accumulator;
      },
      {} as Record<BackupTableName, Record<string, unknown>[]>,
    ),
  };

  const fileName = `gh-stars-backup-${nowStamp()}.json`;
  const fullPath = path.join(backupDir, fileName);
  fs.writeFileSync(fullPath, JSON.stringify(snapshot, null, 2));

  return {
    fileName,
    path: fullPath,
  };
}

export function restoreBackup(fileName: string) {
  const normalizedName = path.basename(fileName);
  const fullPath = path.join(backupDir, normalizedName);

  if (!fs.existsSync(fullPath)) {
    throw new Error("Backup file not found");
  }

  const snapshot = JSON.parse(fs.readFileSync(fullPath, "utf8")) as BackupSnapshot;
  if (snapshot.version !== "v1" || !snapshot.tables) {
    throw new Error("Unsupported backup format");
  }

  db.transaction(() => {
    clearAllTables();
    for (const table of tableOrder) {
      insertRows(table, snapshot.tables[table] || []);
    }
    rebuildSearchIndex();
  })();

  return {
    fileName: normalizedName,
    restoredAt: new Date().toISOString(),
  };
}

export function clearSystem() {
  db.transaction(() => {
    clearAllTables();
  })();

  return {
    clearedAt: new Date().toISOString(),
  };
}
