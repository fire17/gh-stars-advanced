import path from "node:path";

const cwd = process.cwd();

export const config = {
  port: Number(process.env.PORT || 3001),
  dataDir: path.join(cwd, "data"),
  dbPath: path.join(cwd, "data", "ghstars.sqlite"),
  githubToken: process.env.GITHUB_TOKEN || "",
  openAiApiKey: process.env.OPENAI_API_KEY || "",
};

export const hasEmbeddings = Boolean(config.openAiApiKey);
