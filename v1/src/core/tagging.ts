import { normalizeTag } from "./utils";

interface TagCandidate {
  label: string;
  confidence: number;
  reasons: string[];
}

const keywordRules: Array<{ tag: string; patterns: RegExp[] }> = [
  { tag: "terminal", patterns: [/\bcli\b/i, /\bterminal\b/i, /\bshell\b/i, /\bcommand line\b/i] },
  { tag: "bash", patterns: [/\bbash\b/i] },
  { tag: "zsh", patterns: [/\bzsh\b/i] },
  { tag: "dev-env", patterns: [/\bdotfiles\b/i, /\bdev environment\b/i, /\bdeveloper environment\b/i, /\btoolchain\b/i] },
  { tag: "ai", patterns: [/\bai\b/i, /\bllm\b/i, /\bmodel\b/i, /\bopenai\b/i, /\bagent\b/i] },
  { tag: "agent-framework", patterns: [/\bagent\b/i, /\bworkflow\b/i, /\borchestr/i, /\btool use\b/i] },
  { tag: "coding", patterns: [/\bcode\b/i, /\bcoding\b/i, /\bdeveloper\b/i, /\bprogramming\b/i] },
  { tag: "web", patterns: [/\bweb\b/i, /\bhttp\b/i, /\bbrowser\b/i, /\bfrontend\b/i, /\bbackend\b/i] },
  { tag: "ui", patterns: [/\bui\b/i, /\binterface\b/i, /\bdesign system\b/i, /\bcomponent\b/i] },
  { tag: "networking", patterns: [/\bnetwork\b/i, /\bproxy\b/i, /\bhttp\b/i, /\bsocket\b/i] },
  { tag: "memory", patterns: [/\bmemory\b/i, /\bcache\b/i, /\bstate management\b/i] },
  { tag: "database", patterns: [/\bdatabase\b/i, /\bsql\b/i, /\bpostgres\b/i, /\bsqlite\b/i, /\bmysql\b/i] },
  { tag: "vector-db", patterns: [/\bvector\b/i, /\bembedding\b/i, /\bsemantic search\b/i] },
  { tag: "framework", patterns: [/\bframework\b/i, /\blibrary\b/i, /\bkit\b/i] },
  { tag: "automation", patterns: [/\bautomate\b/i, /\bautomation\b/i, /\bworkflow\b/i, /\bpipeline\b/i] },
  { tag: "observability", patterns: [/\bmonitor/i, /\btelemetry\b/i, /\blogs\b/i, /\btracing\b/i] },
  { tag: "infra", patterns: [/\binfra\b/i, /\bdeployment\b/i, /\bcontainer\b/i, /\bdocker\b/i, /\bkubernetes\b/i] },
  { tag: "security", patterns: [/\bsecurity\b/i, /\bauth\b/i, /\bencryption\b/i, /\bsecret\b/i] },
];

const languageTagMap: Record<string, string[]> = {
  typescript: ["typescript", "javascript", "web"],
  javascript: ["javascript", "web"],
  python: ["python", "automation"],
  rust: ["rust", "systems"],
  go: ["go", "backend"],
  shell: ["shell", "terminal"],
  html: ["web", "frontend"],
  css: ["frontend", "ui"],
};

export interface AutoTagInput {
  title: string;
  description: string;
  topics: string[];
  languages: Record<string, number>;
  readme: string;
}

export function buildAutoTags(input: AutoTagInput): TagCandidate[] {
  const candidates = new Map<string, TagCandidate>();
  const corpus = `${input.title}\n${input.description}\n${input.readme}`;

  const add = (value: string, confidence: number, reason: string) => {
    const label = normalizeTag(value);
    if (!label) {
      return;
    }

    const existing = candidates.get(label);
    if (existing) {
      existing.confidence = Math.max(existing.confidence, confidence);
      existing.reasons.push(reason);
      return;
    }

    candidates.set(label, {
      label,
      confidence,
      reasons: [reason],
    });
  };

  for (const topic of input.topics) {
    add(topic, 0.95, `github topic:${topic}`);
  }

  for (const language of Object.keys(input.languages)) {
    add(language, 0.85, `language:${language}`);

    for (const derivedTag of languageTagMap[normalizeTag(language)] || []) {
      add(derivedTag, 0.78, `language-derived:${language}`);
    }
  }

  for (const rule of keywordRules) {
    if (rule.patterns.some((pattern) => pattern.test(corpus))) {
      add(rule.tag, 0.7, `content:${rule.tag}`);
    }
  }

  if (input.readme.length > 500) {
    add("documented", 0.66, "readme:length");
  }

  if (/\bplugin\b/i.test(corpus) || /\bextension\b/i.test(corpus)) {
    add("extensible", 0.62, "content:plugin");
  }

  return [...candidates.values()].sort((left, right) => right.confidence - left.confidence);
}
