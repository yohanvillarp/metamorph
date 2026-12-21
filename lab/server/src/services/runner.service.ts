import { spawn } from 'node:child_process';
import { resolve, join, dirname } from 'node:path';
import { existsSync, cpSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SandboxService } from './sandbox.service.js';
import { DiffService } from './diff.service.js';
import { MetricsService } from './metrics.service.js';
import { ProvenanceService } from './provenance.service.js';
import { findMonorepoRoot } from '../utils/monorepo.js';
import type { BenchmarkRunRequest, BenchmarkRunResult } from '../types/index.js';

export class RunnerService {
  private readonly monorepoRoot: string;

  constructor(
    private readonly sandboxService: SandboxService,
    private readonly metricsService: MetricsService,
    private readonly diffService: DiffService,
    private readonly provenanceService: ProvenanceService
  ) {
    const thisDir = dirname(fileURLToPath(import.meta.url));
    this.monorepoRoot = findMonorepoRoot(thisDir);
  }

  public async startBenchmark(
    req: BenchmarkRunRequest,
    archetypePath: string,
    sourceFramework: string
  ): Promise<BenchmarkRunResult> {
    const runId = `bench-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const startedAt = new Date().toISOString();

    // 1. Create isolated sandbox
    const sandboxPath = this.sandboxService.createSandbox(runId, archetypePath);

    // 2. Save initial pending record with provenance so even crashed runs carry it
    const initialResult: BenchmarkRunResult = {
      runId,
      archetypeId: req.archetypeId,
      status: 'pending',
      startedAt,
      ...this.provenanceFields(req),
    };
    this.metricsService.saveRun(initialResult);

    // 3. Spawn metamorph in the background — don't block the HTTP response
    this.executeMigration(runId, sandboxPath, archetypePath, sourceFramework, req);

    return initialResult;
  }

  public getRunStatus(runId: string): BenchmarkRunResult | null {
    return this.metricsService.getRunById(runId);
  }

  private async executeMigration(
    runId: string,
    sandboxPath: string,
    archetypePath: string,
    sourceFramework: string,
    req: BenchmarkRunRequest
  ): Promise<void> {
    const startMs = Date.now();

    // Update status to running
    this.metricsService.saveRun({
      runId,
      archetypeId: req.archetypeId,
      status: 'running',
      startedAt: new Date(startMs).toISOString(),
      ...this.provenanceFields(req),
    });

    const cliPath = resolve(this.monorepoRoot, 'packages/@nikelyh/cli/dist/index.js');
    const args = [
      cliPath,
      'run',
      sandboxPath,
      '--from', sourceFramework,
      '--to', req.targetFramework,
    ];

    if (req.useMockLLM) {
      args.push('--mock');
    }

    try {
      const { exitCode, stdout, stderr } = await this.spawnProcess('node', args);

      const durationMs = Date.now() - startMs;
      const completedAt = new Date().toISOString();

      // Metamorph writes to .metamorph/shadow/<runId> — sync results back to lab sandbox
      this.syncShadowToSandbox(sandboxPath);

      // Count files modified by comparing sandbox against original archetype
      const diffs = this.diffService.compareDirectories(archetypePath, sandboxPath);
      const filesModifiedCount = diffs.length;

      const errorOutput = stderr.trim() || stdout.slice(-2000);

      // Aggregate token usage recorded by the spawned CLI for this run
      const tokenTotals = this.provenanceService.collectTokenTotals(runId);

      if (exitCode === 0) {
        this.metricsService.saveRun({
          runId,
          archetypeId: req.archetypeId,
          status: 'completed',
          startedAt: new Date(startMs).toISOString(),
          completedAt,
          durationMs,
          filesModifiedCount,
          buildSuccess: true,
          ...this.provenanceFields(req),
          ...tokenTotals,
        });
      } else {
        this.metricsService.saveRun({
          runId,
          archetypeId: req.archetypeId,
          status: 'failed',
          startedAt: new Date(startMs).toISOString(),
          completedAt,
          durationMs,
          filesModifiedCount,
          buildSuccess: false,
          error: errorOutput.slice(0, 2000) || `Process exited with code ${exitCode}`,
          ...this.provenanceFields(req),
          ...tokenTotals,
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.metricsService.saveRun({
        runId,
        archetypeId: req.archetypeId,
        status: 'failed',
        startedAt: new Date(startMs).toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startMs,
        error: message.slice(0, 2000),
        ...this.provenanceFields(req),
      });
    }
  }

  private provenanceFields(req: BenchmarkRunRequest): Pick<BenchmarkRunResult, 'metamorphVersion' | 'targetFramework' | 'usedMockLLM'> {
    return {
      metamorphVersion: this.provenanceService.resolveMetamorphVersion() ?? req.metamorphVersion,
      targetFramework: req.targetFramework,
      usedMockLLM: Boolean(req.useMockLLM),
    };
  }

  /**
   * Metamorph writes migrated files to .metamorph/shadow/<runId>/ inside the sandbox.
   * Copy the latest shadow run contents back into the sandbox root so diffService
   * can compare against the original archetype.
   */
  private syncShadowToSandbox(sandboxPath: string): void {
    const shadowBase = join(sandboxPath, '.metamorph', 'shadow');
    if (!existsSync(shadowBase)) return;

    const runs = readdirSync(shadowBase).sort();
    const latestRun = runs[runs.length - 1];
    if (!latestRun) return;

    const shadowDir = join(shadowBase, latestRun);
    if (!existsSync(shadowDir)) return;

    cpSync(shadowDir, sandboxPath, { recursive: true, force: true });
  }

  private spawnProcess(command: string, args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: this.monorepoRoot,
        env: { ...process.env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (data: Buffer) => {
        stdout += data.toString();
      });

      child.stderr.on('data', (data: Buffer) => {
        stderr += data.toString();
      });

      child.on('close', (code) => {
        resolve({ exitCode: code ?? 1, stdout, stderr });
      });

      child.on('error', (err) => {
        reject(err);
      });
    });
  }
}
