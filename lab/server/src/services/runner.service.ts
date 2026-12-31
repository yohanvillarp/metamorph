import { spawn } from 'node:child_process';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SandboxService } from './sandbox.service.js';
import { DiffService } from './diff.service.js';
import { MetricsService } from './metrics.service.js';
import { ShadowLocatorService } from './shadow-locator.service.js';
import { ProvenanceService } from './provenance.service.js';
import { findMonorepoRoot } from '../utils/monorepo.js';
import type { BenchmarkRunRequest, BenchmarkRunResult } from '../types/index.js';

export interface RunnerServiceOptions {
  /** Directory the CLI is spawned in. The CLI anchors `.metamorph/` here. Defaults to the monorepo root. */
  cliCwd?: string;
  /** Entry point handed to `node`. Defaults to the built CLI inside the monorepo. */
  cliPath?: string;
  shadowLocator?: ShadowLocatorService;
  provenance?: ProvenanceService;
}

export class RunnerService {
  private readonly cliCwd: string;
  private readonly cliPath: string;
  private readonly shadowLocator: ShadowLocatorService;
  private readonly provenance: ProvenanceService;

  constructor(
    private readonly sandboxService: SandboxService,
    private readonly metricsService: MetricsService,
    private readonly diffService: DiffService,
    options: RunnerServiceOptions = {}
  ) {
    const thisDir = dirname(fileURLToPath(import.meta.url));
    const monorepoRoot = findMonorepoRoot(thisDir);
    this.cliCwd = options.cliCwd ?? monorepoRoot;
    this.cliPath = options.cliPath ?? resolve(monorepoRoot, 'packages/@nikelyh/cli/dist/index.js');
    this.shadowLocator = options.shadowLocator ?? new ShadowLocatorService();
    this.provenance = options.provenance ?? new ProvenanceService(monorepoRoot);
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

    const args = [
      this.cliPath,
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

      // The CLI writes its shadow workspace relative to the cwd it was spawned in,
      // not inside the sandbox — resolve it for this run and sync it back to the sandbox.
      const synced = this.shadowLocator.syncToSandbox({
        cliCwd: this.cliCwd,
        sandboxPath,
        stdout,
      });
      if (!synced) {
        console.warn(`[Runner] No shadow workspace found for ${runId}; file diff will be empty.`);
      }

      // Count files modified by comparing sandbox against original archetype
      const diffs = this.diffService.compareDirectories(archetypePath, sandboxPath);
      const filesModifiedCount = diffs.length;

      const errorOutput = stderr.trim() || stdout.slice(-2000);

      // Aggregate token usage the CLI recorded in the history.db anchored to its cwd
      const tokenTotals = this.provenance.collectTokenTotals(
        runId,
        join(this.cliCwd, '.metamorph', 'history.db')
      );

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
      metamorphVersion: this.provenance.resolveMetamorphVersion() ?? req.metamorphVersion,
      targetFramework: req.targetFramework,
      usedMockLLM: Boolean(req.useMockLLM),
    };
  }

  private spawnProcess(command: string, args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: this.cliCwd,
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
