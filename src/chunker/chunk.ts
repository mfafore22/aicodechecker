// MVP chunking: group files by role and folder, put tests with the code they test,
// fold tiny groups into their neighbours, then order the groups for reading.
// Phase 2 replaces the folder grouping with tree-sitter symbols and dependency links.

import type { Chunk, ClassifiedFile, FileRole } from "../types.js";

/** Reading order: contracts first, then the logic, then how it's wired up and tested. */
export const ROLE_ORDER: readonly FileRole[] = ["types", "source", "config", "test", "docs"];

export const ROLE_LABEL: Record<FileRole, string> = {
  types: "Types and interfaces",
  source: "Logic",
  config: "Config",
  test: "Tests",
  docs: "Docs",
};

export interface ChunkOptions {
  /** Folder depth used to group files. 2 groups `src/api/users.ts` under `src/api`. */
  folderDepth: number;
  /** A chunk is split once its changed lines go past this. */
  maxChangedLines: number;
  /** A chunk is split once its patches go past this many characters (keeps prompts small). */
  maxPatchChars: number;
  /** A group with fewer changed lines than this is merged into the closest group of the same role. 0 turns merging off. */
  minChangedLines: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = {
  folderDepth: 2,
  maxChangedLines: 400,
  maxPatchChars: 60_000,
  minChangedLines: 20,
};

function folderOf(path: string, depth: number): string {
  const parts = path.split("/").slice(0, -1);
  return parts.length === 0 ? "(root)" : parts.slice(0, depth).join("/");
}

const changedLines = (f: ClassifiedFile) => f.additions + f.deletions;

/** Splits a group into pieces under the size limits, keeping files whole and in order. */
function splitBySize(files: ClassifiedFile[], opts: ChunkOptions): ClassifiedFile[][] {
  const pieces: ClassifiedFile[][] = [];
  let current: ClassifiedFile[] = [];
  let lines = 0;
  let chars = 0;
  for (const file of files) {
    const fileChars = file.patch?.length ?? 0;
    const overLimit =
      lines + changedLines(file) > opts.maxChangedLines || chars + fileChars > opts.maxPatchChars;
    if (current.length > 0 && overLimit) {
      pieces.push(current);
      current = [];
      lines = 0;
      chars = 0;
    }
    current.push(file);
    lines += changedLines(file);
    chars += fileChars;
  }
  if (current.length > 0) pieces.push(current);
  return pieces;
}

interface Group {
  role: FileRole;
  folder: string;
  files: ClassifiedFile[];
  /** True once test files have been folded into a logic group. */
  withTests: boolean;
}

const TEST_DIR = /^(__tests__|tests?|spec|specs)$/;

/**
 * Folders whose code a test file probably covers, best guess first:
 * `test/helpers/x.test.ts` → `src/helpers`, `helpers`, `lib/helpers`;
 * `src/api/__tests__/x.test.ts` → `src/api`.
 */
export function sourceFoldersFor(testPath: string, depth: number): string[] {
  const dirs = testPath.split("/").slice(0, -1).filter((d) => !TEST_DIR.test(d));
  const folder = (parts: string[]) => (parts.length === 0 ? "(root)" : parts.slice(0, depth).join("/"));
  const first = testPath.split("/")[0];
  if (testPath.includes("/") && TEST_DIR.test(first)) {
    return [folder(["src", ...dirs]), folder(dirs), folder(["lib", ...dirs])];
  }
  return [folder(dirs)];
}

const groupLines = (g: Group) => g.files.reduce((sum, f) => sum + changedLines(f), 0);

function commonFolder(a: string, b: string): string {
  if (a === "(root)" || b === "(root)") return "(root)";
  const pa = a.split("/");
  const pb = b.split("/");
  const shared: string[] = [];
  for (let i = 0; i < Math.min(pa.length, pb.length) && pa[i] === pb[i]; i++) shared.push(pa[i]);
  return shared.length === 0 ? "(root)" : shared.join("/");
}

/** Compares scores item by item, like words in a dictionary. */
function isBetter(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

const depthOf = (folder: string) => (folder === "(root)" ? 0 : folder.split("/").length);

/** Folds groups under `minChangedLines` into the closest group of the same role. */
function mergeSmallGroups(groups: Group[], opts: ChunkOptions): Group[] {
  const result = [...groups];
  for (;;) {
    let best: { small: Group; into: Group; score: number[] } | undefined;
    for (const small of result) {
      if (groupLines(small) >= opts.minChangedLines) continue;
      for (const into of result) {
        if (into === small || into.role !== small.role) continue;
        if (groupLines(small) + groupLines(into) > opts.maxChangedLines) continue;
        const shared = commonFolder(small.folder, into.folder);
        // Prefer the deepest shared folder, then a parent folder, then the smaller partner.
        const score = [depthOf(shared), shared === into.folder ? 1 : 0, -groupLines(into)];
        if (!best || isBetter(score, best.score)) {
          best = { small, into, score };
        }
      }
    }
    if (!best) return result;
    const { small, into } = best;
    into.files.push(...small.files);
    into.folder = commonFolder(small.folder, into.folder);
    into.withTests ||= small.withTests;
    result.splice(result.indexOf(small), 1);
  }
}

export function buildChunks(
  files: ClassifiedFile[],
  opts: ChunkOptions = DEFAULT_CHUNK_OPTIONS,
): Chunk[] {
  const noise = files.filter((f) => f.noise);
  const groups = new Map<string, Group>();
  const add = (role: FileRole, folder: string, file: ClassifiedFile) => {
    const key = `${role}\0${folder}`;
    const group = groups.get(key) ?? { role, folder, files: [], withTests: false };
    group.files.push(file);
    groups.set(key, group);
  };

  const real = files.filter((f) => !f.noise);
  for (const file of real.filter((f) => f.role !== "test")) add(file.role, folderOf(file.path, opts.folderDepth), file);

  // Tests go with the logic they cover, so the change and its tests are read together.
  for (const file of real.filter((f) => f.role === "test")) {
    const target = sourceFoldersFor(file.path, opts.folderDepth).find((folder) => groups.has(`source\0${folder}`));
    if (target) {
      add("source", target, file);
      groups.get(`source\0${target}`)!.withTests = true;
    } else {
      add("test", folderOf(file.path, opts.folderDepth), file);
    }
  }

  const merged = opts.minChangedLines > 0 ? mergeSmallGroups([...groups.values()], opts) : [...groups.values()];
  const ordered = merged.sort(
    (a, b) =>
      ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.folder.localeCompare(b.folder),
  );

  const chunks: Omit<Chunk, "id">[] = [];
  for (const group of ordered) {
    // Code before its tests, each in path order.
    const sorted = [...group.files].sort(
      (a, b) => Number(a.role === "test") - Number(b.role === "test") || a.path.localeCompare(b.path),
    );
    const label = group.withTests ? `${ROLE_LABEL[group.role]} and tests` : ROLE_LABEL[group.role];
    const pieces = splitBySize(sorted, opts);
    pieces.forEach((piece, i) => {
      const part = pieces.length > 1 ? ` (part ${i + 1} of ${pieces.length})` : "";
      chunks.push({
        title: `${label}: ${group.folder}${part}`,
        role: group.role,
        skimOnly: false,
        files: piece,
      });
    });
  }

  if (noise.length > 0) {
    chunks.push({
      title: "Skim only: generated, lockfile and formatting changes",
      skimOnly: true,
      files: [...noise].sort((a, b) => a.path.localeCompare(b.path)),
    });
  }

  return chunks.map((chunk, i) => ({ id: `chunk-${i + 1}`, ...chunk }));
}
