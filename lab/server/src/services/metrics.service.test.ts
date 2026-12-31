import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { MetricsService } from './metrics.service.js';
import type { BenchmarkRunResult } from '../types/index.js';

describe('MetricsService', () => {
  const tmpDirs: string[] = [];

  function tmpDbPath(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'metamorph-lab-metrics-'));
    tmpDirs.push(dir);
    return path.join(dir, 'metrics.db');
  }

  afterEach(() => {
    for (const dir of tmpDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
    tmpDirs.length = 0;
  });

  test('round-trips provenance fields', () => {
    const service = new MetricsService(tmpDbPath());
    const run: BenchmarkRunResult = {
      runId: 'bench-1',
      archetypeId: 'express-layered-api',
      status: 'completed',
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      durationMs: 1234,
      buildSuccess: true,
      totalTokens: 18000,
      promptTokens: 15000,
      completionTokens: 3000,
      estimatedCostUsd: 0.0675,
      metamorphVersion: '2.4.0',
      targetFramework: 'hono',
      usedMockLLM: false,
    };

    service.saveRun(run);
    const retrieved = service.getRunById('bench-1');

    assert.ok(retrieved);
    assert.equal(retrieved.metamorphVersion, '2.4.0');
    assert.equal(retrieved.targetFramework, 'hono');
    assert.equal(retrieved.usedMockLLM, false);
    assert.equal(retrieved.totalTokens, 18000);
    assert.equal(retrieved.estimatedCostUsd, 0.0675);
  });

  test('marks mock runs and leaves provenance optional', () => {
    const service = new MetricsService(tmpDbPath());
    service.saveRun({
      runId: 'bench-mock',
      archetypeId: 'react-spa-full',
      status: 'running',
      startedAt: new Date().toISOString(),
      usedMockLLM: true,
    });

    const retrieved = service.getRunById('bench-mock');
    assert.ok(retrieved);
    assert.equal(retrieved.usedMockLLM, true);
    assert.equal(retrieved.metamorphVersion, undefined);
    assert.equal(retrieved.targetFramework, undefined);
  });

  test('auto-migrates a legacy database created without provenance columns', () => {
    const dbPath = tmpDbPath();

    // Simulate a metrics.db written by an older lab server
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE benchmark_runs (
        runId TEXT PRIMARY KEY,
        archetypeId TEXT NOT NULL,
        status TEXT NOT NULL,
        startedAt TEXT NOT NULL,
        completedAt TEXT,
        durationMs INTEGER,
        totalTokens INTEGER,
        promptTokens INTEGER,
        completionTokens INTEGER,
        estimatedCostUsd REAL,
        buildSuccess INTEGER,
        filesModifiedCount INTEGER,
        error TEXT
      );
    `);
    legacy
      .prepare(`INSERT INTO benchmark_runs (runId, archetypeId, status, startedAt, buildSuccess) VALUES (?, ?, ?, ?, ?)`)
      .run('bench-legacy', 'express-minimal', 'completed', new Date().toISOString(), 1);
    legacy.close();

    const service = new MetricsService(dbPath);

    const legacyRun = service.getRunById('bench-legacy');
    assert.ok(legacyRun);
    assert.equal(legacyRun.buildSuccess, true);
    assert.equal(legacyRun.metamorphVersion, undefined);
    assert.equal(legacyRun.usedMockLLM, false);

    service.saveRun({
      runId: 'bench-new',
      archetypeId: 'express-minimal',
      status: 'completed',
      startedAt: new Date().toISOString(),
      metamorphVersion: '2.4.0',
      targetFramework: 'fastify',
      usedMockLLM: true,
    });
    const newRun = service.getRunById('bench-new');
    assert.ok(newRun);
    assert.equal(newRun.metamorphVersion, '2.4.0');
    assert.equal(newRun.targetFramework, 'fastify');
    assert.equal(newRun.usedMockLLM, true);
  });
});
