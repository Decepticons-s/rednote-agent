# Rednote Agent · 小红书 AI 运营工作台

<p align="center">
  <img src="https://img.shields.io/badge/platform-Xiaohongshu-FF2442?style=flat-square" />
  <img src="https://img.shields.io/badge/node-%3E%3D20-43853d?style=flat-square&logo=node.js" />
  <img src="https://img.shields.io/badge/pnpm-%3E%3D10-F69220?style=flat-square&logo=pnpm" />
  <img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" />
</p>

一站式小红书内容运营 AI Agent。从竞品研究、选题生成、草稿撰写到发布准备，全流程 AI 辅助，支持**多业务线 + 多账号**管理。

---

## ✨ 核心功能

| 模块 | 功能 |
|------|------|
| 🔍 **内容研究** | 通过关键词自动搜索小红书竞品内容，采集笔记数据（标题、正文、互动指标） |
| 💡 **AI 选题** | 基于采集的研究素材，AI 生成多角度选题建议 |
| ✍️ **草稿撰写** | 根据选题一键生成小红书风格笔记草稿，含标题、正文、标签、封面文案 |
| 🛡️ **QA 风险检查** | 自动检测敏感词、合规风险，生成风险评估报告 |
| 📋 **审核中心** | 跨业务线汇总所有待审核草稿，支持通过/编辑/驳回操作 |
| 👥 **多账号管理** | 多业务线架构，每条业务线下管理多个小红书账号 |

## 🏗️ 架构

```
┌─────────────────────────────────────────────────┐
│                  Web UI (React + Vite)           │
│  Dashboard │ Review │ Research │ Topics │ Drafts │
├─────────────────────────────────────────────────┤
│              API Server (Node HTTP)              │
├──────┬───────┬──────────┬────────┬───────┬──────┤
│Agent │Content│ Platform │Browser │Policy │Store │
│ Core │Engine │ Adapters │Runtime │Checker│(SQL) │
└──────┴───────┴──────────┴────────┴───────┴──────┘
         │           │
         ▼           ▼
    LLM API     bb-browser → Chrome CDP
```

**Monorepo 结构：**

```
apps/
  web/          → React 前端 (Vite)
  server/       → API 服务 (Node.js HTTP)
packages/
  agent-core/   → Agent 编排（预留）
  content-engine/ → LLM 内容生成（选题、草稿）
  platform-adapters/ → 小红书平台适配
  browser-runtime/   → bb-browser / Chrome CDP 封装
  policy/       → QA 风险检查
  storage/      → SQLite 数据持久化
  shared/       → 跨包共享类型和工具
```

## 🚀 快速开始

### 前置条件

- **Node.js** ≥ 20
- **pnpm** ≥ 10
- **[bb-browser](https://github.com/nicepkg/bb-browser)** — 浏览器控制工具
- **Google Chrome** — 用于小红书登录和内容采集
- **LLM API** — 兼容 OpenAI 接口的 LLM 服务

### 安装

```bash
git clone https://github.com/Decepticons-s/rednote-agent.git
cd rednote-agent
pnpm install
```

### 配置

```bash
cp .env.example .env
```

编辑 `.env` 填入你的 LLM API 配置：

```env
LLM_API_BASE=http://127.0.0.1:8080/v1
LLM_MODEL=gpt-4o
LLM_API_KEY=your-api-key
CDP_PORT=9222
```

### 启动

**一键启动（推荐）：**

```bash
./start.sh
```

这会自动启动 Chrome CDP、bb-browser daemon、API 服务和前端开发服务器。

**手动启动：**

```bash
# 1. 启动 Chrome（需要远程调试端口）
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
  --remote-debugging-port=9222 --user-data-dir=$HOME/.rednote-chrome &

# 2. 启动 bb-browser daemon
bb-browser daemon &

# 3. 启动开发服务器
pnpm run dev
```

打开 [http://localhost:5173](http://localhost:5173) 即可使用。

## 📐 数据隔离架构

```
业务线 (AccountGroup)
├── 品牌设置 (Brand/Product)     ← 组级共享
├── 研究素材 (Sources)           ← 组级共享
├── 选题池 (Topics)              ← 组级共享
├── 账号 A
│   ├── 人设 / 语气              ← 账号独有
│   └── 草稿箱 (Drafts)         ← 账号独有
└── 账号 B
    ├── 人设 / 语气
    └── 草稿箱 (Drafts)
```

- **业务线**是核心作用域：研究、选题、品牌设置在业务线内共享
- **账号**是草稿归属：每个账号有独立的人设和草稿箱
- **审核中心**是全局视图：跨所有业务线汇总待审核内容

## 🔌 API 接口

### 多账号管理

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/groups` | 获取所有业务线和账号 |
| POST | `/api/groups` | 创建业务线 |
| POST | `/api/accounts` | 创建账号 |
| POST | `/api/accounts/login-new` | 一键登录新账号 |

### 核心工作流

| 方法 | 路径 | 说明 |
|------|------|------|
| GET/POST | `/api/settings?groupId=` | 品牌/产品设置（按业务线） |
| POST | `/api/research` | 关键词搜索 `{ keywords, groupId }` |
| GET | `/api/sources?groupId=` | 获取研究素材 |
| POST | `/api/topics` | AI 生成选题 `{ sourceIds, groupId }` |
| POST | `/api/drafts` | AI 生成草稿 `{ topicId, accountId, groupId }` |
| GET | `/api/review/drafts` | 审核中心（跨业务线） |

## ⚠️ 安全约束

- **禁止无人值守发布**：系统不会自动执行最终发布操作，必须用户手动确认
- **禁止凭据泄露**：Cookie 和登录态仅在服务端保存和使用
- **禁止批量自动化**：不执行类机器人的批量操作或平台绕过行为
- **高风险内容拦截**：QA 系统自动检测并标记高风险内容

## 📝 开发

```bash
# 类型检查
pnpm typecheck

# 构建
pnpm build

# Web lint
pnpm --filter web lint

# 单包开发
pnpm --filter @rednote/content-engine build
```

## 🗺️ Roadmap

- [x] 内容研究 + 搜索
- [x] AI 选题生成
- [x] AI 草稿撰写 + QA
- [x] 多业务线 + 多账号管理
- [x] 一键登录（自动 Cookie 捕获）
- [x] 业务线数据隔离
- [x] 跨业务线审核中心
- [ ] 批量选题生成草稿（同组所有账号各生成一篇）
- [ ] 搜索结果内容预览（展开查看完整正文）
- [ ] 定时自动研究
- [ ] 品牌信息自动导入

## License

MIT
