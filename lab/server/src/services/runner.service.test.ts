import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { RunnerService } from './runner.service.js';
import { SandboxService } from './sandbox.service.js';
import { MetricsService } from './metrics.service.js';
import { DiffService } from './diff.service.js';
import type { BenchmarkRunResult } from '../types/index.js';

/**
 * Stand-in for `metamorph run <target>`: behaves like the real CLI from the runner's point
 * of view. It anchors `.metamorph/` to process.cwd(), clones the target into a shadow run,
 * mutates it (edit, add, delete, plus an install directory), records the plan in history.db
 * and prints the `Shadow:` line. It never touches the target directory itself.
 */
const FAKE_CLI = `
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const [, , command, targetPath] = process.argv;
if (command !== 'run' || !targetPath) {
  console.error('usage: fake-cli run <target>');
  process.exit(2);
}
if (process.env.FAKE_CLI_FAIL === '1') {
  console.error('swarm exploded');
  process.exit(1);
}

const runId = 'run_' + Date.now();
const metamorphDir = path.join(process.cwd(), '.metamorph');
const shadowDir = path.join(metamorphDir, 'shadow', runId);
fs.cpSync(targetPath, shadowDir, { recursive: true });
fs.writeFileSync(path.join(shadowDir, 'src', 'app.ts'), 'import { Hono } from "hono";\\n');
fs.writeFileSync(path.join(shadowDir, 'src', 'routes.ts'), 'export const routes = [];\\n');
fs.rmSync(path.join(shadowDir, 'src', 'legacy.ts'));
fs.mkdirSync(path.join(shadowDir, 'node_modules', 'hono'), { recursive: true });
fs.writeFileSync(path.join(shadowDir, 'node_modules', 'hono', 'index.js'), 'module.exports = {};\\n');

const db = new DatabaseSync(path.join(metamorphDir, 'history.db'));
db.exec(\`CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY, run_id TEXT, target_path TEXT, source_framework TEXT, target_framework TEXT,
  rules_json TEXT, created_at TEXT, integration_rounds INTEGER DEFAULT 0, phase TEXT, is_mock INTEGER DEFAULT 0
)\`);
db.prepare('INSERT INTO plans (id, run_id, target_path, created_at) VALUES (?, ?, ?, ?)')
  .run('plan_' + runId, runId, targetPath, new Date().toISOString());
db.close();

console.log('Migration dispatched! Plan: plan_' + runId);
console.log('Shadow: ' + shadowDir);
`;

describe('RunnerService', () => {
  const tmpDirs: string[] = [];

  function tmpDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `metamorph-lab-${prefix}-`));
    tmpDirs.push(dir);
    return dir;
  }

  function writeFile(filePath: string, content: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }

  function createArchetype(): string {
    const archetypePath = tmpDir('archetype');
    writeFile(path.join(archetypePath, 'package.json'), '{"name":"fixture"}\n');
    writeFile(path.join(archetypePath, 'src', 'app.ts'), 'import express from "express";\n');
    writeFile(path.join(archetypePath, 'src', 'legacy.ts'), 'export const legacy = true;\n');
    return archetypePath;
  }

  function createRunner(cliCwd: string): { runner: RunnerService; sandboxService: SandboxService } {
    const cliPath = path.join(cliCwd, 'fake-cli.mjs');
    fs.writeFileSync(cliPath, FAKE_CLI);
    const sandboxService = new SandboxService(path.join(tmpDir('sandboxes'), '.lab-sandboxes'));
    const metricsService = new MetricsService(path.join(tmpDir('metrics'), 'metrics.db'));
    const runner = new RunnerService(sandboxService, metricsService, new DiffService(), { cliCwd, cliPath });
    return { runner, sandboxService };
  }

  async function waitForTerminal(runner: RunnerService, runId: string): Promise<BenchmarkRunResult> {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const run = runner.getRunStatus(runId);
      if (run && (run.status === 'completed' || run.status === 'failed')) return run;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`run ${runId} did not reach a terminal state in time`);
  }

  afterEach(() => {
    delete process.env.FAKE_CLI_FAIL;
    for (const dir of tmpDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
    tmpDirs.length = 0;
  });

  test('records the files the CLI changed in its cwd-anchored shadow workspace', async () => {
    const cliCwd = tmpDir('cwd');
    const archetypePath = createArchetype();
    const { runner, sandboxService } = createRunner(cliCwd);

    const started = await runner.startBenchmark(
      { archetypeId: 'fixture', targetFramework: 'hono', useMockLLM: true },
      archetypePath,
      'express'
    );
    const run = await waitForTerminal(runner, started.runId);

    assert.equal(run.status, 'completed');
    assert.equal(run.buildSuccess, true);
    assert.equal(run.filesModifiedCount, 3);

    const sandboxPath = sandboxService.getSandboxPath(started.runId);
    const byPath = new Map(
      new DiffService().compareDirectories(archetypePath, sandboxPath).map((d) => [d.path, d.status])
    );
    assert.equal(byPath.get('src/app.ts'), 'modified');
    assert.equal(byPath.get('src/routes.ts'), 'added');
    assert.equal(byPath.get('src/legacy.ts'), 'deleted');
    assert.equal(fs.existsSync(path.join(sandboxPath, 'node_modules')), false);

    // The shadow lives under the CLI cwd, never inside the sandbox.
    assert.equal(fs.existsSync(path.join(sandboxPath, '.metamorph')), false);
    assert.equal(fs.readdirSync(path.join(cliCwd, '.metamorph', 'shadow')).length, 1);
  });

  test('marks the run failed and leaves the sandbox untouched when the CLI exits non-zero', async () => {
    process.env.FAKE_CLI_FAIL = '1';
    const cliCwd = tmpDir('cwd');
    const archetypePath = createArchetype();
    const { runner, sandboxService } = createRunner(cliCwd);

    const started = await runner.startBenchmark(
      { archetypeId: 'fixture', targetFramework: 'hono', useMockLLM: true },
      archetypePath,
      'express'
    );
    const run = await waitForTerminal(runner, started.runId);

    assert.equal(run.status, 'failed');
    assert.equal(run.buildSuccess, false);
    assert.equal(run.filesModifiedCount, 0);
    assert.match(run.error ?? '', /swarm exploded/);
    assert.equal(
      new DiffService().compareDirectories(archetypePath, sandboxService.getSandboxPath(started.runId)).length,
      0
    );
  });
});
