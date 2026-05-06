export type ProcessStatus = "pending" | "running" | "completed" | "failed" | "stale" | "skipped";

export type CollectionType = "stack" | "project";
export type SearchMode = "keyword" | "hybrid" | "semantic";
export type RelationType = "ALT_OF" | "PART_OF_STACK" | "USED_IN_PROJECT" | "LEADING_FOR";
export type ObjectSort =
  | "best_match"
  | "recently_starred"
  | "stars_desc"
  | "forks_desc"
  | "recently_pushed"
  | "recently_updated"
  | "title_asc";

export interface GithubRepoRecord {
  id: number;
  node_id: string;
  full_name: string;
  name: string;
  html_url: string;
  description: string | null;
  homepage: string | null;
  topics: string[];
  language: string | null;
  languages_url: string;
  owner: {
    login: string;
  };
  archived: boolean;
  fork: boolean;
  stargazers_count: number;
  watchers_count: number;
  forks_count: number;
  open_issues_count: number;
  default_branch: string;
  pushed_at: string | null;
  updated_at: string;
  created_at: string;
}

export interface GithubStarItem {
  starredAt: string | null;
  repo: GithubRepoRecord;
}

export interface ImportStats {
  fetched: number;
  discovered: number;
  newlyStarred: number;
  updated: number;
  unchanged: number;
  processed: number;
  indexed: number;
  tagged: number;
  embedded: number;
  failed: number;
}

export interface ProcessMap {
  [key: string]: ProcessStatus;
}

export interface ObjectSummary {
  id: number;
  sourceKey: string;
  objectType: string;
  externalId: string;
  title: string;
  url: string;
  description: string;
  status: string;
  isFavorite: boolean;
  isLeading: boolean;
  tags: string[];
  bucketPaths: string[];
  metadata: Record<string, unknown>;
  process: ProcessMap;
  readmeExcerpt: string;
  starredAt: string | null;
  createdAt: string;
  updatedAt: string;
  score: number | null;
}

export interface RelatedObjectSummary {
  id: number;
  relationType: RelationType | string;
  title: string;
  url: string;
  description: string;
  isFavorite: boolean;
  isLeading: boolean;
  tags: string[];
  metadata: Record<string, unknown>;
  starredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ObjectDetail extends ObjectSummary {
  relations: RelatedObjectSummary[];
}

export interface TagSummary {
  label: string;
  count: number;
  systemCount: number;
}

export interface BucketNode {
  id: number;
  name: string;
  fullPath: string;
  parentId: number | null;
  directObjectCount: number;
  objectCount: number;
  directObjects: Array<{
    id: number;
    title: string;
    url: string;
    description: string;
    bucketPaths: string[];
  }>;
  children: BucketNode[];
}

export interface ManualSortFilters {
  timeframeDays: number;
  bucketFilter: "all" | "none";
  tagFilters: string[];
  tagMatchMode: "all" | "any";
  searchTerms: string[];
  searchMatchMode: "all" | "any";
}

export interface ManualSortSummary {
  id: number;
  name: string;
  status: "active" | "paused" | "completed";
  filters: ManualSortFilters;
  totalCount: number;
  completedCount: number;
  remainingCount: number;
  currentIndex: number;
  currentObjectId: number | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface ManualSortDetail extends ManualSortSummary {
  currentObject: ObjectDetail | null;
}

export interface CollectionSummary {
  id: number;
  name: string;
  collectionType: CollectionType;
  description: string;
  itemCount: number;
  updatedAt: string;
}

export interface DashboardResponse {
  stats: {
    objectCount: number;
    tagCount: number;
    favoriteCount: number;
    leadingCount: number;
    stackCount: number;
    projectCount: number;
    indexedCount: number;
    bucketCount: number;
    manualSortCount: number;
  };
  objects: ObjectSummary[];
  tags: TagSummary[];
  collections: CollectionSummary[];
  activeSync: SyncRunSummary | null;
  capabilities: {
    embeddingsEnabled: boolean;
  };
}

export interface SyncRunEvent {
  id: number;
  phase: string;
  status: string;
  message: string;
  createdAt: string;
  meta: Record<string, unknown>;
}

export interface SyncRunSummary {
  id: number;
  sourceKey: string;
  target: string;
  status: string;
  stats: ImportStats;
  error: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  phase: string;
  message: string;
  progress: number;
  events: SyncRunEvent[];
}
