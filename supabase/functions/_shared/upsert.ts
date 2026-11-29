import { UPSERT_BATCH_SIZE } from "./constants.ts";
import type { NormalizedRepo } from "./github.ts";

export interface UpsertRepoPayloadItem {
  github_id: number;
  full_name: string;
  owner: string;
  name: string;
  description: string | null;
  topics: string[];
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  license: string | null;
  html_url: string;
  default_branch: string;
  starred_at: string | null;
  raw_data: unknown;
}

export interface RpcClient {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * Format thrown values safely for sync_runs.error_message and HTTP error bodies.
 * Preserves Supabase PostgrestError fields instead of collapsing to "[object Object]".
 */
export function formatError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}

/**
 * Map normalized GitHub repository objects to the 14 fields expected by star_vault.upsert_repos.
 */
export function toUpsertPayload(
  repos: NormalizedRepo[],
): UpsertRepoPayloadItem[] {
  return repos.map((r) => ({
    github_id: r.github_id,
    full_name: r.full_name,
    owner: r.owner,
    name: r.name,
    description: r.description,
    topics: r.topics,
    language: r.language,
    stargazers_count: r.stargazers_count,
    forks_count: r.forks_count,
    license: r.license,
    html_url: r.html_url,
    default_branch: r.default_branch,
    starred_at: r.starred_at,
    raw_data: r.raw_data,
  }));
}

/**
 * Upsert repos in bounded RPC batches so large star collections do not hit Postgres statement timeouts.
 */
export async function upsertReposBatched(
  supabase: RpcClient,
  repos: NormalizedRepo[],
  runId: number,
  batchSize = UPSERT_BATCH_SIZE,
): Promise<{ added: number; updated: number }> {
  if (repos.length === 0) return { added: 0, updated: 0 };

  let added = 0;
  let updated = 0;

  for (let i = 0; i < repos.length; i += batchSize) {
    const slice = repos.slice(i, i + batchSize);
    const { data, error } = await supabase.rpc("upsert_repos", {
      payload: toUpsertPayload(slice),
      run_id: runId,
    });
    if (error) throw error;

    const row = (Array.isArray(data) ? data[0] : data) as
      | { added?: number; updated?: number }
      | null
      | undefined;
    added += Number(row?.added ?? 0);
    updated += Number(row?.updated ?? 0);
  }

  return { added, updated };
}
