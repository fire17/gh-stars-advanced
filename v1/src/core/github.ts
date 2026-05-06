import type { GithubRepoRecord, GithubStarItem } from "./types";

const API_BASE = "https://api.github.com";

function buildHeaders(token?: string, accept = "application/vnd.github+json") {
  const headers = new Headers({
    Accept: accept,
    "User-Agent": "gh-stars-advanced-v1",
    "X-GitHub-Api-Version": "2022-11-28",
  });

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  return headers;
}

async function githubFetch(path: string, token?: string, accept?: string) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: buildHeaders(token, accept),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`GitHub API ${response.status}: ${text.slice(0, 240)}`);
  }

  return response;
}

export async function fetchStarredRepos(username: string, token?: string) {
  const repos: GithubStarItem[] = [];
  let page = 1;

  while (true) {
    const response = await githubFetch(
      `/users/${encodeURIComponent(username)}/starred?per_page=100&page=${page}&sort=created&direction=desc`,
      token,
      "application/vnd.github.star+json",
    );
    const data = (await response.json()) as Array<{ starred_at?: string; repo?: GithubRepoRecord }>;
    repos.push(
      ...data
        .filter((item) => item.repo)
        .map((item) => ({
          starredAt: item.starred_at || null,
          repo: item.repo as GithubRepoRecord,
        })),
    );

    if (data.length < 100) {
      break;
    }

    page += 1;
  }

  return repos;
}

export async function fetchReadme(owner: string, repo: string, token?: string) {
  const response = await githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`, token);
  const data = (await response.json()) as { content?: string; encoding?: string };

  if (!data.content) {
    return "";
  }

  if (data.encoding === "base64") {
    return Buffer.from(data.content, "base64").toString("utf8");
  }

  return data.content;
}

export async function fetchLanguages(owner: string, repo: string, token?: string) {
  const response = await githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/languages`, token);
  return (await response.json()) as Record<string, number>;
}
