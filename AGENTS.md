# AGENTS.md — AI 总入口地图

> **本文件是 AI 进入项目时读取的第一份文件。**

---

## 核心铁律（100% 遵守，无例外）

1. **仓库即真相**：仅读取仓库内文件，不依赖外部文档、聊天记录、隐性知识；
2. **流程不可跳**：需求→方案→闸门评估→开发→代码评审→测试→发布，完整流程禁止跳过环节；仅下文规定且经人工确认的轻量流程除外；
3. **文档先行**：每个阶段必须先产出对应文档，再推进下一阶段；
4. **安全红线不可破**：严格遵守 `security/constraints.md`，任何时候优先级最高；
5. **规范强制遵守**：代码/文档必须符合 `standards/` 下所有标准；
6. **输出落文件**：所有生成内容必须写入仓库指定文件，不做无文件输出；
7. **角色边界清晰**：仅按指定角色工作，禁止跨角色执行任务；
8. **闸门不可绕**：gate-review.md 存在"阻塞开发"项时，禁止进入编码阶段。

---

## 配置、验证与人工确认（执行约定）

- **配置先行**：进入项目先读取 `harness.json`（字段含义以文件内注释为准），确定项目模式、代码目录、检查入口与通知渠道，再按本文件执行；不得在未读配置时臆断代码目录。
- **定名**：`scripts/test.sh` 是纯测试入口（单测/基线/回归）；`scripts/verify.sh` 是阶段验收检查的编排入口（把结构、lint、test、集成、冒烟等串起来跑并留证据），两者都不是独立阶段。P6 的“测试验证”= 测试 +（按方案的）部署后验证 + 人工确认，结论写 `testing.md`。
- **验证闭环（本地测试）**：检查脚本退出码 0=通过 / 1=失败 / 3=未执行，未执行与未配置不算通过。失败→分析证据（当前会话，或用 `bash scripts/diagnose.sh --run <证据>` 做一次只读诊断）→开发修复→同一检查复验，证据写回当前阶段文档；不自动修改代码。
- **验证闭环（部署后验证）**：项目部署脚本必须把结果与启动日志采集回 `logs/deploy-<时间>-<ID>/`（result.json + startup.log），AI 只分析本地证据、不 SSH。失败→结合日志区分代码问题与运维问题→修复→人工重新部署→同一验证复验，写回 `testing.md`。
- **证据与日志**：原始机器证据放 `logs/`（不提交），摘要与可追踪记录写回阶段文档；脚本通过只代表执行证据，不替代语义评审、人工确认或阶段准入。
- **诊断**：`diagnose.sh` 是一次性只读分析（可指向 verify 的 run.json 或部署证据目录），不自动改代码、不自动重跑、不改变原验证结果；不提供“自动修复循环”，修复须经开发角色与评审。
- **通知**：阶段完成、等待确认或检查失败时，经 `bash scripts/notify.sh --event <waiting-confirmation|permission|check-failed|checkpoint>` 触发一次；渠道由 `harness.json` 的 `notification.channel` 决定，由脚本投递，不直接调渠道接口。通知失败要报告且不能当作已确认；不得发送密钥、原始日志或业务隐私。
- **部署**：测试环境部署在 P6 内、本地必选检查通过后、P7 交付结论前，是否必选由 `solution.md` 决定并人工确认；必须使用项目自建的 `scripts/deploy*.sh`，禁止裸 ssh/scp/systemctl；脚本至少校验制品/版本、启动就绪、业务冒烟，并把启动日志采集回本地 logs/；失败有恢复；生产发布由人工执行。

| 阶段 | 默认检查（preflight 始终执行） |
|------|------|
| P1 / P3 / P7 | 无额外检查 |
| P2 | test（基线） |
| P4 / P5 | lint + test |
| P6 | test + integration（纯测试）；e2e + smoke（部署后验证，按方案适用） |

## 知识查找路径（渐进式披露，按需读取）

