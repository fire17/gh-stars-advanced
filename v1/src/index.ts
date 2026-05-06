import path from "node:path";
import { config } from "./core/config";
import { startGithubImport } from "./core/importer";
import {
  addObjectToBuckets,
  addObjectToCollection,
  addObjectsToCollection,
  addUserTagToObjects,
  advanceManualSort,
  bulkToggleObjectMark,
  createBucket,
  createCollection,
  createManualSort,
  getCollectionDetails,
  getDashboard,
  getActiveSyncRun,
  getManualSort,
  jumpManualSortToIndex,
  getObjectById,
  listBucketTree,
  listManualSorts,
  listObjectRelations,
  listSyncRuns,
  moveBucket,
  pauseManualSort,
  renameBucket,
  removeObjectFromBucket,
  resumeManualSort,
  setRelation,
  getSyncRun,
  toggleObjectMark,
} from "./core/repository";
import { clearSystem, createBackup, listBackups, restoreBackup } from "./core/system-admin";

function json(data: unknown, init: ResponseInit = {}) {
  return Response.json(data, {
    ...init,
    headers: {
      "Cache-Control": "no-store",
      ...(init.headers || {}),
    },
  });
}

async function serveStatic(filePath: string) {
  const file = Bun.file(filePath);
  if (!(await file.exists())) {
    return new Response("Not found", { status: 404 });
  }

  return new Response(file);
}

