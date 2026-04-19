// ============================================================
// Rednote Growth Agent — 核心类型定义
// 参照 docs/architecture/data-model.md
// ============================================================

// ---- 基础 ----

export type Platform = 'xiaohongshu' | 'tiktok' | 'douyin' | 'weibo';

export type ContentType = 'note' | 'video_script' | 'creator_brief' | 'product_description';

export type DraftStatus = 'draft' | 'reviewing' | 'approved' | 'published' | 'archived';

export type PublishJobStatus =
  | 'draft_ready'
  | 'qa_required'
  | 'blocked'
  | 'approved'
  | 'browser_opening'
  | 'filling'
  | 'needs_user_confirm'
  | 'published'
  | 'cancelled'
  | 'failed'
  | 'retry_ready';

export type PublishPrepStatus =
  | 'idle'
  | 'preparing_text'
  | 'rewriting_prompts'
  | 'generating_images'
  | 'downloading_images'
  | 'autofilling_publish'
  | 'needs_user_confirm'
  | 'failed';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type ResearchSourceType =
  | 'platform_search'
  | 'competitor_post'
  | 'comments'
  | 'profile'
  | 'product_page'
  | 'manual_input';

// ---- 实体 ----

export interface Workspace {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface BrandProfile {
  id: string;
  workspaceId: string;
  name: string;
  positioning: string;
  tone: string;
  persona: string;
  targetAudience: string;
  forbiddenWords: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: string;
  workspaceId: string;
  name: string;
  sellingPoints: string[];
  price?: string;
  targetUsers: string;
  restrictions?: string;
  createdAt: string;
  updatedAt: string;
}

/** @deprecated Use Account instead */
export interface PlatformAccount {
  id: string;
  workspaceId: string;
  platform: Platform;
  username: string;
  displayName?: string;
  isLoggedIn: boolean;
  lastCheckedAt?: string;
}

// ---- 多账号管理 ----

export interface AccountGroup {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
  color: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Account {
  id: string;
  groupId: string;
  workspaceId: string;
  name: string;
  platform: Platform;
  xhsUserId?: string;
  xhsUsername?: string;
  avatarUrl?: string;
  persona: string;
  tone: string;
  isDefault: boolean;
  sortOrder: number;
  loginStatus?: LoginStatus;
  createdAt: string;
  updatedAt: string;
}

export type LoginStatusType = 'logged_in' | 'expired' | 'unknown';

export interface LoginStatus {
  status: LoginStatusType;
  username?: string;
  avatarUrl?: string;
  lastCheckedAt?: string;
  expiresAt?: string;
}

export interface AccountSessionData {
  id: string;
  accountId: string;
  cookies: string;
  localStorage?: string;
  loginStatus: LoginStatusType;
  xhsUsername?: string;
  lastCheckedAt?: string;
  expiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchSource {
  id: string;
  workspaceId: string;
  type: ResearchSourceType;
  platform: Platform;
  url?: string;
  title?: string;
  content?: string;
  author?: string;
  metrics?: PostMetrics;
  rawData?: Record<string, unknown>;
  collectedAt: string;
}

export interface PostMetrics {
  likes?: number;
  comments?: number;
  shares?: number;
  bookmarks?: number;
  views?: number;
}

export interface ContentBrief {
  id: string;
  workspaceId: string;
  platform: Platform;
  goal: string;
  audience: string;
  sellingPoints: string[];
  constraints?: string;
  researchSourceIds: string[];
  createdAt: string;
}

export interface Topic {
  id: string;
  briefId: string;
  title: string;
  angle: string;
  rationale: string;
  sourceRefs: string[];
  selected: boolean;
}

export interface Draft {
  id: string;
  workspaceId: string;
  topicId?: string;
  platform: Platform;
  contentType: ContentType;
  titles: string[];
  body: string;
  hashtags: string[];
  coverText?: string;
  imagesSuggestions?: string[];
  commentGuide?: string;
  sourceIds: string[];
  status: DraftStatus;
  qaResult?: QAResult;
  createdAt: string;
  updatedAt: string;
}

export interface Asset {
  id: string;
  workspaceId: string;
  draftId?: string;
  type: 'image' | 'video' | 'cover';
  filePath: string;
  description?: string;
  createdAt: string;
}

export interface PublishImageItem {
  index: number;
  originalSuggestion: string;
  rewrittenPrompt: string;
  filePath?: string;
  status: 'pending' | 'success' | 'failed';
  errorMessage?: string;
  attempts: number;
}

export interface PublishReadyArtifact {
  draftId: string;
  topicTitle: string;
  title: string;
  body: string;
  bodyCharCount: number;
  hashtags: string[];
  images: PublishImageItem[];
  outputDir: string;
  readyAt: string;
}

export interface PublishJob {
  id: string;
  workspaceId: string;
  draftId: string;
  platform: Platform;
  accountId: string;
  status: PublishJobStatus;
  attempts: PublishAttempt[];
  createdAt: string;
  updatedAt: string;
}

export interface PublishAttempt {
  id: string;
  jobId: string;
  startedAt: string;
  completedAt?: string;
  status: 'success' | 'failed' | 'cancelled';
  screenshotPath?: string;
  errorMessage?: string;
  operationLog: string[];
}

export interface EngagementSnapshot {
  id: string;
  publishJobId: string;
  metrics: PostMetrics;
  capturedAt: string;
}

export interface AuditEvent {
  id: string;
  workspaceId: string;
  type: AuditEventType;
  actor: 'agent' | 'user';
  detail: string;
  metadata?: Record<string, unknown>;
  timestamp: string;
}

export type AuditEventType =
  | 'research_started'
  | 'research_completed'
  | 'topics_generated'
  | 'topic_selected'
  | 'draft_generated'
  | 'draft_edited'
  | 'qa_checked'
  | 'publish_started'
  | 'publish_filling'
  | 'publish_confirmed'
  | 'publish_failed'
  | 'publish_cancelled'
  | 'login_checked'
  | 'error';

// ---- QA / Policy ----

export interface QAResult {
  overallRisk: RiskLevel;
  checks: QACheck[];
  passedAt?: string;
  reviewedBy?: string;
}

export interface QACheck {
  name: string;
  description: string;
  risk: RiskLevel;
  passed: boolean;
  message?: string;
}

// ---- Content Engine ----

export interface ContentRequest {
  platform: Platform;
  goal: string;
  brand: BrandProfile;
  product: Product;
  research: ResearchSource[];
  outputFormat: ContentType;
}

export interface TopicPool {
  briefId: string;
  topics: Topic[];
  generatedAt: string;
}

// ---- Agent ----

export type AgentTaskStatus = 'idle' | 'running' | 'waiting_user' | 'completed' | 'failed';

export interface AgentStatus {
  currentTask?: string;
  status: AgentTaskStatus;
  progress?: string;
  error?: string;
}

// ---- LLM 配置 ----

export interface LLMConfig {
  apiBase: string;
  model: string;
  thinking: string;
  apiKey?: string;
}

// ---- Platform Adapter Contract ----

export interface PlatformAdapter {
  platform: Platform;

  readProfile(): Promise<PlatformAccount | null>;
  searchContent(keyword: string, limit?: number): Promise<ResearchSource[]>;
  readPost(postId: string): Promise<ResearchSource | null>;
  readComments(postId: string, limit?: number): Promise<ResearchSource[]>;
  readUserPosts?(userId: string, limit?: number): Promise<ResearchSource[]>;

  // Phase 1 — 发布链路
  openPublisher?(): Promise<boolean>;
  fillPublisher?(draft: Draft): Promise<boolean>;
  uploadAssets?(assets: Asset[]): Promise<boolean>;
  collectMetrics?(postId: string): Promise<EngagementSnapshot | null>;
}
