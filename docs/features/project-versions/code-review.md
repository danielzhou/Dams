# 代码评审记录 - project-versions

> P5 · [技术债处理状态](../../plans/debt/debt.md) · [产品需求](../../product/requirement.md) · [联合发布](release.md)

## 1. Review 结论

**稳定性复审通过。** 初审与修复前故障保留原基线，下方的复现路径不能视为现版仍然存在的缺陷。

复审以 D001–D013 为输入。端口冲突测试断言非零退出且旧账本未改，第二进程更换端口仍不能取得同一账本。候选采用校验和后台刷新已共用最新访问状态，真实业务开关继续由 Go 控制。渠道变化不会自动切换出资方。故障测试模拟两次成功回执响应丢失、剩余零次及额度刷新交错。

主机 stop、start、restart、migrate、deploy 共用变更锁。序号在手动构建时继承。保留位固定，不再回读健康端点决定发送值。手动发布指定版本，发布前校验活动 API，发布后比对 Pages。CLI 分发用临时用户目录和替身验证。

## 2. Review 范围

- 对照[需求](requirement.md)、[方案](solution.md)、[闸门](gate-review.md)和[开发记录](development.md)，检查 A 首版进入 B、对话修改、候选与历史预览、采用、放弃、恢复及重开。
- 审查 `VersionPanel.tsx`、`App.tsx`、`edit.ts`、`core.ts` 和 `versions.ts` 的状态、存档、迟到响应和跨标签冲突。审查 Go 改版入口、模型输入构建、预算与授权回执的边界，核对平台与个人 Key 分支。

## 3. 必改问题

| 编号 | 级别、位置 | 影响 | 修复与复审 |
|---|---|---|---|
| R1 | 中 · `App.tsx` 源码工具栏和 `VersionPanel.tsx` 预览加载状态 | 改版尚未返回时可切到源码视图，导致共享预览容器隐藏，新 iframe 的启动检查可能因不可见失败 | 候选生成、修复及历史加载期间锁住源码切换，加载结束后恢复。模拟延迟响应验证锁定、成功打开候选及恢复切换。已解除合并阻塞 |
| R2 | 高 · `VersionPanel.tsx` 的 `commit()` 和 `core.ts` 的 `save()` | 采用或恢复时只检查外层容器，预览已失效仍可能把候选或上一版写为当前版并移除可用帧 | 进入保存前确认目标 iframe 在当前工作区，完成加密后、IndexedDB 写入前再检查，并继续用 revision 拒绝旧标签写入。覆盖保存前及事务写入前两个失效时点。失败时保留旧存档。已解除合并阻塞 |

## 4. 建议优化项

- `VersionPanel.tsx` 已补平台授权说明，预算允许的单次自动修复会向同一模型发送候选源码和报错位置。个人 Key 分支保留单次授权。额度回执重试用尽后，候选显示扣次结果暂不可确认。
- P6 增加短时断网、回执丢失及恢复链路的独立检查，用余额与服务端账本核对实际扣次。合并前补测试记录。

## 5. 风险说明

- **回归**　预览和源码共享工作区，Chrome 回归复核了候选比较、恢复、放弃和 A 打开首版。恢复后仍须校验对话是否跟随目标版。
- **运行**　真实服务的模型上下文、输出质量、延迟、代理请求体上限和费用上界尚无验收证据。改版请求上限 1 MiB，三段源码共限 128 KiB，请求校验通过后仍需供应商接受。
- **可维护性**　双版本存档需通过兼容客户端回退。旧的仅读 v1 客户端无法读 v2。单测已覆盖关写后读取已有 v2，正式发布前还需演练发布兼容读版本、关写回退及恢复。
- **安全与稳定性**　逐次授权、匿名额度和个人 Key 隔离有模拟证据。真实隔离域、线上日志脱敏及供应商授权仍按 [A 的发布闸门](../generate-preview/release.md)核验。

## 6. 测试覆盖检查

