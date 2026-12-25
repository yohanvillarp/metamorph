import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import {
  MigrationPlan,
  StateRepository,
  TaskStatus,
  TokenUsageRecord,
  MigrationCostSummary,
  createEmptyMigrationCostSummary,
  AgentRole,
} from '@nikelyh/domain';

interface PlanRow {
  id: string;
  run_id: string;
  target_path: string;
  source_framework: string;
  target_framework: string;
  rules_json: string;
  created_at: string;
  integration_rounds?: number;
  phase?: string;
  outcome?: string | null;
  applied_at?: string | null;
  applied_branch?: string | null;
  package_manager?: string | null;
  is_mock?: number;
}

interface TaskRow {
  plan_id: string;
  file_path: string;
  status: string;
  dependencies_json: string;
  error: string | null;
}

interface EventRow {
  id: number;
  event_name: string;
  payload_json: string;
  timestamp: string;
}

interface TokenUsageRow {
  id: number;
  run_id: string;
  plan_id: string;
  agent_role: string;
  model_id: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: number;
  is_mock?: number;
  timestamp: string;
}

/**
 * Implementation of StateRepository using Node.js built-in node:sqlite.
 * This runs locally on the user's machine to persist the Event Bus and Migration State.
 */
export class SQLiteStateStore implements StateRepository {
  private db: DatabaseSync;

  private closed = false;

  constructor(storageDir: string = '.metamorph') {
    // Ensure the hidden directory exists
    try {
      mkdirSync(storageDir, { recursive: true });
    } catch (e) {
      // Ignore if it already exists
    }

    const dbPath = join(storageDir, 'history.db');
    this.db = new DatabaseSync(dbPath);
    this.initTables();
  }

