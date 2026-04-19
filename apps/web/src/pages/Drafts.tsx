import { useState, useCallback, useEffect } from 'react';
import type { useAppStore } from '../hooks/useAppStore';
import type { PublishReadyArtifact, PublishPrepStatus } from '../api';
import { apiPreparePublish, apiRetryImage } from '../api/publish';

interface Props {
  store: ReturnType<typeof useAppStore>;
}

const STATUS_LABEL: Record<PublishPrepStatus, string> = {
  idle: '待开始',
  preparing_text: '处理文本...',
  rewriting_prompts: '重写配图Prompt...',
  generating_images: '生成配图...',
  downloading_images: '下载配图...',
  autofilling_publish: '填充发布页...',
  needs_user_confirm: '✓ 请手动确认发布',
  failed: '失败',
};

export default function DraftsPage({ store }: Props) {
  const { state, update } = store;

  // 从 sidebar 选中的 draftId 来确定激活草稿
  const activeDraft = state.drafts.find(d => d.id === state.currentDraftId) ?? state.drafts[0] ?? null;

  const [editBody, setEditBody] = useState(activeDraft?.body ?? '');
  const [activeTitle, setActiveTitle] = useState(0);
  const [publishStatus, setPublishStatus] = useState<PublishPrepStatus>('idle');
  const [publishError, setPublishError] = useState('');
  const [publishArtifact, setPublishArtifact] = useState<PublishReadyArtifact | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // 当 currentDraftId 变化时同步编辑器内容
  useEffect(() => {
    if (activeDraft) {
      setEditBody(activeDraft.body);
      setActiveTitle(0);
      setPublishStatus('idle');
      setPublishError('');
      setPublishArtifact(null);
    }
  }, [activeDraft?.id]);

  const handleDeleteDraft = useCallback(async (draftId: string) => {
    try {
      const res = await fetch(`/api/drafts/${draftId}`, { method: 'DELETE' });
      if (res.ok) {
        const newDrafts = state.drafts.filter(d => d.id !== draftId);
        update({ drafts: newDrafts, currentDraftId: newDrafts[0]?.id ?? null });
      }
    } catch (err) {
      console.error('删除失败:', err);
    }
    setDeleteConfirmId(null);
  }, [state.drafts, update]);

  const handleMarkPublished = useCallback(async () => {
    if (!activeDraft) return;
    try {
      const res = await fetch(`/api/drafts/${activeDraft.id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'published' }),
      });
      if (res.ok) {
        const newDrafts = state.drafts.map(d =>
          d.id === activeDraft.id ? { ...d, status: 'published' } : d,
        );
        update({ drafts: newDrafts });
      }
    } catch (err) {
      console.error('状态更新失败:', err);
    }
  }, [activeDraft, state.drafts, update]);

  const copyToClipboard = useCallback(async (text: string) => {
    await navigator.clipboard.writeText(text);
  }, []);

  const handlePreparePublish = useCallback(async () => {
    if (!activeDraft || isPreparing) return;
    setIsPreparing(true);
    setPublishError('');
    setPublishStatus('preparing_text');
    try {
      const result = await apiPreparePublish(activeDraft.id);
      setPublishArtifact(result.artifact);
      setPublishStatus(result.status);
    } catch (err) {
      setPublishStatus('failed');
      setPublishError((err as Error).message || '准备发布失败');
    } finally {
      setIsPreparing(false);
    }
  }, [activeDraft, isPreparing]);

  const handleRetryImage = useCallback(async (imageIndex: number) => {
    if (!activeDraft || isPreparing) return;
    setIsPreparing(true);
    setPublishError('');
    setPublishStatus('generating_images');
    try {
      const result = await apiRetryImage(activeDraft.id, imageIndex);
      setPublishArtifact(result.artifact);
      setPublishStatus(result.status);
    } catch (err) {
      setPublishStatus('failed');
      setPublishError((err as Error).message || '重试图片失败');
    } finally {
      setIsPreparing(false);
    }
  }, [activeDraft, isPreparing]);

  // ─── 空状态 ───
  if (!activeDraft) {
    return (
      <>
        <header className="page-header">
          <h1 className="page-title">草稿管理</h1>
          <p className="page-subtitle">编辑、QA 和管理生成的小红书笔记草稿</p>
        </header>
        <div className="page-body">
          <div className="empty-state" style={{ padding: '80px 0' }}>
            <div className="empty-icon">▤</div>
            <div className="empty-title">暂无草稿</div>
            <div className="empty-desc">
              到「选题池」选择一个选题并生成草稿，草稿会出现在左侧菜单。
            </div>
            <button className="btn btn-primary btn-lg" onClick={() => { window.location.href = '/topics'; }}>
              去选题 →
            </button>
          </div>
        </div>
      </>
    );
  }

  // 配图数据：封面文案做第一张，后面最多 3 张配图建议
  const imageCards: { label: string; content: string }[] = [];
  if (activeDraft.coverText) {
    imageCards.push({ label: '封面', content: activeDraft.coverText });
  }
  const suggestions = activeDraft.imagesSuggestions ?? [];
  for (let i = 0; i < Math.min(3, suggestions.length); i++) {
    imageCards.push({ label: `图${i + 1}`, content: suggestions[i] });
  }

  return (
    <div style={{
      height: '100%', overflowY: 'auto',
      background: 'var(--bg-secondary, rgba(0,0,0,0.15))',
    }}>
      <div style={{ maxWidth: 820, margin: '0 auto', padding: 'var(--space-lg) var(--space-xl)' }}>

        {/* ── 顶部操作栏 ── */}
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          marginBottom: 'var(--space-lg)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
            <h1 style={{
              fontFamily: 'var(--font-display)', fontSize: '1.2rem',
              fontWeight: 700, color: 'var(--cream-200)', margin: 0,
            }}>
              {activeDraft.titles[activeTitle]}
            </h1>
            {/* Delete Button */}
            {deleteConfirmId === activeDraft.id ? (
              <span style={{ display: 'flex', gap: 4 }}>
                <button
                  className="btn btn-sm" style={{ color: 'var(--danger)', borderColor: 'var(--danger)', fontSize: '0.72rem' }}
                  onClick={() => handleDeleteDraft(activeDraft.id)}
                >确认删除</button>
                <button
                  className="btn btn-sm btn-secondary" style={{ fontSize: '0.72rem' }}
                  onClick={() => setDeleteConfirmId(null)}
                >取消</button>
              </span>
            ) : (
              <button
                className="btn btn-sm btn-secondary"
                style={{ fontSize: '0.72rem', opacity: 0.5, padding: '2px 8px' }}
                onClick={() => setDeleteConfirmId(activeDraft.id)}
                title="删除该草稿"
              >删除</button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-sm)', alignItems: 'center' }}>
            {publishStatus !== 'idle' && (
              <span style={{
                fontSize: '0.78rem',
                color: publishStatus === 'needs_user_confirm' ? 'var(--success)' :
                  publishStatus === 'failed' ? 'var(--danger)' : 'var(--sage-400)',
              }}>
                {publishError || STATUS_LABEL[publishStatus]}
              </span>
            )}
            <button className="btn btn-secondary btn-sm" onClick={() => copyToClipboard(
              `${activeDraft.titles[activeTitle]}\n\n${editBody}\n\n${activeDraft.hashtags.map(t => `#${t}`).join(' ')}`,
            )}>复制全文</button>
            {activeDraft.status !== 'published' ? (
              <button
                className="btn btn-primary"
                onClick={handlePreparePublish}
                disabled={isPreparing}
              >
                {isPreparing ? '处理中...' : '一键发布准备 →'}
              </button>
            ) : (
              <span style={{
                fontSize: '0.95rem', color: 'var(--success)',
                padding: '8px 20px',
                background: 'rgba(93, 170, 104, 0.08)',
                border: '1px solid rgba(93, 170, 104, 0.3)',
                borderRadius: 'var(--radius-sm)',
                fontWeight: 600,
                letterSpacing: '0.02em',
              }}>✓ 已发布</span>
            )}
            {activeDraft.status !== 'published' && (
              <button
                className="btn btn-secondary"
                onClick={handleMarkPublished}
              >
                标记已发布
              </button>
            )}
          </div>
        </div>

        {/* ── 配图卡片（封面 + 最多3张） ── */}
        {imageCards.length > 0 && (
          <div style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${Math.min(imageCards.length, 4)}, 1fr)`,
            gap: 'var(--space-sm)',
            marginBottom: 'var(--space-lg)',
          }}>
            {imageCards.map((card, idx) => (
              <div key={idx} style={{
                aspectRatio: '3 / 4',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-subtle)',
                background: idx === 0
                  ? 'linear-gradient(135deg, rgba(196, 171, 90, 0.08), rgba(196, 171, 90, 0.02))'
                  : 'rgba(255, 255, 255, 0.02)',
                padding: 'var(--space-md)',
                display: 'flex', flexDirection: 'column',
                overflow: 'hidden',
              }}>
                <span style={{
                  fontSize: '0.68rem',
                  color: idx === 0 ? 'var(--gold-500)' : 'var(--sage-600)',
                  fontWeight: 600, letterSpacing: '0.06em',
                  marginBottom: 6, flexShrink: 0,
                }}>
                  {card.label}
                </span>
                <div style={{
                  fontSize: idx === 0 ? '0.88rem' : '0.78rem',
                  color: idx === 0 ? 'var(--cream-200)' : 'var(--sage-400)',
                  lineHeight: 1.5, fontWeight: idx === 0 ? 500 : 400,
                  overflow: 'hidden', flex: 1,
                }}>
                  {card.content}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ── XHS 风格编辑器 ── */}
        <div style={{
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border-subtle)',
          background: 'rgba(255, 255, 255, 0.02)',
          overflow: 'hidden',
          marginBottom: 'var(--space-lg)',
        }}>
          {/* 标题区 */}
          <div style={{
            padding: 'var(--space-md) var(--space-lg)',
            borderBottom: '1px solid var(--border-grid)',
          }}>
            <div style={{
              fontSize: '0.7rem', color: 'var(--sage-600)',
              marginBottom: 6, letterSpacing: '0.04em',
            }}>
              标题（点击切换备选）
            </div>
            {activeDraft.titles.map((title, i) => (
              <div
                key={title}
                onClick={() => setActiveTitle(i)}
                style={{
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-sm)',
                  cursor: 'pointer',
                  background: i === activeTitle ? 'rgba(196, 171, 90, 0.08)' : 'transparent',
                  border: `1px solid ${i === activeTitle ? 'var(--gold-500)' : 'transparent'}`,
                  marginBottom: 4,
                  transition: 'all 0.12s',
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                }}
              >
                <span style={{
                  fontWeight: i === activeTitle ? 600 : 400,
                  color: i === activeTitle ? 'var(--cream-200)' : 'var(--sage-400)',
                  fontSize: '0.92rem',
                }}>{title}</span>
                <span style={{
                  fontSize: '0.68rem', color: 'var(--sage-600)',
                  fontFamily: 'var(--font-mono)', flexShrink: 0, marginLeft: 8,
                }}>{title.length}字</span>
              </div>
            ))}
          </div>

          {/* 正文区 */}
          <div style={{ padding: 'var(--space-md) var(--space-lg)' }}>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              marginBottom: 8,
            }}>
              <span style={{ fontSize: '0.7rem', color: 'var(--sage-600)', letterSpacing: '0.04em' }}>正文</span>
              <span style={{ fontSize: '0.7rem', color: 'var(--sage-600)', fontFamily: 'var(--font-mono)' }}>
                {editBody.length} 字
              </span>
            </div>
            <textarea
              value={editBody}
              onChange={e => setEditBody(e.target.value)}
              placeholder="输入正文内容..."
              style={{
                width: '100%', minHeight: 300, resize: 'vertical',
                background: 'transparent', border: 'none', outline: 'none',
                color: 'var(--cream-200)', fontSize: '0.9rem', lineHeight: 1.8,
                fontFamily: 'inherit', padding: 0,
              }}
            />
          </div>

          {/* 标签区 */}
          <div style={{
            padding: 'var(--space-sm) var(--space-lg) var(--space-md)',
            borderTop: '1px solid var(--border-grid)',
          }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {activeDraft.hashtags.map((tag, i) => (
                <span key={`${tag}-${i}`} style={{
                  fontSize: '0.82rem', color: 'var(--text-accent)', cursor: 'default',
                }}>
                  #{tag}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* ── 发布配图进度 ── */}
        {publishArtifact && (
          <div style={{
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-subtle)',
            background: 'rgba(255, 255, 255, 0.02)',
            padding: 'var(--space-md) var(--space-lg)',
            marginBottom: 'var(--space-lg)',
          }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--sage-400)', marginBottom: 'var(--space-sm)' }}>
              配图生成 · {publishArtifact.bodyCharCount}字
            </div>
            {publishArtifact.images.map((image) => (
              <div key={image.index} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '4px 0', fontSize: '0.78rem', color: 'var(--sage-400)',
                borderBottom: '1px solid var(--border-grid)',
              }}>
                <span>
                  图{image.index} · {image.status === 'success' ? '✓ 已完成' :
                   image.status === 'failed' ? '✕ 失败' : '… 生成中'}
                </span>
                {image.status === 'failed' && (
                  <button className="btn btn-sm" style={{ fontSize: '0.7rem', padding: '1px 8px' }}
                    onClick={() => handleRetryImage(image.index)} disabled={isPreparing}>
                    重试
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* ── 评论引导语 ── */}
        {activeDraft.commentGuide && (
          <div style={{
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-subtle)',
            background: 'rgba(255, 255, 255, 0.02)',
            padding: 'var(--space-md) var(--space-lg)',
            marginBottom: 'var(--space-md)',
          }}>
            <div style={{ fontSize: '0.7rem', color: 'var(--sage-600)', marginBottom: 6, letterSpacing: '0.04em' }}>
              评论引导语
            </div>
            <p style={{ color: 'var(--sage-300)', fontSize: '0.88rem', lineHeight: 1.7, margin: 0 }}>
              {activeDraft.commentGuide}
            </p>
          </div>
        )}

        {/* ── QA 风险评估 ── */}
        {activeDraft.qaResult && (
          <div style={{
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border-subtle)',
            background: 'rgba(255, 255, 255, 0.02)',
            padding: 'var(--space-md) var(--space-lg)',
            marginBottom: 'var(--space-lg)',
          }}>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              marginBottom: 'var(--space-sm)',
            }}>
              <span style={{ fontSize: '0.7rem', color: 'var(--sage-600)', letterSpacing: '0.04em' }}>
                QA 风险评估
              </span>
              <span className={`tag ${
                activeDraft.qaResult.overallRisk === 'low' ? 'tag-success' :
                activeDraft.qaResult.overallRisk === 'medium' ? 'tag-warning' : 'tag-danger'
              }`} style={{ fontSize: '0.68rem' }}>
                {activeDraft.qaResult.overallRisk === 'low' ? '低风险' :
                  activeDraft.qaResult.overallRisk === 'medium' ? '中风险' : '高风险'}
              </span>
            </div>
            {activeDraft.qaResult.checks.map((check, i) => (
              <div key={`${check.name}-${i}`} style={{
                display: 'flex', alignItems: 'flex-start', gap: 8, padding: '4px 0',
              }}>
                <span style={{
                  fontSize: '0.75rem', flexShrink: 0, width: 16, textAlign: 'center',
                  color: check.passed ? 'var(--success)' : check.risk === 'high' ? 'var(--danger)' : 'var(--warning)',
                }}>
                  {check.passed ? '✓' : check.risk === 'high' ? '✕' : '!'}
                </span>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '0.78rem', color: 'var(--sage-300)' }}>{check.name}</span>
                  <span style={{ fontSize: '0.72rem', color: 'var(--sage-500)', marginLeft: 6 }}>{check.message}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