| 检查 | 结果 | 本地证据 |
|---|---|---|
| `bash scripts/verify.sh --stage P5 --feature project-versions`，修复前 | 退出 1，新增的 R1、R2 回归各失败一次 | `logs/verify-20261215T084845-3bf16b21/run.json` |
| 同一 P5 命令，修复后 | 退出 0，Go 42 个叶子测试通过，含父测试共 46 条通过事件，前端 24 项通过。语句覆盖率分别为 79.5% 和 73.73% | `logs/verify-20261215T085100-0fb91845/run.json` |
| `bash scripts/verify.sh --check build` | 退出 0，Go 和 Web 生产构建通过 | `logs/verify-20261215T085100-2a4d7a4f/run.json` |
| `bash scripts/verify.sh --check integration` | 退出 0，模拟模型下通过 A 创建重开和 B 授权、候选比较、采用、刷新、V3 恢复 V2、个人授权及放弃 | `logs/verify-20261215T085105-785b9fb2/run.json`，截图在 `logs/browser-X1IkRc/` |

测试覆盖迟到响应、双标签竞争、候选预览失效、发送前的源码校验、限额共享、单次 Key 授权、旧快照、损坏历史和关写兼容读。P6 须补实测验收矩阵，包括超时重试、拒绝存储写入、账本与界面状态核对。B-AC06 的公网真实修改及部署后冒烟尚未执行。

## 7. 与需求和方案一致性检查

| 闸门 | 代码与证据 |
|---|---|
| B1 · 试用计次 | `executeEdit` 在首次挂载后提交幂等回执。放弃保留已结算次数，采用、恢复和重开走本地路径。后端并发和本地模拟流程通过 |
| B2 · 逐次授权 | `VersionPanel` 展示基准版本、模型、源码字节与付费方式。取消授权无改版请求，个人模式另有一次授权，模型输入仅含本轮修改和当前基准 |
| B3 · 改版独立边界 | 创建与改版使用独立入口。Go 测试覆盖 40 KiB 基准、摘要错误和超限。实际代理限制留待部署验证 |
| B4 · 候选隔离 | 候选暂存在内存，临时记录只保存未采用标记。确认后才写入两版快照，源码随当前、候选或历史预览切换。R1、R2 已修复 |
| B5 · 恢复与并发 | 恢复生成新 revision。存档条件写与响应基准比对覆盖双标签和过期结果。保存失败可重试保存，模型调用无需重发 |
| B6 · 专项可测 | 前端交互与 Chrome 夹具均覆盖改版，同场复验 A 从零创建。P6 独立记录 AC01–09 |
| B7 · 兼容与回退 | A 快照可读，首次采用升级 v2。已测关闭改版后仍可读 v2，后端关改版保留创建。兼容版本先行和回退序列尚待演练 |
| B8 · 费用和资源 | A、B 共用主体限速和平台账本，修复绑定原请求。超载和费用拒绝有单测，真实消耗留待核验 |
| B9 · 继承闸门 | [A 的公网发布结论](../generate-preview/release.md)为 NO-GO。B 本地复审仍受供应商、隔离、预算及公网端到端条件约束 |

B-FR01–04 的实现可本地提测，发布验收仍依赖 P6。跨设备和多项目属于后续范围。

### 配置统一与初轮复核（2026-12-18）

建议进入 P6。逐项复核 F1–F3 与原 B7/B9 门槛。Go 只输出固定原因，私有字段不进入 npm 或 React。开关不再由 GitHub 变量或静态文件赋值。已核对配置缺失、费用渠道、未返回有效布尔值、加密时关写、旧标签修订冲突、恢复和重复发送。服务端继续校验改版及其修复。该次评审时旧接收器参数由健康响应推导。427d808 已改为固定兼容占位，业务开关只由服务端读取。

