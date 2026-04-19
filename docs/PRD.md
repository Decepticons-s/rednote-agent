# Rednote Growth Agent — PRD & 开发状态记录

> 最后更新：2026-04-18 22:28

## 1. 产品定位

一站式小红书内容营销 Agent，面向品牌运营者/个人创作者，实现从竞品研究到内容发布的全流程自动化。

## 2. 核心功能模块

### 2.1 内容研究 ✅
| 功能 | 状态 | 说明 |
|------|------|------|
| 关键词搜索 | ✅ 完成 | 通过 bb-browser 自动搜索小红书 |
| 搜索批次分组 | ✅ 完成 | 每次搜索记录为独立批次，带时间戳和关键词 |
| 素材收藏 | ✅ 完成 | ☆/⭐ 收藏按钮，持久化到 SQLite |
| 30天数据保留 | ✅ 完成 | 超过30天的批次默认隐藏，可手动展开 |
| 直接生成选题 | ✅ 完成 | 从研究页直接调 API，按批次筛选素材 |

### 2.2 选题池 ✅
| 功能 | 状态 | 说明 |
|------|------|------|
| AI 选题生成 | ✅ 完成 | 基于选定批次素材生成 3-6 个选题 |
| 按批次筛选 | ✅ 完成 | `activeSourceIds` 确保只用对应批次素材 |
| 选题选择 | ✅ 完成 | 单选后进入草稿生成 |
| 重新生成 | ✅ 完成 | 带 loading 状态 |
| 生成草稿 | ✅ 完成 | 带 loading 状态，完成后自动跳转 |

### 2.3 草稿管理 ✅
| 功能 | 状态 | 说明 |
|------|------|------|
| XHS 风格编辑器 | ✅ 完成 | 封面+3张配图卡片、标题选择器、正文编辑 |
| 标题备选 | ✅ 完成 | 点击切换多个 AI 生成标题 |
| QA 审核 | ✅ 完成 | 风险等级评估，底部展示 |
| 评论引导语 | ✅ 完成 | 展示在 QA 卡片上方 |
| 复制全文 | ✅ 完成 | 一键复制标题+正文+标签 |
| 标记已发布 | ✅ 完成 | 手动标记 draft → published |
| 侧边栏分组 | ✅ 完成 | 编辑中 / 已发布（折叠） |
| 删除草稿 | ✅ 完成 | 二次确认 |

### 2.4 一键发布准备 ✅
| 功能 | 状态 | 说明 |
|------|------|------|
| AI 配图（Flow） | ✅ 完成 | 封面+3张图片，中文文案风格 |
| XHS 自动填充 | ✅ 完成 | 自动填写标题、正文、标签到发布页 |
| 图片上传 | ✅ 完成 | 自动上传到 XHS 发布页 |
| 手动确认发布 | ✅ 设计完成 | 用户手动点击发布（安全策略） |

### 2.5 设置 ✅
| 功能 | 状态 | 说明 |
|------|------|------|
| 品牌信息 | ✅ 完成 | 品牌名、定位、调性、人设 |
| 产品信息 | ✅ 完成 | 产品名、卖点、价格、目标用户 |
| 持久化 | ✅ 完成 | SQLite 存储 |

### 2.6 多账号管理 🚧
| 功能 | 状态 | 说明 |
|------|------|------|
| 业务线（AccountGroup） | ✅ 后端完成 | 按业务类型分组账号，组内共享研究/选题/品牌设置 |
| 账号（Account） | ✅ 后端完成 | 每个账号独立人设、独立草稿箱 |
| 数据隔离 | ✅ 后端完成 | 研究/选题按 groupId 隔离，草稿按 accountId 隔离 |
| 自动数据迁移 | ✅ 完成 | 现有数据自动归入默认业务线/默认账号 |
| 账号人设覆盖 | ✅ 后端完成 | 生成草稿时用账号 persona/tone 覆盖品牌设置 |
| 前端账号切换 | ⬜ 未开始 | 侧边栏业务线/账号树 + 切换器 |
| 登录态管理 | ⬜ 未开始 | CDP Browser Context + Cookie 持久化 |
| 统一审核视图 | ⬜ 未开始 | 仪表盘查看所有账号待审核草稿 |

