// Deno mirror of src/shared/starVault.ts. Keep in sync.
// Why mirrored: Edge Functions run on Deno; bundling src/ through esbuild
// adds a build step without a commensurate benefit for three ~200-line
// handlers. Drift risk is flagged via shared types below + a typecheck in CI.

export const STAR_VAULT_SCHEMA = "star_vault";
export const DEFAULT_EMBEDDING_PROVIDER = "openrouter";
export const OPENAI_EMBEDDING_MODEL = "text-embedding-3-small";
export const OPENROUTER_EMBEDDING_MODEL = "openai/text-embedding-3-small";
export const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const EMBEDDING_MODEL = OPENROUTER_EMBEDDING_MODEL;
export const GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";
export const EMBEDDING_DIMENSIONS = 1536;
export const CONTENT_STALE_DAYS = 30;

export const REPOS_TABLE = "repos";
export const SYNC_RUNS_TABLE = "sync_runs";
export const ETAGS_TABLE = "github_etags";

export const EMBEDDING_BATCH_SIZE = 96;
export const CONTENT_BATCH_LIMIT = 50;
export const EMBEDDING_BATCH_LIMIT = 200;
export const UPSERT_BATCH_SIZE = 100;
