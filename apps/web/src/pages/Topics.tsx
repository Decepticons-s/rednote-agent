import { useState, useCallback } from 'react';
import type { useAppStore } from '../hooks/useAppStore';
import type { Topic } from '../api';

interface Props {
  store: ReturnType<typeof useAppStore>;
}

export default function TopicsPage({ store }: Props) {
  const { state, update } = store;
  const [isGenerating, setIsGenerating] = useState(false);
  const [isGeneratingDraft, setIsGeneratingDraft] = useState(false);
  const [generateError, setGenerateError] = useState('');

  // 优先使用 Research 页面传来的当前批次 sourceIds，否则用全部
  const effectiveSourceIds = state.activeSourceIds ?? state.sources.map(s => s.id);

  const handleGenerate = useCallback(async () => {
    setIsGenerating(true);
    setGenerateError('');
    update({ agentStatus: 'running', agentMessage: '生成选题中...' });

    try {
      const res = await fetch('/api/topics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceIds: effectiveSourceIds, groupId: state.currentGroupId }),
      });

      if (!res.ok) {
        const raw = await res.text();
        let message = '生成选题失败';

        if (raw) {
          try {
            const parsed = JSON.parse(raw) as { error?: string };
            message = parsed.error ?? raw;
          } catch {
            message = raw;
          }
        }

        setGenerateError(message);
        update({ agentStatus: 'failed', agentMessage: message });
        return;
      }

      const data = await res.json();
      const topics: Topic[] = data.topics ?? data ?? [];
      update({
        topics: topics.map(t => ({ ...t, selected: false })),
        agentStatus: 'completed',
        agentMessage: `生成了 ${topics.length} 个选题`,
      });
    } catch {
      const message = '生成选题失败，请确认 API 服务正在运行';
      setGenerateError(message);
      update({ agentStatus: 'failed', agentMessage: message });
    } finally {
      setIsGenerating(false);
    }
  }, [effectiveSourceIds, update, state.currentGroupId]);

  const toggleSelect = useCallback((id: string) => {
    update({
      topics: state.topics.map(t =>
        t.id === id ? { ...t, selected: !t.selected } : t,
      ),
      selectedTopicId: state.selectedTopicId === id ? null : id,
    });
  }, [state.topics, state.selectedTopicId, update]);

  const handleGenerateDraft = useCallback(async () => {
    const selected = state.topics.find(t => t.id === state.selectedTopicId);
    if (!selected) {
      setGenerateError('请先选择一个选题');
      return;
    }

    setGenerateError('');
    setIsGeneratingDraft(true);
    update({ agentStatus: 'running', agentMessage: '生成草稿...' });

    try {
      const res = await fetch('/api/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topicId: selected.id, accountId: state.currentAccountId, groupId: state.currentGroupId }),
      });

      if (!res.ok) {
        const raw = await res.text();
        let message = '生成草稿失败';
        try {
          const parsed = JSON.parse(raw) as { error?: string };
          message = parsed.error ?? raw;
        } catch {
          message = raw || message;
        }
        setGenerateError(message);
        update({ agentStatus: 'failed', agentMessage: message });
        return;
      }

      const draft = await res.json();
      update({
        drafts: [...state.drafts, draft],
        currentDraftId: draft.id,
        agentStatus: 'completed',
      });
      window.location.href = '/drafts';
    } catch {
      const message = '生成草稿失败，请确认 API 服务正在运行';
      setGenerateError(message);
      update({ agentStatus: 'failed', agentMessage: message });
    } finally {
      setIsGeneratingDraft(false);
    }
  }, [state, update]);

  return (
    <>
      <header className="page-header">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h1 className="page-title">选题池</h1>
            <p className="page-subtitle">
              AI 生成的内容选题，选择一个进入草稿生成
              {state.currentAccountId && state.accounts?.length > 0 && (
                <span style={{ marginLeft: 8, color: 'var(--gold-400)', fontSize: '0.85rem' }}>
                  · 生成给: {state.accounts.find(a => a.id === state.currentAccountId)?.name ?? '默认账号'}
                </span>
              )}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-md)' }}>
            <button
              className="btn btn-secondary"
              onClick={handleGenerate}
              disabled={isGenerating || state.sources.length === 0}
            >
              {isGenerating ? '生成中...' : '重新生成'}
            </button>
            {state.selectedTopicId && (
              <button
                className="btn btn-primary"
                onClick={handleGenerateDraft}
                disabled={isGeneratingDraft}
              >
                {isGeneratingDraft ? '草稿生成中...' : '生成草稿 →'}
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="page-body fade-in">
        {generateError && (
          <div style={{
            marginBottom: 'var(--space-md)',
            padding: 'var(--space-md)',
            background: 'rgba(196, 92, 92, 0.06)',
            border: '1px solid rgba(196, 92, 92, 0.15)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--danger)',
            fontSize: '0.9rem',
          }}>
            {generateError}
          </div>
        )}

        {state.topics.length > 0 ? (
          <>
            <div style={{
              marginBottom: 'var(--space-lg)',
              color: 'var(--sage-400)',
              fontSize: '0.88rem',
              letterSpacing: '0.02em',
            }}>
              点击选择一个选题，然后点「生成草稿」
              {state.selectedTopicId && (
                <span style={{ marginLeft: 'var(--space-md)', color: 'var(--gold-400)' }}>
                  ✓ 已选择 1 个
                </span>
              )}
            </div>

            <div className="topic-grid">
              {state.topics.map((topic, i) => (
                <div
                  className={`topic-card ${topic.id === state.selectedTopicId ? 'selected' : ''}`}
                  key={topic.id}
                  onClick={() => toggleSelect(topic.id)}
                  style={{ animationDelay: `${i * 60}ms` }}
                >
                  <div className="topic-card-check">
                    {topic.id === state.selectedTopicId ? '✓' : ''}
                  </div>
                  <div className="topic-title">{topic.title}</div>
                  <div className="topic-angle">{topic.angle}</div>
                  <div className="topic-rationale">{topic.rationale}</div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="empty-state" style={{ padding: '80px 0' }}>
            <div className="empty-icon">◇</div>
            <div className="empty-title">
              {effectiveSourceIds.length === 0 ? '先进行内容研究' : '生成选题'}
            </div>
            <div className="empty-desc">
              {effectiveSourceIds.length === 0
                ? '请先到「内容研究」页搜索关键词，采集竞品数据后再生成选题。'
                : `将使用 ${effectiveSourceIds.length} 条研究材料生成选题。`}
            </div>
            {effectiveSourceIds.length > 0 && (
              <button className="btn btn-primary btn-lg" onClick={handleGenerate} disabled={isGenerating}>
                {isGenerating ? '生成中...' : `用 ${effectiveSourceIds.length} 条素材生成选题 →`}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