function parseTagsParam(value: string | null) {
  if (!value) {
    return [];
  }

  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

const server = Bun.serve({
  port: config.port,
  idleTimeout: 255,
  async fetch(req) {
    const url = new URL(req.url);

    if (req.method === "GET" && url.pathname === "/api/health") {
      return json({ ok: true });
    }

    if (req.method === "GET" && url.pathname === "/api/dashboard") {
      const data = await getDashboard({
        query: url.searchParams.get("query") || "",
        tags: parseTagsParam(url.searchParams.get("tags")),
        mode: (url.searchParams.get("mode") || "hybrid") as "keyword" | "hybrid" | "semantic",
        sort: (url.searchParams.get("sort") || "") as
          | "best_match"
          | "recently_starred"
          | "stars_desc"
          | "forks_desc"
          | "recently_pushed"
          | "recently_updated"
          | "title_asc",
      });
      return json(data);
    }

    if (req.method === "GET" && url.pathname === "/api/sync-runs") {
      return json({ runs: listSyncRuns() });
    }

    if (req.method === "GET" && url.pathname === "/api/backups") {
      return json({ backups: listBackups() });
    }

    if (req.method === "GET" && url.pathname === "/api/collections/details") {
      return json({ collections: getCollectionDetails() });
    }

    if (req.method === "GET" && url.pathname === "/api/buckets") {
      return json({ buckets: listBucketTree() });
    }

    if (req.method === "GET" && url.pathname === "/api/manual-sorts") {
      return json({ manualSorts: listManualSorts() });
    }

    if (req.method === "GET" && url.pathname.match(/^\/api\/manual-sorts\/\d+$/)) {
      const id = Number(url.pathname.split("/").pop());
      if (!Number.isFinite(id)) {
        return json({ error: "Invalid manual sort id" }, { status: 400 });
      }

      const manualSort = getManualSort(id);
      if (!manualSort) {
        return json({ error: "Manual sort not found" }, { status: 404 });
      }

      return json(manualSort);
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/sync-runs/")) {
      const id = Number(url.pathname.split("/").pop());
      if (!Number.isFinite(id)) {
        return json({ error: "Invalid sync run id" }, { status: 400 });
      }

      const run = getSyncRun(id);
      if (!run) {
        return json({ error: "Sync run not found" }, { status: 404 });
      }

      return json(run);
    }

    if (req.method === "GET" && url.pathname.match(/^\/api\/objects\/\d+\/relations$/)) {
      const id = Number(url.pathname.split("/")[3]);
      if (!Number.isFinite(id)) {
        return json({ error: "Invalid object id" }, { status: 400 });
      }

      return json({ relations: listObjectRelations(id) });
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/objects/")) {
      const id = Number(url.pathname.split("/").pop());
      if (!Number.isFinite(id)) {
        return json({ error: "Invalid object id" }, { status: 400 });
      }

      const object = getObjectById(id);
      if (!object) {
        return json({ error: "Object not found" }, { status: 404 });
      }

      return json(object);
    }

    if (req.method === "POST" && url.pathname === "/api/import/github-stars") {
      const body = (await req.json()) as { username?: string; token?: string; reprocessExisting?: boolean };
      const username = (body.username || "").trim();

      if (!username) {
        return json({ error: "username is required" }, { status: 400 });
      }

      const runId = startGithubImport(username, body.token?.trim(), {
        reprocessExisting: Boolean(body.reprocessExisting),
      });
      return json({ runId });
    }

    if (req.method === "POST" && url.pathname === "/api/buckets") {
      const body = (await req.json()) as { path?: string };
      if (!body.path?.trim()) {
        return json({ error: "path is required" }, { status: 400 });
      }

      const bucketId = createBucket(body.path);
      return json({ bucketId });
    }

    if (req.method === "POST" && url.pathname === "/api/buckets/rename") {
      const body = (await req.json()) as { bucketId?: number; name?: string };
      if (!Number.isFinite(body.bucketId) || !body.name?.trim()) {
        return json({ error: "bucketId and name are required" }, { status: 400 });
      }

      renameBucket(Number(body.bucketId), body.name);
      return json({ ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/buckets/move") {
      const body = (await req.json()) as { bucketId?: number; parentId?: number | null };
      if (!Number.isFinite(body.bucketId)) {
        return json({ error: "bucketId is required" }, { status: 400 });
      }

      moveBucket(Number(body.bucketId), body.parentId == null ? null : Number(body.parentId));
      return json({ ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/buckets/assign") {
      const body = (await req.json()) as { objectId?: number; bucketPaths?: string[] };
      if (!Number.isFinite(body.objectId)) {
        return json({ error: "objectId is required" }, { status: 400 });
      }

      addObjectToBuckets(Number(body.objectId), Array.isArray(body.bucketPaths) ? body.bucketPaths : []);
      return json({ ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/buckets/remove") {
      const body = (await req.json()) as { objectId?: number; bucketId?: number };
      if (!Number.isFinite(body.objectId) || !Number.isFinite(body.bucketId)) {
        return json({ error: "objectId and bucketId are required" }, { status: 400 });
      }

      removeObjectFromBucket(Number(body.objectId), Number(body.bucketId));
      return json({ ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/manual-sorts") {
      const body = (await req.json()) as {
        name?: string;
        filters?: {
          timeframeDays?: number;
          bucketFilter?: "all" | "none";
          tagFilters?: string[];
          tagMatchMode?: "all" | "any";
          searchTerms?: string[];
          searchMatchMode?: "all" | "any";
        };
        objectIds?: number[];
        sourceLabel?: string;
      };

      const manualSortId = createManualSort({
        name: body.name,
        filters: body.filters,
        objectIds: Array.isArray(body.objectIds) ? body.objectIds.map(Number).filter(Number.isFinite) : [],
        sourceLabel: body.sourceLabel,
      });
      return json({ manualSortId });
    }

    if (req.method === "POST" && url.pathname.match(/^\/api\/manual-sorts\/\d+\/pause$/)) {
      const id = Number(url.pathname.split("/")[3]);
      if (!Number.isFinite(id)) {
        return json({ error: "Invalid manual sort id" }, { status: 400 });
      }

      pauseManualSort(id);
      return json({ ok: true });
    }

    if (req.method === "POST" && url.pathname.match(/^\/api\/manual-sorts\/\d+\/resume$/)) {
      const id = Number(url.pathname.split("/")[3]);
      if (!Number.isFinite(id)) {
        return json({ error: "Invalid manual sort id" }, { status: 400 });
      }

      resumeManualSort(id);
      return json({ ok: true });
    }

    if (req.method === "POST" && url.pathname.match(/^\/api\/manual-sorts\/\d+\/advance$/)) {
      const id = Number(url.pathname.split("/")[3]);
      const body = (await req.json()) as { objectId?: number; bucketPaths?: string[]; direction?: "next" | "previous" };

      if (!Number.isFinite(id) || !Number.isFinite(body.objectId)) {
        return json({ error: "manualSortId and objectId are required" }, { status: 400 });
      }

      if (Array.isArray(body.bucketPaths) && body.bucketPaths.length) {
        addObjectToBuckets(Number(body.objectId), body.bucketPaths);
      }

      advanceManualSort(id, Number(body.objectId), body.direction === "previous" ? "previous" : "next");
      return json({ ok: true });
    }

    if (req.method === "POST" && url.pathname.match(/^\/api\/manual-sorts\/\d+\/jump$/)) {
      const id = Number(url.pathname.split("/")[3]);
      const body = (await req.json()) as { index?: number };
      if (!Number.isFinite(id) || !Number.isFinite(body.index)) {
        return json({ error: "manualSortId and index are required" }, { status: 400 });
      }

      jumpManualSortToIndex(id, Number(body.index));
      return json({ ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/backups/create") {
      const activeRun = getActiveSyncRun();
      if (activeRun) {
        return json({ error: "Wait for the active import to finish before creating a backup." }, { status: 409 });
      }

      return json({ backup: createBackup() });
    }

    if (req.method === "POST" && url.pathname === "/api/backups/restore") {
      const activeRun = getActiveSyncRun();
      if (activeRun) {
        return json({ error: "Wait for the active import to finish before restoring a backup." }, { status: 409 });
      }

      const body = (await req.json()) as { fileName?: string };
      if (!body.fileName) {
        return json({ error: "fileName is required" }, { status: 400 });
      }

      return json({ restored: restoreBackup(body.fileName) });
    }

    if (req.method === "POST" && url.pathname === "/api/system/clear") {
      const activeRun = getActiveSyncRun();
      if (activeRun) {
        return json({ error: "Wait for the active import to finish before clearing the system." }, { status: 409 });
      }

      return json({ cleared: clearSystem() });
    }

    if (req.method === "POST" && url.pathname.match(/^\/api\/objects\/\d+\/mark$/)) {
      const id = Number(url.pathname.split("/")[3]);
      const body = (await req.json()) as { mark?: "favorite" | "leading"; value?: boolean };

      if (!body.mark || typeof body.value !== "boolean") {
        return json({ error: "mark and value are required" }, { status: 400 });
      }

      toggleObjectMark(id, body.mark, body.value);
      return json({ ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/relations") {
      const body = (await req.json()) as {
        fromObjectId?: number;
        toObjectId?: number;
        relationType?: "ALT_OF" | "PART_OF_STACK" | "USED_IN_PROJECT" | "LEADING_FOR";
        value?: boolean;
      };

      if (!Number.isFinite(body.fromObjectId) || !Number.isFinite(body.toObjectId) || !body.relationType) {
        return json({ error: "fromObjectId, toObjectId, and relationType are required" }, { status: 400 });
      }

      setRelation(Number(body.fromObjectId), Number(body.toObjectId), body.relationType, body.value !== false);
      return json({ ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/objects/bulk") {
      const body = (await req.json()) as {
        objectIds?: number[];
        action?: "mark" | "tag" | "collection";
        mark?: "favorite" | "leading";
        value?: boolean;
        tagLabel?: string;
        collectionId?: number;
      };

      const objectIds = (body.objectIds || []).map(Number).filter(Number.isFinite);
      if (!objectIds.length || !body.action) {
        return json({ error: "objectIds and action are required" }, { status: 400 });
      }

      if (body.action === "mark") {
        if (!body.mark || typeof body.value !== "boolean") {
          return json({ error: "mark and value are required for bulk mark actions" }, { status: 400 });
        }
        bulkToggleObjectMark(objectIds, body.mark, body.value);
        return json({ ok: true });
      }

      if (body.action === "tag") {
        if (!body.tagLabel?.trim()) {
          return json({ error: "tagLabel is required for bulk tag actions" }, { status: 400 });
        }
        addUserTagToObjects(objectIds, body.tagLabel);
        return json({ ok: true });
      }

      if (body.action === "collection") {
        if (!Number.isFinite(body.collectionId)) {
          return json({ error: "collectionId is required for bulk collection actions" }, { status: 400 });
        }
        addObjectsToCollection(Number(body.collectionId), objectIds);
        return json({ ok: true });
      }

      return json({ error: "Unsupported bulk action" }, { status: 400 });
    }

    if (req.method === "POST" && url.pathname === "/api/collections") {
      const body = (await req.json()) as {
        name?: string;
        collectionType?: "stack" | "project";
        description?: string;
      };

      if (!body.name || !body.collectionType) {
        return json({ error: "name and collectionType are required" }, { status: 400 });
      }

      const collectionId = createCollection({
        name: body.name.trim(),
        collectionType: body.collectionType,
        description: body.description?.trim(),
      });

      return json({ collectionId });
    }

    if (req.method === "POST" && url.pathname.match(/^\/api\/collections\/\d+\/items$/)) {
      const collectionId = Number(url.pathname.split("/")[3]);
      const body = (await req.json()) as { objectId?: number };

      if (!Number.isFinite(collectionId) || !Number.isFinite(body.objectId)) {
        return json({ error: "collectionId and objectId are required" }, { status: 400 });
      }

      addObjectToCollection(collectionId, Number(body.objectId));
      return json({ ok: true });
    }

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return serveStatic(path.join(process.cwd(), "public", "index.html"));
    }

    if (req.method === "GET" && (url.pathname === "/alt2" || url.pathname === "/alt2/")) {
      return serveStatic(path.join(process.cwd(), "public", "alt2", "index.html"));
    }

    if (req.method === "GET" && (url.pathname === "/alt3" || url.pathname === "/alt3/")) {
      return serveStatic(path.join(process.cwd(), "public", "alt3", "index.html"));
    }

    if (req.method === "GET" && url.pathname === "/app.js") {
      return serveStatic(path.join(process.cwd(), "public", "app.js"));
    }

    if (req.method === "GET" && url.pathname === "/alt2/app.js") {
      return serveStatic(path.join(process.cwd(), "public", "alt2", "app.js"));
    }

    if (req.method === "GET" && url.pathname === "/alt3/app.js") {
      return serveStatic(path.join(process.cwd(), "public", "alt3", "app.js"));
    }

    if (req.method === "GET" && url.pathname === "/styles.css") {
      return serveStatic(path.join(process.cwd(), "public", "styles.css"));
    }

    if (req.method === "GET" && url.pathname === "/alt2/styles.css") {
      return serveStatic(path.join(process.cwd(), "public", "alt2", "styles.css"));
    }

    if (req.method === "GET" && url.pathname === "/alt3/styles.css") {
      return serveStatic(path.join(process.cwd(), "public", "alt3", "styles.css"));
    }

    return new Response("Not found", { status: 404 });
  },
});

console.log(`gh-stars-advanced v1 running on http://localhost:${server.port}`);
