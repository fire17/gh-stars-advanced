import { config } from "./config";
import { embedText } from "./embeddings";
import { fetchLanguages, fetchReadme, fetchStarredRepos } from "./github";
import {
  appendSyncRunEvent,
  createSyncRun,
  ensureSource,
  listSourceObjects,
  rebuildObjectIndex,
  replaceSystemTags,
  setProcessStatus,
  touchObject,
  updateSyncRun,
  upsertArtifact,
  upsertEmbedding,
  upsertObject,
} from "./repository";
import { buildAutoTags } from "./tagging";
import type { GithubRepoRecord, ImportStats } from "./types";
import { mapWithConcurrency, normalizeWhitespace } from "./utils";

function shouldProcessRepo(
  existing: { id: number; metadata: Record<string, unknown> } | undefined,
  repo: GithubRepoRecord,
  starredAt: string | null,
) {
  if (!existing) {
    return true;
  }

  const metadata = existing.metadata || {};
  const previousStarredAt = typeof metadata.starredAt === "string" ? metadata.starredAt : null;
  const previousUpdatedAt = typeof metadata.sourceUpdatedAt === "string" ? metadata.sourceUpdatedAt : null;
  const previousPushedAt = typeof metadata.pushedAt === "string" ? metadata.pushedAt : null;
  const previousForks = typeof metadata.forks === "number" ? metadata.forks : Number(metadata.forks || 0);
  const previousStars = typeof metadata.stargazers === "number" ? metadata.stargazers : Number(metadata.stargazers || 0);

  return (
    previousStarredAt !== starredAt
    || previousUpdatedAt !== repo.updated_at
    || previousPushedAt !== repo.pushed_at
    || previousForks !== repo.forks_count
    || previousStars !== repo.stargazers_count
  );
}

async function enrichRepo(repo: GithubRepoRecord, token: string | undefined) {
  const [languagesResult, readmeResult] = await Promise.allSettled([
    fetchLanguages(repo.owner.login, repo.name, token),
    fetchReadme(repo.owner.login, repo.name, token),
  ]);

  return {
    languages: languagesResult.status === "fulfilled" ? languagesResult.value : {},
    readme: readmeResult.status === "fulfilled" ? readmeResult.value : "",
    readmeError: readmeResult.status === "rejected" ? readmeResult.reason : null,
  };
}

async function processRepo(
  sourceId: number,
  repo: GithubRepoRecord,
  starredAt: string | null,
  token: string | undefined,
  stats: ImportStats,
  runId: number,
) {
  appendSyncRunEvent(runId, "processing_repo", "running", `Syncing ${repo.full_name}`, {
    repo: repo.full_name,
    processed: stats.processed,
    discovered: stats.discovered,
  });

  const baseMetadata = {
    fullName: repo.full_name,
    owner: repo.owner.login,
    name: repo.name,
    topics: repo.topics || [],
    primaryLanguage: repo.language,
    homepage: repo.homepage,
    archived: repo.archived,
    fork: repo.fork,
    stargazers: repo.stargazers_count,
    watchers: repo.watchers_count,
    forks: repo.forks_count,
    openIssues: repo.open_issues_count,
    defaultBranch: repo.default_branch,
    pushedAt: repo.pushed_at,
    sourceUpdatedAt: repo.updated_at,
    sourceCreatedAt: repo.created_at,
    starredAt,
  };

  const objectId = upsertObject({
    sourceId,
    objectType: "repo",
    externalId: repo.full_name,
    title: repo.full_name,
    url: repo.html_url,
    description: repo.description || "",
    metadata: baseMetadata,
  });

  setProcessStatus(objectId, "metadata_synced", "running");
  const { languages, readme, readmeError } = await enrichRepo(repo, token);

  const metadata = {
    ...baseMetadata,
    languages,
    readmeLength: readme.length,
  };

  upsertObject({
    sourceId,
    objectType: "repo",
    externalId: repo.full_name,
    title: repo.full_name,
    url: repo.html_url,
    description: repo.description || "",
    metadata,
  });

  setProcessStatus(objectId, "metadata_synced", "completed");

  if (readme) {
    const artifactId = upsertArtifact({
      objectId,
      artifactType: "readme",
      content: readme,
      rawContent: readme,
      contentHash: String(Bun.hash(readme)),
    });
    stats.indexed += 1;
    setProcessStatus(objectId, "readme_fetched", "completed");

    const tagCandidates = buildAutoTags({
      title: repo.full_name,
      description: repo.description || "",
      topics: repo.topics || [],
      languages,
      readme,
    });

    replaceSystemTags(
      objectId,
      tagCandidates.map((tag) => ({
        label: tag.label,
        confidence: tag.confidence,
        provenance: tag.reasons,
      })),
    );
    stats.tagged += 1;
    setProcessStatus(objectId, "auto_tagged", "completed");
    rebuildObjectIndex(objectId);
    setProcessStatus(objectId, "fts_indexed", "completed");

    const embedding = await embedText(
      normalizeWhitespace(`${repo.full_name}\n${repo.description || ""}\n${readme}`).slice(0, 12000),
    ).catch(() => null);

    if (embedding?.vector.length) {
      upsertEmbedding(artifactId, embedding.model, embedding.vector);
      stats.embedded += 1;
      setProcessStatus(objectId, "embedded", "completed");
    } else {
      setProcessStatus(objectId, "embedded", config.openAiApiKey ? "failed" : "skipped");
    }
  } else {
    setProcessStatus(
      objectId,
      "readme_fetched",
      readmeError ? "failed" : "skipped",
      readmeError ? String(readmeError) : "",
    );

    const tagCandidates = buildAutoTags({
      title: repo.full_name,
      description: repo.description || "",
      topics: repo.topics || [],
      languages,
      readme: "",
    });

    replaceSystemTags(
      objectId,
      tagCandidates.map((tag) => ({
        label: tag.label,
        confidence: tag.confidence,
        provenance: tag.reasons,
      })),
    );
    stats.tagged += 1;
    setProcessStatus(objectId, "auto_tagged", "completed");
    rebuildObjectIndex(objectId);
    setProcessStatus(objectId, "fts_indexed", "completed");
    setProcessStatus(objectId, "embedded", "skipped");
  }

  stats.processed += 1;
  updateSyncRun(runId, { stats });
  appendSyncRunEvent(runId, "processing_repo", "completed", `Processed ${repo.full_name}`, {
    repo: repo.full_name,
    processed: stats.processed,
    discovered: stats.discovered,
  });
}

