import { useState, useCallback } from 'react';
import type { useAppStore } from '../hooks/useAppStore';
import { apiLoginAccount, apiConfirmLogin, apiLogoutAccount, apiGetGroups } from '../api';

interface Props {
  store: ReturnType<typeof useAppStore>;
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

export default function DashboardPage({ store }: Props) {
  const { state, update } = store;
  const [loginInProgress, setLoginInProgress] = useState<string | null>(null);
  const [loginMsg, setLoginMsg] = useState('');

  // Refresh account data periodically
  const refreshAccounts = useCallback(async () => {
    try {
      const data = await apiGetGroups();
      const res = await fetch('/api/accounts');
      if (res.ok) {
        const accountsData = await res.json();
        update({
          groups: data.groups ?? [],
          accounts: accountsData.accounts ?? [],
        });
      }
    } catch { /* ignore */ }
  }, [update]);

  const handleLogin = useCallback(async (accountId: string) => {
    setLoginInProgress(accountId);
    setLoginMsg('正在打开登录页面...');
    try {
      const result = await apiLoginAccount(accountId);
      if (result.status === 'login_window_opened') {
        setLoginMsg('请在 Chrome 中完成登录，然后点击确认');
      } else {
        setLoginMsg(`打开失败: ${JSON.stringify(result)}`);
      }
    } catch (err) {
      setLoginMsg(`连接失败: ${(err as Error).message}`);
      setLoginInProgress(null);
    }
  }, []);

  const handleConfirmLogin = useCallback(async (accountId: string) => {
    setLoginMsg('正在检查登录状态...');
    try {
      const result = await apiConfirmLogin(accountId);
      if (result.status === 'logged_in') {
        setLoginMsg(`✅ 登录成功: ${result.username ?? ''}`);
        await refreshAccounts();
        setTimeout(() => { setLoginInProgress(null); setLoginMsg(''); }, 2000);
      } else {
        setLoginMsg(`⚠️ ${result.message ?? '未检测到登录，请先在 Chrome 完成登录'}`);
      }
    } catch (err) {
      setLoginMsg(`确认失败: ${(err as Error).message}`);
    }
  }, [refreshAccounts]);

  const handleLogout = useCallback(async (accountId: string) => {
    try {
      await apiLogoutAccount(accountId);
      await refreshAccounts();
    } catch { /* ignore */ }
  }, [refreshAccounts]);

  const pendingDrafts = state.drafts.filter(d => d.status === 'draft' || !d.status);
  const publishedDrafts = state.drafts.filter(d => d.status === 'published');

  return (
    <>
      <header className="page-header">
        <h1 className="page-title">仪表盘</h1>
        <p className="page-subtitle">小红书内容运营全局视图</p>
      </header>

      <div className="page-body fade-in">
        <div className="metrics-grid" style={{ marginBottom: 'var(--space-xl)' }}>
          <div className="metric-card">
            <div className="metric-label">研究材料</div>
            <div className="metric-value">{state.sources.length}</div>
            <div className="metric-change up">已采集</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">选题池</div>
            <div className="metric-value">{state.topics.length}</div>
            <div className="metric-change">待选择</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">草稿</div>
            <div className="metric-value">{state.drafts.length}</div>
            <div className="metric-change">已生成</div>
          </div>
          <div className="metric-card">
            <div className="metric-label">账号</div>
            <div className="metric-value">{state.accounts.length}</div>
            <div className="metric-change">{state.accounts.filter(a => a.loginStatus?.status === 'logged_in').length} 已登录</div>
          </div>
        </div>

        {/* Account Login Management */}
        <div className="card" style={{ marginBottom: 'var(--space-xl)' }}>
          <div className="card-header">
            <span className="card-title">账号登录管理</span>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            <div style={{ overflow: 'auto' }}>
              <table style={{
                width: '100%', borderCollapse: 'collapse',
                fontSize: '0.88rem',
              }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-grid)' }}>
                    <th style={thStyle}>业务线</th>
                    <th style={thStyle}>账号</th>
                    <th style={thStyle}>平台</th>
                    <th style={thStyle}>XHS 用户名</th>
                    <th style={thStyle}>登录状态</th>
                    <th style={thStyle}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {state.accounts.map(acct => {
                    const group = state.groups.find(g => g.id === acct.groupId);
                    const isLoggingIn = loginInProgress === acct.id;
                    const status = acct.loginStatus?.status ?? 'unknown';

                    return (
                      <tr key={acct.id} style={{ borderBottom: '1px solid var(--border-grid)' }}>
                        <td style={tdStyle}>
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', gap: 6,
                          }}>
                            <span style={{
                              width: 8, height: 8, borderRadius: '50%',
                              background: group?.color ?? '#666', flexShrink: 0,
                            }} />
                            {group?.name ?? '—'}
                          </span>
                        </td>
                        <td style={tdStyle}>
                          <strong>{acct.name}</strong>
                          {acct.persona && (
                            <div style={{ fontSize: '0.72rem', color: 'var(--sage-500)', marginTop: 2 }}>
                              {acct.persona.slice(0, 30)}
                            </div>
                          )}
                        </td>
                        <td style={tdStyle}>
                          <span className="tag tag-default">{acct.platform}</span>
                        </td>
                        <td style={tdStyle}>
                          {acct.xhsUsername
                            ? <span style={{ color: 'var(--accent)' }}>@{acct.xhsUsername}</span>
                            : <span style={{ color: 'var(--sage-600)' }}>—</span>}
                        </td>
                        <td style={tdStyle}>
                          {status === 'logged_in' ? (
                            <span style={{ color: 'var(--success)', display: 'flex', alignItems: 'center', gap: 4 }}>
                              <span className="status-dot online" /> 已登录
                            </span>
                          ) : status === 'expired' ? (
                            <span style={{ color: 'var(--warning)', display: 'flex', alignItems: 'center', gap: 4 }}>
                              <span className="status-dot" style={{ background: 'var(--warning)' }} /> 已过期
                            </span>
                          ) : (
                            <span style={{ color: 'var(--sage-500)', display: 'flex', alignItems: 'center', gap: 4 }}>
                              <span className="status-dot" style={{ background: 'var(--sage-600)' }} /> 未登录
                            </span>
                          )}
                        </td>
                        <td style={tdStyle}>
                          {isLoggingIn ? (
                            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                              <button
                                className="btn btn-sm btn-primary"
                                onClick={() => handleConfirmLogin(acct.id)}
                              >
                                确认登录
                              </button>
                              <button
                                className="btn btn-sm btn-secondary"
                                onClick={() => { setLoginInProgress(null); setLoginMsg(''); }}
                              >
                                取消
                              </button>
                            </div>
                          ) : status === 'logged_in' ? (
                            <button
                              className="btn btn-sm btn-secondary"
                              onClick={() => handleLogout(acct.id)}
                              style={{ color: 'var(--danger)' }}
                            >
                              登出
                            </button>
                          ) : (
                            <button
                              className="btn btn-sm btn-primary"
                              onClick={() => handleLogin(acct.id)}
                            >
                              登录
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {loginMsg && (
              <div style={{
                padding: '10px 16px',
                borderTop: '1px solid var(--border-grid)',
                fontSize: '0.85rem',
                color: loginMsg.includes('✅') ? 'var(--success)'
                     : loginMsg.includes('⚠️') ? 'var(--warning)'
                     : 'var(--sage-300)',
                display: 'flex', alignItems: 'center', gap: 8,
              }}>
                {loginMsg.includes('正在') && (
                  <span className="spinner" style={{ width: 12, height: 12, borderWidth: 2 }} />
                )}
                {loginMsg}
              </div>
            )}
          </div>
        </div>

        {/* Pending Drafts for Review */}
        {pendingDrafts.length > 0 && (
          <div className="card" style={{ marginBottom: 'var(--space-xl)' }}>
            <div className="card-header">
              <span className="card-title">待审核草稿 ({pendingDrafts.length})</span>
              <button
                className="btn btn-sm btn-secondary"
                onClick={() => window.location.href = '/drafts'}
              >
                查看全部 →
              </button>
            </div>
            <div className="card-body" style={{ padding: 0 }}>
              <div className="result-list">
                {pendingDrafts.slice(0, 5).map(d => (
                  <div className="result-item" key={d.id} style={{ cursor: 'pointer' }}
                    onClick={() => {
                      store.update({ currentDraftId: d.id });
                      window.location.href = '/drafts';
                    }}
                  >
                    <div className="result-item-header">
                      <div className="result-item-title">{d.titles?.[0] || '无标题'}</div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        {d.qaResult && (
                          <span className={`tag ${
                            d.qaResult.overallRisk === 'low' ? 'tag-success' :
                            d.qaResult.overallRisk === 'medium' ? 'tag-warning' : 'tag-danger'
                          }`}>
                            风险: {d.qaResult.overallRisk}
                          </span>
                        )}
                        <span className="tag tag-default">{d.body?.length ?? 0}字</span>
                      </div>
                    </div>
                    <div className="result-item-meta">
                      <span className="result-item-stat">{formatTime(d.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Quick Actions */}
        <div className="card">
          <div className="card-header">
            <span className="card-title">快速操作</span>
          </div>
          <div className="card-body" style={{ display: 'flex', gap: 'var(--space-md)' }}>
            <button className="btn btn-primary btn-lg" onClick={() => window.location.href = '/research'}>
              开始研究 →
            </button>
            <button className="btn btn-secondary btn-lg" onClick={() => window.location.href = '/topics'}>
              查看选题
            </button>
            <button className="btn btn-secondary btn-lg" onClick={() => window.location.href = '/drafts'}>
              查看草稿
            </button>
          </div>
        </div>

        {/* Workflow */}
        <div className="card" style={{ marginTop: 'var(--space-xl)' }}>
          <div className="card-header">
            <span className="card-title">工作流程</span>
          </div>
          <div className="card-body">
            <div style={{ display: 'flex', gap: 'var(--space-xl)', alignItems: 'center' }}>
              {[
                { step: '1', label: '设置品牌', done: !!state.brand.name },
                { step: '2', label: '内容研究', done: state.sources.length > 0 },
                { step: '3', label: '生成选题', done: state.topics.length > 0 },
                { step: '4', label: '生成草稿', done: state.drafts.length > 0 },
                { step: '5', label: 'QA 发布', done: publishedDrafts.length > 0 },
              ].map((item, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-md)' }}>
                  <div style={{
                    width: 44,
                    height: 44,
                    borderRadius: 'var(--radius-md)',
                    background: item.done ? 'rgba(93, 170, 104, 0.1)' : 'var(--bg-card)',
                    border: `1px solid ${item.done ? 'rgba(93, 170, 104, 0.25)' : 'var(--border-default)'}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontFamily: 'var(--font-display)',
                    fontSize: item.done ? '1rem' : '0.95rem',
                    fontWeight: 700,
                    color: item.done ? 'var(--success)' : 'var(--sage-500)',
                  }}>
                    {item.done ? '✓' : item.step}
                  </div>
                  <div>
                    <div style={{
                      fontSize: '0.85rem',
                      fontWeight: 600,
                      color: item.done ? 'var(--cream-200)' : 'var(--sage-400)',
                    }}>{item.label}</div>
                    <div style={{
                      fontSize: '0.72rem',
                      color: 'var(--sage-600)',
                      textTransform: 'uppercase' as const,
                      letterSpacing: '0.08em',
                    }}>Step {item.step}</div>
                  </div>
                  {i < 4 && (
                    <div style={{
                      width: 32,
                      height: 1,
                      background: 'var(--border-default)',
                    }} />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Recent Sources */}
        {state.sources.length > 0 && (
          <div className="card" style={{ marginTop: 'var(--space-xl)' }}>
            <div className="card-header">
              <span className="card-title">最近采集 ({state.sources.length})</span>
            </div>
            <div className="card-body" style={{ padding: 0 }}>
              <div className="result-list">
                {state.sources.slice(0, 5).map(s => (
                  <div className="result-item" key={s.id}>
                    <div className="result-item-title">{s.title || '无标题'}</div>
                    <div className="result-item-meta">
                      <span className="result-item-stat">👤 {s.author}</span>
                      <span className="result-item-stat">❤️ {s.metrics.likes ?? 0}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

const thStyle: React.CSSProperties = {
  textAlign: 'left', padding: '10px 16px',
  fontSize: '0.78rem', color: 'var(--sage-500)',
  letterSpacing: '0.04em', textTransform: 'uppercase',
  fontWeight: 500,
};

const tdStyle: React.CSSProperties = {
  padding: '12px 16px',
  verticalAlign: 'middle',
};
