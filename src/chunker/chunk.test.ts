import { describe, expect, it } from "vitest";
import type { ChangedFile } from "../types.js";
import { buildChunks, DEFAULT_CHUNK_OPTIONS, sourceFoldersFor } from "./chunk.js";
import { classifyFile } from "./classify.js";

const changed = (path: string, lines = 2): ChangedFile => ({
  path,
  status: "modified",
  additions: lines,
  deletions: 0,
  patch: `@@ -1 +1,${lines + 1} @@\n a\n${"+x\n".repeat(lines)}`,
});
/** Merging off, so the grouping rules can be tested with tiny files. */
const NO_MERGE = { ...DEFAULT_CHUNK_OPTIONS, minChangedLines: 0 };
const chunksFor = (files: ChangedFile[], opts = NO_MERGE) => buildChunks(files.map(classifyFile), opts);

describe("buildChunks", () => {
  it("groups by role and folder, in reading order, with tests beside their code and noise last", () => {
    const chunks = chunksFor([
      changed("README.md"),
      changed("src/api/users.test.ts"),
      changed("package-lock.json"),
      changed("src/api/users.ts"),
      changed("src/api/teams.ts"),
      changed("src/types.ts"),
      changed("package.json"),
      changed("src/lib/mail.ts"),
      changed("test/e2e/flow.test.ts"),
    ]);
    expect(chunks.map((c) => c.title)).toEqual([
      "Types and interfaces: src",
      "Logic and tests: src/api",
      "Logic: src/lib",
      "Config: (root)",
      "Tests: test/e2e",
      "Docs: (root)",
      "Skim only: generated, lockfile and formatting changes",
    ]);
    expect(chunks.map((c) => c.id)).toEqual(chunks.map((_, i) => `chunk-${i + 1}`));
    expect(chunks[1].files.map((f) => f.path)).toEqual(["src/api/teams.ts", "src/api/users.ts", "src/api/users.test.ts"]);
    expect(chunks.at(-1)).toMatchObject({ skimOnly: true, files: [{ path: "package-lock.json" }] });
  });

  it("groups folders two levels deep", () => {
    const chunks = chunksFor([changed("src/api/v1/a.ts"), changed("src/api/v2/b.ts")]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].title).toBe("Logic: src/api");
  });

  it("splits a chunk that goes over the line limit, keeping files whole", () => {
    const opts = { ...DEFAULT_CHUNK_OPTIONS, maxChangedLines: 10 };
    const chunks = chunksFor([changed("src/a/1.ts", 6), changed("src/a/2.ts", 6), changed("src/a/3.ts", 3)], opts);
    expect(chunks.map((c) => c.title)).toEqual(["Logic: src/a (part 1 of 2)", "Logic: src/a (part 2 of 2)"]);
    expect(chunks.map((c) => c.files.map((f) => f.path))).toEqual([["src/a/1.ts"], ["src/a/2.ts", "src/a/3.ts"]]);
  });

  it("splits on patch size too", () => {
    const opts = { ...DEFAULT_CHUNK_OPTIONS, maxPatchChars: 30 };
    const chunks = chunksFor([changed("src/a/1.ts", 5), changed("src/a/2.ts", 5)], opts);
    expect(chunks).toHaveLength(2);
  });

  it("keeps a single oversized file as its own chunk", () => {
    const opts = { ...DEFAULT_CHUNK_OPTIONS, maxChangedLines: 10 };
    const chunks = chunksFor([changed("src/a/big.ts", 50)], opts);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].title).toBe("Logic: src/a");
  });

  it("puts tests from a separate test folder with the code they cover", () => {
    const chunks = chunksFor([
      changed("src/helpers/env.ts"),
      changed("test/helpers/env.test.ts"),
      changed("src/run.ts"),
      changed("test/run.test.ts"),
      changed("lib/util/a.js"),
      changed("tests/util/a.test.js"),
      changed("src/api/__tests__/users.test.ts"),
      changed("src/api/users.ts"),
    ]);
    expect(chunks.map((c) => c.title)).toEqual([
      "Logic and tests: lib/util",
      "Logic and tests: src",
      "Logic and tests: src/api",
      "Logic and tests: src/helpers",
    ]);
  });

  it("keeps tests in their own chunk when no changed code matches", () => {
    const chunks = chunksFor([changed("src/types.ts"), changed("test/helpers/env.test.ts")]);
    expect(chunks.map((c) => c.title)).toEqual(["Types and interfaces: src", "Tests: test/helpers"]);
  });

  it("merges a tiny chunk into the closest chunk of the same kind", () => {
    const chunks = chunksFor(
      [changed("src/a.ts", 30), changed("src/server/b.ts", 5), changed("src/apps/c.ts", 30), changed("docs/x.md", 2)],
      DEFAULT_CHUNK_OPTIONS,
    );
    expect(chunks.map((c) => c.title)).toEqual(["Logic: src", "Logic: src/apps", "Docs: docs"]);
    expect(chunks[0].files.map((f) => f.path)).toEqual(["src/a.ts", "src/server/b.ts"]);
  });

  it("merges tiny chunks that share only a parent folder", () => {
    const chunks = chunksFor(
      [changed("test/e2e/a.test.ts", 1), changed("test/octokit/b.test.ts", 5), changed("test/integration/c.test.ts", 80)],
      DEFAULT_CHUNK_OPTIONS,
    );
    expect(chunks.map((c) => c.title)).toEqual(["Tests: test"]);
  });

  it("doesn't merge when the result would go over the size limit", () => {
    const opts = { ...DEFAULT_CHUNK_OPTIONS, maxChangedLines: 30 };
    const chunks = chunksFor([changed("src/a/1.ts", 28), changed("src/b/2.ts", 5)], opts);
    expect(chunks.map((c) => c.title)).toEqual(["Logic: src/a", "Logic: src/b"]);
  });

  it("returns nothing for an empty PR", () => {
    expect(chunksFor([])).toEqual([]);
  });
});

describe("sourceFoldersFor", () => {
  it("maps a test folder to the matching source folders", () => {
    expect(sourceFoldersFor("test/helpers/env.test.ts", 2)).toEqual(["src/helpers", "helpers", "lib/helpers"]);
    expect(sourceFoldersFor("test/run.test.ts", 2)).toEqual(["src", "(root)", "lib"]);
  });

  it("drops __tests__ folders next to the code", () => {
    expect(sourceFoldersFor("src/api/__tests__/users.test.ts", 2)).toEqual(["src/api"]);
  });
});
