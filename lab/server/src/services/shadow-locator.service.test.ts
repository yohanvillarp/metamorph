import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { ShadowLocatorService } from './shadow-locator.service.js';
import { DiffService } from './diff.service.js';

/** Same DDL the CLI's SQLiteStateStore uses for its plans table. */
const PLANS_DDL = `
  CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY,
    run_id TEXT,
    target_path TEXT,
    source_framework TEXT,
    target_framework TEXT,
    rules_json TEXT,
    created_at TEXT,
    integration_rounds INTEGER DEFAULT 0,
    phase TEXT,
    is_mock INTEGER DEFAULT 0
  );
`;

describe('ShadowLocatorService', () => {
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

  /** Mirrors what the CLI leaves behind in <cwd>/.metamorph after a run. */
  function recordCliRun(cliCwd: string, runId: string, targetPath: string, createdAt: string): string {
    const metamorphDir = path.join(cliCwd, '.metamorph');
    fs.mkdirSync(metamorphDir, { recursive: true });
    const db = new DatabaseSync(path.join(metamorphDir, 'history.db'));
    try {
      db.exec(PLANS_DDL);
      db.prepare(
        `INSERT INTO plans (id, run_id, target_path, source_framework, target_framework, created_at, phase, is_mock)
         VALUES (?, ?, ?, 'express', 'hono', ?, 'files', 1)`
      ).run(`plan_${runId}`, runId, targetPath, createdAt);
    } finally {
      db.close();
    }
    const shadowDir = path.join(metamorphDir, 'shadow', runId);
    fs.mkdirSync(shadowDir, { recursive: true });
    return shadowDir;
  }

  afterEach(() => {
    for (const dir of tmpDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
    tmpDirs.length = 0;
  });

  test('resolves the shadow under the CLI cwd when the sandbox has no .metamorph of its own', () => {
    const cliCwd = tmpDir('cwd');
    const sandboxPath = path.join(tmpDir('sandboxes'), 'bench-1');
    writeFile(path.join(sandboxPath, 'src', 'index.ts'), 'export const a = 1;\n');

    const shadowDir = recordCliRun(cliCwd, 'run_100', sandboxPath, '2026-01-01T00:00:00.000Z');
    writeFile(path.join(shadowDir, 'src', 'index.ts'), 'export const a = 2;\n');

    assert.equal(fs.existsSync(path.join(sandboxPath, '.metamorph')), false);
    assert.equal(new ShadowLocatorService().locate({ cliCwd, sandboxPath }), shadowDir);
  });

  test('picks the run recorded for this sandbox even when another run sorts later', () => {
    const cliCwd = tmpDir('cwd');
    const sandboxes = tmpDir('sandboxes');
    const mine = path.join(sandboxes, 'bench-mine');
    const other = path.join(sandboxes, 'bench-other');
    fs.mkdirSync(mine, { recursive: true });
    fs.mkdirSync(other, { recursive: true });

    const mineShadow = recordCliRun(cliCwd, 'run_100', mine, '2026-01-01T00:00:00.000Z');
    recordCliRun(cliCwd, 'run_200', other, '2026-01-01T00:00:01.000Z');

    assert.equal(new ShadowLocatorService().locate({ cliCwd, sandboxPath: mine }), mineShadow);
  });

  test('falls back to the Shadow: line printed by the CLI when history.db has no plan', () => {
    const cliCwd = tmpDir('cwd');
    const sandboxPath = path.join(tmpDir('sandboxes'), 'bench-1');
    fs.mkdirSync(sandboxPath, { recursive: true });
    const shadowDir = path.join(cliCwd, '.metamorph', 'shadow', 'run_300');
    fs.mkdirSync(shadowDir, { recursive: true });

    const stdout = `Migration dispatched! Plan: plan_x\n\u001b[90mShadow: ${shadowDir}\u001b[39m\nSwarm is executing...\n`;

    assert.equal(new ShadowLocatorService().locate({ cliCwd, sandboxPath, stdout }), shadowDir);
  });

  test('returns null when neither history.db nor stdout point at an existing shadow', () => {
    const cliCwd = tmpDir('cwd');
    const sandboxPath = path.join(tmpDir('sandboxes'), 'bench-1');
    fs.mkdirSync(sandboxPath, { recursive: true });

    const locator = new ShadowLocatorService();
    assert.equal(locator.locate({ cliCwd, sandboxPath }), null);
    assert.equal(
      locator.locate({ cliCwd, sandboxPath, stdout: 'Shadow: /definitely/not/here\n' }),
      null
    );
    assert.equal(locator.syncToSandbox({ cliCwd, sandboxPath }), false);
  });

  test('syncToSandbox mirrors edits, additions and deletions without install or build output', () => {
    const cliCwd = tmpDir('cwd');
    const archetypePath = tmpDir('archetype');
    const sandboxPath = path.join(tmpDir('sandboxes'), 'bench-1');

    writeFile(path.join(archetypePath, 'src', 'app.ts'), 'import express from "express";\n');
    writeFile(path.join(archetypePath, 'src', 'legacy.ts'), 'export const legacy = true;\n');
    writeFile(path.join(archetypePath, 'package.json'), '{"name":"fixture"}\n');
    fs.cpSync(archetypePath, sandboxPath, { recursive: true });

    const shadowDir = recordCliRun(cliCwd, 'run_400', sandboxPath, '2026-01-01T00:00:00.000Z');
    writeFile(path.join(shadowDir, 'src', 'app.ts'), 'import { Hono } from "hono";\n');
    writeFile(path.join(shadowDir, 'src', 'routes.ts'), 'export const routes = [];\n');
    writeFile(path.join(shadowDir, 'package.json'), '{"name":"fixture"}\n');
    writeFile(path.join(shadowDir, 'node_modules', 'hono', 'index.js'), 'module.exports = {};\n');
    writeFile(path.join(shadowDir, '.next', 'build-manifest.json'), '{}\n');
    writeFile(path.join(shadowDir, 'coverage', 'lcov.info'), '\n');

    const diffService = new DiffService();
    assert.equal(diffService.compareDirectories(archetypePath, sandboxPath).length, 0);

    assert.equal(new ShadowLocatorService().syncToSandbox({ cliCwd, sandboxPath }), true);

    const diffs = diffService.compareDirectories(archetypePath, sandboxPath);
    const byPath = new Map(diffs.map((d) => [d.path, d.status]));
    assert.equal(byPath.get('src/app.ts'), 'modified');
    assert.equal(byPath.get('src/routes.ts'), 'added');
    assert.equal(byPath.get('src/legacy.ts'), 'deleted');
    assert.equal(byPath.has('package.json'), false);
    assert.equal(diffs.length, 3);
    assert.equal(fs.existsSync(path.join(sandboxPath, 'node_modules')), false);
    assert.equal(fs.existsSync(path.join(sandboxPath, '.next')), false);
    assert.equal(fs.existsSync(path.join(sandboxPath, 'coverage')), false);
  });
});
