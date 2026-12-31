import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { ProvenanceService } from './provenance.service.js';

describe('ProvenanceService', () => {
  const tmpDirs: string[] = [];

  function tmpDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'metamorph-lab-provenance-'));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    for (const dir of tmpDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
    tmpDirs.length = 0;
  });

  function createHistoryDb(dir: string): string {
    const dbPath = path.join(dir, 'history.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE plans (
        id TEXT PRIMARY KEY,
        run_id TEXT,
        target_path TEXT,
        created_at TEXT
      );
      CREATE TABLE token_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL,
        completion_tokens INTEGER NOT NULL,
        total_tokens INTEGER NOT NULL,
        cost_usd REAL NOT NULL
      );
    `);
    db.prepare(`INSERT INTO plans (id, run_id, target_path, created_at) VALUES (?, ?, ?, ?)`).run(
      'plan-1',
      'cli-run-1',
      '/tmp/.lab-sandboxes/bench-123-abcde',
      '2026-12-21T10:00:00.000Z'
    );
    db.prepare(`INSERT INTO plans (id, run_id, target_path, created_at) VALUES (?, ?, ?, ?)`).run(
      'plan-2',
      'cli-run-2',
      '/tmp/.lab-sandboxes/bench-456-fghij',
      '2026-12-21T11:00:00.000Z'
    );
    const insertUsage = db.prepare(
      `INSERT INTO token_usage (run_id, prompt_tokens, completion_tokens, total_tokens, cost_usd) VALUES (?, ?, ?, ?, ?)`
    );
    insertUsage.run('cli-run-1', 10000, 2000, 12000, 0.045);
    insertUsage.run('cli-run-1', 5000, 1000, 6000, 0.0225);
    insertUsage.run('cli-run-2', 100, 50, 150, 0.001);
    db.close();
    return dbPath;
  }

  test('resolves the CLI version from the spawned package manifest', () => {
    const root = tmpDir();
    const pkgDir = path.join(root, 'packages', '@nikelyh', 'cli');
    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ version: '2.4.0' }));

    const service = new ProvenanceService(root);
    assert.equal(service.resolveMetamorphVersion(), '2.4.0');
  });

  test('returns undefined when the CLI manifest is missing', (t) => {
    t.mock.method(console, 'warn', () => {});
    const service = new ProvenanceService(tmpDir());
    assert.equal(service.resolveMetamorphVersion(), undefined);
  });

  test('aggregates token usage for the plan matching the sandbox path', () => {
    const root = tmpDir();
    const dbPath = createHistoryDb(root);

    const service = new ProvenanceService(root);
    const totals = service.collectTokenTotals('bench-123-abcde', dbPath);

    assert.ok(totals);
    assert.equal(totals.totalTokens, 18000);
    assert.equal(totals.promptTokens, 15000);
    assert.equal(totals.completionTokens, 3000);
    assert.equal(totals.estimatedCostUsd, 0.0675);
  });

  test('returns null for an unknown benchmark run', () => {
    const root = tmpDir();
    const dbPath = createHistoryDb(root);

    const service = new ProvenanceService(root);
    assert.equal(service.collectTokenTotals('bench-does-not-exist', dbPath), null);
  });

  test('returns null when the history database does not exist', () => {
    const service = new ProvenanceService(tmpDir());
    assert.equal(service.collectTokenTotals('bench-123'), null);
  });
});