| 优先级 | 查找目的 | 文件路径 |
|--------|---------|---------|
| 最高 | 安全约束 | `security/constraints.md` |
| 最高 | 项目配置（先读，注释在文件内） | `harness.json` |
| 高 | 目录结构规范 | `standards/structure.md` |
| 高 | 编码规范 | `standards/coding.md` |
| 高 | 原始业务诉求（流程起点） | `docs/product/brief.md` |
| 中 | 当前 feature 需求（P1 产出） | `docs/features/<name>/requirement.md` |
| 中 | 当前 feature 方案（P2 产出） | `docs/features/<name>/solution.md` |
| 中 | 闸门评估结论（P3 产出） | `docs/features/<name>/gate-review.md` |
| 中 | 全局架构设计 | `docs/design/architecture.md` |
| 低 | 技术债务 | `docs/plans/debt/debt.md` |
| 低 | 设计记忆 | `memory/` |

---

## 7 个专业代理角色

> 完整提示词在 `agents/` 目录，使用时直接加载对应文件。

| 阶段 | 代理角色 | Prompt 文件 | 输出文档 |
|------|---------|------------|---------|
| P1 | 需求分析代理（Requirement Analyst） | `agents/requirement-analyst.md` | `docs/features/<name>/requirement.md` |
| P2 | 方案设计代理（Solution Architect） | `agents/solution-architect.md` | `docs/features/<name>/solution.md` |
| P3 | 闸门评估代理（Implementation Gate Reviewer） | `agents/implementation-gate-reviewer.md` | `docs/features/<name>/gate-review.md` |
| P4 | 开发代理（Developer Agent） | `agents/developer.md` | 配置指定的业务目录 + `docs/features/<name>/development.md` |
| P5 | 代码评审代理（Code Reviewer） | `agents/code-reviewer.md` | `docs/features/<name>/code-review.md` |
| P6 | 测试验证代理（QA Tester） | `agents/qa-tester.md` | `docs/features/<name>/testing.md` |
| P7 | 总控代理（PM Orchestrator） | `agents/orchestrator-pm.md` | 协调所有阶段 + `docs/features/<name>/release.md` |

---

## 研发流程与文档流

```
[人填写 docs/product/brief.md]   ← 原始业务诉求，流程唯一起点
    │
    ▼
P1 需求分析代理 ──────────────────► docs/features/<name>/requirement.md
    │                                    └──► memory/feature_<name>.md（有设计决策时追加）
    ▼
P2 方案设计代理 ──────────────────► docs/features/<name>/solution.md
    │                                    └──► memory/feature_<name>.md（有设计决策时追加）
    ▼
P3 闸门评估代理 ──────────────────► docs/features/<name>/gate-review.md
    │                                    └──► memory/feature_<name>.md（有设计决策时追加）
    │ GO（无阻塞开发项）                 │ NO-GO → 返回 P1/P2 修复
    ▼
P4 开发代理 ──────────────────────► src/ + docs/features/<name>/development.md
    │                                    └──► memory/feature_<name>.md（有设计决策时追加）
    ▼
P5 代码评审代理 ──────────────────► docs/features/<name>/code-review.md
    │                                    └──► memory/feature_<name>.md（有设计决策时追加）
    │ 通过                               │ 不通过 → 返回 P4 修复
    ▼
P6 测试验证代理 ──────────────────► docs/features/<name>/testing.md
    │                                    └──► memory/feature_<name>.md（有设计决策时追加）
    │ 通过                               │ 不通过 → 返回 P4 修复
    ▼
P7 总控代理 ───────────────────► docs/features/<name>/release.md（交付结论）
                                         └──► memory/feature_<name>.md（状态更新为"已完成"）
                                         └──► README.md（项目根 README 同步，强制卡口）
```

> **每个阶段都可能产生 memory**，不只是 P7 汇总写一次。每次交接记录里的"memory 归档状态"字段是强制填写的卡口。

每次跨代理交接，必须在文档末尾追加"文档化交接记录"：

```
## 文档化交接记录
- 来源代理：
- 目标代理：
- 输入文档：
- 结论摘要：
- 阻塞项：
- 风险：
- 待确认问题：
- 验证记录：命令、退出码、日志路径、未执行项及原因
- 人工确认：待确认 / 已确认（范围、时间、来源）
- 下一步建议：
- memory 归档状态：[已追加 memory/feature_xxx.md § 章节名] 或 [本阶段无新设计决策，无需更新]
```

