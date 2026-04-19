import { useState, useCallback, useEffect, useRef } from 'react';
import type { ResearchSource, Topic, Draft, BrandProfile, Product, AccountGroup, Account } from '../api';

// ---- 全局状态 Store (简易版) ----

interface AppState {
  brand: BrandProfile;
  product: Product;
  keywords: string[];
  sources: ResearchSource[];
  searchHistory: unknown[];
  activeSourceIds: string[] | null;
  topics: Topic[];
  selectedTopicId: string | null;
  drafts: Draft[];
  currentDraftId: string | null;
  agentStatus: 'idle' | 'running' | 'waiting_user' | 'completed' | 'failed';
  agentMessage: string;
  // 多账号
  groups: AccountGroup[];
  accounts: Account[];
  currentGroupId: string | null;
  currentAccountId: string | null;
}

const EMPTY_BRAND: BrandProfile = {
  name: '', positioning: '', tone: '', persona: '',
  targetAudience: '', forbiddenWords: [],
};

const EMPTY_PRODUCT: Product = {
  name: '', category: '', sellingPoints: [],
  price: '', targetUsers: '', restrictions: '',
};

const DEFAULT_STATE: AppState = {
  brand: EMPTY_BRAND,
  product: EMPTY_PRODUCT,
  keywords: [],
  sources: [],
  searchHistory: [],
  activeSourceIds: null,
  topics: [],
  selectedTopicId: null,
  drafts: [],
  currentDraftId: null,
  agentStatus: 'idle',
  agentMessage: '',
  groups: [],
  accounts: [],
  currentGroupId: null,
  currentAccountId: null,
};

/** Load search batches from per-group localStorage */
function loadBatches(groupId: string): unknown[] {
  try {
    const raw = localStorage.getItem(`rednote-batches-${groupId}`);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

/** Save search batches to per-group localStorage */
export function saveBatches(groupId: string, batches: unknown[]): void {
  try {
    localStorage.setItem(`rednote-batches-${groupId}`, JSON.stringify(batches));
  } catch { /* ignore quota errors */ }
}

export function useAppStore() {
  const [state, setState] = useState<AppState>(() => {
    const saved = localStorage.getItem('rednote-state');
    const version = localStorage.getItem('rednote-state-version');
    if (saved && version === '4') {
      try {
        return { ...DEFAULT_STATE, ...JSON.parse(saved) };
      } catch { /* ignore */ }
    }
    // 首次或版本升级：使用新默认值
    localStorage.setItem('rednote-state-version', '4');
    localStorage.setItem('rednote-state', JSON.stringify(DEFAULT_STATE));
    return DEFAULT_STATE;
  });

  const persist = useCallback((newState: AppState) => {
    // Don't persist searchHistory in main state — it's per-group in its own key
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { searchHistory: _sh, ...rest } = newState;
    localStorage.setItem('rednote-state', JSON.stringify(rest));
  }, []);

  const update = useCallback((partial: Partial<AppState>) => {
    setState(prev => {
      const next = { ...prev, ...partial };
      persist(next);
      return next;
    });
  }, [persist]);

  // ── switchGroup: fetch group-scoped data from backend ──
  const switchGroup = useCallback(async (groupId: string, accountsOverride?: Account[]) => {
    // Immediately update groupId to prevent stale renders
    update({ currentGroupId: groupId, activeSourceIds: null, selectedTopicId: null });

    // Determine first account in this group
    const accts = accountsOverride ?? state.accounts;
    const groupAccounts = accts.filter(a => a.groupId === groupId);
    const firstAccountId = groupAccounts[0]?.id ?? null;

    // Load per-group searchHistory from localStorage
    const searchHistory = loadBatches(groupId);

    // Parallel fetch: settings, sources, topics
    const [settingsRes, sourcesRes, topicsRes] = await Promise.allSettled([
      fetch(`/api/settings?groupId=${groupId}`),
      fetch(`/api/sources?groupId=${groupId}`),
      fetch(`/api/topics?groupId=${groupId}`),
    ]);

    let brand = EMPTY_BRAND;
    let product = EMPTY_PRODUCT;
    if (settingsRes.status === 'fulfilled' && settingsRes.value.ok) {
      const data = await settingsRes.value.json();
      if (data.brand?.name) brand = data.brand;
      if (data.product?.name) product = data.product;
    }

    let sources: ResearchSource[] = [];
    if (sourcesRes.status === 'fulfilled' && sourcesRes.value.ok) {
      const data = await sourcesRes.value.json();
      sources = data.sources ?? [];
    }

    let topics: Topic[] = [];
    if (topicsRes.status === 'fulfilled' && topicsRes.value.ok) {
      const data = await topicsRes.value.json();
      topics = (data.topics ?? []).map((t: Topic) => ({ ...t, selected: false }));
    }

    update({
      brand, product, sources, topics, searchHistory,
      currentGroupId: groupId,
      activeSourceIds: null,
      selectedTopicId: null,
    });

    // Switch to first account in this group (fetches drafts)
    if (firstAccountId) {
      update({ currentAccountId: firstAccountId, currentDraftId: null });
      try {
        const draftsRes = await fetch(`/api/drafts?accountId=${firstAccountId}`);
        if (draftsRes.ok) {
          const data = await draftsRes.json();
          update({ drafts: data.drafts ?? [], currentAccountId: firstAccountId, currentDraftId: null });
        }
      } catch { /* ignore */ }
    } else {
      update({ currentAccountId: null, drafts: [], currentDraftId: null });
    }

    console.log(`[AppStore] switchGroup: ${groupId}, 账号=${firstAccountId}`);
  }, [update, state.accounts]);

  // ── switchAccount: fetch account-scoped drafts ──
  const switchAccount = useCallback(async (accountId: string) => {
    update({ currentAccountId: accountId, currentDraftId: null });
    try {
      const res = await fetch(`/api/drafts?accountId=${accountId}`);
      if (res.ok) {
        const data = await res.json();
        update({ drafts: data.drafts ?? [], currentAccountId: accountId, currentDraftId: null });
      }
    } catch {
      console.warn('[AppStore] switchAccount: 拉取草稿失败');
    }
    console.log(`[AppStore] switchAccount: ${accountId}`);
  }, [update]);

  // ── 启动时从 API 恢复后端持久化的数据 ──
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;

    async function syncFromBackend() {
      try {
        // 0. 恢复业务线/账号列表
        const groupsRes = await fetch('/api/groups');
        if (!groupsRes.ok) return;
        const data = await groupsRes.json();
        const groups = data.groups ?? [];
        let accounts = data.accounts ?? [];

        // 获取账号的登录状态
        const accountsRes = await fetch('/api/accounts');
        if (accountsRes.ok) {
          const accountsData = await accountsRes.json();
          if (accountsData.accounts) accounts = accountsData.accounts;
        }

        update({ groups, accounts });

        // 确定初始 group/account，然后 switchGroup 来加载对应数据
        const initialGroupId = groups[0]?.id ?? null;
        if (initialGroupId) {
          await switchGroup(initialGroupId, accounts);
        }

        console.log('[AppStore] 后端数据同步完成');
      } catch (err) {
        console.warn('[AppStore] 后端数据同步失败，使用本地缓存:', err);
      }
    }

    syncFromBackend();
  }, [update, switchGroup]);

  return { state, update, switchGroup, switchAccount };
}
