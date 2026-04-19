import { useState, useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import type { useAppStore } from '../hooks/useAppStore';
import { saveBatches } from '../hooks/useAppStore';
import type { ResearchSource } from '../api';

interface Props {
  store: ReturnType<typeof useAppStore>;
}

interface SearchBatch {
  id: string;
  keywords: string[];
  timestamp: string;
  sources: ResearchSource[];
}

function formatTime(ts: string): string {
  try {
    const d = new Date(ts);
    return d.toLocaleString('zh-CN', {
      month: 'numeric', day: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch { return ts; }
}

function isWithinDays(ts: string, days: number): boolean {
  try {
    const d = new Date(ts);
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return d.getTime() >= cutoff;
  } catch { return true; }
}

function loadGroupBatches(groupId: string): SearchBatch[] {
  try {
    const raw = localStorage.getItem(`rednote-batches-${groupId}`);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export default function ResearchPage({ store }: Props) {
  const { state, update } = store;
  const navigate = useNavigate();
  const [input, setInput] = useState(state.keywords.join(', '));
  const [isSearching, setIsSearching] = useState(false);
  const [isGeneratingTopics, setIsGeneratingTopics] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [batches, setBatches] = useState<SearchBatch[]>(() => {
    if (state.currentGroupId) {
      return loadGroupBatches(state.currentGroupId);
    }
    return (state.searchHistory ?? []) as SearchBatch[];
  });
  const [activeBatchId, setActiveBatchId] = useState<string | null>(
    batches[0]?.id ?? null,
  );
  const [showOlderBatches, setShowOlderBatches] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'bookmarked'>('all');

  // Reload batches when group switches
  useEffect(() => {
    if (state.currentGroupId) {
      const groupBatches = loadGroupBatches(state.currentGroupId);
      setBatches(groupBatches);
      setActiveBatchId(groupBatches[0]?.id ?? null);
      setFilterMode('all');
      // Reset search input to the last searched keywords for this group (or clear)
      setInput(groupBatches[0]?.keywords?.join(', ') ?? '');
    }
  }, [state.currentGroupId]);

  const handleSearch = useCallback(async () => {
    const keywords = input.split(/[,，\s]+/).map(k => k.trim()).filter(Boolean);
    if (keywords.length === 0) return;

    setIsSearching(true);
    setProgressMsg('');
    update({ keywords, agentStatus: 'running', agentMessage: '搜索中...' });

    try {
      const res = await fetch('/api/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords, groupId: state.currentGroupId }),
      });

      if (res.ok) {
        const data = await res.json();
        const sources: ResearchSource[] = data.sources ?? [];
        const batch: SearchBatch = {
          id: data.batchId ?? Date.now().toString(),
          keywords: data.keywords ?? keywords,
          timestamp: data.timestamp ?? new Date().toISOString(),
          sources,
        };

        const newBatches = [batch, ...batches];
        setBatches(newBatches);
        setActiveBatchId(batch.id);

        // Persist batches to per-group localStorage
        if (state.currentGroupId) {
          saveBatches(state.currentGroupId, newBatches);
        }

        // Append new sources (deduped), don't replace — backend is source of truth per group
        const existingIds = new Set(state.sources.map(s => s.id));
        const newSources = sources.filter(s => !existingIds.has(s.id));
        update({
          sources: [...state.sources, ...newSources],
          agentStatus: 'completed',
          agentMessage: `采集了 ${sources.length} 条研究材料`,
        });
      } else {
        setProgressMsg('搜索请求失败，请确认 API 服务正在运行');
        update({ agentStatus: 'failed', agentMessage: '搜索失败' });
      }
    } catch {
      setProgressMsg('无法连接 API 服务。请先启动后端服务。');
      update({ agentStatus: 'failed', agentMessage: '连接失败' });
    } finally {
      setIsSearching(false);
    }
  }, [input, update, batches, state.currentGroupId]);

  const handleToggleBookmark = useCallback(async (source: ResearchSource) => {
    const newVal = !source.bookmarked;
    try {
      await fetch(`/api/sources/${source.id}/bookmark`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookmarked: newVal }),
      });
      // 更新本地状态
      const newSources = state.sources.map(s =>
        s.id === source.id ? { ...s, bookmarked: newVal } : s,
      );
      const newBatches = batches.map(b => ({
        ...b,
        sources: b.sources.map(s =>
          s.id === source.id ? { ...s, bookmarked: newVal } : s,
        ),
      }));
      setBatches(newBatches);
      update({ sources: newSources });
      // Persist to per-group localStorage
      if (state.currentGroupId) {
        saveBatches(state.currentGroupId, newBatches);
      }
    } catch (err) {
      console.error('收藏失败:', err);
    }
  }, [state.sources, batches, update]);

  // 30天过滤
  const recentBatches = batches.filter(b => isWithinDays(b.timestamp, 30));
  const olderBatches = batches.filter(b => !isWithinDays(b.timestamp, 30));
  const visibleBatches = showOlderBatches ? batches : recentBatches;

  const activeBatch = visibleBatches.find(b => b.id === activeBatchId);
  let displaySources = (() => {
    // Bookmarked filter takes priority — show bookmarked from all sources or active batch
    if (filterMode === 'bookmarked') {
      const pool = activeBatch ? activeBatch.sources : state.sources;
      return pool.filter(s => s.bookmarked);
    }
    if (activeBatchId === '__all__') return state.sources;
    if (activeBatch) return activeBatch.sources;
    // 没有选中批次时，默认显示最近的一批
    if (visibleBatches.length > 0) return visibleBatches[0].sources;
    return state.sources;
  })();

  return (
    <>
      <header className="page-header">
        <h1 className="page-title">内容研究</h1>
        <p className="page-subtitle">
          搜索小红书竞品内容，采集灵感和数据
          {state.currentGroupId && state.groups?.length > 0 && (
            <span style={{ marginLeft: 8, color: 'var(--accent)', fontSize: '0.85rem' }}>
              · {state.groups.find(g => g.id === state.currentGroupId)?.name ?? '默认'}
            </span>
          )}
        </p>
      </header>

      <div className="page-body fade-in">
        {/* Search Input */}
        <div className="card" style={{ marginBottom: 'var(--space-xl)' }}>
          <div className="card-body">
            <div className="form-group" style={{ marginBottom: 'var(--space-md)' }}>
              <label className="form-label">搜索关键词</label>
              <div style={{ display: 'flex', gap: 'var(--space-md)' }}>
                <input
                  className="form-input"
                  placeholder="输入关键词，用逗号分隔。如：护肤, 防晒, 敏感肌"
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleSearch()}
                  disabled={isSearching}
                />
                <button
                  className="btn btn-primary"
                  onClick={handleSearch}
                  disabled={isSearching || !input.trim()}
                  style={{ minWidth: 120 }}
                >
                  {isSearching ? (
                    <>
                      <span className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }} />
                      搜索中
                    </>
                  ) : '开始搜索 →'}
                </button>
              </div>
            </div>

            {progressMsg && (
              <div style={{
                padding: 'var(--space-md)',
                background: 'rgba(196, 92, 92, 0.06)',
                border: '1px solid rgba(196, 92, 92, 0.15)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--danger)',
                fontSize: '0.85rem',
              }}>
                {progressMsg}
              </div>
            )}
          </div>
        </div>

        {/* Batch Filter Tabs + Bookmark Filter */}
        {batches.length > 0 && (
          <div style={{ marginBottom: 'var(--space-lg)' }}>
            <div style={{
              display: 'flex', gap: 'var(--space-sm)',
              flexWrap: 'wrap', alignItems: 'center',
              marginBottom: 'var(--space-sm)',
            }}>
              <span style={{ fontSize: '0.82rem', color: 'var(--sage-500)', marginRight: 'var(--space-xs)' }}>
                搜索记录：
              </span>
              <button
                className={`btn btn-sm ${activeBatchId === '__all__' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => { setActiveBatchId('__all__'); setFilterMode('all'); }}
              >
                全部 ({state.sources.length})
              </button>
              <button
                className={`btn btn-sm ${filterMode === 'bookmarked' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setFilterMode(filterMode === 'bookmarked' ? 'all' : 'bookmarked');
                }}
                style={{ display: 'flex', alignItems: 'center', gap: 3 }}
              >
                ⭐ 已收藏 ({state.sources.filter(s => s.bookmarked).length})
              </button>
              {visibleBatches.map(batch => (
                <button
                  key={batch.id}
                  className={`btn btn-sm ${activeBatchId === batch.id ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => { setActiveBatchId(batch.id); setFilterMode('all'); }}
                  title={`${formatTime(batch.timestamp)}\n${batch.keywords.join(', ')}`}
                >
                  {batch.keywords.slice(0, 2).join(', ')}
                  {batch.keywords.length > 2 ? '...' : ''}
                  <span style={{
                    marginLeft: 6, fontSize: '0.72rem',
                    opacity: 0.6, fontFamily: 'var(--font-mono)',
                  }}>
                    {formatTime(batch.timestamp)} · {batch.sources.length}条
                  </span>
                </button>
              ))}
            </div>

            {/* Show older batches toggle */}
            {olderBatches.length > 0 && (
              <button
                className="btn btn-sm btn-secondary"
                style={{ fontSize: '0.72rem', opacity: 0.6 }}
                onClick={() => setShowOlderBatches(!showOlderBatches)}
              >
                {showOlderBatches
                  ? '隐藏早期记录'
                  : `展开 ${olderBatches.length} 条早期记录（30天前）`}
              </button>
            )}
          </div>
        )}

        {/* Results */}
        {displaySources.length > 0 ? (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-lg)' }}>
              <h2 style={{
                fontFamily: 'var(--font-display)',
                fontSize: '1.2rem',
                fontWeight: 700,
                color: 'var(--cream-200)',
              }}>
                {filterMode === 'bookmarked'
                  ? `已收藏 (${displaySources.length})`
                  : activeBatchId === '__all__'
                    ? `全部结果 (${displaySources.length})`
                    : activeBatch
                      ? `${activeBatch.keywords.join(' + ')} (${displaySources.length}条)`
                      : `搜索结果 (${displaySources.length})`
                }
              </h2>
              <button
                className="btn btn-primary"
                disabled={isGeneratingTopics}
                onClick={async () => {
                  const ids = displaySources.map(s => s.id);
                  console.log(`[Research] 生成选题: ${ids.length} 条素材, 样本: ${displaySources.slice(0,2).map(s => s.title?.slice(0,20)).join(' | ')}`);
                  setIsGeneratingTopics(true);
                  update({ agentStatus: 'running', agentMessage: '生成选题中...' });
                  try {
                    const res = await fetch('/api/topics', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ sourceIds: ids, groupId: state.currentGroupId }),
                    });
                    if (res.ok) {
                      const data = await res.json();
                      const topics = data.topics ?? data ?? [];
                      update({
                        topics: topics.map((t: Record<string, unknown>) => ({ ...t, selected: false })),
                        activeSourceIds: ids,
                        agentStatus: 'completed',
                        agentMessage: `生成了 ${topics.length} 个选题`,
                      });
                      navigate('/topics');
                    } else {
                      const err = await res.text();
                      setProgressMsg(err || '生成选题失败');
                      update({ agentStatus: 'failed', agentMessage: '生成选题失败' });
                    }
                  } catch {
                    setProgressMsg('生成选题失败，请确认 API 服务正在运行');
                    update({ agentStatus: 'failed', agentMessage: '连接失败' });
                  } finally {
                    setIsGeneratingTopics(false);
                  }
                }}
              >
                {isGeneratingTopics ? '生成选题中...' : `用当前 ${displaySources.length} 条生成选题 →`}
              </button>
            </div>

            <div className="result-list">
              {displaySources.map(source => (
                <div className="result-item" key={source.id}>
                  <div className="result-item-header">
                    <div className="result-item-title">{source.title || '无标题'}</div>
                    <div style={{ display: 'flex', gap: 'var(--space-sm)', alignItems: 'center' }}>
                      <button
                        style={{
                          background: source.bookmarked
                            ? 'rgba(196, 171, 90, 0.12)'
                            : 'rgba(255, 255, 255, 0.04)',
                          border: source.bookmarked
                            ? '1px solid var(--gold-500)'
                            : '1px solid var(--border-subtle)',
                          borderRadius: 'var(--radius-sm)',
                          cursor: 'pointer',
                          fontSize: '0.82rem',
                          padding: '6px 12px',
                          lineHeight: 1,
                          color: source.bookmarked ? 'var(--gold-500)' : 'var(--sage-300)',
                          display: 'flex', alignItems: 'center', gap: 4,
                          transition: 'all 0.15s',
                          fontWeight: source.bookmarked ? 600 : 400,
                        }}
                        onClick={() => handleToggleBookmark(source)}
                        title={source.bookmarked ? '取消收藏' : '收藏'}
                      >
                        {source.bookmarked ? '⭐ 已收藏' : '☆ 收藏'}
                      </button>
                      <span className="tag tag-default">
                        {source.type === 'platform_search' ? '搜索' :
                         source.type === 'competitor_post' ? '笔记' :
                         source.type === 'comments' ? '评论' :
                         source.type === 'profile' ? '主页' : source.type}
                      </span>
                    </div>
                  </div>
                  {source.content && (
                    <div style={{
                      color: 'var(--sage-400)',
                      fontSize: '0.85rem',
                      lineHeight: 1.6,
                      marginTop: 'var(--space-sm)',
                      overflow: 'hidden',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical' as const,
                    }}>
                      {source.content}
                    </div>
                  )}
                  <div className="result-item-meta">
                    <span className="result-item-stat">👤 {source.author}</span>
                    <span className="result-item-stat">❤️ {source.metrics?.likes?.toLocaleString() ?? 0}</span>
                    {source.metrics?.comments != null && (
                      <span className="result-item-stat">💬 {source.metrics.comments.toLocaleString()}</span>
                    )}
                    {source.metrics?.bookmarks != null && (
                      <span className="result-item-stat">⭐ {source.metrics.bookmarks.toLocaleString()}</span>
                    )}
                    <a href={source.url} target="_blank" rel="noreferrer"
                       style={{ fontSize: '0.8rem', color: 'var(--text-accent)' }}>
                      查看原文 ↗
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="empty-state" style={{ padding: '80px 0' }}>
            <div className="empty-icon">⬡</div>
            <div className="empty-title">
              {filterMode === 'bookmarked' ? '暂无收藏' : '开始内容研究'}
            </div>
            <div className="empty-desc">
              {filterMode === 'bookmarked'
                ? '点击搜索结果旁的 ☆ 按钮收藏有价值的素材。'
                : '输入关键词搜索小红书竞品笔记，Agent 会自动采集标题、互动数据和评论区内容。'}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
