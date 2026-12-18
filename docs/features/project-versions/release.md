# Dams v1.0.0 · 公开 Demo 发布记录

2026-12-18 · [在线体验](https://danielzhou.github.io/Dams/) · [正式发布页](https://github.com/danielzhou/Dams/releases/tag/v1.0.0) · [版本源码](https://github.com/danielzhou/Dams/tree/v1.0.0) · [前版交付记录](https://github.com/danielzhou/Dams/blob/70eb1697210fc4040d8e65a3b3a0a503efbb2d37/docs/features/project-versions/release.md)

## 1. 发布结论

**v1.0.0 已上线并通过公网数独验收。** 标签、Lighthouse 和 Pages 对应同一个应用提交 `41db118ec42558e88d50679e82563e8d59df2f62`。main 在发布后追加验收文档，线上版本以标签为准。

## 2. 发布范围

沿用 A/B 的免登录创建、三项目、每项目每天十轮、改版试用与版本恢复。此次变更集中在默认分支、Tag 自动部署、接收协议兼容和发布材料。未修改业务代码。个人 Key 仍未开放，C 暂缓。

## 3. 检查清单

| 检查 | 结果 |
|---|---|
| 开发分支 | 默认分支已改为 main。main、dev、feat/project-versions 的发布作业均跳过。后两者单测复跑通过，首轮原因未定位 |
| 本地测试 | 75 个 Go 叶子用例、29 项 Web 测试、4 项脚本测试通过。正式程序及 Tag 正反例通过 |
| [标签流水线](https://github.com/danielzhou/Dams/actions/runs/50224944673) | 验证、构建、Lighthouse、Pages、发布记录均一次成功。公开 PDF 与标签附件源文件相同 |
| [业务复验](testing.md#v100-标签发布验收) | 真实数独创建、求解、填数、改名、采用、刷新、恢复与再次重开通过 |
| 交付边界 | 未升级主机运维包，未进行备份恢复或故障回退演练。D014 仍保留，不能由单个成功样本推断通用生成正确率 |

## 4. 上线步骤

1. 准备 [Go](../../../src/go.mod) 和 [Web](../../../src/web/package.json) 依赖。仓库根目录运行 `bash scripts/install-app.sh`。本地采用 [.env.example](../../../.env.example) 的私有副本，服务器参照 [Lighthouse 模板](../../../deploy/lighthouse.env.example)。
2. 本地执行 `bash scripts/start.sh` 或 `bash scripts/restart.sh`，然后执行 `bash scripts/test.sh`、`bash scripts/verify.sh --check preflight --check lint --check test --check integration` 和 `bash scripts/check-delivery.sh`。明确预算后用 `bash scripts/check-e2e.sh --local --confirm-cost` 复验真实数独。
3. 合并到 main，按[标签发布步骤](../../plans/ab-deployment.md#2-应用发布)推送新的三段数字版本号。Actions 校验标签指向 main 当前提交。`bash scripts/build-demo.sh` 构建并验证 Linux 二进制，`bash scripts/deploy-demo.sh` 通过现有接收器传输。后端就绪且 SHA 匹配才发布 Pages。双端冒烟通过后自动创建 GitHub Release 并附说明 PDF。
4. 按[公网验收手册](../../plans/ab-deployment.md#公网数独复验)核准费用并配置目标，在独立浏览器运行 `bash scripts/verify.sh --check smoke --check e2e`。完成验收后提交文档，保留原标签。
5. 需要更新旧主机工具时，在 Mac 执行 `bash scripts/setup-demo-deploy.sh --copy-upgrade`，由主机操作人使用 dams 账号按[迁移说明](../../plans/ab-deployment.md#lighthouse-旧主机仅迁移一次)安装。无需重发应用或在服务器安装 npm。

## 5. 回滚方案

激活或后端冒烟失败时，主机脚本尝试切回旧程序，保留现有签名、配置与账本。若前端发布失败，核对活动 API 后补发匹配版 Pages，或通过新提交恢复已知正常版本。需要紧急停写时按手册关闭服务开关，已存档的两版仍可读取。回滚耗时未现场测量。

## 6. 上线后观察项

观察启动失败、SHA 不同、首版和改版失败率、重复结算、额度冻结、模型账单与主机磁盘。发现密钥泄漏、重复计费或超预算应立即停用相关渠道。运维包安装后先预览清理候选，不在本次验收中删除数据。

## 7. 交付结论

GitHub 默认入口、版本源码、在线应用和说明附件已核对。公开 Demo 后续发布使用新 Tag，普通文档更新不会重启服务。详见[路线图](../../plans/roadmap.md)。

## 8. 文档化交接记录

- 来源代理：发布维护。目标代理：项目负责人。输入文档：[公开验收](testing.md#v100-标签发布验收)、[运维手册](../../plans/ab-deployment.md)。
- 结论摘要：v1.0.0 自动发布、线上复验完成。人工确认：负责人要求本次直接操作，未另启阶段流程。
- 风险：分支单测首次失败缺明细，主机原始启动日志未导出。阻塞项：无本次发布阻塞。待确认问题：无。
- 验证记录：logs/v1.0.0/actions.json、logs/verify-20261218T044146-8d526971/run.json。下一步建议：补齐失败用例级脱敏摘要和回退演练。
- README 同步状态：已更新引言、快速开始、部署及验收范围。依赖、环境配置与业务范围沿用前版。
- memory 归档状态：已追加 memory/feature_project_versions.md § v1.0.0 · 发布入口。
