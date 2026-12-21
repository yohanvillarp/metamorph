import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findMonorepoRoot } from '../utils/monorepo.js';

export interface TokenTotals {
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
}

export class ProvenanceService {
  private readonly monorepoRoot: string;
  private cachedVersion: string | undefined;

  constructor(monorepoRoot?: string) {
    this.monorepoRoot =
      monorepoRoot ?? findMonorepoRoot(dirname(fileURLToPath(import.meta.url)));
  }

  /**
   * The version of the CLI build the runner actually spawns — read from the
   * package manifest rather than trusted from the benchmark request.
   */
  public resolveMetamorphVersion(): string | undefined {
    if (this.cachedVersion) return this.cachedVersion;
    const pkgPath = join(this.monorepoRoot, 'packages/@nikelyh/cli/package.json');
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
      if (typeof pkg.version === 'string' && pkg.version.length > 0) {
        this.cachedVersion = pkg.version;
        return pkg.version;
      }
    } catch (err) {
      console.warn(`[Provenance] Could not resolve metamorph version from ${pkgPath}:`, err);
    }
    return undefined;
  }

  /**
   * The spawned CLI records plans and token usage in <monorepoRoot>/.metamorph/history.db
   * under its own runId. The sandbox directory is named after the lab's benchmark
   * runId, so the matching plan is located through its target_path.
   */
  public collectTokenTotals(benchRunId: string, historyDbPath?: string): TokenTotals | null {
    const dbPath = historyDbPath ?? join(this.monorepoRoot, '.metamorph', 'history.db');
    if (!existsSync(dbPath)) return null;

    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(dbPath);

      // A history.db from an older CLI (or a minimal test double) may not have
      // both tables; that's an expected absence of data, not an error.
      const tables = db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('plans', 'token_usage')`)
        .all() as { name: string }[];
      if (tables.length < 2) return null;

      const plan = db
        .prepare(`SELECT run_id FROM plans WHERE target_path LIKE ? ORDER BY created_at DESC LIMIT 1`)
        .get(`%${benchRunId}%`) as { run_id?: string | null } | undefined;
      if (!plan?.run_id) return null;

      const totals = db
        .prepare(
          `SELECT
             COALESCE(SUM(total_tokens), 0) AS totalTokens,
             COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
             COALESCE(SUM(completion_tokens), 0) AS completionTokens,
             COALESCE(SUM(cost_usd), 0) AS estimatedCostUsd,
             COUNT(*) AS rowCount
           FROM token_usage WHERE run_id = ?`
        )
        .get(plan.run_id) as
        | { totalTokens: number; promptTokens: number; completionTokens: number; estimatedCostUsd: number; rowCount: number }
        | undefined;
      if (!totals || totals.rowCount === 0) return null;

      return {
        totalTokens: Number(totals.totalTokens),
        promptTokens: Number(totals.promptTokens),
        completionTokens: Number(totals.completionTokens),
        estimatedCostUsd: Number(totals.estimatedCostUsd),
      };
    } catch (err) {
      console.warn(`[Provenance] Could not read token usage from ${dbPath}:`, err);
      return null;
    } finally {
      db?.close();
    }
  }
}
