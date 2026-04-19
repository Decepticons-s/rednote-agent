import { useState, useCallback, useEffect, useRef } from 'react';
import { BrowserRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import { useAppStore } from './hooks/useAppStore';
import type { Draft, AccountGroup, Account } from './api';
import { apiCreateGroup, apiDeleteGroup, apiDeleteAccount, apiGetGroups, apiLoginNewAccount, apiPollLogin } from './api';
import DashboardPage from './pages/Dashboard';
import ReviewPage from './pages/Review';
import ResearchPage from './pages/Research';
import TopicsPage from './pages/Topics';
import DraftsPage from './pages/Drafts';
import SettingsPage from './pages/Settings';
import './index.css';

const NAV_ITEMS = [
  { path: '/', icon: '◈', label: '仪表盘', section: '工作台' },
  { path: '/review', icon: '◉', label: '审核中心' },
  { path: '/research', icon: '⬡', label: '内容研究' },
  { path: '/topics', icon: '◇', label: '选题池' },
  { path: '/drafts', icon: '▤', label: '草稿管理', hasSub: true },
  { path: '/settings', icon: '⚙', label: '设置', section: '系统' },
];

function formatDate(ts: string): string {
  try {
    const d = new Date(ts);
    return d.toLocaleString('zh-CN', {
      month: 'numeric', day: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  } catch { return ts; }
}

function getLoginIcon(status?: string) {
  switch (status) {
    case 'logged_in': return '●';
    case 'expired': return '●';
    default: return '○';
  }
}

function getLoginColor(status?: string) {
  switch (status) {
    case 'logged_in': return 'var(--success)';
    case 'expired': return 'var(--warning)';
    default: return 'var(--sage-600)';
  }
}

function getLoginLabel(status?: string) {
  switch (status) {
    case 'logged_in': return '已登录';
    case 'expired': return '已过期';
    default: return '未登录';
  }
}

interface SidebarProps {
  drafts: Draft[];
  currentDraftId: string | null;
  onSelectDraft: (draftId: string) => void;
  groups: AccountGroup[];
  accounts: Account[];
  currentGroupId: string | null;
  currentAccountId: string | null;
  onSelectAccount: (accountId: string, groupId: string) => void;
  onRefreshAccounts: () => void;
}

function Sidebar({
  drafts, currentDraftId, onSelectDraft,
  groups, accounts, currentGroupId, currentAccountId,
  onSelectAccount, onRefreshAccounts,
}: SidebarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [publishedOpen, setPublishedOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set(groups.map(g => g.id)));
  const [addingGroup, setAddingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleteGroupConfirmId, setDeleteGroupConfirmId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [loginPendingGroupId, setLoginPendingGroupId] = useState<string | null>(null);
  const [loginPendingAccountId, setLoginPendingAccountId] = useState<string | null>(null);
  const [loginStatus, setLoginStatus] = useState('');
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const draftItems = drafts.filter(d => d.status === 'draft' || !d.status || d.status === '');
  const publishedItems = drafts.filter(d => d.status === 'published');

  const toggleGroup = (gid: string) => {
    setExpandedGroups(prev => {
      const next = new Set(prev);
      if (next.has(gid)) next.delete(gid); else next.add(gid);
      return next;
    });
  };

  const handleAddGroup = async () => {
    if (!newGroupName.trim()) return;
    try {
      await apiCreateGroup(newGroupName.trim());
      setNewGroupName('');
      setAddingGroup(false);
      onRefreshAccounts();
    } catch (err) {
      console.error('[Sidebar] 创建业务线失败:', err);
      setDeleteError(`创建失败: ${(err as Error).message}`);
      setTimeout(() => setDeleteError(''), 3000);
    }
  };

  // 点击 "+" 直接打开小红书登录，登录完成后自动获取用户名并创建账号
  const handleAddAccountViaLogin = async (groupId: string) => {
    if (loginPendingGroupId) return; // 已在登录中
    setLoginPendingGroupId(groupId);
    setLoginStatus('正在打开登录页...');
    try {
      const result = await apiLoginNewAccount(groupId);
      setLoginPendingAccountId(result.accountId);
      setLoginStatus('请在弹出的 Chrome 窗口中登录小红书');
    } catch (err) {
      console.error('[Sidebar] 打开登录失败:', err);
      setDeleteError(`登录失败: ${(err as Error).message}`);
      setTimeout(() => setDeleteError(''), 3000);
      setLoginPendingGroupId(null);
      setLoginPendingAccountId(null);
      setLoginStatus('');
    }
  };

  // 轮询登录状态
  useEffect(() => {
    if (!loginPendingAccountId) {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }

    pollTimerRef.current = setInterval(async () => {
      try {
        const result = await apiPollLogin(loginPendingAccountId);
        if (result.status === 'logged_in') {
          // 登录成功！
          setLoginStatus(`✓ 登录成功：${result.username}`);
          setLoginPendingGroupId(null);
          setLoginPendingAccountId(null);
          onRefreshAccounts();
          setTimeout(() => setLoginStatus(''), 3000);
        } else if (result.status === 'processing') {
          // 正在后台提取用户名
          setLoginStatus(result.message || '正在获取用户信息...');
        }
        // 'waiting' 状态则继续轮询
      } catch {
        // 轮询失败，继续重试
      }
    }, 3000);

    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [loginPendingAccountId, onRefreshAccounts]);

  const handleCancelLogin = async () => {
    if (loginPendingAccountId) {
      // 删除临时账号
      try { await apiDeleteAccount(loginPendingAccountId); } catch { /* ignore */ }
      onRefreshAccounts();
    }
    setLoginPendingGroupId(null);
    setLoginPendingAccountId(null);
    setLoginStatus('');
  };

  const handleDeleteGroup = async (gid: string) => {
    const groupAccounts = accounts.filter(a => a.groupId === gid);
    if (groupAccounts.length > 0) {
      setDeleteError(`请先删除「${groups.find(g => g.id === gid)?.name}」下的 ${groupAccounts.length} 个账号`);
      setTimeout(() => setDeleteError(''), 3000);
      return;
    }
    try {
      await apiDeleteGroup(gid);
      setDeleteError('');
      onRefreshAccounts();
    } catch (err) {
      setDeleteError(`删除失败: ${(err as Error).message}`);
      setTimeout(() => setDeleteError(''), 3000);
    }
  };

  const handleDeleteAccount = async (aid: string) => {
    try {
      await apiDeleteAccount(aid);
      setDeleteError('');
      onRefreshAccounts();
    } catch (err) {
      setDeleteError(`删除失败: ${(err as Error).message}`);
      setTimeout(() => setDeleteError(''), 3000);
    }
  };

  let currentSection = '';

  const renderDraftItem = (d: Draft) => (
    <button
      key={d.id}
      className={`sidebar-item ${currentDraftId === d.id && location.pathname.startsWith('/drafts') ? 'active' : ''}`}
      onClick={() => {
        onSelectDraft(d.id);
        navigate('/drafts');
      }}
      style={{
        paddingLeft: 38,
        fontSize: '0.78rem',
        lineHeight: 1.3,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'flex-start',
      }}
      title={`${d.titles[0]}\n${formatDate(d.createdAt)} · ${d.body.length}字`}
    >
      <div style={{
        overflow: 'hidden', textOverflow: 'ellipsis',
        whiteSpace: 'nowrap', width: '100%',
      }}>
        {d.titles[0] || '无标题'}
      </div>
      <div style={{
        fontSize: '0.65rem', color: 'var(--sage-600)',
        marginTop: 1, display: 'flex', gap: 6,
      }}>
        <span>{formatDate(d.createdAt)}</span>
        <span>{d.body.length}字</span>
      </div>
    </button>
  );

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <div className="sidebar-brand-icon">📕</div>
        <div className="sidebar-brand-text">REDNOTE</div>
      </div>

      {/* ── 业务线 / 账号树 ── */}
      <div style={{
        borderBottom: '1px solid var(--border-grid)',
        padding: '8px 0',
      }}>
        <div style={{
          padding: '4px 14px 8px',
          fontSize: '0.68rem',
          color: 'var(--sage-500)',
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}>
          <span>账号管理</span>
          <button
            onClick={() => setAddingGroup(true)}
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              color: 'var(--accent)', fontSize: '0.9rem', padding: '0 2px',
            }}
            title="添加业务线"
          >+</button>
        </div>

        {addingGroup && (
          <div style={{ padding: '0 14px 6px', display: 'flex', gap: 4 }}>
            <input
              autoFocus
              value={newGroupName}
              onChange={e => setNewGroupName(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleAddGroup()}
              placeholder="业务线名称"
              style={{
                flex: 1, background: 'var(--card-bg)', border: '1px solid var(--border-grid)',
                color: 'var(--text-primary)', padding: '4px 8px', fontSize: '0.76rem',
                borderRadius: 4, outline: 'none',
              }}
            />
            <button
              onClick={handleAddGroup}
              style={{
                background: 'var(--accent)', color: 'white', border: 'none',
                padding: '4px 10px', fontSize: '0.72rem', borderRadius: 4, cursor: 'pointer',
              }}
            >确定</button>
            <button
              onClick={() => setAddingGroup(false)}
              style={{
                background: 'transparent', color: 'var(--sage-500)', border: '1px solid var(--border-grid)',
                padding: '4px 8px', fontSize: '0.72rem', borderRadius: 4, cursor: 'pointer',
              }}
            >取消</button>
          </div>
        )}

        {groups.map(group => {
          const groupAccounts = accounts.filter(a => a.groupId === group.id);
          const isExpanded = expandedGroups.has(group.id);

          return (
            <div key={group.id}>
              <div
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '6px 14px', cursor: 'pointer',
                  fontSize: '0.82rem', color: 'var(--text-secondary)',
                  borderLeft: currentGroupId === group.id ? `2px solid ${group.color}` : '2px solid transparent',
                  transition: 'all 0.15s',
                }}
              >
                <span
                  onClick={() => toggleGroup(group.id)}
                  style={{
                    transform: isExpanded ? 'rotate(90deg)' : 'rotate(0)',
                    transition: 'transform 0.15s',
                    fontSize: '0.65rem', color: 'var(--sage-500)',
                    userSelect: 'none',
                  }}
                >▶</span>
                <span
                  style={{
                    width: 8, height: 8, borderRadius: '50%',
                    background: group.color, flexShrink: 0,
                  }}
                />
                <span
                  onClick={() => toggleGroup(group.id)}
                  style={{ flex: 1, fontFamily: 'var(--font-body)' }}
                >{group.name}</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleAddAccountViaLogin(group.id);
                  }}
                  disabled={!!loginPendingGroupId}
                  style={{
                    background: 'none', border: 'none', cursor: loginPendingGroupId ? 'default' : 'pointer',
                    color: loginPendingGroupId === group.id ? 'var(--gold-500)' : 'var(--sage-500)',
                    fontSize: '0.78rem', padding: '0 2px',
                    opacity: loginPendingGroupId && loginPendingGroupId !== group.id ? 0.3 : 1,
                  }}
                  title="添加账号（登录小红书）"
                >+</button>
                {deleteGroupConfirmId === group.id ? (
                    <span style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleDeleteGroup(group.id); setDeleteGroupConfirmId(null); }}
                        style={{
                          background: 'rgba(196, 92, 92, 0.15)', border: '1px solid var(--danger)',
                          color: 'var(--danger)', fontSize: '0.62rem', padding: '1px 6px',
                          borderRadius: 3, cursor: 'pointer',
                        }}
                      >删除</button>
                      <button
                        onClick={(e) => { e.stopPropagation(); setDeleteGroupConfirmId(null); }}
                        style={{
                          background: 'none', border: '1px solid var(--border-grid)',
                          color: 'var(--sage-500)', fontSize: '0.62rem', padding: '1px 6px',
                          borderRadius: 3, cursor: 'pointer',
                        }}
                      >取消</button>
                    </span>
                  ) : (
                    <button
                      onClick={(e) => { e.stopPropagation(); setDeleteGroupConfirmId(group.id); }}
                      style={{
                        background: 'none', border: 'none', cursor: 'pointer',
                        color: 'var(--sage-600)', fontSize: '0.68rem', padding: '0 2px',
                        opacity: 0.5, transition: 'opacity 0.15s',
                      }}
                      onMouseEnter={e => (e.currentTarget.style.opacity = '1', e.currentTarget.style.color = 'var(--danger)')}
                      onMouseLeave={e => (e.currentTarget.style.opacity = '0.5', e.currentTarget.style.color = 'var(--sage-600)')}
                      title="删除业务线"
                    >×</button>
                  )}
              </div>

              {isExpanded && (
                <div>
                  {loginPendingGroupId === group.id && (
                    <div style={{
                      padding: '6px 14px 6px 34px', display: 'flex', gap: 6, alignItems: 'center',
                      fontSize: '0.72rem', color: 'var(--gold-500)',
                      background: 'rgba(196, 171, 90, 0.05)',
                      borderBottom: '1px solid var(--border-grid)',
                    }}>
                      <span style={{ animation: 'pulse 1.5s infinite' }}>●</span>
                      <span style={{ flex: 1 }}>{loginStatus}</span>
                      <button
                        onClick={handleCancelLogin}
                        style={{
                          background: 'none', border: '1px solid var(--border-grid)',
                          color: 'var(--sage-500)', fontSize: '0.62rem', padding: '1px 6px',
                          borderRadius: 3, cursor: 'pointer',
                        }}
                      >取消</button>
                    </div>
                  )}
                  {groupAccounts.map(acct => (
                    <div
                      key={acct.id}
                      className={`sidebar-item ${currentAccountId === acct.id ? 'active' : ''}`}
                      style={{
                        paddingLeft: 34,
                        fontSize: '0.78rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        cursor: 'pointer',
                      }}
                      onClick={() => {
                        if (deleteConfirmId !== acct.id) onSelectAccount(acct.id, group.id);
                      }}
                    >
                      <span style={{
                        fontSize: '0.6rem',
                        color: getLoginColor(acct.loginStatus?.status),
                      }}>{getLoginIcon(acct.loginStatus?.status)}</span>
                      <span style={{ flex: 1, textAlign: 'left' }}>
                        {acct.name}
                        {acct.xhsUsername && (
                          <span style={{ color: 'var(--sage-500)', fontSize: '0.68rem', marginLeft: 4 }}>
                            @{acct.xhsUsername}
                          </span>
                        )}
                      </span>
                      {deleteConfirmId === acct.id ? (
                        <span style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
                          <button
                            onClick={(e) => { e.stopPropagation(); handleDeleteAccount(acct.id); setDeleteConfirmId(null); }}
                            style={{
                              background: 'rgba(196, 92, 92, 0.15)', border: '1px solid var(--danger)',
                              color: 'var(--danger)', fontSize: '0.6rem', padding: '1px 6px',
                              borderRadius: 3, cursor: 'pointer', whiteSpace: 'nowrap',
                            }}
                          >删除</button>
                          <button
                            onClick={(e) => { e.stopPropagation(); setDeleteConfirmId(null); }}
                            style={{
                              background: 'none', border: '1px solid var(--border-grid)',
                              color: 'var(--sage-500)', fontSize: '0.6rem', padding: '1px 6px',
                              borderRadius: 3, cursor: 'pointer', whiteSpace: 'nowrap',
                            }}
                          >取消</button>
                        </span>
                      ) : (
                        <>
                          <span style={{
                            fontSize: '0.62rem',
                            color: getLoginColor(acct.loginStatus?.status),
                            marginRight: 2,
                          }} title={`登录状态: ${getLoginLabel(acct.loginStatus?.status)}`}>
                            {getLoginLabel(acct.loginStatus?.status)}
                          </span>
                          <span
                              onClick={(e) => { e.stopPropagation(); setDeleteConfirmId(acct.id); }}
                              style={{
                                fontSize: '0.72rem', cursor: 'pointer',
                                color: 'var(--sage-600)',
                                opacity: 0.4, transition: 'all 0.15s',
                                lineHeight: 1,
                              }}
                              onMouseEnter={e => (e.currentTarget.style.opacity = '1', e.currentTarget.style.color = 'var(--danger)')}
                              onMouseLeave={e => (e.currentTarget.style.opacity = '0.4', e.currentTarget.style.color = 'var(--sage-600)')}
                              title="删除账号"
                            >×</span>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {deleteError && (
          <div style={{
            padding: '6px 14px',
            fontSize: '0.72rem',
            color: 'var(--danger)',
            background: 'rgba(196, 92, 92, 0.08)',
            borderTop: '1px solid rgba(196, 92, 92, 0.2)',
            animation: 'fadeIn 0.15s',
          }}>
            ⚠ {deleteError}
          </div>
        )}

        {loginStatus && !loginPendingGroupId && (
          <div style={{
            padding: '6px 14px',
            fontSize: '0.72rem',
            color: 'var(--success)',
            background: 'rgba(93, 170, 104, 0.08)',
            borderTop: '1px solid rgba(93, 170, 104, 0.2)',
            animation: 'fadeIn 0.15s',
          }}>
            {loginStatus}
          </div>
        )}
      </div>

      <nav className="sidebar-nav">
        {NAV_ITEMS.map(item => {
          const showSection = item.section && item.section !== currentSection;
          if (item.section) currentSection = item.section;
          const isActive = item.path === '/drafts'
            ? location.pathname.startsWith('/drafts')
            : location.pathname === item.path;

          return (
            <div key={item.path}>
              {showSection && (
                <div className="sidebar-section">{item.section}</div>
              )}
              <button
                className={`sidebar-item ${isActive ? 'active' : ''}`}
                onClick={() => navigate(item.path)}
              >
                <span className="sidebar-item-icon">{item.icon}</span>
                {item.label}
                {item.hasSub && draftItems.length > 0 && (
                  <span style={{
                    marginLeft: 'auto', fontSize: '0.68rem',
                    color: 'var(--sage-600)', fontFamily: 'var(--font-mono)',
                  }}>
                    {draftItems.length}
                  </span>
                )}
              </button>

              {/* 草稿子菜单 */}
              {item.hasSub && (
                <div style={{
                  maxHeight: location.pathname.startsWith('/drafts') ? 600 : 0,
                  overflow: 'hidden',
                  transition: 'max-height 0.25s ease',
                }}>
                  {/* 编辑中 */}
                  {draftItems.length > 0 && (
                    <>
                      <div style={{
                        padding: '10px 14px 10px 36px',
                        fontSize: '0.82rem',
                        color: 'var(--sage-400)',
                        letterSpacing: '0.02em',
                      }}>
                        编辑中
                      </div>
                      {draftItems.map(renderDraftItem)}
                    </>
                  )}

                  {/* 已发布 (折叠) */}
                  {publishedItems.length > 0 && (
                    <>
                      <button
                        style={{
                          display: 'flex', alignItems: 'center', gap: 6,
                          width: '100%', padding: '10px 14px 10px 36px',
                          background: 'none', border: 'none', cursor: 'pointer',
                          fontSize: '0.82rem', color: 'var(--sage-400)',
                          letterSpacing: '0.02em',
                          borderTop: '1px solid var(--border-grid)',
                          marginTop: 4,
                        }}
                        onClick={() => setPublishedOpen(!publishedOpen)}
                      >
                        <span style={{
                          transform: publishedOpen ? 'rotate(90deg)' : 'rotate(0)',
                          transition: 'transform 0.15s',
                          fontSize: '0.7rem',
                        }}>▶</span>
                        已发布 ({publishedItems.length})
                      </button>
                      {publishedOpen && publishedItems.map(renderDraftItem)}
                    </>
                  )}

                  {draftItems.length === 0 && publishedItems.length === 0 && (
                    <div style={{
                      padding: '8px 14px 8px 38px',
                      fontSize: '0.72rem', color: 'var(--sage-600)',
                      fontStyle: 'italic',
                    }}>
                      暂无草稿
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="sidebar-status">
        <span className="status-dot online" />
        <span style={{ fontSize: '0.78rem', color: 'var(--sage-400)', letterSpacing: '0.02em' }}>
          {accounts.length} 个账号 · {groups.length} 个业务线
        </span>
      </div>
    </aside>
  );
}

function AppContent() {
  const store = useAppStore();

  const handleSelectDraft = (draftId: string) => {
    store.update({ currentDraftId: draftId });
  };

  const handleSelectAccount = useCallback(async (accountId: string, groupId: string) => {
    if (groupId !== store.state.currentGroupId) {
      // Switching to a different group — reload all group data
      await store.switchGroup(groupId);
      // If the clicked account isn't the first one in the group, switch to it
      const groupAccounts = store.state.accounts.filter(a => a.groupId === groupId);
      if (groupAccounts[0]?.id !== accountId) {
        await store.switchAccount(accountId);
      }
    } else {
      // Same group, just switching account
      await store.switchAccount(accountId);
    }
  }, [store]);

  const handleRefreshAccounts = useCallback(async () => {
    try {
      const data = await apiGetGroups();
      const groupsList = data.groups ?? [];
      let accountsList = (data as { accounts?: Account[] }).accounts ?? [];
      // Also fetch accounts with login status
      const res = await fetch('/api/accounts');
      if (res.ok) {
        const accountsData = await res.json();
        if (accountsData.accounts) {
          accountsList = accountsData.accounts;
        }
      }
      store.update({ groups: groupsList, accounts: accountsList });
    } catch (err) {
      console.error('[App] 刷新账号数据失败:', err);
    }
  }, [store.update]);

  return (
    <div className="app-layout">
      <Sidebar
        drafts={store.state.drafts}
        currentDraftId={store.state.currentDraftId}
        onSelectDraft={handleSelectDraft}
        groups={store.state.groups}
        accounts={store.state.accounts}
        currentGroupId={store.state.currentGroupId}
        currentAccountId={store.state.currentAccountId}
        onSelectAccount={handleSelectAccount}
        onRefreshAccounts={handleRefreshAccounts}
      />
      <main className="main-content">
        <Routes>
          <Route path="/" element={<DashboardPage store={store} />} />
          <Route path="/review" element={<ReviewPage store={store} />} />
          <Route path="/research" element={<ResearchPage store={store} />} />
          <Route path="/topics" element={<TopicsPage store={store} />} />
          <Route path="/drafts" element={<DraftsPage store={store} />} />
          <Route path="/settings" element={<SettingsPage store={store} />} />
        </Routes>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppContent />
    </BrowserRouter>
  );
}
