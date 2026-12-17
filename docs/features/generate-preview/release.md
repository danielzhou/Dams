# A · 发布评估记录

**2026-12-18 更新**　A/B 公开 Demo 已按[联合 P7](../project-versions/release.md)完成数独验收。以下内容保留 12 月 15 日首轮判断，不适用于当前运维。当前操作见[部署手册](../../plans/ab-deployment.md)。

## 历史评估

2026-12-15 · P7 · 功能分支 feat/generate-preview · 被测业务提交 c8a99b8

# 1. 发布结论

**NO-GO，禁止上线。** 代码已在功能分支完成本地复核。P6 整体退出 3，测试环境部署、真实生成和公开站点验收均无证据。按负责人授权完成发布判断并推进 B 的设计，不放行任何部署或真实计费。

# 2. 发布范围

Go 服务、SQLite 账本、React 工作区、单次授权页面及配套脚本。覆盖 A-FR01–07、10–13 的开发，A-FR09 属于范围说明，下载已移除。依赖见 [Go](../../../src/go.mod)、[Web](../../../src/web/package.json) 与 [.env.example](../../../.env.example)。没有登录、独立作品托管或 B 的改版功能。

# 3. 上线前检查清单

- [x] P5 修复、联合检查及生产构建已复核。
- [x] 本地 Go 与 Web 测试、独立浏览器模拟集成通过。
- [ ] 两家真实供应商准入、目标模型可用性与实际预算上界核准。
- [ ] 独立可信域、代理日志、TLS、备份恢复及主机容量核验。
- [ ] 隔离页面失控恢复、异常导航和敏感数据复核。
- [ ] P6 人工测试部署、E6 和 E8 线上验收、回滚与监控演练、人工放行。

# 4. 受控上线步骤（本轮未执行）

已读取仓库全部 shell 脚本及启动器、依赖、配置和 Pages 工作流。以下是解除阻塞后的顺序，无发布授权。

1. 在待发布的固定提交核对 [环境要求](../../../src/README.md)，经批准后由操作人执行 `bash scripts/install-app.sh`；仅本地复现执行 `bash scripts/start.sh --fixture`，真实本地入口为 `bash scripts/start.sh`。
2. 本地依次执行 `bash scripts/lint.sh`、`bash scripts/test.sh`、`bash scripts/verify.sh --check build` 和 `bash scripts/verify.sh --check integration`。确认应用代码与送测提交一致。
3. 在受控测试主机准备用户级服务、持久账本、密钥、日志策略、可信代理和独立授权域。核对 RELEASE、DAMS_INSTALL、DAMS_PUBLIC_API、STUDIO_ORIGIN、DAMS_DB、DAMS_BACKUP_DIR、AGE_RECIPIENT，禁止提交真实值。由负责人在已批准主机人工执行 `bash scripts/deploy-dams.sh "--confirm-$RELEASE"`。该脚本先验本地后端与公网 API，初次发布或切版时不要提前使旧 Pages 版本参与 API 阶段的版本比对。
4. 后端通过后，负责人在受保护环境手动触发 [Pages 工作流](../../../.github/workflows/pages.yml)，固定同一提交，设置完整 DAMS_PAGES_URL，执行 `bash scripts/check-smoke.sh`。经授权启用真实验收后执行 `bash scripts/verify.sh --stage P6 --feature generate-preview`。自动检查只覆盖部分路径，补做 [P6 的人工项目](testing.md)。
5. 保存 logs/deploy-*/result.json、startup.log 和分项检查证据，核对版本、启动、可操作性与费用。P6 人工验收后重新评估 P7。生产发布仍由负责人手动执行，不复用未核准的测试凭据。

# 5. 回滚方案

版本不匹配、连续生成失败或出现凭据泄漏和超支风险时，停止新生成。后端脚本在切换失败时尝试切回之前的链接并重启，首发失败则尝试停服。Pages 需人工重发前一兼容版本并复验。不能把旧账本恢复成新预算。脚本恢复不等于现场验证，回滚耗时尚未测定。

# 6. 上线后观察项

关注首个可操作页面耗时、上游调用与实际费用、超期预占、重复修复和保存失败。发现越权、密钥泄漏或超预算一次即停止相关渠道。费用上界不可信时不得启用平台计费。

# 7. 交付结论

代码与本地证据已记录，测试环境和生产未发布，无发布时间、发布人或公网链接。下一步补 P6 外部证据并重评。B 仅推进到设计闸门。

# 8. 文档化交接记录

- 来源代理：总控代理。目标代理：A 的测试与运维负责人，B 需求分析代理。
- 输入：[需求](requirement.md)、[方案](solution.md)、[闸门](gate-review.md)、[实现](development.md)、[复审](code-review.md)、[测试](testing.md)。
- 交付结论：本地通过，公网禁止上线。阻塞项与风险见 §3。
- 验证记录：P6 日志 logs/verify-20261214T194827-5f22cb08/run.json，退出 3；P7 执行 bash scripts/verify.sh --stage P7 --feature generate-preview，退出 0，logs/verify-20261214T195039-f943ba85/run.json，仅文档与预检通过，不改变 NO-GO。
- 人工确认：负责人要求自动推进至 A 的 P7 和 B 的 P3，未确认线上验收。
- 下一步建议：按 §4 完成人工环境验证；独立推进 B 的 P1–P3。
- README 同步状态：已更新项目简介、技术栈、架构、项目结构、快速开始、配置说明、部署边界、文档导航和实际状态。
- memory 归档状态：已追加 [设计记录](../../../memory/feature_generate_preview.md) § P7 发布决策。
