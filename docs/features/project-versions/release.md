# Dams A/B · 多项目、独立额度与版本选择

2026-12-18 · [在线试用](https://danielzhou.github.io/Dams/) · [应用提交 d100b97](https://github.com/danielzhou/Dams/commit/d100b97f8b78dd11bcbefb7f0569d606860ded05) · [发布流水线](https://github.com/danielzhou/Dams/actions/runs/50219781821) · [上一轮稳定性发布](https://github.com/danielzhou/Dams/blob/d1867b94500c7b9302bf720a67c11ab7cb18db5b/docs/features/project-versions/release.md)

## 1. 发布结论

**本次公开 Demo 通过复验并已上线。** 验收范围覆盖三项目切换、分项目计额、刷新后继续修改、版本下拉和恢复。数独首个生成样本无解，同提示新样本通过。该结论不覆盖所有生成作品的业务正确性。完整生产条件仍未验完，个人 Key 关闭，C 暂缓。

## 2. 发布范围

- 首页默认保留 3 个项目，每项目每天 10 轮。旧项目沿用原存储位，SQLite 增加请求与项目关联。替换成功才清理被替换的历史并沿用当日计数。
- 预览栏版本号提供只读历史选择，恢复须再确认。预览启动仅累计前台 5 秒，后台暂停，额度预占独立到期。
- 新增可选配置 DAMS_PROJECT_LIMIT 和 DAMS_DAILY_ROUNDS，旧配置缺项直接取默认值。旧主机写入自定义字段前先确认运维包白名单已经升级。

## 3. 上线前检查清单

| 检查 | 结果 |
|---|---|
| 范围与流程 | 负责人确认轻量例外及本地体验，按 [P4](development.md)、[P5](code-review.md)、[P6](testing.md) 执行。对外说明变化由总控收尾 |
| 本地测试 | Go 75 个叶子用例、Web 29 项、Python 4 项通过。正式程序两档开关、SQLite 和启动冲突通过 |
| 浏览器 | 数独、项目切换、版本恢复、后台预览与失败保护通过。旧账迁移、并发和额度边界采用受控测试 |
| 自动部署 | verify、backend、pages 成功。接收器报告后端健康，Pages 与 API 为同一 SHA，功能分支按预期跳过 promote |
| 交付边界 | 服务器运维包未升级，未演练回滚和备份恢复。主机原始日志未回传，见 [P6](testing.md) 证据范围 |

## 4. 上线步骤

1. 准备 [Go](../../../src/go.mod) 和 [Web](../../../src/web/package.json) 依赖。仓库根目录运行 `bash scripts/install-app.sh`。本地采用 [.env.example](../../../.env.example) 的私有副本，服务器参照 [Lighthouse 模板](../../../deploy/lighthouse.env.example)。
2. 本地执行 `bash scripts/start.sh` 或 `bash scripts/restart.sh`，然后执行 `bash scripts/test.sh`、`bash scripts/verify.sh --check preflight --check lint --check test --check integration` 和 `bash scripts/check-delivery.sh`。明确预算后用 `bash scripts/check-e2e.sh --local --confirm-cost` 复验真实数独。
3. 通过后推送配置的功能分支。自动流程由 `bash scripts/build-demo.sh` 构建，`bash scripts/deploy-demo.sh` 传输制品，接收器调用主机脚本切换版本。Pages 发布前校验活动后端，发布后比对两个 SHA。仅根 README、docs 和 memory 变更由工作流路径规则排除。src 内的 README 仍属于触发路径。
4. 按[验收手册](../../plans/ab-deployment.md#公网数独复验)设置目标和费用授权，执行 `bash scripts/verify.sh --stage P6 --flow lite --feature project-versions`。本轮未执行独立生产发布。
5. 需要更新旧主机工具时，在 Mac 执行 `bash scripts/setup-demo-deploy.sh --copy-upgrade`，由主机操作人使用 dams 账号按[迁移说明](../../plans/ab-deployment.md#lighthouse-旧主机仅迁移一次)安装。无需重发应用或在服务器安装 npm。

## 5. 回滚方案

激活或后端冒烟失败时，主机脚本尝试切回旧程序，保留现有签名、配置与账本。若前端发布失败，核对活动 API 后补发匹配版 Pages，或通过新提交恢复已知正常版本。需要紧急停写时按手册关闭服务开关，已存档的两版仍可读取。回滚耗时未现场测量。

## 6. 上线后观察项

观察启动失败、SHA 不同、首版和改版失败率、重复结算、额度冻结、模型账单与主机磁盘。发现密钥泄漏、重复计费或超预算应立即停用相关渠道。运维包安装后先预览清理候选，不在本次验收中删除数据。

## 7. 交付结论

2026-12-18 北京时间 11:58 前完成公网复验。数独第一次生成无解，第二次完整通过创建、实际填数、改名、采用、刷新重开、恢复与再次重开。另用三个记分牌验证项目上限，在其中一个项目上连续采用两次，重开 V3 后三个项目分别剩余 7、9、9 轮。详情见[验收进度](../../plans/roadmap.md)。

## 8. 文档化交接记录

- 来源代理：总控。目标代理：项目负责人。当前阶段：P7 公开 Demo 收尾。
- 输入文档：[产品规则](../../product/requirement.md)、[开发](development.md)、[复审](code-review.md)、[测试](testing.md)、[运维手册](../../plans/ab-deployment.md)。
- 结论摘要：本轮 A/B 轻量迭代交付完成。公开入口运行 d100b97，文档提交独立于应用提交。默认分支 dev 不代表 Demo 版本。
- 风险：D014 记录生成内容可能不符合业务规则。旧主机维护工具与备份回退、供应商准入仍需独立验证。
- 阻塞项：无本轮 Demo 阻塞，未给出完整生产放行结论。待确认问题：无本轮新增事项。
- 人工确认：负责人确认本机体验，并明确要求推送、检查自动部署、线上验收后完成文档。
- 下一步建议：优先用业务断言检查首版和多轮修改，参见[路线图](../../plans/roadmap.md)。
- README 同步状态：已更新引言、项目简介、架构概览、快速开始、配置说明、文档导航和功能特性。技术栈、目录结构及发布方式未变。
- memory 归档状态：已追加 memory/feature_project_versions.md § 公开 Demo · 三项目与版本选择已交付。
- 验证记录：P6 首次退出 1，复验退出 0，分别见 logs/verify-20261218T035503-e8fec970/run.json 和 logs/verify-20261218T035648-c6d64e81/run.json。专项见 logs/online-d100b97。通知渠道关闭。
- P7 验证：`bash scripts/verify.sh --stage P7 --feature generate-preview` 和 `bash scripts/verify.sh --stage P7 --feature project-versions` 均退出 0，证据分别在 logs/verify-20261218T040059-e7e565c8/run.json 和 logs/verify-20261218T040059-a179325d/run.json。C 只做 P1 文档预检。随附[项目简述](../../product/overview.md)与[一页 PDF](../../product/Dams.pdf)。
