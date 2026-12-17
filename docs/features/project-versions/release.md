# Dams A/B · 稳定性迭代发布记录

2026-12-18 · [在线 Demo](https://danielzhou.github.io/Dams/) · [应用提交 427d808](https://github.com/danielzhou/Dams/commit/427d808fa5e352fe177de125bfdb1057533f5bc2) · [发布流水线](https://github.com/danielzhou/Dams/actions/runs/50143259042)

## 1. 发布结论

**公开 Demo 本轮通过。** 网站可用，平台出资的真实数独经历创建、填数、改标题、采用、刷新与版本恢复。该结论限本轮 A/B 稳定性范围。个人密钥渠道保持关闭。完整 MVP 和生产环境未放行，C 继续暂缓。

## 2. 发布范围

工作区合并挂载回执逻辑，按最新状态校验改版与额度。Go 增加单实例锁，全部监听成功后才恢复账本。无新增外部依赖、接口或表结构。主机的用户级命令、锁和保留工具单独交付，未由应用推送自动安装。参见[逐项处置](../../plans/debt/debt.md)。

## 3. 上线前检查清单

| 检查 | 结果 |
|---|---|
| 开发闸门和复审 | D001、D002 的阻塞项已复验，见 [P5](code-review.md) |
| 本地正式二进制 | 端口冲突、单实例、多次启动、改版开关、SQLite、会话、终止通过 |
| 自动测试 | 68 个 Go 叶子用例、27 个 Web 用例、4 个 Python 用例通过。真实与模拟数独结果见 [P6](testing.md) |
| Linux 构建、主机和 Pages | 两端 SHA 一致，联合冒烟通过。平台生成与改版开启 |
| 独立主机工具 | 八个公开文件已解包比对，CLI 在隔离目录验证。未操作远程安装、清理或回滚 |
| 完整生产条件 | 供应商代转、备份恢复、报警和更广业务场景仍需独立核验 |

## 4. 上线步骤

1. 准备 [Go](../../../src/go.mod) 和 [Web](../../../src/web/package.json) 依赖。仓库根目录运行 `bash scripts/install-app.sh`。本地采用 [.env.example](../../../.env.example) 的私有副本，服务器参照 [Lighthouse 模板](../../../deploy/lighthouse.env.example)。
2. 本地执行 `bash scripts/start.sh` 或 `bash scripts/restart.sh`，然后执行 `bash scripts/test.sh`、`bash scripts/verify.sh --check preflight --check lint --check test --check integration` 和 `bash scripts/check-delivery.sh`。明确预算后用 `bash scripts/check-e2e.sh --local --confirm-cost` 复验真实数独。
3. 通过后推送配置的功能分支。自动流程由 `bash scripts/build-demo.sh` 构建，`bash scripts/deploy-demo.sh` 传输制品，接收器调用主机脚本切换版本。Pages 发布前校验活动后端，发布后比对两个 SHA。仅根 README、docs 和 memory 变更不重新发布。
4. 按[验收手册](../../plans/ab-deployment.md#公网数独复验)设置目标和费用授权，执行 `bash scripts/verify.sh --stage P6 --feature project-versions`。本轮未执行独立生产发布。
5. 需要更新旧主机工具时，在 Mac 执行 `bash scripts/setup-demo-deploy.sh --copy-upgrade`，由主机操作人使用 dams 账号按[迁移说明](../../plans/ab-deployment.md#lighthouse-旧主机仅迁移一次)安装。无需重发应用或在服务器安装 npm。

## 5. 回滚方案

激活或后端冒烟失败时，主机脚本尝试切回旧程序，保留现有签名、配置与账本。若前端发布失败，核对活动 API 后补发匹配版 Pages，或通过新提交恢复已知正常版本。需要紧急停写时按手册关闭服务开关，已存档的两版仍可读取。回滚耗时未现场测量。

## 6. 上线后观察项

观察启动失败、SHA 不同、首版和改版失败率、重复结算、额度冻结、模型账单与主机磁盘。发现密钥泄漏、重复计费或超预算应立即停用相关渠道。运维包安装后先预览清理候选，不在本次验收中删除数据。

## 7. 交付结论

北京时间 2026-12-18 03:57，GitHub Actions 按负责人授权将应用推至 Demo。公网数独端到端步骤耗时 14.39 秒，创建和修改各一次。功能分支按预期跳过 promote。后续计划见 [Roadmap](../../plans/roadmap.md)。

## 8. 文档化交接记录

- 来源代理：总控。目标代理：负责人和主机操作人。
- 输入文档：[需求](requirement.md)、[方案](solution.md)、[闸门](gate-review.md)、[开发](development.md)、[评审](code-review.md)、[测试](testing.md)。
- 交付结论：公开 Demo 数独路径已通过，主机操作工具待独立升级。完整生产准入见 §3。
- 风险与阻塞项：没有执行服务器故障恢复演练。未据单个数独样本推断全部业务均可交付。
- 人工确认：本轮负责人授权本地通过后推送、完成线上验收和文档，无需中间确认。待确认问题：无本轮新增事项。
- 下一步建议：按 §4 安装主机工具，核对状态后再安排受控回退演练。
- README 同步状态：已更新首屏入口、项目简介、架构、项目结构、快速开始、配置说明、部署、文档导航和功能特性。技术栈主版本无变化。
- memory 归档状态：已追加 memory/feature_project_versions.md § 稳定性与运维。
- 验证记录：P6 的 preflight、test、integration、smoke、e2e 全部通过，logs/verify-20261217T195753-6dd9e90d/run.json。A、B 两条 P7 阶段命令均退出 0，依次见 logs/verify-20261217T200145-a1084bfc/run.json 和 logs/verify-20261217T200145-eb384201/run.json。通知渠道关闭，通知退出 3。
