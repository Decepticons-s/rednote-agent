// API types — matches backend agent-core types
// Phase 0: mock data, Phase 1: real API

export interface ResearchSource {
  id: string;
  title: string;
  author: string;
  url: string;
  content?: string;
  type: string;
  metrics: {
    likes?: number;
    comments?: number;
    bookmarks?: number;
    shares?: number;
  };
  rawData?: Record<string, unknown>;
  collectedAt: string;
  bookmarked?: boolean;
}

export interface Topic {
  id: string;
  title: string;
  angle: string;
  rationale: string;
  sourceRefs: string[];
  selected: boolean;
}

export interface Draft {
  id: string;
  titles: string[];
  body: string;
  hashtags: string[];
  coverText?: string;
  imagesSuggestions?: string[];
  commentGuide?: string;
  status: string;
  qaResult?: QAResult;
  createdAt: string;
}

export interface QAResult {
  overallRisk: 'low' | 'medium' | 'high' | 'critical';
  checks: QACheck[];
}

export interface QACheck {
  name: string;
  description: string;
  risk: string;
  passed: boolean;
  message: string;
}

export interface AgentStatus {
  status: 'idle' | 'running' | 'waiting_user' | 'completed' | 'failed';
  progress?: string;
  error?: string;
}

export type PublishPrepStatus =
  | 'idle'
  | 'preparing_text'
  | 'rewriting_prompts'
  | 'generating_images'
  | 'downloading_images'
  | 'autofilling_publish'
  | 'needs_user_confirm'
  | 'failed';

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

export interface BrandProfile {
  name: string;
  positioning: string;
  tone: string;
  persona: string;
  targetAudience: string;
  forbiddenWords: string[];
}

export interface Product {
  name: string;
  category: string;
  sellingPoints: string[];
  price?: string;
  targetUsers: string;
  restrictions?: string;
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
  platform: string;
  xhsUserId?: string;
  xhsUsername?: string;
  avatarUrl?: string;
  persona: string;
  tone: string;
  isDefault: boolean;
  sortOrder: number;
  loginStatus?: { status: string; username?: string; lastCheckedAt?: string };
  createdAt: string;
  updatedAt: string;
}

const API_BASE = '/api';

const MOCK_SOURCES: ResearchSource[] = [];
const MOCK_TOPICS: Topic[] = [];

export async function apiSearch(keywords: string[]): Promise<ResearchSource[]> {
  try {
    const res = await fetch(`${API_BASE}/research`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keywords }),
    });
    if (res.ok) return res.json();
  } catch { /* fallback to mock */ }
  return MOCK_SOURCES;
}

export async function apiGenerateTopics(sourceIds: string[]): Promise<Topic[]> {
  try {
    const res = await fetch(`${API_BASE}/topics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceIds }),
    });
    if (res.ok) return res.json();
  } catch { /* mock */ }
  return MOCK_TOPICS;
}

export async function apiGenerateDraft(topicId: string): Promise<Draft | null> {
  try {
    const res = await fetch(`${API_BASE}/drafts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topicId }),
    });
    if (res.ok) return res.json();
  } catch { /* mock */ }
  return null;
}

export async function apiGetStatus(): Promise<AgentStatus> {
  try {
    const res = await fetch(`${API_BASE}/status`);
    if (res.ok) return res.json();
  } catch { /* mock */ }
  return { status: 'idle' };
}

// ---- Multi-Account APIs ----

export async function apiGetGroups(): Promise<{ groups: AccountGroup[]; accounts: Account[] }> {
  const res = await fetch(`${API_BASE}/groups`);
  return res.json();
}

export async function apiCreateGroup(name: string, description?: string, color?: string): Promise<AccountGroup> {
  const res = await fetch(`${API_BASE}/groups`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description, color }),
  });
  return res.json();
}

export async function apiDeleteGroup(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`${API_BASE}/groups/${id}`, { method: 'DELETE' });
  return res.json();
}

export async function apiGetAccounts(groupId?: string): Promise<{ accounts: Account[] }> {
  const qs = groupId ? `?groupId=${groupId}` : '';
  const res = await fetch(`${API_BASE}/accounts${qs}`);
  return res.json();
}

export async function apiCreateAccount(groupId: string, name: string, persona?: string, tone?: string): Promise<Account> {
  const res = await fetch(`${API_BASE}/accounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ groupId, name, persona, tone }),
  });
  return res.json();
}

export async function apiUpdateAccount(id: string, updates: { name?: string; persona?: string; tone?: string }): Promise<{ ok: boolean }> {
  const res = await fetch(`${API_BASE}/accounts/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates),
  });
  return res.json();
}

export async function apiDeleteAccount(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`${API_BASE}/accounts/${id}`, { method: 'DELETE' });
  return res.json();
}

export async function apiLoginAccount(id: string): Promise<{ status: string; accountId: string }> {
  const res = await fetch(`${API_BASE}/accounts/${id}/login`, { method: 'POST' });
  return res.json();
}

export async function apiConfirmLogin(id: string): Promise<{ status: string; username?: string; message?: string }> {
  const res = await fetch(`${API_BASE}/accounts/${id}/login/confirm`, { method: 'POST' });
  return res.json();
}

export async function apiLogoutAccount(id: string): Promise<{ status: string }> {
  const res = await fetch(`${API_BASE}/accounts/${id}/login/logout`, { method: 'POST' });
  return res.json();
}

export async function apiLoginNewAccount(groupId: string): Promise<{ status: string; accountId: string }> {
  const res = await fetch(`${API_BASE}/accounts/login-new`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ groupId }),
  });
  return res.json();
}

export async function apiPollLogin(accountId: string): Promise<{ status: string; username?: string; message?: string; accountId: string }> {
  const res = await fetch(`${API_BASE}/accounts/${accountId}/login/poll`, { method: 'POST' });
  return res.json();
}
