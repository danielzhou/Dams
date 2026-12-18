# 测试验证记录 - project-versions

> P6 · [复验入口](../../plans/ab-deployment.md#公网数独复验) · 历史用例按执行版本区分 · [产品需求](../../product/requirement.md) · [联合发布](release.md)

## 1. 测试目标

验证从 A 的已保存作品出发，B 能用对话修改、试用、采用、放弃和恢复。重点核对延迟和写入失败时的当前版，以及试用扣次与保存之间的边界。

## 2. 测试范围

以[需求](requirement.md)、[方案](solution.md)、[闸门](gate-review.md)、[实现](development.md)和[评审](code-review.md)为准。覆盖 React 工作区和隔离预览、IndexedDB 双版本存档、Go 编辑与授权、SQLite 额度账本。回归 A 的创建、首次保存、重开和个人密钥授权。C 的例子回放预留为后续阶段。

## 3. 测试策略

用 `scripts/test.sh` 独立执行单测和接口回归。用 Chrome 和本地模拟模型验证用户动作、浏览器会话及额度状态，控制延迟、响应丢失和存储异常。线上验证依赖人工部署证据，单独记录。

## 4. 测试用例清单

| 需求 | 前提与操作 | 验收断言 |
|---|---|---|
| B-AC01 · 必须 | 创建阅读计划。改为蓝色后试用并放弃。用 96 页、16 页/天计算 | 原版仍得 6 天，下轮以原版本及源码发起，例子功能未启用 |
| B-AC02 · 必须 | 周末球局增加周三并采用，白底改版后恢复到 V2，刷新并只改标题 | 周三和周日可用，源码、对话、基准与 V2 一致，恢复产生新 revision |
| B-AC03 · 必须 | 发起变更后重复提交。模拟超时并直接重试。复验迟到响应 | 重复点击只发一次，重试获新请求键，失效结果无写入 |
| B-AC04 · 必须 | 暂时拒绝 `current` 写入再采用，重试保存。另在候选阶段刷新 | 保存失败提示明确，只重试保存。未采用候选刷新后保留最后成功版 |
| B-AC05 · 必须 | 已有双版本时取消新建、确认后模拟超时、再成功建任务看板 | 前两次保留旧项目，成功后新项目从 V1 开始，无旧对话、历史或候选 |
| B-AC06 · 上线必需 | 人工部署后，在 GitHub Pages 同一浏览器重开已采用版并真实修改 | 重开无模型调用，改版可运行，制品版本与后端一致 |
| B-AC07 · 必须 | 开启 A v1 快照，复验损坏历史、跨标签修订冲突、写入禁用与 v2 兼容读 | 拒绝冲突写入，保存失败保留原件，双版本数据可被关写客户端读取 |
| B-AC08 · 必须 | 比对试用前后的额度和回执，模拟挂载后回执丢失，再采用、放弃、恢复或用个人 Key | 一次成功挂载仅扣一次，两个幂等回执不重调模型，个人模式单独授权 |
| B-AC09 · 必须 | 拒绝发送当前版源码，另测超过 128 KiB 源码和请求摘要不符 | 拒绝或超限时无模型调用，无截断或覆盖 |

## 5. 高风险测试点

写入失败后留存的候选须可重试保存。网络侧回执丢失后需要对照真实账本读数与界面反馈。同一浏览器切换到关写版时须保留 v2 数据。公网测试还需核对独立授权域、代理体积、实际超时及计费。

## 6. 测试实际执行结果

### 推送前数独结果

bash scripts/test.sh 退出 0，7.78 秒，Go 68 个叶子用例、Web 27 项、Python 4 项均通过，失败与错误 0。Go 与 Web 语句覆盖率 77.1% 和 74.42%。见 logs/verify-20261217T194934-c747b189/run.json。完整回归 logs/verify-20261217T195002-ef719b32/run.json 退出 0。

本机 bash scripts/check-e2e.sh --local --confirm-cost 初轮只创建，因先选数字布局未能填数。调整验收脚本后原命令复验通过，81 格、30 个已知数，首行第三格填 4。采用晚间数独 V2，重开和恢复 V1 的完整题面一致。两轮合计 3 次调用，无模型修复。服务日志 logs/start-20261217T194942-56355d6c/startup.log。

<details>
<summary>2026-12-15 · 初始 B 回归与当时未执行的项目</summary>

以下时间为北京时间。覆盖率按语句计算，重复轮次的测试数不累加。

| 命令 | 启动时间与耗时 | 结果 | 本地证据 |
|---|---|---|---|
| `bash scripts/test.sh`，P5 代码基线 | 18:14:21，8.51 秒 | 退出 0，Go 42 个叶子用例及 Web 24 项通过 | `logs/verify-20261215T101421-64737a15/run.json` |
| `bash scripts/test.sh`，补专项用例后 | 18:18:17，8.09 秒 | 退出 0，Go 43 个叶子用例及 Web 25 项通过 | `logs/verify-20261215T101817-bf69cb88/run.json` |
| `bash scripts/verify.sh --check lint --check build` | 18:18:50 | 退出 0，Go 和 Web 的 lint 与构建通过 | `logs/verify-20261215T101850-a0875ee2/run.json` |
| `bash scripts/verify.sh --stage P6 --feature project-versions` | 18:18:52，test 7.14 秒、integration 23.26 秒 | 文档、预检、test、integration 均通过。e2e、smoke 都未执行，整体退出 3 | `logs/verify-20261215T101852-3770abd2/run.json`，截图 `logs/browser-XxfIAU/` |

最终单测 69 个叶子用例中 68 通过、0 失败、1 跳过。Go 47 条通过事件含 4 个父测试。跳过的 `TestLocalStudio` 是集成夹具入口，已在四组 Chrome 检查中启动。Go 语句覆盖率 79.5%，Web 为 73.73%。首次扩展集成运行退出 1，故障与复验见 §8，原始记录在 `logs/verify-20261215T101544-fa769917/integration.log`。

| 验收项 | 执行结论 |
|---|---|
| AC01、02、05 | Chrome 确认阅读工具放弃蓝色候选后仍得 6 天，下轮基于原版。球局恢复 V2 后仍可筛选周三和周日。取消新建和新建失败保留 V2，成功创建看板从 V1 开始 |
| AC03、04、07 | Go 模拟超时后个人预占回到 0，同一键重投复用失败、新键可成功。前端迟到响应不会额外挂载和计次。Chrome 注入 IndexedDB 写入失败后只重试保存，关闭改版写入后同源兼容客户端仍能读 V2、V3 |
| AC08、09 | Chrome 丢失两次结算响应，两次请求命中同一回执，账本从已用 1 次增至 2 次，预占为 0。采用、恢复和重开无新改版调用。个人 Key 走独立授权。取消时无改版出站，Go 超限与错摘要测试无模型调用 |
| AC06 | 未执行。GitHub Pages 上的真实修改、线上续编和版本核对待人工部署后验证 |

</details>

## 7. 部署后验证结果

### P6 增补 · A/B 稳定性与运维（2026-12-18）

**数独验收通过，应用版本 427d808。** 本地干净提交上复跑 preflight、lint、test、integration 及 check-delivery.sh 均退出 0，证据 logs/verify-20261217T195146-63aa5960/run.json 和 logs/delivery-20261217T195149-WG0TRb。临时账本下验证了端口冲突、重复实例和正常终止。CLI 只在隔离目录验证命令分发和保留规则。未在真实主机执行清理、重启或运维包迁移。

[GitHub Actions 50143259042](https://github.com/danielzhou/Dams/actions/runs/50143259042) 的 verify、backend、pages 均成功，promote 按分支规则跳过。Lighthouse 就绪版本和 Pages 版本一致。匿名会话可用 3/3，平台生成及改版均开启，个人模型 0 个。

公网检查使用 DAMS_SCENARIO=sudoku、DAMS_EXPECT_EDITS=1 和显式平台计费授权。隔离 Chrome 在 [在线工作区](https://danielzhou.github.io/Dams/) 发送原数独描述，验证 81 格、30 个已知数、首行第三格填 4。将标题改成晚间数独，采用 V2、刷新重开、复核题面并再次填数，恢复并重开 V1 成功。1 次创建、1 次修改、0 次模型修复。E2E 整段耗时 14.39 秒。未覆盖第二次改版、全部历史业务场景、个人 Key 对外代转及主机恢复演练。

<details>
<summary>版本演进 · 关闭改版的首轮部署、旧配置与中间证据</summary>

P2 §11 要求人工测试部署。本轮没有获准的部署目标、对应提交的 `logs/deploy-*/result.json`、`startup.log` 或真实模型验收预算。线上 E2E 和 smoke 均退出 3，状态为未执行。没有部署退出码、启动就绪、线上制品匹配、线上业务或远端回滚证据。

### A+B 送测准备复验

`DAMS_EXPECT_EDITS=1` 时，线上检查还会校验采用 V2、刷新重开、从 V2 再改版、放弃及恢复。相同流程已在隔离 Chrome 夹具通过。冒烟的合成响应检查验证双端开关一致时通过、不一致时失败。最初的验收脚本在恢复事务完成前刷新，改为等待「已恢复」后复验。B P6 文档、预检、test 与 integration 通过，线上两项未执行，整体退出 3。证据见 `logs/verify-20261215T105431-829a4ea2/run.json`。真实 AC06 待人工部署后执行。[统一部署步骤](../../plans/ab-deployment.md)

主机操作入口补齐后再次运行 `bash scripts/verify.sh --stage P6 --feature project-versions`。文档、预检、test 和 integration 通过，线上 e2e 与 smoke 未执行，整体退出 3，证据 `logs/verify-20261215T130438-5fc40df1/run.json`。等待人工部署后验收双端版本、真实改版与回退。

### Demo 首轮关写发布

提交 25fa3f4 已完成 [Pages 和 Lighthouse 联合发布](https://github.com/danielzhou/Dams/actions/runs/50117313301)。两端版本一致，改版开关为 0，公网冒烟退出 0。证据见 `logs/verify-20261217T175806-7499c9c1/run.json` 与 [A 的部署复验](../generate-preview/testing.md)。待 A 真实生成和重开通过后开启 B，继续验证 B-AC06。

### 本机联调入口

旧版配置助手已停用，当前操作见文末的数独验收记录。原计划在新浏览器会话验证首版生成、逐次授权、采用 V2 与刷新恢复。此次模拟回归通过，真实模型与公网 AC06 待实测，详见 [A 联调记录](../generate-preview/testing.md) 与 [配置说明](../../plans/ab-deployment.md#8-deepseek-平台配置)。

### 7d2889e 的改版证据

本机真实平台账本的改版记录中，一次返回 502 并释放预占，日志归因为 `artifact_description`，另一次返回 200 并收到成功挂载结算。账本没有采用或恢复字段，真实模型下仍需浏览器重开证据。模拟改版、双读关写回退、写入失败与重试均通过。[Demo 工作流](https://github.com/danielzhou/Dams/actions/runs/50127870990) 和独立公网冒烟已通过，后端报告 `editsEnabled=false`，Pages 的 `edits.txt` 为 0。B-AC06 仍待开放后验收。[验收矩阵](../../plans/roadmap.md#2-实际验收记录)

### P6 增补 · A/B 运行配置统一（2026-12-18）

本地验收通过。bash scripts/test.sh 退出 0，耗时 7.82 秒，Go 68 个叶子用例通过（含父项共 74 条通过事件），Web 26 项通过，失败和错误均 0，语句覆盖率 80.5% 和 73.86%。服务入口由集成实际运行。证据 logs/verify-20261217T190715-dee38e03/run.json。

- F1。原本机 .env.deepseek 在根 .env 缺失时原样迁为 .env，未变更密钥，私有权限 600。独立空目录即使注入进程变量也无法绕过文件要求。空模板拒绝缺失签名，开启平台但 Key 为空时 Go 返回 1，关闭时可启动且平台不可用。未在 Web 产物和本次启动日志发现当前凭据。见 logs/env-acceptance-20261218.log。
- F2。固定数独覆盖在途关写、禁止采用、重新开启、断网时回看两版、拒绝恢复和恢复后重开。一次构建覆盖两种开关，不再切换 Pages 包。交付脚本验证两档状态下相同身份及账本可读，见 logs/delivery-20261217T190602-5oSo0O。
- F3。node src/web/local-live.mjs --confirm-cost 首轮仅创建 1 次，10.063 秒，自动化未能识别网格。修正读格策略后原提示复验，创建 26.033 秒，改标题 10.612 秒，两次请求和挂载回执均为 200。独立求解 9×9、30 个已知数的数独，首行第三格填 4，采用晚间数独 V2、刷新重开后再次正确填数，恢复 V1 并重开通过。两轮总共 3 次真实请求，0 次自动修复。服务证据 logs/start-20261217T190724-e9841107/startup.log。

</details>

## 8. 缺陷记录

第一轮 P6 集成把多个浏览器会话跑在同一服务实例中，共享来源限流桶，读工具的重试等待候选超时。已将各场景拆到独立夹具，保留业务限流。浏览器通过受控 504 验证交互，Go 接口专项用实际模拟模型验证超时后的预占释放及新请求键重试。两条 P5 预览问题的回归通过。无新的业务代码改动。

## 9. 验收结论

应用 427d808 的数独流程通过。AC01–05、07–09 的模拟证据与线上结果分开记录。AC06 还要求采用 V2 后重开并再次修改，这次只验证了重开、填数、恢复，不能据此关闭该项。

## 10. 上线前建议

按[路线图](../../plans/roadmap.md#4-后续迭代与放行条件)补连续编辑、手动补发、备份恢复及 E8 条件。

## 11. 文档化交接记录

<details>
<summary>2026-12-15 · 首轮交接</summary>

- 来源代理：P6 测试验证代理。
- 目标代理：总控代理，P6 完整验收待确认。
- 输入文档：[需求](requirement.md)、[方案](solution.md)、[闸门](gate-review.md)、[开发](development.md)、[代码评审](code-review.md)。
- 测试设计结论：逐项覆盖 AC01–09，区分本地用例与公网证据。
- 测试执行结论：本地检查及公网关写冒烟通过，线上真实改版 E2E 未执行。命令、退出码、日志及失败复验见 §6、§7。
- 阻塞项：A 的公网平台生成、B 的双端开关和真实改版验收、个人授权验收。
- 风险：实际代理和模型容量、费用与供应商授权域需在线确认。
- 待确认问题：测试环境版本、真实验收授权及 P6 现场确认。
- 人工确认：负责人明确授权进入 B 的 P6 独立验证及修复简单问题。部署、P6 现场确认与 P7 推进待确认。
- 下一步建议：人工部署到受控环境后，补 AC06、烟测、E2E 与兼容回退记录。
- memory 归档状态：本阶段无新产品或技术决策，无需追加。

</details>

<details>
<summary>2026-12-18 · 配置统一交接</summary>

- 来源代理：测试验证。目标代理：总控。
- 输入文档：code-review.md、docs/plans/ab-deployment.md。
- 结论摘要：本地通过，可推送 Demo。阻塞项：主机手动迁移及公网业务验收未结束。风险：模型布局随机。待确认问题：公网未获付费验收授权。
- 验证记录：bash scripts/verify.sh --check preflight --check lint --check test --check integration 退出 0，logs/verify-20261217T191116-d63862ca/run.json。通知渠道 none，脚本退出 3。
- 下一步建议：核对部署结果、迁移主机、补公网验收后再评审 P7。
- 人工确认：负责人本轮直接授权合并配置和开关，数独本地通过后推送 Demo。公网业务签收另计。
- memory 归档状态：本阶段无新设计决策，无需更新。

</details>

### 2026-12-18 · 稳定性迭代交接

- 来源代理：测试验证。目标代理：总控。
- 输入文档：code-review.md、docs/plans/ab-deployment.md。
- 结论摘要：按本次稳定性范围进入 Demo P7。阻塞项：完整 MVP 的供应商准入和全量验收仍保留。风险：主机新命令需独立安装。
- 验证记录：bash scripts/verify.sh --stage P6 --feature project-versions 退出 0。logs/verify-20261217T195753-6dd9e90d/run.json 和 e2e.log，logs/rollout-427d808.json。通知渠道 none，退出 3。
- 待确认问题：无本轮阻塞。下一步建议：同步根入口、运维手册和验收范围。
- 人工确认：负责人本轮直接授权处理 D001–D013，本地数独通过后推送 Demo，线上验证后文档收尾，无需逐阶段确认。
- memory 归档状态：本阶段无新设计决策，无需更新。

## P6 · 版本选择与项目额度（lite）

本地独立复验计划包含旧版存档加载、同一空位竞争、三项目创建切换、第四项替换确认、版本下拉与恢复、额度耗尽、重复回执、16 个请求竞争最后一轮、北京零点和旧账本升级。集成使用独立 Chrome 与测试模型，正式程序仅验证启动和接口配置。

### 实际执行与验收边界

| 范围 | 结果 | 证据与限制 |
|---|---|---|
| 单测与竞态 | 通过 | bash scripts/test.sh 退出 0，8.73 秒，Go 74 个叶子用例（含父项 81 条通过事件）、Web 28 项、Python 4 项，失败和错误均为 0。Go / Web 语句覆盖率 78.0% / 75.22%。见 logs/verify-20261218T024319-818b39b6/run.json |
| 数据与额度 | 通过 | 默认 3 个项目、每项目 10 轮。验证第四项目及第十一轮拒绝、同项目最后一轮 16 请求竞争、浏览器间隔离、跨日重置、重启不重置、旧用量仅由原位置承接、相同回执不重复计次 |
| 浏览器 | 通过 | 独立 Chrome 用模拟响应创建数独、看板、阅读计划并刷新逐项切换。数独首版和候选后分别余 9、8 轮。版本下拉可读上一版，采用、恢复、关写、断网与存档冲突回归通过。截图见 logs/browser-Gv5ZUm/projects.png 和 sudoku-versions.png |
| 正式程序 | 本地通过 | 交付脚本以临时 SQLite 验证默认值和自定义 2 个项目、7 轮，退出 0。重启本机服务后匿名会话返回 limit=3、roundLimit=10，未调用真实模型 |
| 远端 | 未执行 | 本轮按 lite 在本机验收，未推送或部署。公网旧版结果不计入本次 |

### 文档化交接记录

- 来源代理：测试验证。目标代理：负责人。输入文档：本轮 development.md、code-review.md 及轻量范围确认。
- 结论摘要：本地验证通过，未宣告发布。阻塞项：P6 结束需负责人确认。风险：服务端接口和配置字段变化须在同一版本部署，主机须先更新脚本白名单才能填新字段。
- 验证记录：bash scripts/verify.sh --stage P6 --flow lite --feature project-versions 总退出 3。documents、preflight、test、integration 通过。未提供本轮线上部署目标，smoke 和 e2e 未执行。见 logs/verify-20261218T024332-08ab1e00/run.json。通知渠道为 none，通知退出 3。
- 人工确认：2026-12-18 已确认本轮 lite 例外与三项目规则，体验签收待确认。待确认问题：是否通过本地验收。下一步建议：在本机体验项目切换和版本恢复，按发布范围再同步对外文档。
- memory 归档状态：沿用 memory/feature_project_versions.md 的版本下拉与项目额度决策。

### P6 看板回流验证计划

使用独立 Chrome 会话验证「任务看板」预设。对照旧版和新版的 5.8 秒后台场景，再检查前台卡住仍失败、原项目保留。另用本地真实模型验证一次创建、模拟切到后台、返回后可操作和刷新重开。

### 看板预览复验与文档化交接记录

- 来源代理：测试验证。目标代理：负责人。输入文档：开发与复审的看板回流记录。
- 复现：旧构建在模拟隐藏页面并暂停预览帧 5.8 秒后提交 failed，显示启动失败。用户本机 10:47 的原始请求耗时 27.043 秒，返回 200 后约 5.8 秒结算，账本 released，未发起修复。没有历史分类，无法断言原始触发条件。
- 复验：相同模拟条件下等待时零回执，恢复后仅一次 mounted，添加、改变状态及筛选通过。前台刻意停帧仍报超时，先前作品保留。真实 DeepSeek 使用独立浏览器的任务看板预设，生成 15.647 秒，模拟隐藏 6 秒后成功挂载，添加任务与重开通过。调用 1 次、修复 0 次，测试项目剩余 9/10。证据 logs/board-check/board.png、counts.json 和 logs/start-20261218T025716-420aec0e/startup.log。
- 验证记录：bash scripts/test.sh 退出 0，8.65 秒，Go 75 个叶子用例、Web 28 项、Python 4 项通过，失败与错误均 0。见 logs/verify-20261218T025745-4bbb4817/run.json。bash scripts/verify.sh --stage P6 --flow lite --feature project-versions 本地项通过，公网 smoke、e2e 未执行，总退出 3，见 logs/verify-20261218T025811-a248d624/run.json。
- 结论摘要：本地回流复验通过。阻塞项与风险：未发布，长时间后台仍受 60 秒总时限约束。人工确认：原 lite 授权，体验待确认。待确认问题及下一步建议：刷新本机工作区载入新版并复核。通知渠道关闭。
- memory 归档状态：已追加 memory/feature_project_versions.md § 后台预览时限。

### P6 看板修改回流复验计划

独立运行纯测试与阶段检查。复验看板创建、模拟后台超过原时限时无失败回执、回前台后只结算一次、采用 V2、刷新重开。核对前台超时、陈旧回执、到期、并发额度、数独和切换项目。真实调用用本地服务和独立浏览器，按看板预设创建，提交水墨风修改，模拟隐藏并实际等待 65 秒。

### P6 看板修改回流文档化交接记录

- 来源代理：测试验证。目标代理：负责人。输入文档：看板修改回流开发与复审记录。
- 原始证据：logs/start-20261218T025716-420aec0e/startup.log 中 11:19:02 修改接口耗时 20.149 秒、HTTP 200，60.753 秒后 BackgroundTimeout，账本 released。原 V1 保留，此次修改未扣轮。旧版跨过后台总时限可复现失败。
- 验证记录：bash scripts/test.sh 退出 0，7.94 秒，Go 75 个叶子用例、Web 29 项、Python 4 项通过，失败与错误均 0，见 logs/verify-20261218T033730-17776c01/run.json。bash scripts/verify.sh --stage P6 --flow lite --feature project-versions 见 logs/verify-20261218T033811-3f30a9d4/run.json。preflight、test、integration 通过，包含后台时钟跨 75 秒、前台停帧、错误及重复回执、额度迁移与并发、三项目、数独修改和恢复。未配置部署目标，公网 smoke 与 e2e 未执行，总退出 3。
- 实测：bash scripts/restart.sh、node logs/ink-check/live.mjs 均退出 0。独立 Chrome 会话走本机真实 DeepSeek，看板创建 12.254 秒，水墨风修改 14.408 秒，模拟隐藏页面实际等待 65.002 秒。等待期间仅有首版回执，恢复后候选单次挂载、采用并刷新重开 V2，剩余 8/10。共 2 次调用，修复 0 次。见 logs/ink-check/counts.json、candidate.png、reopened.png 与 logs/start-20261218T033750-d2895bac/startup.log。
- 结论摘要：本地复验通过，未推送、未部署。风险：模拟页面隐藏不覆盖系统丢弃标签页。原失败候选无法恢复，需重新提交修改。阻塞项：P6 签收待确认。人工确认：已授权 lite 范围及本机模型测试。待确认问题：用户原浏览器体验。下一步建议：刷新本地工作区、重开已保存的看板再修改。通知渠道关闭，退出 3。
- memory 归档状态：本阶段无新设计决策，无需更新。

### P6 · 公开 Demo 复验计划（2026-12-18）

负责人已确认本机体验，授权推送、核验自动部署与线上验收后收尾。应用提交 d100b97，目标为 feat/project-versions 的 Dams Demo。推送前 `bash scripts/check-delivery.sh` 通过，见 logs/delivery-20261218T034515-6Ch1gX。先检查 Actions 的 verify、backend 和 pages，再独立比对服务和工作区版本、CORS 与改版开关。用隔离浏览器在公网验证数独创建、填数、改标题、采用、刷新、版本下拉和恢复。补验默认项目数、轮数、独立切换以及第四个项目的替换确认。区分线上实测、受控回归与尚待验证的范围。

### P6 · 线上验收与文档化交接记录

- 来源代理：测试验证。目标代理：总控。输入文档：[开发](development.md)、[复审](code-review.md)、[验收手册](../../plans/ab-deployment.md)。
- 人工确认：2026-12-18 负责人确认本机体验并授权推送、线上验收和文档收尾。以 [d100b97](https://github.com/danielzhou/Dams/commit/d100b97f8b78dd11bcbefb7f0569d606860ded05) 为准。[Actions 50219781821](https://github.com/danielzhou/Dams/actions/runs/50219781821) 的 verify、backend、pages 成功，功能分支跳过 promote。已核验接收器健康回执、两端 SHA、正式模式、CORS 和改版开关。脱敏回执见 logs/online-d100b97/actions.json。工作流未导出主机 result.json 与 startup.log，未直连主机。
- 首次执行：`bash scripts/verify.sh --stage P6 --feature project-versions --flow lite`，使用手册的公网数独配置，退出 1。logs/verify-20261218T035503-e8fec970/run.json。前四项通过，生成的数独首行 503070000，独立按截图逐格录入求解得到零解。见 logs/sudoku-failure-1797566162267.png 和 logs/online-d100b97/grid.txt。模型生成 1 次，未修改、未修复。页面能启动，运行时无法识别这个业务错误。
- 原样复验：同一应用、命令、提示和断言，使用新的浏览器会话重新生成。logs/verify-20261218T035648-c6d64e81/run.json、e2e.log，退出 0。文档、预检、单测、Chrome 集成、冒烟和 E2E 通过。公网 E2E 19.86 秒，9×9、30 个已知数，独立求解和填入 4 成功，采用晚间数独后刷新重开，逐格比较题面，从下拉框恢复 V1 再重开。创建、修改各 1 次。首个题面未被修复。
- 专项实测：`node logs/online-d100b97/projects.mjs` 退出 0。独立浏览器创建羽毛球、乒乓球、篮球记分牌，刷新后逐项重开。第四个项目须先选替换目标，取消时无生成请求。选一个项目改名到 V2，采用、刷新、重开，再次改名到 V3，采用后重开核对标题。三个项目分别剩 7、9、9 轮。创建 3 次、修改 2 次、挂载 5 次。见同目录 counts.json、projects.png 和 rounds.png。合计三批公网测试创建 5 次、修改 3 次、自动修复 0 次。实际金额未对账。
- 结论摘要：本轮项目、轮数、版本下拉和 B-AC06 通过，数独主路径复验通过。风险：同一提示可能生成无解题面，记录为 D014。阻塞项：完整 MVP 和生产验收仍缺更多业务场景、个人渠道和主机恢复证据。待确认问题：无本次 Demo 新增事项。下一步建议：按已验收范围收尾，保留首次失败记录。通知渠道关闭，退出 3。
- memory 归档状态：本阶段无新设计决策，无需更新。

## v1.0.0 标签发布验收

2026-12-18，北京时间。负责人指定这次直接调整发布方式，未另开需求或阶段。发布提交 [41db118](https://github.com/danielzhou/Dams/commit/41db118ec42558e88d50679e82563e8d59df2f62)。相对上一运行版本 d100b97，`src/` 仅变更模块说明，应用业务代码未改。

| 检查 | 实际结果 |
|---|---|
| 本地 | `actionlint`、ShellCheck、`bash scripts/check-delivery.sh` 及 `bash scripts/verify.sh --check preflight --check lint --check test --check integration` 退出 0。临时仓库验证附注与轻量 Tag，拒绝非正式、缺失、过期与非 main 顶端的 Tag。见 logs/delivery-20261218T042705-sdVnEY、logs/verify-20261218T042711-06dec569/run.json |
| 分支推送 | [main](https://github.com/danielzhou/Dams/actions/runs/50224915170) 首次通过。[dev](https://github.com/danielzhou/Dams/actions/runs/50224915912) 与[旧功能分支](https://github.com/danielzhou/Dams/actions/runs/50224915021) 首轮单测退出 1，原提交重跑均通过。三者 backend、pages、release 均跳过。GitHub 未上传首轮逐例报告，无法判定具体用例。独立本机 `bash scripts/test.sh` 复跑通过，见 logs/verify-20261218T043411-4db89d43/run.json |
| 标签推送 | [v1.0.0 作业](https://github.com/danielzhou/Dams/actions/runs/50224944673) 首次通过 verify、backend、pages 和 release。Lighthouse 回执为目标 SHA，公开 API、CORS、Pages release.txt 与预期相符。检查 GitHub 默认分支和公开 README，最新正式 Release 的 PDF 与标签文件逐字节相同。主机原始启动日志未导出，脱敏作业记录在 logs/v1.0.0/actions.json |
| 公网业务 | 按[手册](../../plans/ab-deployment.md#公网数独复验)使用数独配置，`bash scripts/verify.sh --check smoke --check e2e` 退出 0。冒烟 0.89 秒，E2E 17.49 秒。9×9 数独 30 个已知数，独立求解后填数成功。改名「晚间数独」采用 V2，刷新重开，版本下拉恢复 V1 后再重开。题面逐格一致。创建和修改各一次，无修复。见 logs/verify-20261218T044146-8d526971/run.json、e2e.log |

本次没有重跑前版三个记分牌的付费专项。首版无解样例 D014 属于上一轮，仍需改进。标签发布成功不保证模型每次生成的业务结果都正确。

### 文档化交接记录

- 来源代理：测试验证。目标代理：发布记录维护人。输入文档：[运维手册](../../plans/ab-deployment.md)和本节证据。
- 结论摘要：标签发布和公网数独验收通过。风险：分支首次失败缺逐例证据，后续补充脱敏失败摘要。阻塞项：无本轮发布阻塞。
- 验证记录：见上表。人工确认：负责人要求直接发布 v1.0.0 并验收。待确认问题：无。下一步建议：保留标签，后续版本用新标签发布。
- memory 归档状态：本阶段无新设计决策，无需更新。
