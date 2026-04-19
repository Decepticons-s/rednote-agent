// ============================================================
// Storage — SQLite 数据库封装
// ============================================================

import Database from 'better-sqlite3';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import type {
  Workspace, BrandProfile, Product, ResearchSource, Topic,
  Draft, Asset, PublishJob, AuditEvent, AuditEventType,
  AccountGroup, Account, AccountSessionData, LoginStatusType,
} from '@rednote/shared';
import { generateId, now } from '@rednote/shared';

const MIGRATIONS = [
  // v1: 核心表
  `CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS brand_profiles (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    positioning TEXT DEFAULT '',
    tone TEXT DEFAULT '',
    persona TEXT DEFAULT '',
    target_audience TEXT DEFAULT '',
    forbidden_words TEXT DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    selling_points TEXT DEFAULT '[]',
    price TEXT,
    target_users TEXT DEFAULT '',
    restrictions TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
  )`,
  `CREATE TABLE IF NOT EXISTS research_sources (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    type TEXT NOT NULL,
    platform TEXT NOT NULL,
    url TEXT,
    title TEXT,
    content TEXT,
    author TEXT,
    metrics TEXT,
    raw_data TEXT,
    collected_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
  )`,
  `CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    topic_id TEXT,
    platform TEXT NOT NULL,
    content_type TEXT NOT NULL DEFAULT 'note',
    titles TEXT DEFAULT '[]',
    body TEXT DEFAULT '',
    hashtags TEXT DEFAULT '[]',
    cover_text TEXT,
    images_suggestions TEXT DEFAULT '[]',
    comment_guide TEXT,
    source_ids TEXT DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'draft',
    qa_result TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
  )`,
  `CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    draft_id TEXT,
    type TEXT NOT NULL,
    file_path TEXT NOT NULL,
    description TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
  )`,
  `CREATE TABLE IF NOT EXISTS publish_jobs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    draft_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    account_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft_ready',
    attempts TEXT DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
  )`,
  `CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    type TEXT NOT NULL,
    actor TEXT NOT NULL,
    detail TEXT NOT NULL,
    metadata TEXT,
    timestamp TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_workspace ON audit_events(workspace_id)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_events(timestamp)`,
  `CREATE INDEX IF NOT EXISTS idx_drafts_workspace ON drafts(workspace_id)`,
  `CREATE INDEX IF NOT EXISTS idx_research_workspace ON research_sources(workspace_id)`,
  // v2: topics 表
  `CREATE TABLE IF NOT EXISTS topics (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    brief_id TEXT NOT NULL,
    title TEXT NOT NULL,
    angle TEXT DEFAULT '',
    rationale TEXT DEFAULT '',
    source_refs TEXT DEFAULT '[]',
    selected INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_topics_workspace ON topics(workspace_id)`,
  // v4: 多账号管理
  `CREATE TABLE IF NOT EXISTS account_groups (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    color TEXT DEFAULT '#4a9d7c',
    sort_order INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
  )`,
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'xiaohongshu',
    xhs_user_id TEXT,
    xhs_username TEXT,
    avatar_url TEXT,
    persona TEXT DEFAULT '',
    tone TEXT DEFAULT '',
    is_default INTEGER DEFAULT 0,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (group_id) REFERENCES account_groups(id),
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
  )`,
  `CREATE TABLE IF NOT EXISTS account_sessions (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL UNIQUE,
    cookies TEXT NOT NULL DEFAULT '[]',
    local_storage TEXT,
    login_status TEXT DEFAULT 'unknown',
    xhs_username TEXT,
    last_checked_at TEXT,
    expires_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (account_id) REFERENCES accounts(id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_accounts_group ON accounts(group_id)`,
  `CREATE INDEX IF NOT EXISTS idx_accounts_workspace ON accounts(workspace_id)`,
];

export class StorageService {
  private db: Database.Database;

  constructor(dataDir?: string) {
    const dir = dataDir ?? resolve(process.cwd(), 'data');
    mkdirSync(dir, { recursive: true });
    const dbPath = resolve(dir, 'rednote.db');
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
  }

  private migrate(): void {
    for (const sql of MIGRATIONS) {
      this.db.exec(sql);
    }
    // --- Incremental migrations ---
    this.safeAlter(`ALTER TABLE research_sources ADD COLUMN bookmarked INTEGER NOT NULL DEFAULT 0`);
    // v4: 多账号 — 给现有表加 group_id / account_id
    this.safeAlter(`ALTER TABLE brand_profiles ADD COLUMN group_id TEXT`);
    this.safeAlter(`ALTER TABLE products ADD COLUMN group_id TEXT`);
    this.safeAlter(`ALTER TABLE research_sources ADD COLUMN group_id TEXT`);
    this.safeAlter(`ALTER TABLE topics ADD COLUMN group_id TEXT`);
    this.safeAlter(`ALTER TABLE drafts ADD COLUMN account_id TEXT`);
    // 自动创建默认业务线和默认账号（如果尚未创建）
    this.ensureDefaultGroupAndAccount();
  }

  private safeAlter(sql: string): void {
    try { this.db.exec(sql); } catch { /* column already exists */ }
  }

  /**
   * 确保存在至少一个业务线（仅首次运行时创建），并迁移无归属的历史数据
   */
  private ensureDefaultGroupAndAccount(): void {
    const ws = this.db.prepare(`SELECT id FROM workspaces ORDER BY created_at ASC LIMIT 1`).get() as { id: string } | undefined;
    if (!ws) return; // 还没有 workspace，跳过

    // 只在完全没有业务线时才创建默认组
    let firstGroup = this.db.prepare(
      `SELECT id FROM account_groups WHERE workspace_id = ? ORDER BY sort_order ASC LIMIT 1`,
    ).get(ws.id) as { id: string } | undefined;

    if (!firstGroup) {
      const groupId = generateId();
      const ts = now();
      this.db.prepare(
        `INSERT INTO account_groups (id, workspace_id, name, description, color, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(groupId, ws.id, '默认业务线', '自动创建的默认业务线', '#4a9d7c', 0, ts, ts);
      firstGroup = { id: groupId };
    }

    // 将无归属的历史数据迁移到第一个组
    this.db.prepare(`UPDATE brand_profiles SET group_id = ? WHERE group_id IS NULL`).run(firstGroup.id);
    this.db.prepare(`UPDATE products SET group_id = ? WHERE group_id IS NULL`).run(firstGroup.id);
    this.db.prepare(`UPDATE research_sources SET group_id = ? WHERE group_id IS NULL`).run(firstGroup.id);
    this.db.prepare(`UPDATE topics SET group_id = ? WHERE group_id IS NULL`).run(firstGroup.id);

    // 将无归属的草稿迁移到第一个账号（如果有的话）
    const firstAccount = this.db.prepare(
      `SELECT id FROM accounts WHERE workspace_id = ? ORDER BY created_at ASC LIMIT 1`,
    ).get(ws.id) as { id: string } | undefined;
    if (firstAccount) {
      this.db.prepare(`UPDATE drafts SET account_id = ? WHERE account_id IS NULL`).run(firstAccount.id);
    }
  }

  // ---- Workspace ----

  createWorkspace(name: string): Workspace {
    const ws: Workspace = { id: generateId(), name, createdAt: now(), updatedAt: now() };
    this.db.prepare(
      `INSERT INTO workspaces (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`,
    ).run(ws.id, ws.name, ws.createdAt, ws.updatedAt);
    return ws;
  }

  getWorkspace(id: string): Workspace | null {
    const row = this.db.prepare(`SELECT * FROM workspaces WHERE id = ?`).get(id) as Record<string, string> | undefined;
    if (!row) return null;
    return { id: row['id'], name: row['name'], createdAt: row['created_at'], updatedAt: row['updated_at'] };
  }

  getDefaultWorkspace(): Workspace {
    const row = this.db.prepare(`SELECT * FROM workspaces ORDER BY created_at ASC LIMIT 1`).get() as Record<string, string> | undefined;
    if (row) {
      return { id: row['id'], name: row['name'], createdAt: row['created_at'], updatedAt: row['updated_at'] };
    }
    return this.createWorkspace('默认工作区');
  }

  // ---- BrandProfile ----

  saveBrandProfile(profile: BrandProfile): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO brand_profiles
      (id, workspace_id, name, positioning, tone, persona, target_audience, forbidden_words, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      profile.id, profile.workspaceId, profile.name,
      profile.positioning, profile.tone, profile.persona,
      profile.targetAudience, JSON.stringify(profile.forbiddenWords),
      profile.createdAt, profile.updatedAt,
    );
  }

  getBrandProfile(workspaceId: string): BrandProfile | null {
    const row = this.db.prepare(
      `SELECT * FROM brand_profiles WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 1`,
    ).get(workspaceId) as Record<string, string> | undefined;
    if (!row) return null;
    return {
      id: row['id'], workspaceId: row['workspace_id'], name: row['name'],
      positioning: row['positioning'], tone: row['tone'], persona: row['persona'],
      targetAudience: row['target_audience'],
      forbiddenWords: JSON.parse(row['forbidden_words']),
      createdAt: row['created_at'], updatedAt: row['updated_at'],
    };
  }

  // ---- Product ----

  saveProduct(product: Product): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO products
      (id, workspace_id, name, selling_points, price, target_users, restrictions, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      product.id, product.workspaceId, product.name,
      JSON.stringify(product.sellingPoints), product.price ?? null,
      product.targetUsers, product.restrictions ?? null,
      product.createdAt, product.updatedAt,
    );
  }

  getProduct(workspaceId: string): Product | null {
    const row = this.db.prepare(
      `SELECT * FROM products WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 1`,
    ).get(workspaceId) as Record<string, string> | undefined;
    if (!row) return null;
    return {
      id: row['id'], workspaceId: row['workspace_id'], name: row['name'],
      sellingPoints: JSON.parse(row['selling_points']),
      price: row['price'] ?? undefined,
      targetUsers: row['target_users'],
      restrictions: row['restrictions'] ?? undefined,
      createdAt: row['created_at'], updatedAt: row['updated_at'],
    };
  }

  // ---- ResearchSource ----

  saveResearchSource(source: ResearchSource & { groupId?: string }): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO research_sources
      (id, workspace_id, type, platform, url, title, content, author, metrics, raw_data, collected_at, group_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      source.id, source.workspaceId, source.type, source.platform,
      source.url ?? null, source.title ?? null, source.content ?? null,
      source.author ?? null, source.metrics ? JSON.stringify(source.metrics) : null,
      source.rawData ? JSON.stringify(source.rawData) : null,
      source.collectedAt,
      source.groupId ?? null,
    );
  }

  getResearchSources(workspaceId: string, limit: number = 200, groupId?: string): ResearchSource[] {
    const sql = groupId
      ? `SELECT * FROM research_sources WHERE workspace_id = ? AND group_id = ? ORDER BY collected_at DESC LIMIT ?`
      : `SELECT * FROM research_sources WHERE workspace_id = ? ORDER BY collected_at DESC LIMIT ?`;
    const params = groupId ? [workspaceId, groupId, limit] : [workspaceId, limit];
    const rows = this.db.prepare(sql).all(...params) as Record<string, string>[];
    return rows.map((row) => ({
      id: row['id'], workspaceId: row['workspace_id'],
      type: row['type'] as ResearchSource['type'],
      platform: row['platform'] as ResearchSource['platform'],
      url: row['url'] ?? undefined, title: row['title'] ?? undefined,
      content: row['content'] ?? undefined, author: row['author'] ?? undefined,
      metrics: row['metrics'] ? JSON.parse(row['metrics']) : undefined,
      rawData: row['raw_data'] ? JSON.parse(row['raw_data']) : undefined,
      collectedAt: row['collected_at'],
      bookmarked: row['bookmarked'] === '1' || (row['bookmarked'] as unknown) === 1,
    }));
  }

  toggleSourceBookmark(id: string, bookmarked: boolean): void {
    this.db.prepare(
      `UPDATE research_sources SET bookmarked = ? WHERE id = ?`,
    ).run(bookmarked ? 1 : 0, id);
  }

  // ---- Topic ----

  saveTopic(workspaceId: string, topic: Topic, groupId?: string): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO topics
      (id, workspace_id, brief_id, title, angle, rationale, source_refs, selected, created_at, group_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      topic.id, workspaceId, topic.briefId, topic.title,
      topic.angle, topic.rationale,
      JSON.stringify(topic.sourceRefs), topic.selected ? 1 : 0,
      now(), groupId ?? null,
    );
  }

  saveTopics(workspaceId: string, topics: Topic[], groupId?: string): void {
    const insert = this.db.prepare(`
      INSERT OR REPLACE INTO topics
      (id, workspace_id, brief_id, title, angle, rationale, source_refs, selected, created_at, group_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const ts = now();
    const transaction = this.db.transaction(() => {
      for (const topic of topics) {
        insert.run(
          topic.id, workspaceId, topic.briefId, topic.title,
          topic.angle, topic.rationale,
          JSON.stringify(topic.sourceRefs), topic.selected ? 1 : 0, ts,
          groupId ?? null,
        );
      }
    });
    transaction();
  }

  getTopics(workspaceId: string, limit: number = 50, groupId?: string): Topic[] {
    const sql = groupId
      ? `SELECT * FROM topics WHERE workspace_id = ? AND group_id = ? ORDER BY created_at DESC LIMIT ?`
      : `SELECT * FROM topics WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?`;
    const params = groupId ? [workspaceId, groupId, limit] : [workspaceId, limit];
    const rows = this.db.prepare(sql).all(...params) as Record<string, string>[];
    return rows.map((row) => ({
      id: row['id'],
      briefId: row['brief_id'],
      title: row['title'],
      angle: row['angle'] ?? '',
      rationale: row['rationale'] ?? '',
      sourceRefs: JSON.parse(row['source_refs'] || '[]'),
      selected: row['selected'] === '1' || row['selected'] === 1 as unknown as string,
    }));
  }

  // ---- Draft ----

  saveDraft(draft: Draft & { accountId?: string }): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO drafts
      (id, workspace_id, topic_id, platform, content_type, titles, body, hashtags,
       cover_text, images_suggestions, comment_guide, source_ids, status, qa_result,
       created_at, updated_at, account_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      draft.id, draft.workspaceId, draft.topicId ?? null,
      draft.platform, draft.contentType,
      JSON.stringify(draft.titles), draft.body, JSON.stringify(draft.hashtags),
      draft.coverText ?? null, JSON.stringify(draft.imagesSuggestions ?? []),
      draft.commentGuide ?? null, JSON.stringify(draft.sourceIds),
      draft.status, draft.qaResult ? JSON.stringify(draft.qaResult) : null,
      draft.createdAt, draft.updatedAt,
      draft.accountId ?? null,
    );
  }

  getDraft(id: string): Draft | null {
    const row = this.db.prepare(`SELECT * FROM drafts WHERE id = ?`).get(id) as Record<string, string> | undefined;
    if (!row) return null;
    return this.rowToDraft(row);
  }

  getDrafts(workspaceId: string, accountId?: string): Draft[] {
    const sql = accountId
      ? `SELECT * FROM drafts WHERE workspace_id = ? AND account_id = ? ORDER BY updated_at DESC`
      : `SELECT * FROM drafts WHERE workspace_id = ? ORDER BY updated_at DESC`;
    const params = accountId ? [workspaceId, accountId] : [workspaceId];
    const rows = this.db.prepare(sql).all(...params) as Record<string, string>[];
    return rows.map((r) => this.rowToDraft(r));
  }

  private rowToDraft(row: Record<string, string>): Draft {
    return {
      id: row['id'], workspaceId: row['workspace_id'],
      topicId: row['topic_id'] ?? undefined,
      platform: row['platform'] as Draft['platform'],
      contentType: row['content_type'] as Draft['contentType'],
      titles: JSON.parse(row['titles']),
      body: row['body'], hashtags: JSON.parse(row['hashtags']),
      coverText: row['cover_text'] ?? undefined,
      imagesSuggestions: JSON.parse(row['images_suggestions'] || '[]'),
      commentGuide: row['comment_guide'] ?? undefined,
      sourceIds: JSON.parse(row['source_ids']),
      status: row['status'] as Draft['status'],
      qaResult: row['qa_result'] ? JSON.parse(row['qa_result']) : undefined,
      createdAt: row['created_at'], updatedAt: row['updated_at'],
    };
  }

  deleteDraft(id: string): boolean {
    const result = this.db.prepare(`DELETE FROM drafts WHERE id = ?`).run(id);
    return result.changes > 0;
  }

  updateDraftStatus(id: string, status: string): boolean {
    const result = this.db.prepare(
      `UPDATE drafts SET status = ?, updated_at = ? WHERE id = ?`,
    ).run(status, now(), id);
    return result.changes > 0;
  }

  saveAsset(asset: Asset): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO assets
      (id, workspace_id, draft_id, type, file_path, description, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      asset.id,
      asset.workspaceId,
      asset.draftId ?? null,
      asset.type,
      asset.filePath,
      asset.description ?? null,
      asset.createdAt,
    );
  }

  getAssetsByDraft(workspaceId: string, draftId: string): Asset[] {
    const rows = this.db.prepare(`
      SELECT * FROM assets
      WHERE workspace_id = ? AND draft_id = ?
      ORDER BY created_at ASC
    `).all(workspaceId, draftId) as Record<string, string>[];

    return rows.map((row) => ({
      id: row['id'],
      workspaceId: row['workspace_id'],
      draftId: row['draft_id'] ?? undefined,
      type: row['type'] as Asset['type'],
      filePath: row['file_path'],
      description: row['description'] ?? undefined,
      createdAt: row['created_at'],
    }));
  }

  // ---- AuditEvent ----

  logAudit(workspaceId: string, type: AuditEventType, actor: 'agent' | 'user', detail: string, metadata?: Record<string, unknown>): void {
    this.db.prepare(`
      INSERT INTO audit_events (id, workspace_id, type, actor, detail, metadata, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(generateId(), workspaceId, type, actor, detail, metadata ? JSON.stringify(metadata) : null, now());
  }

  getAuditEvents(workspaceId: string, limit: number = 100): AuditEvent[] {
    const rows = this.db.prepare(
      `SELECT * FROM audit_events WHERE workspace_id = ? ORDER BY timestamp DESC LIMIT ?`,
    ).all(workspaceId, limit) as Record<string, string>[];
    return rows.map((row) => ({
      id: row['id'], workspaceId: row['workspace_id'],
      type: row['type'] as AuditEventType,
      actor: row['actor'] as 'agent' | 'user',
      detail: row['detail'],
      metadata: row['metadata'] ? JSON.parse(row['metadata']) : undefined,
      timestamp: row['timestamp'],
    }));
  }

  // ---- AccountGroup (业务线) ----

  createAccountGroup(workspaceId: string, name: string, description?: string, color?: string): AccountGroup {
    const group: AccountGroup = {
      id: generateId(), workspaceId, name,
      description: description ?? '', color: color ?? '#4a9d7c',
      sortOrder: 0, createdAt: now(), updatedAt: now(),
    };
    this.db.prepare(`
      INSERT INTO account_groups (id, workspace_id, name, description, color, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(group.id, group.workspaceId, group.name, group.description, group.color, group.sortOrder, group.createdAt, group.updatedAt);
    return group;
  }

  getAccountGroups(workspaceId: string): AccountGroup[] {
    const rows = this.db.prepare(
      `SELECT * FROM account_groups WHERE workspace_id = ? ORDER BY sort_order ASC, created_at ASC`,
    ).all(workspaceId) as Record<string, string>[];
    return rows.map((row) => ({
      id: row['id'], workspaceId: row['workspace_id'], name: row['name'],
      description: row['description'] ?? '', color: row['color'] ?? '#4a9d7c',
      sortOrder: Number(row['sort_order'] ?? 0),
      createdAt: row['created_at'], updatedAt: row['updated_at'],
    }));
  }

  updateAccountGroup(id: string, updates: Partial<Pick<AccountGroup, 'name' | 'description' | 'color'>>): boolean {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (updates.name !== undefined) { sets.push('name = ?'); vals.push(updates.name); }
    if (updates.description !== undefined) { sets.push('description = ?'); vals.push(updates.description); }
    if (updates.color !== undefined) { sets.push('color = ?'); vals.push(updates.color); }
    if (sets.length === 0) return false;
    sets.push('updated_at = ?'); vals.push(now());
    vals.push(id);
    const result = this.db.prepare(`UPDATE account_groups SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    return result.changes > 0;
  }

  deleteAccountGroup(id: string): boolean {
    // 检查是否还有关联账号
    const count = this.db.prepare(`SELECT COUNT(*) as cnt FROM accounts WHERE group_id = ?`).get(id) as { cnt: number };
    if (count.cnt > 0) return false; // 有账号时不允许删除
    const result = this.db.prepare(`DELETE FROM account_groups WHERE id = ?`).run(id);
    return result.changes > 0;
  }

  // ---- Account (账号) ----

  createAccount(groupId: string, workspaceId: string, name: string, persona?: string, tone?: string): Account {
    const account: Account = {
      id: generateId(), groupId, workspaceId, name,
      platform: 'xiaohongshu', persona: persona ?? '', tone: tone ?? '',
      isDefault: false, sortOrder: 0, createdAt: now(), updatedAt: now(),
    };
    this.db.prepare(`
      INSERT INTO accounts (id, group_id, workspace_id, name, platform, persona, tone, is_default, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(account.id, account.groupId, account.workspaceId, account.name, account.platform,
      account.persona, account.tone, 0, account.sortOrder, account.createdAt, account.updatedAt);
    return account;
  }

  getAccounts(workspaceId: string, groupId?: string): Account[] {
    const sql = groupId
      ? `SELECT * FROM accounts WHERE workspace_id = ? AND group_id = ? ORDER BY sort_order ASC, created_at ASC`
      : `SELECT * FROM accounts WHERE workspace_id = ? ORDER BY sort_order ASC, created_at ASC`;
    const params = groupId ? [workspaceId, groupId] : [workspaceId];
    const rows = this.db.prepare(sql).all(...params) as Record<string, string>[];
    return rows.map((row) => this.rowToAccount(row));
  }

  getAccount(id: string): Account | null {
    const row = this.db.prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as Record<string, string> | undefined;
    if (!row) return null;
    return this.rowToAccount(row);
  }

  getDefaultAccount(workspaceId: string): Account | null {
    const row = this.db.prepare(
      `SELECT * FROM accounts WHERE workspace_id = ? AND is_default = 1 LIMIT 1`,
    ).get(workspaceId) as Record<string, string> | undefined;
    if (!row) {
      // 没有默认账号，返回第一个
      const first = this.db.prepare(
        `SELECT * FROM accounts WHERE workspace_id = ? ORDER BY created_at ASC LIMIT 1`,
      ).get(workspaceId) as Record<string, string> | undefined;
      return first ? this.rowToAccount(first) : null;
    }
    return this.rowToAccount(row);
  }

  updateAccount(id: string, updates: Partial<Pick<Account, 'name' | 'persona' | 'tone' | 'xhsUserId' | 'xhsUsername' | 'avatarUrl'>>): boolean {
    const sets: string[] = [];
    const vals: unknown[] = [];
    if (updates.name !== undefined) { sets.push('name = ?'); vals.push(updates.name); }
    if (updates.persona !== undefined) { sets.push('persona = ?'); vals.push(updates.persona); }
    if (updates.tone !== undefined) { sets.push('tone = ?'); vals.push(updates.tone); }
    if (updates.xhsUserId !== undefined) { sets.push('xhs_user_id = ?'); vals.push(updates.xhsUserId); }
    if (updates.xhsUsername !== undefined) { sets.push('xhs_username = ?'); vals.push(updates.xhsUsername); }
    if (updates.avatarUrl !== undefined) { sets.push('avatar_url = ?'); vals.push(updates.avatarUrl); }
    if (sets.length === 0) return false;
    sets.push('updated_at = ?'); vals.push(now());
    vals.push(id);
    const result = this.db.prepare(`UPDATE accounts SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    return result.changes > 0;
  }

  deleteAccount(id: string): boolean {
    // 删除关联的 session
    this.db.prepare(`DELETE FROM account_sessions WHERE account_id = ?`).run(id);
    const result = this.db.prepare(`DELETE FROM accounts WHERE id = ?`).run(id);
    return result.changes > 0;
  }

  private rowToAccount(row: Record<string, string>): Account {
    return {
      id: row['id'], groupId: row['group_id'], workspaceId: row['workspace_id'],
      name: row['name'], platform: (row['platform'] ?? 'xiaohongshu') as Account['platform'],
      xhsUserId: row['xhs_user_id'] ?? undefined,
      xhsUsername: row['xhs_username'] ?? undefined,
      avatarUrl: row['avatar_url'] ?? undefined,
      persona: row['persona'] ?? '', tone: row['tone'] ?? '',
      isDefault: row['is_default'] === '1' || (row['is_default'] as unknown) === 1,
      sortOrder: Number(row['sort_order'] ?? 0),
      createdAt: row['created_at'], updatedAt: row['updated_at'],
    };
  }

  // ---- AccountSession (登录态) ----

  saveAccountSession(accountId: string, cookies: string, localStorage?: string, username?: string): void {
    const existing = this.db.prepare(
      `SELECT id FROM account_sessions WHERE account_id = ?`,
    ).get(accountId) as { id: string } | undefined;

    const ts = now();
    if (existing) {
      this.db.prepare(`
        UPDATE account_sessions
        SET cookies = ?, local_storage = ?, login_status = 'logged_in',
            xhs_username = ?, last_checked_at = ?, updated_at = ?
        WHERE account_id = ?
      `).run(cookies, localStorage ?? null, username ?? null, ts, ts, accountId);
    } else {
      this.db.prepare(`
        INSERT INTO account_sessions
        (id, account_id, cookies, local_storage, login_status, xhs_username, last_checked_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'logged_in', ?, ?, ?, ?)
      `).run(generateId(), accountId, cookies, localStorage ?? null, username ?? null, ts, ts, ts);
    }

    // 同步用户名到 accounts 表
    if (username) {
      this.db.prepare(`UPDATE accounts SET xhs_username = ?, updated_at = ? WHERE id = ?`).run(username, ts, accountId);
    }
  }

  getAccountSession(accountId: string): AccountSessionData | null {
    const row = this.db.prepare(
      `SELECT * FROM account_sessions WHERE account_id = ?`,
    ).get(accountId) as Record<string, string> | undefined;
    if (!row) return null;
    return {
      id: row['id'], accountId: row['account_id'],
      cookies: row['cookies'] ?? '[]',
      localStorage: row['local_storage'] ?? undefined,
      loginStatus: (row['login_status'] ?? 'unknown') as LoginStatusType,
      xhsUsername: row['xhs_username'] ?? undefined,
      lastCheckedAt: row['last_checked_at'] ?? undefined,
      expiresAt: row['expires_at'] ?? undefined,
      createdAt: row['created_at'], updatedAt: row['updated_at'],
    };
  }

  updateSessionStatus(accountId: string, status: LoginStatusType): void {
    this.db.prepare(
      `UPDATE account_sessions SET login_status = ?, last_checked_at = ?, updated_at = ? WHERE account_id = ?`,
    ).run(status, now(), now(), accountId);
  }

  deleteAccountSession(accountId: string): void {
    this.db.prepare(`DELETE FROM account_sessions WHERE account_id = ?`).run(accountId);
  }

  // ---- BrandProfile (按 groupId 查询) ----

  getBrandProfileByGroup(groupId: string): BrandProfile | null {
    const row = this.db.prepare(
      `SELECT * FROM brand_profiles WHERE group_id = ? ORDER BY created_at DESC LIMIT 1`,
    ).get(groupId) as Record<string, string> | undefined;
    if (!row) return null;
    return {
      id: row['id'], workspaceId: row['workspace_id'], name: row['name'],
      positioning: row['positioning'], tone: row['tone'], persona: row['persona'],
      targetAudience: row['target_audience'],
      forbiddenWords: JSON.parse(row['forbidden_words']),
      createdAt: row['created_at'], updatedAt: row['updated_at'],
    };
  }

  getProductByGroup(groupId: string): Product | null {
    const row = this.db.prepare(
      `SELECT * FROM products WHERE group_id = ? ORDER BY created_at DESC LIMIT 1`,
    ).get(groupId) as Record<string, string> | undefined;
    if (!row) return null;
    return {
      id: row['id'], workspaceId: row['workspace_id'], name: row['name'],
      sellingPoints: JSON.parse(row['selling_points']),
      price: row['price'] ?? undefined,
      targetUsers: row['target_users'],
      restrictions: row['restrictions'] ?? undefined,
      createdAt: row['created_at'], updatedAt: row['updated_at'],
    };
  }

  saveBrandProfileForGroup(profile: BrandProfile, groupId: string): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO brand_profiles
      (id, workspace_id, name, positioning, tone, persona, target_audience, forbidden_words, created_at, updated_at, group_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      profile.id, profile.workspaceId, profile.name,
      profile.positioning, profile.tone, profile.persona,
      profile.targetAudience, JSON.stringify(profile.forbiddenWords),
      profile.createdAt, profile.updatedAt, groupId,
    );
  }

  saveProductForGroup(product: Product, groupId: string): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO products
      (id, workspace_id, name, selling_points, price, target_users, restrictions, created_at, updated_at, group_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      product.id, product.workspaceId, product.name,
      JSON.stringify(product.sellingPoints), product.price ?? null,
      product.targetUsers, product.restrictions ?? null,
      product.createdAt, product.updatedAt, groupId,
    );
  }

  // ---- Review (跨业务线审核) ----

  getReviewDrafts(workspaceId: string, filters?: {
    date?: 'today' | 'week' | 'all';
    groupId?: string;
    risk?: string;
  }): Array<Draft & { accountId: string; accountName: string; accountXhsUsername: string; groupId: string; groupName: string; groupColor: string }> {
    let sql = `
      SELECT d.*, a.name AS account_name, a.xhs_username AS account_xhs_username,
             a.group_id, g.name AS group_name, g.color AS group_color
      FROM drafts d
      LEFT JOIN accounts a ON d.account_id = a.id
      LEFT JOIN account_groups g ON a.group_id = g.id
      WHERE d.workspace_id = ? AND d.status = 'draft'
    `;
    const params: unknown[] = [workspaceId];

    if (filters?.groupId) {
      sql += ` AND a.group_id = ?`;
      params.push(filters.groupId);
    }

    if (filters?.date === 'today') {
      sql += ` AND d.created_at >= date('now', 'start of day')`;
    } else if (filters?.date === 'week') {
      sql += ` AND d.created_at >= date('now', '-7 days')`;
    }

    sql += ` ORDER BY d.created_at DESC`;

    const rows = this.db.prepare(sql).all(...params) as Record<string, string>[];

    return rows.map(row => {
      const draft = this.rowToDraft(row);
      return {
        ...draft,
        accountId: row['account_id'] ?? '',
        accountName: row['account_name'] ?? '未知账号',
        accountXhsUsername: row['account_xhs_username'] ?? '',
        groupId: row['group_id'] ?? '',
        groupName: row['group_name'] ?? '未知业务线',
        groupColor: row['group_color'] ?? '#666',
      };
    }).filter(d => {
      // Client-side risk filter (qa_result is parsed JSON in the Draft object)
      if (!filters?.risk) return true;
      return d.qaResult?.overallRisk === filters.risk;
    });
  }

  // ---- 关闭 ----

  close(): void {
    this.db.close();
  }
}