主机使用已部署的固定脚本，推送应用不会修改服务单元。旧版本目录曾保存运行配置，迁移前要防止旧覆盖项重新生效。部署手册记录了独立迁移、验证和回退范围。旧机安装及系统级回退仍需现场验证。

### P6 回流复审 · 数独识别

仅在本地 Playwright 提取数字和棋盘选择器。检查有解、正确填数、已知数字不变，保留同一通过标准。开发 → 评审 → 测试，输入为 development.md 增补，lint + test 退出 0，logs/verify-20261217T190827-ce2ba5a7/run.json。允许重试，仍须遵守合计 10 次上限。无新增设计决策。

## A/B 代码与脚本复核（2026-12-18）

审查基线为 `feat/project-versions@4f9c484`。覆盖 A 首版生成、挂载和额度，B 改版、采用和恢复，以及两者共用的本地启动、配置、交付脚本和 GitHub 工作流。C 仍暂缓。

**修复前复现记录。** 当时建议 D001、D002 回 P4，现已复验。原有回归通过。额外的端口冲突和数独并发操作暴露了正常路径没覆盖的问题。以下记录按证据区分本地复现、代码推断和清理建议，编号对应[技术债清单](../../plans/debt/debt.md)。本次未改业务代码、配置或线上环境。

### 本地复现