> **memory 归档规则**：每个阶段完成后，若产生了设计决策（选型、架构取舍、接口约定、风险处置策略），必须在交接前将其追加到对应 `memory/feature_*.md` 文件。"无需更新"也要显式填写，不允许留空。详见 `memory/RECORD_RULE.md`。

---

## Feature 文档目录结构

每个 feature 在 `docs/features/<feature-name>/` 下维护完整生命周期文档：

```
docs/features/
├── _template/               # 各阶段文档模板（复制使用）
│   ├── requirement.md
│   ├── solution.md
│   ├── gate-review.md
│   ├── development.md
│   ├── code-review.md
│   ├── testing.md
│   └── release.md
│
└── <feature-name>/          # 每个 feature 一个目录
    ├── requirement.md        # P1 产出
    ├── solution.md           # P2 产出
    ├── gate-review.md        # P3 产出（GO/NO-GO 结论）
    ├── development.md        # P4 产出
    ├── code-review.md        # P5 产出
    ├── testing.md            # P6 产出
    └── release.md            # P7 产出（最终交付结论）
```

---

## 禁止生成的文档类型

| 禁止生成 | 原因 |
|---------|------|
| 除下列例外之外的 `README.md` | 目录用途由 `standards/structure.md` 统一定义 |
| 每次操作的 memory 归档文件 | memory 按 feature/模块粒度归档，见 `memory/RECORD_RULE.md` |
| `implementation.md` 类叙事实现文档 | 实现细节已在 `development.md` 和代码注释中 |
| `standard_check.md`、`test_report.md` 独立报告 | 全部整合进 feature 流程文档 |

> **README 例外（必须同步维护）**：
> - **项目根目录 `README.md`**：业务项目使用者的第一入口，由 `docs/_templates/project-readme-template.md` 初始化，仅在 P7 阶段整体评估同步（见下方"P7 发布前必选动作"）；
> - **`src/` 及子目录 `README.md`**：**必须有**，说明该模块代码用途，由 P4 开发代理随代码同步维护，是禁止事项的明确例外；
> - **其他位置的 `README.md`：一律禁止 AI 主动新建**。

---

## 轻量流程（Bug 修复 / 小改动）

经人工确认、不涉及需求变更的 bug 修复或小改动，可简化为：

```
P4 开发代理 → P5 代码评审代理 → P6 测试验证代理
```

> 跳过 P1/P2/P3，但仍需在 `development.md` 中记录流程为 lite、适用理由、人工确认及“改动原因、影响范围、验证方式”。后续使用 development/code-review/testing 三份文档，不能要求补造未经历的阶段。若发现需求变更，返回完整流程。P6 结束需人工确认；涉及对外 README 变化时由总控执行 P7 收尾规则。

---

## P7 发布前必选动作（强制卡口）

> **本小节为 P7 总控代理（Orchestrator PM Agent）在输出 `release.md` 之前的强制动作。未完成者不得输出可交付结论。**

### 项目根目录 `README.md` 同步卡口

P7 完成 `release.md` 前，**必须**对项目根目录 `README.md` 做一次**整体评估**并一次性同步：

- **只在 feature 收尾时同步**：P4~P6 阶段禁止逐步改根 README，所有改动集中在 P7 一次落地；
- **评估依据**：对照本 feature 已产出的 `development.md` / `code-review.md` / `testing.md` / `release.md`，判断业务项目对外展示的任意内容（依赖、启动、部署、环境变量、结构、对外接口、技术栈、功能特性等）是否发生变化；
- **有变化就地更新**：仅修改受影响的章节，保持 `docs/_templates/project-readme-template.md` 的章节顺序与命名；
- **`src/` 及子目录的 `README.md`** 属于开发者内部文档，由 P4 开发代理随代码同步维护，不在本卡口范围内。

### 强制落地到交接记录

`release.md` 末尾的"文档化交接记录"**必须**新增一行：

```
- README 同步状态：[已更新 §<章节名1>、§<章节名2>] 或 [无需更新（理由：<xxx>）]
```

**禁止留空、禁止填"待评估"、禁止无理由地写"无需更新"**。

---

## 记忆归档规则

- 归档粒度：**per feature / per 模块 / per 完整闭环流程**（不以对话/操作为单位）
- 归档内容：设计决策、关键约束、待确认项（不是操作日志）
- 详见：`memory/RECORD_RULE.md`
