import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { UPSERT_BATCH_SIZE } from "../supabase/functions/_shared/constants.js";
import type { NormalizedRepo } from "../supabase/functions/_shared/github.js";
import {
  formatError,
  toUpsertPayload,
  upsertReposBatched,
} from "../supabase/functions/_shared/upsert.js";
import { pickLatestSyncTimestamp } from "../src/utils/supabase.js";

function makeRepo(index: number): NormalizedRepo {
  return {
    github_id: 1000 + index,
    full_name: `owner/repo-${index}`,
    owner: "owner",
    name: `repo-${index}`,
    description: `Description ${index}`,
    topics: ["ai"],
    language: "TypeScript",
    stargazers_count: index,
    forks_count: 1,
    license: "MIT",
    html_url: `https://github.com/owner/repo-${index}`,
    default_branch: "main",
    starred_at: "2026-11-27T10:00:00Z",
    raw_data: { id: 1000 + index },
  };
}

describe("formatError", () => {
  test("returns Error.message for Error instances", () => {
    expect(formatError(new Error("boom"))).toBe("boom");
  });

  test("serializes plain PostgrestError objects instead of [object Object]", () => {
    const pgError = {
      code: "57014",
      details: null,
      hint: null,
      message: "canceling statement due to statement timeout",
    };
    const formatted = formatError(pgError);
    expect(formatted).not.toBe("[object Object]");
    expect(formatted).toBe(JSON.stringify(pgError));
    expect(formatted).toContain("57014");
    expect(formatted).toContain("statement timeout");
  });

  test("returns stringified primitives unchanged", () => {
    expect(formatError("raw failure")).toBe("raw failure");
  });
});

describe("upsertReposBatched", () => {
  test("skips rpc when repos list is empty", async () => {
    let calls = 0;
    const supabase = {
      async rpc() {
        calls += 1;
        return { data: null, error: null };
      },
    };

    const result = await upsertReposBatched(supabase, [], 42);
    expect(calls).toBe(0);
    expect(result).toEqual({ added: 0, updated: 0 });
  });

  test("chunks 250 repos into [100, 100, 50] batches and sums counts", async () => {
    expect(UPSERT_BATCH_SIZE).toBe(100);
    const repos = Array.from({ length: 250 }, (_, i) => makeRepo(i));
    const seenLengths: number[] = [];
    const seenRunIds: Array<number | null> = [];
    const responses = [
      [{ added: 2, updated: 98 }],
      [{ added: 4, updated: 96 }],
      { added: 1, updated: 49 },
    ];

    const supabase = {
      async rpc(fn: string, args: { payload: unknown[]; run_id: number }) {
        expect(fn).toBe("upsert_repos");
        seenLengths.push(args.payload.length);
        seenRunIds.push(args.run_id);
        return { data: responses[seenLengths.length - 1], error: null };
      },
    };

    const result = await upsertReposBatched(supabase, repos, 991);
    expect(seenLengths).toEqual([100, 100, 50]);
    expect(seenRunIds).toEqual([991, 991, 991]);
    expect(result).toEqual({ added: 7, updated: 243 });
  });

  test("maps all 14 upsert_repos fields in toUpsertPayload", () => {
    const [row] = toUpsertPayload([makeRepo(1)]);
    expect(Object.keys(row).sort()).toEqual([
      "default_branch",
      "description",
      "forks_count",
      "full_name",
      "github_id",
      "html_url",
      "language",
      "license",
      "name",
      "owner",
      "raw_data",
      "stargazers_count",
      "starred_at",
      "topics",
    ]);
  });

  test("propagates chunk error object when a batch fails", async () => {
    const repos = Array.from({ length: 150 }, (_, i) => makeRepo(i));
    const pgError = {
      code: "57014",
      details: null,
      hint: null,
      message: "canceling statement due to statement timeout",
    };
    let call = 0;
    const supabase = {
      async rpc() {
        call += 1;
        if (call === 2) return { data: null, error: pgError };
        return { data: [{ added: 100, updated: 0 }], error: null };
      },
    };

    let caught: unknown;
    try {
      await upsertReposBatched(supabase, repos, 77);
    } catch (err) {
      caught = err;
    }
    expect(caught).toEqual(pgError);
    expect(call).toBe(2);
  });
});

describe("edge function contract", () => {
  test("sync-stars and sync-reconcile use upsertReposBatched and formatError", async () => {
    const root = resolve(import.meta.dir, "..");
    for (const fnName of ["sync-stars", "sync-reconcile"]) {
      const source = await readFile(
        resolve(root, "supabase/functions", fnName, "index.ts"),
        "utf8",
      );
      expect(source).toContain("upsertReposBatched");
      expect(source).toContain("formatError");
      expect(source).not.toContain('rpc("upsert_repos"');
      expect(source).not.toContain("String(error)");
    }
  });
});

describe("pickLatestSyncTimestamp", () => {
  test("picks the newer valid ISO timestamp across sync_state and sync_runs", () => {
    expect(
      pickLatestSyncTimestamp(
        "2026-09-29T09:34:45.000Z",
        "2026-11-30T00:05:00.000Z",
      ),
    ).toBe("2026-11-30T00:05:00.000Z");

    expect(
      pickLatestSyncTimestamp(
        "2026-11-30T01:00:00.000Z",
        "2026-11-29T22:00:00.000Z",
      ),
    ).toBe("2026-11-30T01:00:00.000Z");
  });

  test("handles missing or invalid timestamps safely", () => {
    expect(pickLatestSyncTimestamp(null, "2026-11-30T00:05:00.000Z")).toBe(
      "2026-11-30T00:05:00.000Z",
    );
    expect(pickLatestSyncTimestamp("2026-09-29T09:34:45.000Z", null)).toBe(
      "2026-09-29T09:34:45.000Z",
    );
    expect(pickLatestSyncTimestamp("not-a-date", "2026-11-30T00:05:00.000Z")).toBe(
      "2026-11-30T00:05:00.000Z",
    );
    expect(pickLatestSyncTimestamp(null, undefined)).toBeNull();
  });
});