## 3. 数据生命周期

### 3.1 草稿状态机
```
draft (新建) → published (手动标记) → archived (待实现)
```
- `draft`: 编辑中，显示在侧边栏"编辑中"分组
- `published`: 已发布，移入侧边栏"已发布"折叠组，编辑器显示绿色徽章
- `archived`: 计划中，暂未实现

### 3.2 研究素材保留策略
- 所有素材**永久保存**在 SQLite
- 前端默认只显示**最近 30 天**的搜索批次
- 超过 30 天的批次可手动展开查看
- **收藏** (bookmarked) 的素材不受时间过滤影响

## 4. 技术架构

### 4.1 技术栈
- **前端**: React 18 + Vite + TypeScript
- **后端**: Node.js HTTP server + tsx watch
- **数据库**: SQLite (better-sqlite3)
- **浏览器自动化**: bb-browser (Chrome CDP)
- **AI**: OpenAI-compatible LLM API
- **配图**: Google Flow (browser automation)

### 4.2 数据库 Schema (关键表)
```sql
drafts: id, workspace_id, topic_id, platform, content_type, titles, body,
        hashtags, cover_text, images_suggestions, comment_guide,
        source_ids, status(draft/published/archived), qa_result,
        created_at, updated_at

research_sources: id, workspace_id, type, platform, url, title, content,
                  author, metrics, raw_data, collected_at,
                  bookmarked(INTEGER DEFAULT 0)

topics: id, workspace_id, brief_id, title, angle, rationale,
        source_refs, selected, created_at, group_id

account_groups: id, workspace_id, name, description, color,
               sort_order, created_at, updated_at

accounts: id, group_id, workspace_id, name, platform,
          xhs_user_id, xhs_username, avatar_url, persona, tone,
          is_default, sort_order, created_at, updated_at

account_sessions: id, account_id, cookies, local_storage,
                  login_status, xhs_username, last_checked_at,
                  expires_at, created_at, updated_at
```

### 4.3 API 端点
| Method | Path | 说明 |
|--------|------|------|
| GET | /api/status | 服务状态 |
| GET/POST | /api/settings | 品牌+产品设置 |
| POST | /api/research | 关键词搜索（返回批次数据） |
| GET | /api/sources | 所有素材 |
| POST | /api/topics | 生成选题（接受 sourceIds 过滤） |
| GET | /api/topics | 获取选题 |
| POST | /api/drafts | 生成草稿 |
| GET | /api/drafts | 获取草稿列表 |
| DELETE | /api/drafts/:id | 删除草稿 |
| PUT | /api/drafts/:id/status | 更新草稿状态 |
| PUT | /api/sources/:id/bookmark | 切换素材收藏 |
| POST | /api/publish/prepare | 发布准备（配图+填充） |
| POST | /api/publish/retry-image | 重试单张配图 |

## 5. 已知问题 & 待办

### P0 (高优先 — 多账号)
- [ ] **前端多账号切换 UI**：侧边栏业务线/账号树 + 切换器，所有页面 API 带 groupId/accountId
- [ ] **登录态管理**：CDP Browser Context Cookie 注入/捕获，自动续期
- [ ] **统一审核视图**：仪表盘展示所有账号待审核草稿

### P0 (高优先 — 已有)
- [ ] **设置自动填充**：设置页新增「从我的小红书账号导入」按钮
- [ ] 自动归档触发条件设计（按时间？按操作？）

### P1 (中优先)
- [ ] 批量选题生成草稿（同组所有账号各生成一篇）
- [ ] 草稿收藏功能完善（目前只有状态字段，缺 UI）
- [ ] 搜索结果内容预览（展开查看完整正文）

### P2 (低优先)
- [ ] 数据导出功能（CSV/JSON）
- [ ] 定时自动研究
- [ ] 发布数据回收（发布后追踪互动数据）
