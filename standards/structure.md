# 项目结构规范（Structure Standards）

> **新项目默认业务代码位于 `src/`；存量项目保留原有目录。**
> 先读取 harness.json 的 project.mode/code_dir。下方 src 示例是新项目默认布局，存量项目按实际布局检查，不搬动 go.mod、cmd、internal 或原 CI 文件。

---

## 根目录结构（Harness 工程体系）

```
project-root/
├── AGENTS.md                 # AI 总入口地图（AI 必读第一份）
├── harness.json              # 项目差异配置（不含模型与真实密钥）
├── README.md                 # 项目说明（项目使用者阅读，初始化时由 docs/_templates/project-readme-template.md 生成，P7 阶段强制评估同步）
├── .gitignore
├── .env.example
│
├── .claude/                  # Claude Code 配置（不提交 settings.local.json）
│   ├── settings.json         # Hook 配置（PostToolUse 检查点通知）
│   ├── settings.local.json   # 本地权限配置（已 gitignore）
│   └── hooks/
│       └── checkpoint-notifier.sh  # Claude 可选检查点通知适配
│
├── agents/                   # 7 个专业代理 System Prompt
│   ├── orchestrator-pm.md           # P7 总控代理
│   ├── requirement-analyst.md       # P1 需求分析代理
│   ├── solution-architect.md        # P2 方案设计代理
│   ├── implementation-gate-reviewer.md  # P3 闸门评估代理
│   ├── developer.md                 # P4 开发代理
│   ├── code-reviewer.md             # P5 代码评审代理
│   └── qa-tester.md                 # P6 测试验证代理
│
├── memory/                   # 设计记忆归档（per feature/模块粒度）
│   ├── RECORD_RULE.md
│   ├── feature_xxx.md        # 示例：某 feature 的设计记忆
│   └── design_xxx.md         # 示例：跨模块架构决策记忆
│
├── security/                 # 安全铁律（最高优先级）
│   └── constraints.md
│
├── standards/                # 工程规范
│   ├── structure.md          # 本文件
│   └── coding.md
│
├── docs/                     # 全流程文档
│   ├── _templates/           # 项目级模板（初始化时使用）
│   │   └── project-readme-template.md   # 项目根目录 README 模板
│   ├── features/             # Feature 生命周期文档（核心）
│   │   ├── _template/        # 各阶段文档模板
│   │   │   ├── requirement.md
│   │   │   ├── solution.md
│   │   │   ├── gate-review.md
│   │   │   ├── development.md
│   │   │   ├── code-review.md
│   │   │   ├── testing.md
│   │   │   └── release.md
│   │   └── <feature-name>/   # 每个 feature 一个目录（同上结构）
│   │
│   ├── design/               # 全局架构设计（跨 feature）
│   │   └── architecture.md
│   │
│   ├── product/              # 全局产品需求（跨 feature）
│   │   ├── requirement.md    # 当前版本需求
│   │   └── changelog.md      # 需求变更历史
│   │
│   └── plans/                # 技术债务跟踪
│       └── debt/
│           └── debt.md
│
├── scripts/                  # 工程脚本
│   ├── check-structure.sh
│   ├── lint.sh
│   ├── test.sh
│   └── deploy.sh
└── src/                      # 🔥 新项目默认业务代码位置
```

---

## docs/features/ 目录规则

- 每个独立需求/功能在 `docs/features/<feature-name>/` 下创建独立目录（属于业务项目）；
- **模板仓库的 `docs/features/` 只保留 `_template/`**：具体 `<feature-name>/` 是业务项目产物，禁止提交进框架模板；框架自身的改动通过 README 与提交记录表达，不实例化 feature；
- feature 目录名使用小写英文 + 连字符，如 `user-login`、`order-payment`；
- 复制 `docs/features/_template/` 下对应模板文件，不从空白开始；
- 完整流程七份文档按阶段产出；经人工确认的轻量流程仅 development/code-review/testing，其他文档不补造；
- 每个文档末尾必须包含"文档化交接记录"。

---

## src/ 目录规则

### 核心原则

1. **新项目业务代码**默认放在 `src/`；存量项目以配置的代码目录和现有布局为准；
2. `src/` 内部结构由具体项目语言和框架决定，但每个 `src/` 目录下需有该代码的 `README.md`；
3. Harness 工程文件**绝不**放入 `src/`；
4. 新项目遵循语言布局约定；存量项目允许保留根目录模块文件和原业务代码。

### Go 项目示例

```
src/
├── cmd/
│   └── main.go
├── internal/
│   ├── api/
│   ├── service/
│   ├── repository/
│   ├── database/
│   └── models/
├── pkg/
├── config/
├── go.mod
└── go.sum
```

### Java 项目示例

```
src/
├── main/
│   ├── java/
│   │   └── com/example/
│   └── resources/
├── test/
├── pom.xml
└── build.gradle
```

### Python 项目示例

> ⚠️ **Python 特别说明**：`requirements.txt`、`pyproject.toml`、`tests/` 均位于**项目根目录**，
> 不在 `src/` 内部。安装依赖和运行测试都必须在项目根目录执行。

```
project-root/           ← 项目根目录
├── requirements.txt    ← Python 依赖（根目录）
├── pyproject.toml      ← pytest/工具配置（根目录）
├── tests/              ← 测试代码（根目录）
│   ├── unit/
│   └── integration/
└── src/
    └── <package>/      ← 业务代码（src/ 下）
        ├── __init__.py
        ├── main.py
        ├── api/
        ├── services/
        └── models/
```

