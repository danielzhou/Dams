# Dams — 用自然语言创建网站和网页工具

[在线试用](https://danielzhou.github.io/Dams/) · [v1.0.0 发布页](https://github.com/danielzhou/Dams/releases/tag/v1.0.0) · [项目简述](docs/product/overview.md) · [一页 PDF](docs/product/Dams.pdf) · [路线图](docs/plans/roadmap.md) · [公开 Demo 验收记录](docs/features/project-versions/release.md)

输入「给我写个简单的数独吧，最简单的demo我看下。」创建后试填一个空格。再说「只把页面标题改为晚间数独，保留题面和交互」。试用候选版，采用后刷新，检查新标题还在不在。想换回原版，点预览栏的版本号，选择上一版并确认恢复。

## 项目简介

- **从空白创建。** 在桌面浏览器用自然语言描述网站或单页工具。需求明确时直接生成，需要补充信息时在工作区继续对话。
- **试用后再决定。** 可以切换桌面和窄屏预览、查看只读源码。修改前须同意本次发送当前版源码和修改要求。放弃候选保留原版。
- **免登录。** 一个浏览器默认可同时保留 3 个项目，每个项目每天 10 轮，按北京时间零点重置。首版或候选成功预览后扣一轮，放弃不退。采用、恢复和重开不调用模型。实际可用性还受平台预算限制。

## 🛠️ 技术栈

| 层面 | 技术 | 版本 |
|---|---|---|
| 服务端 | Go 标准库 HTTP、CGO | Go 1.26 |
| 工作区 | React、TypeScript、Vite | 19、5、7 |
| 数据 | SQLite、go-sqlite3、IndexedDB、Web Crypto | SQLite 3，驱动 1.14 |
| 检查 | Go race、Vitest、Playwright | Vitest 4、Playwright 1 |

## 🏗️ 架构概览

~~~text
浏览器工作区 ───► Go API ───► 平台模型 / 已获准的个人模型
  ├─ 隔离预览       └── SQLite 记录匿名身份、额度和尝试
  └─ 本地加密快照
独立授权页 ────► Go 单次授权接口
~~~

从首页「我的项目」切换作品。每个项目保留当前版和上一份已采用版的代码与对话。名额用满后，新建前须选择替换目标，保存成功才替换，沿用该位置当天的轮数。刷新会丢弃未采用的候选和作品内临时输入。清理站点数据会丢失本地作品。详见[架构说明](docs/design/architecture.md)。

## 📁 项目结构

~~~text
Dams/
├── src/
│   ├── web/             React 工作区与浏览器测试
│   ├── keypage/         独立授权页
│   └── *.go             HTTP、模型、额度及测试
├── scripts/             本地启停、测试与交付脚本
├── deploy/              服务单元、受限接收器与配置模板
├── .github/workflows/   Demo 自动发布与手动补发 Pages
├── docs/                产品、架构和各阶段证据摘要
├── agents/              研发角色约定
├── memory/              项目决策记录
├── security/            安全约束
└── standards/           工程规范
~~~

## 🚀 快速开始

### 前置条件

本地开发适用于 macOS 或 Linux。准备 Go 1.26、支持 CGO 的 C 编译器、Node.js 24 或 26、npm、Python 3.11+ 和 Bash。浏览器集成测试另需 Chrome 或 Chromium。全部命令从仓库根目录执行。

### 安装与启动

默认分支为 [main](https://github.com/danielzhou/Dams)。复现特定版本时，从 [GitHub Releases](https://github.com/danielzhou/Dams/releases) 选择对应 Tag 的源码。

~~~bash
bash scripts/install-app.sh
bash scripts/start.sh --fixture
~~~

打开 [本地工作区](http://127.0.0.1:4173/)，确认右上角显示“本地模拟”。无需注册或输入真实密钥。

1. 输入上面的数独提示。模拟模式使用固定 4×4 棋盘，首行第二格可以填 2。
2. 输入「只把标题改为晚间数独」，确认发送，采用候选后刷新，从「我的项目」重开，在版本号下拉框中选择「上一版 V1」，点击「恢复此版」并确认。
3. 输入 `broken` 可检查一次启动修复。模拟模式不使用真实模型，其他描述可能得到固定样例。

**切换到真实模型**　先按[本机配置](docs/plans/ab-deployment.md#mac)准备私有文件。只有明确接受费用时才开启平台模式。首次启动请选择单独的浏览器配置，以免替换已有作品。

### 常用命令

| 用途 | 命令 |
|---|---|
| 本地真实模式启动或重启 | `bash scripts/start.sh` 或 `bash scripts/restart.sh` |
| 停止本地服务 | `bash scripts/stop.sh` |
| 重启本地模拟 | `bash scripts/restart.sh --fixture` |
| 结构检查 | `bash scripts/check-structure.sh` |
| 联合静态检查 | `bash scripts/lint.sh` |
| Go、前端和脚本测试 | `bash scripts/test.sh` |
| 正式构建 | `bash scripts/verify.sh --check build` |
| 独立本地 Chrome 集成 | `bash scripts/verify.sh --check integration` |
| 正式制品启动、端口冲突与账本检查 | `bash scripts/check-delivery.sh` |
| 本地真实数独验收，会计费 | `bash scripts/check-e2e.sh --local --confirm-cost` |

## ⚙️ 配置说明

### 环境变量（`.env`）

本地真实模式只从仓库根目录的私有 `.env` 读取应用配置，权限 600 或 400。按照 [本机设置](docs/plans/ab-deployment.md#mac) 从 [.env.example](.env.example) 创建。旧的 `.env.deepseek`、`.env.local` 和同名进程变量不覆盖应用字段。Lighthouse 的应用配置在 `~/.config/dams/.env`，使用 [服务器模板](deploy/lighthouse.env.example)。密钥只留在对应环境。

| 变量 | 作用 | 默认值或要求 |
|---|---|---|
| DAMS_SECRET | 匿名票据及摘要 | 正式服务必填，至少 32 字节，保持稳定 |
| DEEPSEEK_API_KEY、DAMS_VERIFIED_RATES | 平台调用及费率确认 | 开关必填 0 或 1。启用必须填 Key 并核准费用，模板默认关闭 |
| DAMS_EDITS_ENABLED | 改版、采用与恢复 | 必填 0 或 1，模板默认 0。浏览器跟随后端，关写时可读两版 |
| DAMS_PROJECT_LIMIT、DAMS_DAILY_ROUNDS | 同时保留的项目数、每项目每天的平台轮数 | 可选，默认 3 和 10。分别允许整数 1–100 和 1–10000。旧主机先升级配置白名单再显式填写 |
| STUDIO_ORIGIN、APP_PORT、DAMS_DB | 被允许的工作区来源、端口、账本路径 | 本机启动器固定环回来源、8080 和本地状态路径；部署时显式设置来源及独立持久目录 |
| KEY_ORIGIN、BYOK_APPROVED、QWEN_WORKSPACE | 独立授权域及供应商名单 | 默认关闭，真实代转须先获准 |
| VITE_API_ORIGIN | 公开 API 地址 | 本地使用环回地址。Pages 构建取自仓库变量 DAMS_PUBLIC_API |
| CHROME_BIN | 浏览器测试可执行文件 | 可选，macOS 优先使用已安装的 Chrome |

### 敏感信息

开发机和主机分别保管凭据。不要把密钥写进需求、前端、提交或日志。真实模式不自动回退到模拟模式。

## 🚢 部署

[GitHub Pages](https://danielzhou.github.io/Dams/) 提供工作区，腾讯云 Lighthouse 的 systemd 用户服务运行 Go。[Actions](.github/workflows/deploy-demo.yml) 仅在推送指向 main 最新提交的正式版本标签（如 v1.0.0）后自动发布，通过 SSH 上传 Linux 二进制。后端就绪且 SHA 匹配后发布前端，再做联合冒烟。[线上版本](https://danielzhou.github.io/Dams/release.txt) 对应应用提交。普通分支推送只做检查，不更新线上服务。Pages 与 API 冒烟通过后，工作流创建 [GitHub Release](https://github.com/danielzhou/Dams/releases)，附带项目说明 PDF。详见[发布步骤](docs/plans/ab-deployment.md#2-应用发布)。

**本地启停脚本会构建前端，不能用来重启 Lighthouse。** 服务器日常运行无需 npm。已有主机先核对[运维包安装状态](docs/plans/ab-deployment.md#lighthouse-旧主机仅迁移一次)，再按[服务器命令表](docs/plans/ab-deployment.md#服务器命令)查看状态、日志或重启。

## 📚 文档导航

| 想了解什么 | 阅读入口 |
|---|---|
| 如何体验、实现取舍和下一步 | [简要说明](docs/product/overview.md) · [一页 PDF](docs/product/Dams.pdf) |
| 用户目标、范围、决策变化 | [Brief](docs/product/brief.md) · [产品需求和验收条件](docs/product/requirement.md) · [变更历史](docs/product/changelog.md) |
| 已经验证到哪、下次做什么 | [Roadmap](docs/plans/roadmap.md) · [技术债](docs/plans/debt/debt.md) · [联合 P7](docs/features/project-versions/release.md) |
| 服务和工作区怎么配合 | [架构](docs/design/architecture.md) · [Go 服务](src/README.md) · [浏览器工作区](src/web/README.md) · [个人授权页](src/keypage/README.md) |
| 本地测试、发布、故障恢复 | [本地验收计划](docs/plans/roadmap.md#3-本地验收计划) · [部署与验收手册](docs/plans/ab-deployment.md) |

## 🎮 功能特性

| 范围 | 当前状态 |
|---|---|
| [A 从零创建](docs/features/generate-preview/requirement.md) | 公开 Demo 已通过数独创建、填数和重开。v1.0.0 实测通过，前版曾出现无解样本，规则正确性仍需核对。个人 Key 通道未开放 |
| [B 修改与恢复](docs/features/project-versions/requirement.md) | 已通过改名、采用、刷新、版本下拉与恢复。公网记分牌在刷新重开后再次修改到 V3 |
| [C 记住这个例子](docs/features/example-replay/requirement.md) | P1 预备稿，暂缓。数独回归属于工程测试 |

## 📞 支持与联系

使用 [GitHub Issues](https://github.com/danielzhou/Dams/issues) 提交已脱敏的复现步骤、浏览器版本和错误类别。
