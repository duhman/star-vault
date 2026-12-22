# AGENTS.md

## Project Overview

Star Vault is a Supabase-only GitHub stars intelligence system. It imports starred repos from GitHub, fetches README/package metadata, generates OpenRouter embeddings, and serves semantic retrieval through an MCP server.

## Canonical Runtime

- Runtime: Bun + TypeScript
- Backend: Supabase only (legacy Convex artifacts are removed)
- Schema: `star_vault`
- Tables: `repos`, `sync_state`
- Search RPC: `search_repos`
- Default embedding provider/model: OpenRouter `openai/text-embedding-3-small` (1536 dimensions)
- Optional direct OpenAI fallback: `text-embedding-3-small`
- Optional embedding provider: Gemini `gemini-embedding-001` with 1536 output dimensions

## Commands

```bash
# Install / checks
bun install
bun run typecheck
bun test             # Includes Node/Deno parity test for buildEmbeddingInput (requires deno on PATH)
bun run verify       # Schema and RPC probes; inserts and deletes one throwaway sync_runs row (< 1s; run first after any migration)

# Sync lifecycle
bun run import
bun run fetch-content
bun run embeddings
bun run sync
bun run reconcile
bun run stats

# MCP server
bun run mcp
```

### CLI Flags (sync-style commands)

- `--max-pages <n>`
- `--content-limit <n>`
- `--embedding-limit <n>`
- `--concurrency-content <n>`
- `--concurrency-embeddings <n>` (deprecated no-op; embeddings are batched)
- `--embedding-provider <openrouter|openai|gemini>`
- `--content-stale-days <n>`

## Database Migrations

Apply in order under `supabase/migrations/`:

1. `0001_initial_schema.sql` (plus `0002` obsolete no-op, `0003..0013` legacy remote placeholders; see `supabase/migrations/REPAIR.md` if migration table needs repair)
2. `0014_reconcile_star_vault_canonical.sql` (canonical reconciliation base)
3. `0015_sync_infrastructure.sql` (ETag cache, `sync_runs`, `seen_at`, `embedding_input_hash`)
4. `0016_vector_ip_ops.sql` (HNSW on `vector_ip_ops`)
5. `0017_upsert_repos_rpc.sql` (bulk upsert with `xmax=0`)
6. `0018_pg_cron_jobs.sql` and `0019_reconcile_cron_fix.sql` (hourly + weekly `sync-reconcile` cron)
7. `0020_upsert_repos_dedupe.sql`, `0021_delete_unseen_repos_rpc.sql`, `0022_remove_orphan_daily_cron.sql`
8. `0023_invoke_edge_function_via_vault.sql` (read service-role JWT from Vault on Supabase Cloud)
9. `0024_embedding_provider_and_freshness.sql` and `0025_openrouter_embedding_provider.sql` (OpenRouter default + provider-filtered `search_repos` and freshness state)

## Operational Runbook

### Daily Sync & Parity Guard

```bash
bun run sync
# Constrained smoke run:
bun run sync --max-pages 1 --content-limit 10 --embedding-limit 10
```

`bun test` verifies Node/Deno parity for `buildEmbeddingInput` so the CLI and Edge Function produce identical content hashes without churning embeddings (must pass whenever either builder changes).

### OpenRouter Alignment

1. Apply migration `0025`, set Supabase Edge Function secrets, and deploy `sync-embeddings`.
2. Run `bun run embeddings` locally until all fetched rows report the OpenRouter provider/model and `needs_embedding=false`. Local `.env` changes do not affect the hourly Edge Function; verify both paths separately.

### Smoke Checks

1. `bun run verify` passes all schema/RPC probes.
2. `bun run stats` returns coherent counts and last sync timestamp.
3. `bun run import --max-pages 1` requests at most one page of starred repos, can write sync or cache state, and upserts any repos returned into `repos`. An HTTP 304 with zero repo writes is fine.
4. `bun run mcp` probes the `repos` table and `search_repos`, then keeps running as a stdio server. Test `search_repos`, `get_repo_details`, `list_by_language`, `find_similar`, and `get_stats` through an MCP client. If the startup probe fails, apply the missing migrations in order; the provider-filtered `search_repos` it calls comes from `0024` and `0025`, not `0014`.

## Troubleshooting

- Missing env vars: `.env` needs `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_TOKEN`, and `OPENROUTER_API_KEY` (or `OPENAI_API_KEY` with `EMBEDDING_PROVIDER=openai`; Gemini needs `GEMINI_API_KEY` / `GOOGLE_API_KEY`).
- Repeated content fetches: candidates use missing or stale `content_checked_at` (30-day default staleness).
- Search field drift: `0025` holds the current provider-filtered `search_repos` definition; change it in a new migration.
