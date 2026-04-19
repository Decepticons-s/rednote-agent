import { useState, useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import type { useAppStore } from '../hooks/useAppStore';
import type { Draft, AccountGroup } from '../api';

interface Props {
  store: ReturnType<typeof useAppStore>;
}

interface ReviewDraft extends Draft {
  accountId: string;
  accountName: string;
  accountXhsUsername: string;
  groupId: string;
  groupName: string;
  groupColor: string;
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

export default function ReviewPage({ store }: Props) {
  const { state } = store;
  const navigate = useNavigate();
  const [drafts, setDrafts] = useState<ReviewDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [dateFilter, setDateFilter] = useState<'today' | 'week' | 'all'>('all');
  const [groupFilter, setGroupFilter] = useState<string>('');
  const [riskFilter, setRiskFilter] = useState<string>('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [actionMsg, setActionMsg] = useState('');

  const fetchDrafts = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (dateFilter !== 'all') params.set('date', dateFilter);
      if (groupFilter) params.set('groupId', groupFilter);
      if (riskFilter) params.set('risk', riskFilter);
      const res = await fetch(`/api/review/drafts?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setDrafts(data.drafts ?? []);
      }
    } catch (err) {
      console.error('[Review] 加载失败:', err);
    } finally {
      setLoading(false);
    }
  }, [dateFilter, groupFilter, riskFilter]);

  useEffect(() => { fetchDrafts(); }, [fetchDrafts]);

  const handleApprove = useCallback(async (draftId: string) => {
    try {
      const res = await fetch(`/api/drafts/${draftId}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'published' }),
      });
      if (res.ok) {
        setDrafts(prev => prev.filter(d => d.id !== draftId));
        setActionMsg('✓ 已通过');
        setTimeout(() => setActionMsg(''), 2000);
      }
    } catch { setActionMsg('操作失败'); }
  }, []);

  const handleReject = useCallback(async (draftId: string) => {
    try {
      const res = await fetch(`/api/drafts/${draftId}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'archived' }),
      });
      if (res.ok) {
        setDrafts(prev => prev.filter(d => d.id !== draftId));
        setActionMsg('✕ 已驳回');
        setTimeout(() => setActionMsg(''), 2000);
      }
    } catch { setActionMsg('操作失败'); }
  }, []);

  const handleEdit = useCallback(async (draft: ReviewDraft) => {
    // Switch to the draft's group and account, then navigate to editor
    if (draft.groupId && draft.groupId !== state.currentGroupId) {
      await store.switchGroup(draft.groupId);
    }
    if (draft.accountId && draft.accountId !== state.currentAccountId) {
      await store.switchAccount(draft.accountId);
    }
    store.update({ currentDraftId: draft.id });
    navigate('/drafts');
  }, [store, state.currentGroupId, state.currentAccountId, navigate]);

  const toggleExpand = (id: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  // Group drafts by business line
  const groupedDrafts = new Map<string, ReviewDraft[]>();
  for (const d of drafts) {
    const key = d.groupId || '__ungrouped__';
    if (!groupedDrafts.has(key)) groupedDrafts.set(key, []);
    groupedDrafts.get(key)!.push(d);
  }

  const riskColor = (risk?: string) => {
    switch (risk) {
      case 'low': return 'tag-success';
      case 'medium': return 'tag-warning';
      case 'high': case 'critical': return 'tag-danger';
      default: return 'tag-default';
    }
  };

  const riskLabel = (risk?: string) => {
    switch (risk) {
      case 'low': return '低风险';
      case 'medium': return '中风险';
      case 'high': return '高风险';
      case 'critical': return '极高';
      default: return '未评估';
    }
  };

  return (
    <>
      <header className="page-header">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h1 className="page-title">审核中心</h1>
            <p className="page-subtitle">
              跨业务线统一审核视图 · 待审核 {drafts.length} 篇
            </p>
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-sm)', alignItems: 'center' }}>
            {actionMsg && (
              <span style={{
                fontSize: '0.82rem',
                color: actionMsg.includes('✓') ? 'var(--success)' : 'var(--danger)',
                animation: 'fadeIn 0.15s',
              }}>
                {actionMsg}
              </span>
            )}
            <button
              className="btn btn-secondary btn-sm"
              onClick={fetchDrafts}
              disabled={loading}
            >
              {loading ? '加载中...' : '刷新'}
            </button>
          </div>
        </div>
      </header>

      <div className="page-body fade-in">
        {/* Filters */}
        <div style={{
          display: 'flex', gap: 'var(--space-md)', marginBottom: 'var(--space-lg)',
          flexWrap: 'wrap', alignItems: 'center',
        }}>
          <div style={{ display: 'flex', gap: 'var(--space-xs)', alignItems: 'center' }}>
            <span style={{ fontSize: '0.82rem', color: 'var(--sage-500)' }}>时间：</span>
            {([['all', '全部'], ['today', '今日'], ['week', '本周']] as const).map(([val, label]) => (
              <button
                key={val}
                className={`btn btn-sm ${dateFilter === val ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setDateFilter(val)}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 'var(--space-xs)', alignItems: 'center' }}>
            <span style={{ fontSize: '0.82rem', color: 'var(--sage-500)' }}>业务线：</span>
            <button
              className={`btn btn-sm ${!groupFilter ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setGroupFilter('')}
            >
              全部
            </button>
            {state.groups.map((g: AccountGroup) => (
              <button
                key={g.id}
                className={`btn btn-sm ${groupFilter === g.id ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setGroupFilter(g.id)}
                style={{ display: 'flex', alignItems: 'center', gap: 4 }}
              >
                <span style={{
                  width: 6, height: 6, borderRadius: '50%',
                  background: g.color, flexShrink: 0,
                }} />
                {g.name}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 'var(--space-xs)', alignItems: 'center' }}>
            <span style={{ fontSize: '0.82rem', color: 'var(--sage-500)' }}>风险：</span>
            {([['', '全部'], ['low', '低'], ['medium', '中'], ['high', '高']] as const).map(([val, label]) => (
              <button
                key={val}
                className={`btn btn-sm ${riskFilter === val ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setRiskFilter(val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Draft list grouped by business line */}
        {loading ? (
          <div className="empty-state" style={{ padding: '60px 0' }}>
            <span className="spinner" style={{ width: 24, height: 24, borderWidth: 2 }} />
            <div className="empty-title" style={{ marginTop: 'var(--space-md)' }}>加载中...</div>
          </div>
        ) : drafts.length === 0 ? (
          <div className="empty-state" style={{ padding: '80px 0' }}>
            <div className="empty-icon">◉</div>
            <div className="empty-title">暂无待审核草稿</div>
            <div className="empty-desc">
              {dateFilter === 'today' ? '今日尚无新草稿产出。' : '所有草稿已审核完毕。'}
            </div>
          </div>
        ) : (
          <div>
            {[...groupedDrafts.entries()].map(([_groupId, groupDrafts]) => {
              const first = groupDrafts[0];
              return (
                <div key={_groupId} style={{ marginBottom: 'var(--space-xl)' }}>
                  {/* Group header */}
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 'var(--space-sm)',
                    marginBottom: 'var(--space-md)',
                    paddingBottom: 'var(--space-sm)',
                    borderBottom: '1px solid var(--border-grid)',
                  }}>
                    <span style={{
                      width: 10, height: 10, borderRadius: '50%',
                      background: first.groupColor,
                    }} />
                    <span style={{
                      fontSize: '1rem', fontWeight: 600,
                      color: 'var(--cream-200)',
                      fontFamily: 'var(--font-display)',
                    }}>
                      {first.groupName}
                    </span>
                    <span style={{
                      fontSize: '0.78rem', color: 'var(--sage-500)',
                      fontFamily: 'var(--font-mono)',
                    }}>
                      {groupDrafts.length} 篇
                    </span>
                  </div>

                  {/* Draft cards */}
                  <div className="result-list">
                    {groupDrafts.map(draft => {
                      const isExpanded = expandedIds.has(draft.id);
                      return (
                        <div className="result-item" key={draft.id}>
                          <div className="result-item-header">
                            <div style={{ flex: 1 }}>
                              <div className="result-item-title">
                                {draft.titles?.[0] || '无标题'}
                              </div>
                              <div className="result-item-meta" style={{ marginTop: 4 }}>
                                <span className="result-item-stat">
                                  @{draft.accountXhsUsername || draft.accountName}
                                </span>
                                <span className="result-item-stat">
                                  {draft.body?.length ?? 0}字
                                </span>
                                <span className="result-item-stat">
                                  {formatTime(draft.createdAt)}
                                </span>
                              </div>
                            </div>

                            <div style={{ display: 'flex', gap: 'var(--space-sm)', alignItems: 'center' }}>
                              {draft.qaResult && (
                                <span className={`tag ${riskColor(draft.qaResult.overallRisk)}`}>
                                  {riskLabel(draft.qaResult.overallRisk)}
                                </span>
                              )}
                              <button
                                className="btn btn-sm btn-secondary"
                                onClick={() => toggleExpand(draft.id)}
                                style={{ fontSize: '0.72rem' }}
                              >
                                {isExpanded ? '收起' : '预览'}
                              </button>
                              <button
                                className="btn btn-sm btn-primary"
                                onClick={() => handleApprove(draft.id)}
                                style={{ fontSize: '0.72rem' }}
                              >
                                通过 ✓
                              </button>
                              <button
                                className="btn btn-sm btn-secondary"
                                onClick={() => handleEdit(draft)}
                                style={{ fontSize: '0.72rem' }}
                              >
                                编辑 →
                              </button>
                              <button
                                className="btn btn-sm btn-secondary"
                                onClick={() => handleReject(draft.id)}
                                style={{ fontSize: '0.72rem', color: 'var(--danger)' }}
                              >
                                驳回 ✕
                              </button>
                            </div>
                          </div>

                          {/* Preview content (collapsed by default) */}
                          {!isExpanded && draft.body && (
                            <div style={{
                              color: 'var(--sage-400)', fontSize: '0.85rem',
                              lineHeight: 1.6, marginTop: 'var(--space-sm)',
                              overflow: 'hidden', display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical' as const,
                            }}>
                              {draft.body}
                            </div>
                          )}

                          {/* Expanded full content */}
                          {isExpanded && (
                            <div style={{
                              marginTop: 'var(--space-md)',
                              padding: 'var(--space-md)',
                              background: 'rgba(255,255,255,0.02)',
                              borderRadius: 'var(--radius-sm)',
                              border: '1px solid var(--border-grid)',
                            }}>
                              <div style={{
                                color: 'var(--cream-200)', fontSize: '0.9rem',
                                lineHeight: 1.8, whiteSpace: 'pre-wrap',
                                marginBottom: 'var(--space-md)',
                              }}>
                                {draft.body}
                              </div>
                              {draft.hashtags?.length > 0 && (
                                <div style={{
                                  display: 'flex', flexWrap: 'wrap', gap: 6,
                                  paddingTop: 'var(--space-sm)',
                                  borderTop: '1px solid var(--border-grid)',
                                }}>
                                  {draft.hashtags.map((tag, i) => (
                                    <span key={`${tag}-${i}`} style={{
                                      fontSize: '0.82rem', color: 'var(--text-accent)',
                                    }}>
                                      #{tag}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {/* QA checks */}
                              {draft.qaResult?.checks && (
                                <div style={{
                                  marginTop: 'var(--space-sm)',
                                  paddingTop: 'var(--space-sm)',
                                  borderTop: '1px solid var(--border-grid)',
                                }}>
                                  <div style={{
                                    fontSize: '0.72rem', color: 'var(--sage-500)',
                                    marginBottom: 4, letterSpacing: '0.04em',
                                  }}>
                                    QA 检查
                                  </div>
                                  {draft.qaResult.checks.map((check, i) => (
                                    <div key={`${check.name}-${i}`} style={{
                                      display: 'flex', alignItems: 'center', gap: 6,
                                      fontSize: '0.78rem', padding: '2px 0',
                                    }}>
                                      <span style={{
                                        color: check.passed ? 'var(--success)' : 'var(--danger)',
                                        width: 14, textAlign: 'center' as const,
                                      }}>
                                        {check.passed ? '✓' : '✕'}
                                      </span>
                                      <span style={{ color: 'var(--sage-300)' }}>{check.name}</span>
                                      {check.message && (
                                        <span style={{ color: 'var(--sage-500)' }}>— {check.message}</span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