  /**
   * Closes the underlying database handle so pending writes are flushed to
   * disk before the process exits. Safe to call more than once.
   */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }

  /**
   * Creates the necessary tables if they do not exist.
   */
  private initTables() {
    this.db.exec(`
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
    `);
    
    // Auto-migrate schema if columns are missing
    try { this.db.exec('ALTER TABLE plans ADD COLUMN run_id TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE plans ADD COLUMN target_path TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE plans ADD COLUMN integration_rounds INTEGER'); } catch (e) {}
    try { this.db.exec('ALTER TABLE plans ADD COLUMN phase TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE plans ADD COLUMN outcome TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE plans ADD COLUMN applied_at TEXT'); } catch (e) {}
    try { this.db.exec('ALTER TABLE plans ADD COLUMN applied_branch TEXT'); } catch (e) {}
    try { this.db.exec("ALTER TABLE plans ADD COLUMN package_manager TEXT DEFAULT 'npm'"); } catch (e) {}
    try { this.db.exec('ALTER TABLE plans ADD COLUMN is_mock INTEGER DEFAULT 0'); } catch (e) {}

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tasks (
        plan_id TEXT,
        file_path TEXT,
        status TEXT,
        dependencies_json TEXT,
        error TEXT,
        PRIMARY KEY (plan_id, file_path),
        FOREIGN KEY (plan_id) REFERENCES plans(id)
      );
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_name TEXT,
        payload_json TEXT,
        timestamp TEXT
      );
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS token_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        agent_role TEXT NOT NULL,
        model_id TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL,
        completion_tokens INTEGER NOT NULL,
        total_tokens INTEGER NOT NULL,
        cost_usd REAL NOT NULL,
        is_mock INTEGER DEFAULT 0,
        timestamp TEXT NOT NULL
      );
    `);

    try { this.db.exec('ALTER TABLE token_usage ADD COLUMN is_mock INTEGER DEFAULT 0'); } catch (e) {}

    try {
      this.db.exec('CREATE INDEX IF NOT EXISTS idx_token_usage_run ON token_usage(run_id);');
    } catch (e) {}
  }

  async savePlan(plan: MigrationPlan): Promise<void> {
    const stmtPlan = this.db.prepare(`
      INSERT OR REPLACE INTO plans (id, run_id, target_path, source_framework, target_framework, rules_json, created_at, integration_rounds, phase, outcome, applied_at, applied_branch, package_manager, is_mock)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    
    stmtPlan.run(
      plan.id,
      plan.runId,
      plan.targetPath || '',
      plan.profile.source,
      plan.profile.target,
      JSON.stringify(plan.profile.rules || []),
      plan.createdAt.toISOString(),
      plan.integrationRounds ?? 0,
      plan.phase || 'files',
      plan.outcome || null,
      plan.appliedAt ? plan.appliedAt.toISOString() : null,
      plan.appliedBranch || null,
      plan.packageManager || 'npm',
      plan.isMock ? 1 : 0
    );

    const stmtTask = this.db.prepare(`
      INSERT OR REPLACE INTO tasks (plan_id, file_path, status, dependencies_json, error)
      VALUES (?, ?, ?, ?, ?)
    `);

    for (const task of plan.tasks) {
      stmtTask.run(
        plan.id,
        task.filePath,
        task.status,
        JSON.stringify(task.dependencies || []),
        task.error || null
      );
    }
  }

  private mapPlan(planRow: PlanRow, taskRows: TaskRow[]): MigrationPlan {
    return {
      id: planRow.id,
      runId: planRow.run_id,
      targetPath: planRow.target_path,
      packageManager: (planRow.package_manager as MigrationPlan['packageManager']) || 'npm',
      profile: {
        source: planRow.source_framework,
        target: planRow.target_framework,
        rules: JSON.parse(planRow.rules_json),
      },
      createdAt: new Date(planRow.created_at),
      integrationRounds: planRow.integration_rounds ?? 0,
      phase: (planRow.phase as MigrationPlan['phase']) || 'files',
      outcome: (planRow.outcome as MigrationPlan['outcome']) || undefined,
      appliedAt: planRow.applied_at ? new Date(planRow.applied_at) : undefined,
      appliedBranch: planRow.applied_branch || undefined,
      isMock: Boolean(planRow.is_mock),
      tasks: taskRows.map((row) => ({
        filePath: row.file_path,
        status: row.status as TaskStatus,
        dependencies: JSON.parse(row.dependencies_json),
        error: row.error || undefined,
      })),
    };
  }

  async getPlan(id: string): Promise<MigrationPlan | null> {
    const stmtPlan = this.db.prepare(`SELECT * FROM plans WHERE id = ?`);
    const planRow = stmtPlan.get(id) as unknown as PlanRow | undefined;

    if (!planRow) {
      return null;
    }

    const stmtTasks = this.db.prepare(`SELECT * FROM tasks WHERE plan_id = ?`);
    const taskRows = stmtTasks.all(id) as unknown as TaskRow[];
    return this.mapPlan(planRow, taskRows);
  }

  async updateTaskStatus(
    planId: string,
    filePath: string,
    status: TaskStatus,
    error?: string
  ): Promise<void> {
    const stmt = this.db.prepare(`
      INSERT INTO tasks (plan_id, file_path, status, error, dependencies_json)
      VALUES (?, ?, ?, ?, '[]')
      ON CONFLICT(plan_id, file_path) DO UPDATE 
      SET status = excluded.status, error = excluded.error
    `);
    stmt.run(planId, filePath, status, error || null);
  }

  async logEvent(eventName: string, payload: Record<string, unknown>): Promise<{ id: number; timestamp: Date }> {
    const timestamp = new Date();
    const stmt = this.db.prepare(`
      INSERT INTO events (event_name, payload_json, timestamp)
      VALUES (?, ?, ?)
    `);
    const result = stmt.run(eventName, JSON.stringify(payload), timestamp.toISOString());
    return { id: Number(result.lastInsertRowid), timestamp };
  }

  async getAllPlans(): Promise<MigrationPlan[]> {
    const stmtPlans = this.db.prepare(`SELECT * FROM plans ORDER BY created_at DESC`);
    const planRows = stmtPlans.all() as unknown as PlanRow[];

    const stmtTasks = this.db.prepare(`SELECT * FROM tasks`);
    const taskRows = stmtTasks.all() as unknown as TaskRow[];

    return planRows.map((planRow) => {
      const planTasks = taskRows.filter((t) => t.plan_id === planRow.id);
      return this.mapPlan(planRow, planTasks);
    });
  }

  async getEvents(): Promise<Array<{ id: number; eventName: string; payload: Record<string, unknown>; timestamp: Date }>> {
    const stmt = this.db.prepare(`SELECT * FROM events ORDER BY id DESC LIMIT 2000`);
    const rows = stmt.all() as unknown as EventRow[];
    return rows.map((row) => ({
      id: row.id,
      eventName: row.event_name,
      payload: JSON.parse(row.payload_json),
      timestamp: new Date(row.timestamp),
    }));
  }

  async recordTokenUsage(record: TokenUsageRecord): Promise<void> {
    const stmt = this.db.prepare(`
      INSERT INTO token_usage (run_id, plan_id, agent_role, model_id, prompt_tokens, completion_tokens, total_tokens, cost_usd, is_mock, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const timestamp = (record.timestamp || new Date()).toISOString();
    stmt.run(
      record.runId,
      record.planId,
      record.agentRole,
      record.modelId,
      record.promptTokens,
      record.completionTokens,
      record.totalTokens,
      record.costUsd,
      record.isMock ? 1 : 0,
      timestamp
    );
  }

  async getCostSummary(runId: string): Promise<MigrationCostSummary> {
    const stmt = this.db.prepare(`
      SELECT * FROM token_usage WHERE run_id = ? ORDER BY id ASC
    `);
    const rows = stmt.all(runId) as unknown as TokenUsageRow[];

    const planId = rows.length > 0 ? rows[0].plan_id : '';
    const summary = createEmptyMigrationCostSummary(runId, planId);
    summary.isMock = rows.some((r) => Boolean(r.is_mock));

    for (const row of rows) {
      summary.totalTokens += row.total_tokens;
      summary.promptTokens += row.prompt_tokens;
      summary.completionTokens += row.completion_tokens;
      summary.totalCostUsd += row.cost_usd;

      const role = row.agent_role as AgentRole;
      if (summary.byAgentRole[role]) {
        summary.byAgentRole[role].tokens += row.total_tokens;
        summary.byAgentRole[role].promptTokens += row.prompt_tokens;
        summary.byAgentRole[role].completionTokens += row.completion_tokens;
        summary.byAgentRole[role].costUsd += row.cost_usd;
        summary.byAgentRole[role].executions += 1;
      }

      if (!summary.byModel[row.model_id]) {
        summary.byModel[row.model_id] = {
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          costUsd: 0,
        };
      }
      summary.byModel[row.model_id].promptTokens += row.prompt_tokens;
      summary.byModel[row.model_id].completionTokens += row.completion_tokens;
      summary.byModel[row.model_id].totalTokens += row.total_tokens;
      summary.byModel[row.model_id].costUsd += row.cost_usd;
    }

    summary.totalCostUsd = Math.round(summary.totalCostUsd * 1_000_000) / 1_000_000;
    return summary;
  }

  async reset(): Promise<void> {
    this.db.exec(`DELETE FROM tasks`);
    this.db.exec(`DELETE FROM plans`);
    this.db.exec(`DELETE FROM events`);
    this.db.exec(`DELETE FROM token_usage`);
  }
}
