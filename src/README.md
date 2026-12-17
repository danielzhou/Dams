# Dams · Feature A 开发入口

当前处于 P6，Demo 已部署，真实模型验收待完成。应用采用 Go HTTP、SQLite、React、TypeScript 与 Vite。工作区见 [web](web/README.md)，独立授权页见 [keypage](keypage/README.md)。以下命令均从仓库根目录执行。

## 本地试用

准备 Go 1.26、C 编译工具链（SQLite 驱动使用 CGO）、Node 24 或 26、npm 和 Python 3。首次获取依赖并启动隔离样例：

~~~bash
bash scripts/install-app.sh
bash scripts/start.sh --fixture
~~~

打开 http://127.0.0.1:4173/ ，需同时空出 8080、8081。右上角应显示「本地模拟」。这是仅在 Go 测试二进制内提供的样例服务。选择「俱乐部网站」「任务看板」「作品集」或「阅读计划」试用。输入 broken 测试一次修复。其他输入可能返回固定网页，不能据此判断真实模型能力。个人密钥样例仅输入临时随机 UUID。不要粘贴真实密钥。测试进程退出会清空模拟账本，浏览器作品仍留在该站点。

~~~bash
bash scripts/stop.sh
bash scripts/restart.sh --fixture
~~~

## 正式模型与运行边界

在本机终端运行 `bash scripts/deepseek.sh local setup` 并按提示隐藏输入，确认费率后自动启动真实模式。脚本生成 Git 忽略的 `.env.deepseek`，独立文件中的四项配置在此入口下优先于旧的 `.env.local` 和 `.env`。下次使用 `bash scripts/deepseek.sh local start`。普通 `bash scripts/start.sh` 沿用原配置来源。具体命令、验收和服务器端配置见 [平台模型配置](../docs/plans/ab-deployment.md#8-deepseek-平台配置)。

创建和改版共享每个浏览器北京时间自然日 3 次的额度。每个账本每天最多 100 次模型尝试，1 美元限额包含在途预留。按 Flash 高峰费率、上下文上界和最大输出预占。未知费用保留上限，超预留会冻结生成。本地和服务器各有账本，供应商账户账单需单独核对。

## 复验

上游返回无效作品时，在对应启动目录的 `startup.log` 按 `msg=model_rejected` 和 `id` 关联生成记录。拒绝原因包括截断、JSON 语法、字段结构和脚本策略等。模型偶尔将五个作品字段与 `kind=artifact` 放在同一层时，服务端先归一化再校验，修复请求使用与生成一致的嵌套格式。

~~~bash
bash scripts/verify.sh --stage P4 --feature generate-preview
bash scripts/verify.sh --check build
bash scripts/verify.sh --check integration
~~~

集成检查独立使用 14173、18080、18081 与临时构建目录，不需要停止本地试用服务。默认尝试 macOS 已安装的 Chrome，其他平台设置 CHROME_BIN 为现有 Chromium 可执行文件路径。证据在 logs/verify-*、logs/browser-*。联合检查分别执行 Go 竞态测试和 Web 单测，任一端缺失或未达到 60% 语句覆盖率即不通过。浏览器检查使用独立本地模型，接口测试使用模拟传输，均不应访问真实模型。

## 模块与状态

- main.go 负责配置、监听和关闭，server.go 处理匿名票据、限流、创建、修复和挂载回执。
- ledger.go 对请求状态和平台尝试分别记账。SQLite 单写事务外调用模型，进程恢复时不重投未知请求。requests 的状态统计替代独立余额表，attempts 聚合替代独立支出表。
- model.go 构造独立模型请求，校验上游响应、页面片段和摘要。keys.go 管理独立来源的单次授权和内存意图，未获准渠道默认关闭。
- fixture_test.go、server_test.go、negative_test.go 不进入正式构建。

## 后续人工部署前提

部署规则见 [方案 §11](../docs/features/generate-preview/solution.md) 和 [闸门](../docs/features/generate-preview/gate-review.md)。当前脚本是待现场审查的操作入口，开发阶段不执行。Lighthouse 需 Linux、Go 与 CGO、独立持久目录、受控 HTTPS 反代、正确覆盖 X-Real-IP 的本机代理和低权限服务身份。真实进程通过部署环境注入变量，DAMS_DB 应为绝对路径。代理不得记录凭据或正文。仅公开 443，API 与密钥页后端分别监听环回 8080 和 8081。

scripts/deploy-dams.sh 仅供负责人在目标主机用经批准的完整 commit 执行。约定用户级 dams.service 读取 DAMS_INSTALL/current/version.env 并运行该目录内的 dams。升级前 scripts/backup.sh 要求 Python 支持 sqlite3.serialize、age 加密工具、DAMS_BACKUP_DIR 和 AGE_RECIPIENT。备份目录需在代码目录之外。需另行演练备份保留、恢复、账本对账和前端回退。Pages 工作流仅支持人工触发，仓库变量 DAMS_PUBLIC_API 为 HTTPS 接口地址，需配置受保护的 github-pages 环境。check-smoke.sh 只读，check-e2e.sh 必须显式批准真实模型费用后才能运行，均不能代替人工验收。

B 的本地模拟模式支持从当前作品发起修改、试用候选和恢复上一版。示例为打开「周末球局」，输入「增加周三晚场」，确认源码发送范围后试用并采用。正式改版接口默认关闭，只有受控环境确认后才设置 `DAMS_EDITS_ENABLED=1`。Pages 使用同名仓库变量控制 B 的按钮和版本写入。能够读取双版本记录的客户端需作为回滚基线。

操作人从 Lighthouse 的 Git 检出运行 `scripts/deploy-lighthouse.sh`，用完整 SHA 做预检并在主机原地构建。首次初始化、代理与分阶段验收命令见 [A+B 部署与 Pages 验收](../docs/plans/ab-deployment.md)。

Demo 由 GitHub Actions 构建静态链接的 Linux amd64 二进制并通过 SSH 传输。主机的固定脚本核验、激活和重启服务，应用端口为 18087。配置和验收顺序见 [自动部署](../docs/plans/ab-deployment.md#7-github-actions-与-ssh)。

推送前从仓库根目录执行 `bash scripts/check-delivery.sh`。脚本构建本机正式程序，用临时账本在随机回环端口启动两次，核对修订、开关、会话恢复和 SSH 命令格式。CI 构建后对 Linux 二进制复用同一检查。检查使用隔离的本地配置，平台计费关闭。
