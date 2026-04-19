// ============================================================
// Agent Orchestrator — 串联完整工作流
// 研究 → 洞察 → 选题 → 草稿 → QA
//
// 使用 bb-browser 管理浏览器和登录态
// ============================================================

import { BBBrowserClient } from '@rednote/browser-runtime';
import { XiaohongshuAdapter } from '@rednote/platform-adapters';
import { ContentEngine } from '@rednote/content-engine';
import { PolicyChecker } from '@rednote/policy';
import { StorageService } from '@rednote/storage';
import type {
  AgentStatus, AgentTaskStatus, BrandProfile, Product,
  ResearchSource, TopicPool, Topic, Draft, QAResult,
} from '@rednote/shared';
import { loadEnv, generateId, now } from '@rednote/shared';

export interface ResearchInput {
  keywords: string[];
  competitorIds?: string[];   // 竞品用户 ID
  noteIds?: string[];         // 参考笔记 ID
  brand: BrandProfile;
  product: Product;
  goal: string;
}

export interface AgentEvents {
  onStatusChange?: (status: AgentStatus) => void;
  onResearchProgress?: (message: string) => void;
  onTopicsGenerated?: (topics: TopicPool) => void;
  onDraftGenerated?: (draft: Draft) => void;
  onQAResult?: (result: QAResult) => void;
  onError?: (error: Error) => void;
}

/**
 * Agent 编排器
 *
 * 核心改动：使用 bb-browser 而非原生 CDP
 * - bb-browser 自动管理 Chrome 实例
 * - 复用用户日常浏览器登录态（小红书免重新登录）
 * - site adapter 返回结构化 JSON，无需 DOM 解析
 */
export class AgentOrchestrator {
  private bb: BBBrowserClient;
  private adapter: XiaohongshuAdapter;
  private engine: ContentEngine;
  private policy: PolicyChecker;
  private storage: StorageService;
  private status: AgentStatus = { status: 'idle' };
  private events: AgentEvents;
  private workspaceId: string;

  constructor(options?: {
    storage?: StorageService;
    events?: AgentEvents;
  }) {
    loadEnv();
    this.bb = new BBBrowserClient();
    this.storage = options?.storage ?? new StorageService();
    this.engine = new ContentEngine();
    this.policy = new PolicyChecker();
    this.events = options?.events ?? {};

    const workspace = this.storage.getDefaultWorkspace();
    this.workspaceId = workspace.id;
    this.adapter = new XiaohongshuAdapter(workspace.id, this.bb);
  }

  // ---- 检查 bb-browser daemon ----

  async checkDaemon(): Promise<boolean> {
    this.setStatus('running', '检查 bb-browser daemon...');
    const running = await this.bb.isRunning();
    if (!running) {
      this.setStatus('waiting_user', '请先在终端运行: bb-browser daemon');
      return false;
    }
    this.log('login_checked', 'bb-browser daemon 已运行');
    this.setStatus('idle');
    return true;
  }

  // ---- 检查登录态 ----

  async checkLogin(): Promise<boolean> {
    this.setStatus('running', '检查小红书登录状态...');
    const profile = await this.adapter.readProfile();
    if (profile) {
      this.log('login_checked', `已登录: ${profile.displayName} (${profile.username})`);
      this.setStatus('idle');
      return true;
    }
    this.setStatus('waiting_user', '请在浏览器登录小红书');
    return false;
  }

  // ---- 完整研究流程 ----

