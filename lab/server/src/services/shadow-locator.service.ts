import { DatabaseSync } from 'node:sqlite';
import { existsSync, cpSync, readdirSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

export interface ShadowLookup {
  /** Directory the metamorph CLI was spawned in. The CLI resolves `.metamorph/` against it. */
  cliCwd: string;
  /** The path handed to `metamorph run` — the lab sandbox for this benchmark. */
  sandboxPath: string;
  /** Captured CLI stdout, used as a fallback when history.db has no matching plan. */
  stdout?: string;
}

interface PlanRunIdRow {
  run_id?: string | null;
}

/** Layout the CLI uses under its cwd (see SQLiteStateStore and ShadowWorkspace). */
const METAMORPH_DIR = '.metamorph';
const SHADOW_DIR = 'shadow';
const HISTORY_DB = 'history.db';

/** Entries the CLI itself never copies into a shadow, plus what installs/builds leave behind there. */
const SYNC_IGNORED = ['node_modules', '.git', '.metamorph', 'dist', 'build', 'out', 'coverage', '.next', '.turbo'];

/** The CLI prints `Shadow: <path>` once the migration is dispatched (chalk-colored). */
const SHADOW_LINE_PATTERN = /^\s*Shadow:\s*(.+?)\s*$/m;
const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/**
 * Resolves the shadow workspace the metamorph CLI produced for a specific sandbox run.
 *
 * The CLI writes to `<cwd>/.metamorph/shadow/<runId>` and records the plan in
 * `<cwd>/.metamorph/history.db`, keyed by the target path it was asked to migrate.
 * Looking the run up by sandbox path (instead of taking whatever shadow directory sorts
 * last) keeps concurrent or manual runs from being attributed to the wrong benchmark.
 */
export class ShadowLocatorService {
  public locate(lookup: ShadowLookup): string | null {
    const fromHistory = this.locateFromHistory(lookup);
    if (fromHistory) return fromHistory;

    const fromStdout = this.locateFromStdout(lookup.stdout);
    if (fromStdout) return fromStdout;

    return null;
  }

  /**
   * Replaces the sandbox contents with the located shadow workspace so the diff service
   * sees exactly what the migration produced: edits, additions and deletions. Install and
   * build output inside the shadow is left out. Returns false when no shadow was found.
   */
  public syncToSandbox(lookup: ShadowLookup): boolean {
    const shadowDir = this.locate(lookup);
    if (!shadowDir) return false;

    for (const entry of readdirSync(lookup.sandboxPath)) {
      rmSync(join(lookup.sandboxPath, entry), { recursive: true, force: true });
    }
    cpSync(shadowDir, lookup.sandboxPath, {
      recursive: true,
      filter: (src) => !SYNC_IGNORED.includes(basename(src)),
    });
    return true;
  }

  private locateFromHistory(lookup: ShadowLookup): string | null {
    const dbPath = join(lookup.cliCwd, METAMORPH_DIR, HISTORY_DB);
    if (!existsSync(dbPath)) return null;

    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(dbPath);
      const row = db
        .prepare(
          `SELECT run_id FROM plans
           WHERE target_path IN (?, ?)
           ORDER BY created_at DESC LIMIT 1`
        )
        .get(lookup.sandboxPath, resolve(lookup.sandboxPath)) as PlanRunIdRow | undefined;
      if (!row?.run_id) return null;

      const shadowDir = join(lookup.cliCwd, METAMORPH_DIR, SHADOW_DIR, row.run_id);
      return existsSync(shadowDir) ? shadowDir : null;
    } catch (err) {
      console.warn(`[ShadowLocator] Could not read ${dbPath}:`, err);
      return null;
    } finally {
      db?.close();
    }
  }

  private locateFromStdout(stdout: string | undefined): string | null {
    if (!stdout) return null;

    const match = SHADOW_LINE_PATTERN.exec(stdout.replace(ANSI_PATTERN, ''));
    if (!match) return null;

    const shadowDir = match[1];
    return existsSync(shadowDir) ? shadowDir : null;
  }
}
