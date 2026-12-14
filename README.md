# Dams — 用自然语言创建网站和网页工具

输入“做一个可以按日期筛选场次的羽毛球俱乐部网站”，在同一工作区打开页面、查看源码并保存首版。重新打开已保存的作品无需调用模型。

**当前可在本机试用。** 下面的快速开始使用固定的模拟模型响应，页面交互、存储和额度逻辑实际运行。真实生成与公网部署尚未验收，详见[发布评估](docs/features/generate-preview/release.md)。

## 项目简介

- 首页提供自由输入和四个示例。真实模型适配器支持返回作品、追问用途或说明当前能力限制。
- 工作区提供隔离预览、桌面和窄屏切换、只读源码。同一浏览器站点只保留一个项目，清除站点数据可能导致作品丢失。
- 平台按浏览器计额，初次脚本异常可在预算允许时自动修复一次。个人密钥渠道默认关闭。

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

保存的是作品代码和创建对话。作品运行时输入的任务或筛选条件不承诺持久化。详见[架构说明](docs/design/architecture.md)。

## 📁 项目结构

~~~text
Dams/
├── src/
│   ├── web/             React 工作区与浏览器测试
│   ├── keypage/         独立授权页
│   └── *.go             HTTP、模型、额度及测试
├── scripts/             工程入口与人工发布辅助脚本
├── docs/                产品、架构和各阶段证据摘要
├── agents/              研发角色约定
├── memory/              项目决策记录
├── security/            安全约束
└── standards/           工程规范
~~~

## 🚀 快速开始

### 前置条件

准备 Go 1.26、支持 CGO 的 C 编译器、Node.js 24 或 26、npm、Python 3 和 Bash。浏览器集成测试另需 Chrome 或 Chromium。全部命令从仓库根目录执行。

### 安装与启动

~~~bash
bash scripts/install-app.sh
bash scripts/start.sh --fixture
~~~

打开 [本地工作区](http://127.0.0.1:4173/)，确认右上角显示“本地模拟”。无需注册或输入真实密钥。

1. 选择“俱乐部网站”，创建后筛选周日、查看详情、返回。
2. 刷新并选择“继续上次项目”。切换到源码后再返回预览。
3. 新建“任务看板”，确认替换后添加两项任务，点击任务改变状态。
4. 输入 `broken` 观察一次修复。非示例提示可能返回固定样例。不要用此模式衡量真实模型能力。

### 常用命令

| 用途 | 命令 |
|---|---|
| 停止本地服务 | `bash scripts/stop.sh` |
| 重启本地模拟 | `bash scripts/restart.sh --fixture` |
| 结构检查 | `bash scripts/check-structure.sh` |
| 联合静态检查 | `bash scripts/lint.sh` |
| Go 和前端单测 | `bash scripts/test.sh` |
| 正式构建 | `bash scripts/verify.sh --check build` |
| 独立本地 Chrome 集成 | `bash scripts/verify.sh --check integration` |

## ⚙️ 配置说明

本地启动器对允许的服务端变量按进程环境、`.env.local`、`.env` 的顺序读取。模拟模式不用真实凭据。配置参见 [.env.example](.env.example) 和 [运行说明](src/README.md)。

| 变量 | 作用 | 默认值或要求 |
|---|---|---|
| DAMS_SECRET | 匿名票据及摘要 | 正式服务必填，至少 32 字节，保持稳定 |
| DEEPSEEK_API_KEY、DAMS_VERIFIED_RATES | 平台调用及费率确认 | 默认关闭。核准费用上界后才可注入 Key 并启用 |
| STUDIO_ORIGIN、APP_PORT、DAMS_DB | 被允许的工作区来源、端口、账本路径 | 本机启动器固定环回来源、8080 和本地状态路径；部署时显式设置来源及独立持久目录 |
| KEY_ORIGIN、BYOK_APPROVED、QWEN_WORKSPACE | 独立授权域及供应商名单 | 默认关闭，真实代转须先获准 |
| VITE_API_ORIGIN | 公开 API 地址 | 本地使用环回地址。Pages 构建取自仓库变量 DAMS_PUBLIC_API |
| CHROME_BIN | 浏览器测试可执行文件 | 可选，macOS 优先使用已安装的 Chrome |

正式本地进程使用 `bash scripts/start.sh`。真实模型可能产生费用，不会自动回退到样例。不要向描述框、仓库、日志或反馈记录粘贴密钥。

## 🚢 部署

规划由 GitHub Pages 托管工作区，腾讯云 Lighthouse 运行 Go 服务。当前未发布。只有手动工作流和受控主机脚本，尚需核准域名、供应商、预算、隔离与回滚条件。[发布记录](docs/features/generate-preview/release.md)列出了阻塞项及验证顺序。

## 📚 文档导航

- [产品入口](docs/product/brief.md) · [需求总览](docs/product/requirement.md) · [需求变更](docs/product/changelog.md)
- [首次创建方案](docs/features/generate-preview/solution.md) · [评审](docs/features/generate-preview/code-review.md) · [测试](docs/features/generate-preview/testing.md)
- [独立密钥页](src/keypage/README.md) · [浏览器工作区](src/web/README.md)

## 🎮 功能特性

| 范围 | 状态 |
|---|---|
| A 从空白创建并重开 | 本地模拟验证通过，真实上线暂缓 |
| B 对话修改与版本恢复 | 设计范围，尚未开发 |
| C 保存例子与复验 | 后续规划 |

## 📞 支持与联系

使用 [GitHub Issues](https://github.com/danielzhou/Dams/issues) 提交已脱敏的复现步骤、浏览器版本和错误类别。
