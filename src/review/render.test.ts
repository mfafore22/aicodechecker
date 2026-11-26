import { describe, expect, it } from "vitest";
import { buildChunks } from "../chunker/chunk.js";
import { classifyFile } from "../chunker/classify.js";
import type { ReviewedChunk } from "../types.js";
import { COMMENT_MARKER, fileLink, renderReviewPlan } from "./render.js";

const pr = { owner: "me", repo: "app", number: 7 };

function sampleChunks(): ReviewedChunk[] {
  const files = [
    { path: "src/api/users.ts", status: "modified" as const, additions: 2, deletions: 1, patch: "@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d" },
    { path: "package-lock.json", status: "modified" as const, additions: 900, deletions: 400, patch: "@@ -1 +1 @@\n-x\n+y" },
  ].map(classifyFile);
  return buildChunks(files).map((chunk) =>
    chunk.skimOnly
      ? chunk
      : { ...chunk, summary: { summary: "Adds a user lookup.", why: "Fixes #3.", checkClosely: ["Missing users", "ping @alice"] } },
  );
}

describe("renderReviewPlan", () => {
  it("lists chunks as a checklist with links, and noise under Skim only", () => {
    const md = renderReviewPlan({ ...pr, overview: "Adds user lookup.", chunks: sampleChunks() });
    expect(md.startsWith(COMMENT_MARKER)).toBe(true);
    expect(md).toContain("- [ ] **1. Logic: src/api** — Adds a user lookup.");
    expect(md).toContain("**Why:** Fixes #3.");
    expect(md).toMatch(/\[`src\/api\/users\.ts`\]\(https:\/\/github\.com\/me\/app\/pull\/7\/files#diff-[0-9a-f]{64}R2\)/);
    expect(md).toContain("### Skim only");
    expect(md).toContain("`package-lock.json`");
    expect(md).toContain(": lockfile");
  });

  it("doesn't let AI text @-mention people", () => {
    const md = renderReviewPlan({ ...pr, chunks: sampleChunks() });
    expect(md).not.toContain("@alice");
  });

  it("says when a summary is missing", () => {
    const chunks = sampleChunks().map((c) => (c.skimOnly ? c : { ...c, summary: undefined, summaryError: "rate limited" }));
    expect(renderReviewPlan({ ...pr, chunks })).toContain("_Summary unavailable: rate limited._");
  });

  it("shows only the title when AI summaries are turned off", () => {
    const chunks = sampleChunks().map((c) => (c.skimOnly ? c : { ...c, summary: undefined }));
    const md = renderReviewPlan({ ...pr, chunks });
    expect(md).toContain("- [ ] **1. Logic: src/api**\n");
    expect(md).not.toContain("Summary unavailable");
  });

  it("states the reading order the chunker actually uses, when there's more than one chunk", () => {
    const [chunk, skim] = sampleChunks();
    const two = [chunk, { ...chunk, id: "chunk-2", title: "Logic: src/lib" }, skim];
    expect(renderReviewPlan({ ...pr, chunks: two })).toContain(
      "Read the chunks in this order: types and interfaces → logic → config → tests → docs.",
    );
    expect(renderReviewPlan({ ...pr, chunks: sampleChunks() })).not.toContain("Read the chunks in this order");
  });

  it("says nothing needs a close read when every file is noise", () => {
    const skimOnly = sampleChunks().filter((c) => c.skimOnly);
    const md = renderReviewPlan({ ...pr, chunks: skimOnly });
    expect(md).toContain("**1 file · +900 −400 · 1 to skim**");
    expect(md).toContain("Nothing here needs a close read");
    expect(md).not.toContain("0 chunks");
    expect(md).not.toContain("Read the chunks in this order");
  });

  it("handles a PR with no files", () => {
    expect(renderReviewPlan({ ...pr, chunks: [] })).toContain("This PR has no file changes to review.");
  });

  it("stays under GitHub's comment size limit for huge PRs", () => {
    const [chunk] = sampleChunks();
    const many = Array.from({ length: 3000 }, (_, i) => ({ ...chunk, id: `c${i}`, title: `Logic: folder${i}` }));
    const md = renderReviewPlan({ ...pr, chunks: many });
    expect(md.length).toBeLessThanOrEqual(60_000);
    expect(md).toContain("more chunks");
  });
});

describe("fileLink", () => {
  const input = { owner: "me", repo: "app", number: 7, chunks: [] };
  const line = (status: "modified" | "removed", patch: string) =>
    fileLink(input, classifyFile({ path: "src/a.ts", status, additions: 0, deletions: 2, patch })).split("#")[1].slice(69);

  it("points at the first added line on the new side", () => {
    expect(line("modified", "@@ -3,1 +3,2 @@\n a\n+b")).toBe("R4");
  });

  it("points at the old side for a deleted file", () => {
    expect(line("removed", "@@ -1,2 +0,0 @@\n-a\n-b")).toBe("L1");
  });

  it("leaves out the line when a deletion is at the very top of the file", () => {
    expect(line("modified", "@@ -1,2 +0,0 @@\n-a\n-b")).toBe("");
  });
});