| 编号 | 触发条件和实际观察 | 原因及建议验收 |
|---|---|---|
| D001 严重，阻塞放行 | 测试程序预先占住一个随机回环端口，启动正式 Go 可执行文件。依次记录 `start`、`listen_failed`，退出码 **0**。第二次用同一临时库启动失败前，未过期的 running、repairing、pairing 都被置为 released，awaiting_mount 和 committed 未变。 | [main.go L93–141](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/src/main.go#L93) 在监听前打开账本，[ledger.go L62–67](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/src/ledger.go#L62) 无条件执行崩溃恢复，监听失败又走正常退出。[服务单元](../../../deploy/dams.service) 的 on-failure 不会重启退出码 0 的程序。建议先取得单实例所有权并绑定全部端口，再恢复账本和报告就绪。端口冲突须非零退出且不改旧请求，正常 SIGTERM 仍退出 0。测试用了合成请求行，未观察到线上数据丢失。 |
| D002 严重，阻塞放行 | 数独 V2 候选点「采用此版」，延迟这次 providers 响应，点击额度刷新并让后发查询先完成。两次均允许编辑，仍提示“当前服务尚未开放改版”，停在候选 V2。再次采用成功，未重复生成。 | [App.tsx L114–133](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/src/web/App.tsx#L114) 的 refreshId 同时承担界面去旧和授权判断，旧响应一律返回 false。[VersionPanel.tsx L331、392](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/src/web/VersionPanel.tsx#L331) 把它解释为禁用。建议把刷新展示与操作校验分开，过期读跟随最新有效结果，断网、失效、明确关闭分别提示。发送、采用、恢复都要覆盖响应乱序。若最新结果为关闭或未知，仍须拒绝写入。 |
| D003 一般 | 打开源码确认框后模拟平台不可用，保留 editsAvailable=true。点击同意时能查到 platformAvailable=false，浏览器仍发出一次 edits，模拟服务返回 503。模拟个人余额 0/3 时，平台「开始创建」「修改」仍可点击。 | [App.tsx L98–103、118–125](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/src/web/App.tsx#L98) 没检查个人剩余额度，发送路径检查了刷新前的渠道状态。建议按本次所选出资方检查最新渠道和可用次数，平台耗尽不影响已获准个人渠道及本地采用、恢复。后端 [ledger.go L183–191](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/src/ledger.go#L183) 仍会拦截超额，未发现超扣。 |
| D004 一般 | 首版挂载回执在服务端处理成功，两次响应都模拟丢失。手动刷新显示已用 1、预占 0，作品旁仍显示“额度待确认”。 | [App.tsx L325–341](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/src/web/App.tsx#L325) 最后一次失败被吞掉，普通刷新不会结束 settling。[edit.ts L157–171](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/src/web/edit.ts#L157) 已区分 pending、confirmed 和 unknown。建议统一 A/B 的回执处理，用原请求和原回执核对结果。无法确认时标明未知，不能从余额反推某次请求或重调模型。 |
| D005 一般，验收口径 | `bash scripts/verify.sh --stage P5 --feature generate-preview --check structure` 返回 0，run.json 只有 documents、structure，未执行 preflight、lint 和 test。 | [verify.py L97–106](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/scripts/lib/verify.py#L97) 的显式列表整个替换默认检查，与 AGENTS 要求的阶段预检不符。建议阶段模式合并必选项并去重，单项检查不传 stage，保留独立 test.sh 的语义。另据 L103–127，前置检查失败仍会往下执行，已授权的付费 E2E 也应在前置失败时跳过。此分支只做静态检查。 |

### 静态评审发现，未在线上注入故障

| 编号 | 风险及位置 | 处理建议 |
|---|---|---|
| D006 手动发布可能造成版本不一致 | [pages.yml L24–51](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/.github/workflows/pages.yml#L24) 仅验证手填 SHA 等于本次检出的 SHA，没有比对运行中的 API，也没有发布后联合冒烟。[自动流程 L109–139](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/.github/workflows/deploy-demo.yml#L109) 已有发布后复核。 | 保留紧急补发前端的用途，复用构建和冒烟步骤。补发前先核验 API 的 SHA，发布后验证两端。 |
| D007 重启与迁移校验不一致 | [deploy-lighthouse.sh L118–192](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/scripts/deploy-lighthouse.sh#L118) 的 deploy 和 restart 检查账本路径，migrate 覆盖服务单元前只做 Go 字段检查。同脚本 stop 没有拿部署锁。日常 start/restart 等待时只比 SHA 与 fixture。 | 统一校验账本、单元、权限和目标开关，各个变更入口共用锁。用临时库复现了不存在的父目录仍通过 --check-config，真正启动报 ledger_unavailable。配置格式有效与运行资源可用要分别报告。 |
| D008 发布序号可能失去连续性 | [receive-demo.sh L23–28](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/deploy/receive-demo.sh#L23) 只从 current/run-number 读取上次序号。[deploy-dams.sh L64–76](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/scripts/deploy-dams.sh#L64) 仅二进制分支写序号。手动从源码发布后，当前目录无此文件，旧任务重跑时失去这道比较。 | 单独持久化最近成功的自动发布序号，或只保留二进制回退。测试自动发布、手动恢复、较旧任务重跑的组合。 |
| D009 证据目录创建失败可能被忽略 | [backup.sh L10](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/scripts/backup.sh#L10) 和 [check-app.sh L28](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/scripts/check-app.sh#L28) 把 mktemp 和 export 写在一起，ShellCheck 给出两条 SC2155。 | 先单独赋值并检查目录，再导出。失败应在生成备份或构建浏览器产物之前退出。 |
| D010 产物持续增长 | [deploy-dams.sh L62–70](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/scripts/deploy-dams.sh#L62) 每次新建版本目录，[backup.sh L14–24](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/scripts/backup.sh#L14) 每次升级另写加密快照。仓库脚本无保留数量或空间阈值。 | 先统计占用，保留当前和可回退版本。备份按恢复演练确定保留周期。主机外部清理策略未核实，本轮不删除任何内容。 |

### 入口清单和精简建议（修复前）

表中脚本按旧版本命名。现行命令见[运维手册](../../plans/ab-deployment.md)。

| 使用场景 | 当前入口 | 结论 |
|---|---|---|
| 本地开发 | scripts/install-app.sh 安装依赖，start.sh、restart.sh、stop.sh 委托 [studio.py](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/scripts/lib/studio.py#L62) | **D011** 保留入口。启动和重启要构建 Go、执行 npm，不能用于管理 Lighthouse 的 systemd 服务。在实际构建前检查依赖，缺 npm 时指出脚本用途和服务器入口。 |
| Lighthouse 的 dams 账号 | `bash ~/.local/share/dams/ops/scripts/deploy-lighthouse.sh restart`，另有 start、stop | 建议提供同一个简短的服务管理入口，增加 status 查询版本、进程和开关。配置只有应用 .env，部署参数 deploy.env、测试期望 .env.acceptance 职责不同。 |
| 自动发布 | build-demo.sh → deploy-demo.sh → deploy/receive-demo.sh → deploy-lighthouse.sh → deploy-dams.sh | 各自负责构建、发送、接收、预检、激活与回退。保留执行边界，复用健康检查。**D012** 旧协议的 legacy_edits 对新接收器没有作用，但旧主机依赖它，升级接收器并验证后再退役。DAMS_EXPECT_EDITS 是验收期望，不决定服务开关。 |
| Harness | setup.sh、migrate-to-project.sh、deploy.sh、test.sh、lint.sh、verify.sh | setup.sh 配置框架，deploy.sh 只打印说明，test/lint 是单项包装。保留约定入口。migrate-to-project.sh 属模板迁移，[migrate.py L27–47](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/scripts/lib/migrate.py#L27) 会带出 Dams 的业务文档和部署脚本，不宜当成本项目的主机升级入口。 |
| 样例与验收 | browser.mjs、local-live.mjs、live.mjs | 依次用于隔离夹具、本地真实、线上真实，保留费用和环境隔离。[acceptance-journey.mjs L3–6、46–49](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/src/web/acceptance-journey.mjs#L3) 的 firstEditOnly 已无调用方，可移除。数独测试还应比较 V1、V2、恢复版的完整已知数位置，而非只核验有解和可填。 |
| 公开说明 | [根 README](https://github.com/danielzhou/Dams/blob/4f9c484ecb4b6ebf6e12b056e1b35f7da1d41336/README.md#L83)、[部署手册](../../plans/ab-deployment.md#8-deepseek-平台配置)、[路线图](../../plans/roadmap.md) | **D013** 根 README 仍写进程环境优先、仅手动发布、B 未开发。路线图中 7d2889e 的历史状态也需与更新后的运行记录分开。P7 按统一卡口纠正，当前操作以部署手册 §8 为准。 |

### 证据和交接

- 本地基线 `bash scripts/verify.sh --stage P5 --feature project-versions --check preflight --check lint --check test --check integration` 退出 0。Go 68 个叶子用例（含父项 74 条通过事件），Web 26 项，语句覆盖率 80.5% 和 73.86%。Chrome 数独创建、修改、采用、刷新、恢复、关写和断网回看均通过。
- `bash scripts/check-delivery.sh` 退出 0，证据 `logs/delivery-20261217T193224-ZJLyZy`。只核对协议格式和临时二进制启动，不覆盖真实 systemd、SSH 或服务器升级。29 个跟踪的 Shell 文件通过 bash -n。ShellCheck 对 scripts、deploy 下文件检查退出 1，见 D009。
- 本地证据目录 `logs/verify-20261217T193137-6b3b476f/` 含 run.json、runtime-observations.json、browser-observations.json、browser-receipts.json 和 shellcheck.log。D005 对照证据在 `logs/verify-20261217T193505-0a9f053f/run.json`。独立探针使用临时 SQLite、Chrome 数独夹具和模拟网络时序，未接入真实模型或生产账本。原始证据不随仓库提交。

## 8. 最终建议

D001、D002 的提测阻塞已解除。线上业务结果以 [P6](testing.md) 为准。主机工具及生产准入条件见[发布范围](release.md)。

### 数独操作复审

复查补点路径仅在数字未填入时执行，不修改应用和模型提示，不放宽填数、题面或版本断言。开发 → 代码评审 → 测试继续按原用例复验。无新增设计决策。

## 9. 文档化交接记录

<details>
<summary>2026-12-15 · 首轮交接</summary>

- 来源代理：代码评审代理，问题回到开发角色修复并由评审角色复验。
- 目标代理：P6 测试验证代理。
- 输入文档：[需求](requirement.md)、[方案](solution.md)、[闸门](gate-review.md)、[开发记录](development.md)。
- 结论摘要：两项必改问题已复验，B 通过 P5，可交本地提测。
- 阻塞项：真实部署及付费业务验收未完成，A 公网闸门继续生效。
- 风险：真实模型与隔离域未验收，兼容回退流程待部署验证。
- 待确认问题：P6 本地验证准入。线上测试由负责人另行确认并手动部署。
- 验证记录：见 §6。未执行真实模型、远端部署与公网冒烟。
- 人工确认：2026-12-15 负责人在 P4 交付后回复“继续”，授权推进 P5。P6 待确认。
- 下一步建议：用同一版制品执行 P6 验收矩阵，记录实际通过和未执行项。
- memory 归档状态：已追加 [B 设计记录](../../../memory/feature_project_versions.md) § P5 预览与存档校验。

</details>

<details>
<summary>2026-12-18 · 配置统一交接</summary>

- 来源代理：代码评审。目标代理：测试验证。
- 输入文档：development.md、docs/plans/ab-deployment.md。
- 结论摘要：未发现阻塞本地验证的问题。阻塞项：正式发布仍依赖现场验收。风险：操作人需核对旧覆盖。待确认问题：无新增开发问题。
- 验证记录：bash scripts/verify.sh --check preflight --check lint --check test 退出 0，logs/verify-20261217T190645-ba9fd534/run.json。git diff --check 退出 0。
- 下一步建议：独立执行完整回归、数独实测和交付检查。
- 人工确认：负责人本轮直接授权合并配置和开关，数独本地通过后推送 Demo。公网业务签收另计。
- memory 归档状态：本阶段无新设计决策，无需更新。

</details>

<details>
<summary>2026-12-18 · 4f9c484 故障回流</summary>

- 来源代理：代码评审。目标代理：开发。
- 输入文档：A、B 的 requirement.md、solution.md、gate-review.md、development.md 及当前部署手册。
- 结论摘要：D001 和 D002 建议优先修复并补入正式回归，D003 至 D005 同批处理。其他项按部署风险和清理成本排期。
- 阻塞项：当前不建议据此签署正式放行。风险：端口冲突误报、采用状态误判，手动部署与自动发布验证不一致。
- 待确认问题：手工源码构建与独立 Pages 补发是否仍需长期保留。未确认前保留现有能力。
- 验证记录：见本节证据，通知渠道为 none，退出 3。公网计费、主机变更和生产恢复演练未执行。
- 人工确认：负责人要求检查和梳理。未将本轮评审视为修复、发布或验收签字。
- 下一步建议：从 D001、D002 的复现场景开始回归，收敛入口时保留临时回退方式。
- memory 归档状态：本轮为评审建议，无新设计决策，无需更新。

</details>

### 2026-12-18 · 稳定性迭代交接

- 来源代理：代码评审。目标代理：测试验证。
- 输入文档：development.md、docs/plans/ab-deployment.md。
- 结论摘要：D001、D002 的本地阻塞已解除，允许提测。阻塞项：无本地阻塞。风险：CLI 安装及受控清理需主机运维窗口。
- 验证记录：P5 加 --check structure 仍执行 preflight、lint 和 test，退出 0，logs/verify-20261217T194901-a1d52831/run.json。actionlint、ShellCheck warning 级、git diff --check 均通过。
- 待确认问题：无。下一步建议：本地数独复验，再推送与线上对照。
- 人工确认：负责人本轮直接授权处理 D001–D013，本地数独通过后推送 Demo，线上验证后文档收尾，无需逐阶段确认。
- memory 归档状态：本阶段无新设计决策，无需更新。

## P5 · 版本选择与项目额度（lite）

首轮发现两个需要回 P4 的边界。旧版本单项目的当天账单没有创建项目 ID。若第一个使用平台的改版来自后来新建的第二个项目，不能让它认领旧用量。另需在页面跨北京时间零点保持打开时刷新当天额度，避免零余额持续禁用。复审需确认降配不删除旧存档，首次改版、同日替换与独立个人渠道分开处理。

### P5 复审与文档化交接记录

- 来源代理：代码评审。目标代理：测试验证。输入文档：本轮 development.md、既有 A/B 要求和闸门。
- 结论摘要：旧账关联、跨日刷新和修订复核已补齐，允许本地提测。后端在预占事务内校验项目名额和轮数。项目 A 的额度耗尽不会影响 B。没有历史时下拉禁用，关写时仍可查看旧版。两个配置字段均有缺省值和范围检查。
- 阻塞项：无本地提测阻塞。风险：主机配置白名单需与新代码同步后再填非默认配置。待确认问题：P6 后人工确认范围。
- 验证记录：bash scripts/verify.sh --stage P5 --flow lite --feature project-versions --check integration 退出 0，logs/verify-20261218T024200-82520da2/run.json。bash scripts/check-delivery.sh 退出 0，logs/delivery-20261218T024203-yT4Mu5。静态检查和 ShellCheck 通过。未使用真实凭据调用。
- 人工确认：2026-12-18 双项轻量特例。下一步建议：验证数独和三项目切换，核对默认及 2 项目、7 轮配置。
- memory 归档状态：无新增设计决策。

### P5 看板预览复审与文档化交接记录

- 来源代理：代码评审。目标代理：测试验证。输入：本轮 P4 回流及工作区共享预览实现。
- 结论摘要：通过。页面隐藏时暂不挂载或结算，重新可见后继续。失败与取消清理定时器和监听器。脚本修复条件、沙箱和作品校验不放宽。日志对非白名单类别统一记 RuntimeError。
- 阻塞项：无本地提测阻塞。风险：后台停留超过总时限仍会停止。待确认问题：终端用户原来操作时是否切换标签无法从日志确认。
- 验证记录：bash scripts/verify.sh --stage P5 --flow lite --feature project-versions --check integration 退出 0，logs/verify-20261218T025606-e3ad1825/run.json。
- 人工确认：沿用本轮 lite。下一步建议：用真实看板提示和模拟隐藏状态复验。memory 归档状态：已追加 memory/feature_project_versions.md § 后台预览时限。

### P5 看板修改回流复审计划

核对挂载在隐藏、恢复、取消和失败时的定时器及消息端口生命周期，检查修订号、重复回执与过期预占，复查是否引入重发或泄露作品内容。

### P5 看板修改回流文档化交接记录

- 来源代理：代码评审。目标代理：测试验证。输入文档：本功能需求、方案、闸门及 P4 看板修改回流。
- 结论摘要：通过本地复审。隐藏时清除计时器，恢复后继续计时。完成或取消关闭端口、移除监听。修改在挂载后重读基准，采用时事务校验修订号。回执先校验主体、请求、版本绑定、尝试和产物，再区分已过期状态。重复到期回执无扣次，错误摘要仍拒绝。未改沙箱策略、供应商重试或日志载荷。
- 阻塞项：未发现新增阻塞。风险：作品已返回但预占到期时平台仍有实际成本，本轮不补扣。旧后端只能给出一般冲突，前端保留结算未知提示。
- 验证记录：git diff --check、bash scripts/verify.sh --stage P5 --flow lite --feature project-versions 退出 0，见 logs/verify-20261218T033658-13a0f9e4/run.json。通知渠道关闭。
- 人工确认：沿用本轮 lite，最终体验待确认。待确认问题：无新增范围。下一步建议：隔离浏览器真实计时复验看板修改，回归数独、项目和版本。
- memory 归档状态：本阶段无新设计决策，无需更新。
