import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";

describe("loadConfig", () => {
  it("uses defaults when nothing is set", () => {
    expect(loadConfig({})).toEqual({
      llm: { provider: "anthropic", apiKey: undefined, model: "claude-haiku-5-5", effort: "medium" },
      llmConcurrency: 4,
      reviewConcurrency: 2,
    });
  });

  it("reads every setting", () => {
    const config = loadConfig({
      ANTHROPIC_API_KEY: "key",
      LLM_MODEL: "claude-sonnet-5-5",
      LLM_EFFORT: "high",
      LLM_CONCURRENCY: "8",
      REVIEW_CONCURRENCY: "3",
    });
    expect(config.llm).toMatchObject({ apiKey: "key", model: "claude-sonnet-5-5", effort: "high" });
    expect(config).toMatchObject({ llmConcurrency: 8, reviewConcurrency: 3 });
  });

  it.each(["0", "-3", "0.5", "lots"])("rejects LLM_CONCURRENCY=%s", (value) => {
    expect(() => loadConfig({ LLM_CONCURRENCY: value })).toThrow(/LLM_CONCURRENCY/);
  });

  it("rejects an unknown effort", () => {
    expect(() => loadConfig({ LLM_EFFORT: "turbo" })).toThrow(/LLM_EFFORT must be one of/);
  });
});