  async research(input: ResearchInput): Promise<{
    sources: ResearchSource[];
    summary: string;
    topicPool: TopicPool;
  }> {
    const allSources: ResearchSource[] = [];

    try {
      this.setStatus('running', '开始研究...');
      this.log('research_started', `关键词: ${input.keywords.join(', ')}`);

      // 1. 关键词搜索
      for (const keyword of input.keywords) {
        this.emit('onResearchProgress', `搜索: ${keyword}`);
        this.setStatus('running', `搜索关键词: ${keyword}`);
        const results = await this.adapter.searchContent(keyword, 15);
        allSources.push(...results);
        for (const source of results) {
          this.storage.saveResearchSource(source);
        }
      }

      // 2. 读取高互动笔记详情
      const topNotes = allSources
        .filter(s => s.rawData?.['noteId'])
        .sort((a, b) => (b.metrics?.likes ?? 0) - (a.metrics?.likes ?? 0))
        .slice(0, 5);

      for (const note of topNotes) {
        const noteId = note.rawData?.['noteId'] as string;
        this.emit('onResearchProgress', `读取笔记: ${note.title}`);
        this.setStatus('running', `读取笔记详情: ${note.title?.slice(0, 20)}...`);

        const detail = await this.adapter.readPost(noteId);
        if (detail) {
          allSources.push(detail);
          this.storage.saveResearchSource(detail);
        }

        // 读取评论
        const comments = await this.adapter.readComments(noteId, 20);
        allSources.push(...comments);
        for (const c of comments) {
          this.storage.saveResearchSource(c);
        }
      }

      // 3. 竞品主页
      if (input.competitorIds?.length) {
        for (const userId of input.competitorIds) {
          this.emit('onResearchProgress', `研究竞品: ${userId}`);
          this.setStatus('running', `研究竞品主页: ${userId}`);
          const posts = await this.adapter.readUserPosts(userId, 10);
          allSources.push(...posts);
          for (const p of posts) {
            this.storage.saveResearchSource(p);
          }
        }
      }

      // 4. 指定笔记
      if (input.noteIds?.length) {
        for (const noteId of input.noteIds) {
          this.emit('onResearchProgress', `读取指定笔记: ${noteId}`);
          const detail = await this.adapter.readPost(noteId);
          if (detail) {
            allSources.push(detail);
            this.storage.saveResearchSource(detail);
          }
        }
      }

      this.log('research_completed', `收集了 ${allSources.length} 条研究材料`);

      // 5. AI 摘要
      this.setStatus('running', '正在分析研究材料...');
      this.emit('onResearchProgress', '分析研究材料...');
      const summary = await this.engine.summarizeResearch(allSources);

      // 6. 生成选题
      this.setStatus('running', '正在生成选题...');
      this.emit('onResearchProgress', '生成选题池...');
      const topicPool = await this.engine.generateTopics({
        platform: 'xiaohongshu',
        goal: input.goal,
        brand: input.brand,
        product: input.product,
        research: allSources,
        outputFormat: 'note',
      });

      this.log('topics_generated', `生成了 ${topicPool.topics.length} 个选题`);
      this.emit('onTopicsGenerated', topicPool);
      this.setStatus('waiting_user', '请选择选题');

      return { sources: allSources, summary, topicPool };
    } catch (error) {
      this.setStatus('failed', undefined, (error as Error).message);
      this.log('error', (error as Error).message);
      throw error;
    }
  }

  // ---- 生成草稿 ----

  async generateDraft(
    topic: Topic,
    brand: BrandProfile,
    product: Product,
    research: ResearchSource[],
  ): Promise<{ draft: Draft; qa: QAResult }> {
    try {
      this.setStatus('running', '正在生成草稿...');
      this.log('draft_generated', `选题: ${topic.title}`);

      const draft = await this.engine.generateDraft(
        topic, brand, product, research, this.workspaceId,
      );

      // QA 检查
      this.setStatus('running', '正在进行内容 QA...');
      const qa = this.policy.check(draft, brand);
      draft.qaResult = qa;

      // 保存
      this.storage.saveDraft(draft);
      this.log('qa_checked', `风险等级: ${qa.overallRisk}`);

      this.emit('onDraftGenerated', draft);
      this.emit('onQAResult', qa);
      this.setStatus('completed', '草稿生成完成');

      return { draft, qa };
    } catch (error) {
      this.setStatus('failed', undefined, (error as Error).message);
      throw error;
    }
  }

  // ---- 状态管理 ----

  getStatus(): AgentStatus {
    return { ...this.status };
  }

  private setStatus(status: AgentTaskStatus, progress?: string, error?: string): void {
    this.status = { ...this.status, status, progress, error };
    this.emit('onStatusChange', this.status);
  }

  private log(type: string, detail: string): void {
    this.storage.logAudit(this.workspaceId, type as any, 'agent', detail);
  }

  private emit<K extends keyof AgentEvents>(event: K, ...args: Parameters<NonNullable<AgentEvents[K]>>): void {
    const handler = this.events[event];
    if (handler) {
      (handler as (...args: unknown[]) => void)(...args);
    }
  }

  // ---- 清理 ----

  close(): void {
    this.storage.close();
  }
}