async function executeImport(
  runId: number,
  username: string,
  token: string | undefined,
  options: { reprocessExisting: boolean },
) {
  const stats: ImportStats = {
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

  try {
    appendSyncRunEvent(
      runId,
      "fetching_stars",
      "running",
      options.reprocessExisting
        ? `Fetching stars for ${username} with reprocessing enabled`
        : `Fetching stars for ${username}`,
      { reprocessExisting: options.reprocessExisting },
    );
    const sourceId = ensureSource("github-stars", "GitHub Stars");
    const starItems = await fetchStarredRepos(username, token);
    stats.fetched = starItems.length;
    const existingObjects = new Map(
      listSourceObjects(sourceId).map((item) => [item.externalId, item]),
    );
    const newItems = starItems.filter((item) => !existingObjects.has(item.repo.full_name));
    const updatedItems = options.reprocessExisting
      ? starItems.filter((item) => {
      const existing = existingObjects.get(item.repo.full_name);
      return existing ? shouldProcessRepo(existing, item.repo, item.starredAt) : false;
      })
      : [];
    const changedItems = [...newItems, ...updatedItems];

    for (const item of starItems) {
      const existing = existingObjects.get(item.repo.full_name);
      if (!existing) {
        continue;
      }

      const repoChanged = shouldProcessRepo(existing, item.repo, item.starredAt);
      if (!repoChanged || !options.reprocessExisting) {
        touchObject(existing.id);
      }
    }

    stats.newlyStarred = newItems.length;
    stats.updated = updatedItems.length;
    stats.unchanged = Math.max(0, starItems.length - changedItems.length);
    stats.discovered = changedItems.length;
    updateSyncRun(runId, { stats });
    appendSyncRunEvent(
      runId,
      "discovered",
      "completed",
      changedItems.length
        ? options.reprocessExisting
          ? `Fetched ${starItems.length} stars. Synced ${newItems.length} new and ${updatedItems.length} updated repositories`
          : `Fetched ${starItems.length} stars. Processing ${newItems.length} newly starred repositories only`
        : `Fetched ${starItems.length} stars and found no repositories to process`,
      {
        fetched: starItems.length,
        discovered: changedItems.length,
        newlyStarred: newItems.length,
        updated: updatedItems.length,
        unchanged: stats.unchanged,
        reprocessExisting: options.reprocessExisting,
      },
    );
    appendSyncRunEvent(runId, "processing_objects", "running", `Processing ${changedItems.length} repositories`, {
      fetched: starItems.length,
      discovered: changedItems.length,
      newlyStarred: newItems.length,
      updated: updatedItems.length,
    });

    if (changedItems.length === 0) {
      appendSyncRunEvent(
        runId,
        "processing_objects",
        "completed",
        options.reprocessExisting
          ? "No new or changed repositories to process"
          : "No newly starred repositories to process",
        {
          fetched: starItems.length,
          reprocessExisting: options.reprocessExisting,
        },
      );
    }

    await mapWithConcurrency(changedItems, 4, async (item) => {
      try {
        await processRepo(sourceId, item.repo, item.starredAt, token, stats, runId);
      } catch (error) {
        stats.failed += 1;
        stats.processed += 1;
        updateSyncRun(runId, { stats, error: String(error) });
        appendSyncRunEvent(runId, "processing_repo", "failed", `Failed ${item.repo.full_name}`, {
          repo: item.repo.full_name,
          error: String(error),
          processed: stats.processed,
          discovered: stats.discovered,
        });
      }
    });

    appendSyncRunEvent(runId, "finalizing", "running", "Finalizing indexes and job state");
    updateSyncRun(runId, {
      status: stats.failed > 0 ? "completed_with_errors" : "completed",
      stats,
      finished: true,
      error: null,
    });
    appendSyncRunEvent(
      runId,
      "completed",
      stats.failed > 0 ? "completed_with_errors" : "completed",
      `Import finished for ${username}`,
      { ...stats },
    );
  } catch (error) {
    updateSyncRun(runId, {
      status: "failed",
      stats,
      finished: true,
      error: String(error),
    });
    appendSyncRunEvent(runId, "failed", "failed", `Import failed for ${username}`, {
      error: String(error),
    });
  }
}

export function startGithubImport(
  username: string,
  token?: string,
  options: { reprocessExisting?: boolean } = {},
) {
  const effectiveToken = token || config.githubToken || undefined;
  const runId = createSyncRun("github-stars", username);
  const reprocessExisting = Boolean(options.reprocessExisting);
  appendSyncRunEvent(
    runId,
    "booting",
    "running",
    reprocessExisting
      ? `Booting import pipeline for ${username} with reprocessing enabled`
      : `Booting import pipeline for ${username}`,
    { reprocessExisting },
  );
  void executeImport(runId, username, effectiveToken, { reprocessExisting });
  return runId;
}