安装依赖（在项目根目录）：
```bash
pip install -r requirements.txt
```

运行测试（在项目根目录）：
```bash
bash scripts/test.sh
```

### 前端项目示例

```
src/
├── public/
├── src/           # 前端框架自带的 src
│   ├── components/
│   ├── pages/
│   └── utils/
├── package.json
└── vite.config.ts
```

### 存量项目迁入

```bash
bash scripts/migrate-to-project.sh /path/to/existing-project --mode existing --dry-run
# 核对计划后去掉 --dry-run；冲突时停止，不移动或覆盖原文件。
```

---

## 项目根目录 README.md 规则

> **项目根目录 `README.md` 是业务项目使用者（含新成员）进入项目的第一入口，不是框架说明书。**

### 生成

- 项目初始化时，必须由 `docs/_templates/project-readme-template.md` 拷贝生成；
- **不得**将 `harness-engineering-template/README.md`（框架说明书）拷贝为业务项目 README；
- 拷贝命令：`cp docs/_templates/project-readme-template.md README.md`。

### 同步更新（强制卡口）

- **同步时机**：仅在每个 feature **完成 P7 收尾时**对项目根 README 整体评估并一次性同步，由总控代理（Orchestrator PM Agent）执行；**禁止** P4~P6 阶段逐步修改项目根 README。
- **同步原则**：对照本 feature 已产出的全部阶段文档，判断业务项目对外展示的任意内容是否有变化（包括但不限于依赖、启动、部署、环境变量、项目结构、对外接口、技术栈等），有变化则就地修改受影响章节。
- **同步结果**必须落到 `release.md` 的"文档化交接记录" → `README 同步状态` 字段：
  - 已更新：`README 同步状态：已更新 §<章节名1>、§<章节名2>`
  - 无需更新：`README 同步状态：无需更新（理由：<xxx>）`
  - **禁止留空，禁止填"待评估"**；
- 未通过此卡口的 feature，P7 不得输出可交付结论。

---

## 禁止事项

- ❌ 新项目不要在根目录随意放业务代码；存量布局按配置保留，不以迁入为由重排目录
- ❌ 不要在 `src/` 内放 Harness 工程文件（如 `AGENTS.md`）
- ❌ 不要在 `docs/features/<name>/` 以外创建 feature 级临时文档
- ❌ 不要删除 `docs/features/_template/`（模板目录）
- ❌ 不要删除 `docs/_templates/project-readme-template.md`（项目 README 模板）
- ❌ 不要使用数字、特殊字符、中文命名目录/文件
- ❌ 静态资源（图片/视频/文件）单独存放，禁止放入 `src/` 业务代码目录
- ❌ 不要让 AI 主动新建除"项目根目录 README.md"和"`src/` 及子目录 README.md"之外的任何 `README.md`（例外见上方"项目根目录 README.md 规则"及 `src/` 目录规则）

---

## scripts/ 执行规范

> **所有启动、测试、部署操作必须通过 `scripts/` 下的 shell 脚本执行，禁止直接在文档或命令行中使用原始命令（如 `uvicorn`、`npm run dev`、`pytest`）。**

| 场景 | 使用脚本 | 禁止直接执行 |
|------|---------|------------|
| 启动服务 | `bash scripts/start.sh` | `uvicorn ...`、`npm run dev` |
| 运行测试 | `bash scripts/test.sh` | `pytest`、`go test`、`npm test` |
| 代码检查 | `bash scripts/lint.sh` | `flake8`、`eslint` |
| 部署（测试/生产） | 项目自建 `scripts/deploy*.sh` | Agent 裸 ssh/scp/systemctl |

脚本要求：
0. 上表中的 `start.sh` / `stop.sh` / `restart.sh` 由业务项目按需自行创建，模板不代为生成；验证、测试、lint 与测试部署脚本由模板提供。
1. 执行检查、测试、诊断、部署的脚本必须将证据写入 `logs/`（带时间戳）；配置和通知脚本只输出不含密钥的状态，避免重复持久化通知内容；
2. `logs/` 目录若不存在，脚本启动时自动创建；
3. 脚本路径中的文件引用必须使用 `PROJECT_ROOT` 绝对路径，避免 `cd` 副作用。


## 公共脚本与证据

- `scripts/setup.sh`：项目路径和本地通知凭据配置；环境变量优先于 `.env.local`，再优先于 `.env`。
- `scripts/verify.sh`：阶段/检查项入口；`lint.sh`、`test.sh`、`check-structure.sh` 保留兼容入口。
- `scripts/diagnose.sh`：可选 Codex 只读诊断；`notify.sh`：Agent 无关的公共通知。
- `scripts/deploy.sh`：只打印部署约束说明；具体部署由项目自建 `scripts/deploy*.sh` 实现。
- `scripts/lib/` 为上述 Shell 入口的 Python 3 标准库实现，无需安装 Python 第三方包。
- 项目部署脚本必须具备：制品/版本校验、启动就绪检查、业务冒烟、启动日志采集、失败恢复；测试环境部署由人工执行并记录到 testing.md。部署结果必须写入 `logs/deploy-<时间>-<ID>/`（result.json 记录退出码与版本，startup.log 存启动日志），供本地诊断；AI 只分析本地证据，不 SSH。
- 机器证据在 `logs/<类型>-<时间>-<ID>/`。这是原始日志/JSON/诊断输出的指定位置，不属于额外 feature 报告；摘要必须回填现有阶段文档。
- 项目自定义验证脚本返回 0=真实通过、1=失败、3=未执行；不能把空测试、缺依赖等情况返回 0。
