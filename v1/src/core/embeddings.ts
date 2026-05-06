import { config, hasEmbeddings } from "./config";

const MODEL = "text-embedding-3-small";

export async function embedText(text: string) {
  if (!hasEmbeddings) {
    return null;
  }

  const response = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.openAiApiKey}`,
    },
    body: JSON.stringify({
      model: MODEL,
      input: text.slice(0, 12000),
    }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Embedding request failed: ${response.status} ${detail.slice(0, 180)}`);
  }

  const payload = (await response.json()) as {
    data: Array<{ embedding: number[] }>;
  };

  return {
    model: MODEL,
    vector: payload.data[0]?.embedding || [],
  };
}
