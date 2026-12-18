# Dams · 发布、运维与验收

[工作区](https://danielzhou.github.io/Dams/) · [运行版本](https://danielzhou.github.io/Dams/release.txt) · [应用发布记录](../features/project-versions/release.md) · [待验证事项](roadmap.md)

## 1. 根据任务选择入口

| 任务 | 执行环境 | 入口 |
|---|---|---|
| 开发、模拟与本地真实模型 | 开发机仓库根目录 | [快速开始](../../README.md#-快速开始)和[本机配置](#mac) |
| 启停、查状态和日志 | Lighthouse 的 dams 用户 | [服务器命令](#服务器命令)。找不到短命令先看[旧机升级](#lighthouse-旧主机仅迁移一次) |
| 发布应用改动 | 开发机完成回归后推送 | [自动发布](#2-应用发布)。不在服务器编译前端 |
| 确认 HTTP、版本和业务 | 开发机仓库根目录 | [免费冒烟](#4-版本核对与业务验收)和[真实数独](#公网数独复验) |
| 首次搭建 | Mac、GitHub 设置和主机各一次 | [GitHub Actions 与 SSH](#7-github-actions-与-ssh) |
| 只改应用配置 | 对应环境自己的私有文件 | [DeepSeek 平台配置](#8-deepseek-平台配置)。改版开关无需重发前端 |

## 2. 应用发布

日常开发在 `feat/*` 或 `fix/*` 进行，集成到 `dev` 再合并到默认分支 `main`。这些分支推送只做 CI，根 README、docs 和 memory 的纯文档推送跳过 CI。自动发布只接受指向远端 main 顶端的稳定版本标签，如 `v1.0.0`。标签和应用 SHA 一一核对，Pages 的 release.txt 和 API 的 healthz 继续返回完整提交 SHA。

1. 先跑[本地验收](roadmap.md#3-本地验收计划)，确认 main 上的代码已验收。发布前核对仓库变量、Pages 环境规则与目标 SHA。
2. 在仓库根目录执行以下命令。示例版本号仅供下一次发布使用，替换为实际未使用的版本。

```bash
git fetch origin main --tags
git tag -a v1.0.1 origin/main -m "Dams v1.0.1"
git push origin refs/tags/v1.0.1
```

3. 发布完成前保持 main 不变。等待下表四个作业结束，再按 §4 做业务验收。提交验收记录无需重打 Tag。网络故障可在 main 未前移时重跑原失败作业。需要改代码或回退时在 main 提交修复或回退，并发布新版本，保留历史标签。

| [Dams Demo](../../.github/workflows/deploy-demo.yml) 作业 | 成功条件 | 未满足时 |
|---|---|---|
| verify | 预检、静态检查、单测、Chrome 集成通过。生成静态链接 Linux amd64 可执行文件并验证两档开关、身份、账本、冲突启动和摘要 | 核对标签格式、main 提交与仓库变量。缺少必要变量时标签发布失败 |
| backend | 通过固定主机公钥的 SSH 传输二进制。[接收器](../../deploy/receive-demo.sh)验证通道、运行序号、SHA、摘要及 50 MiB 上限。主机按需备份，切换版本并验证就绪 | 核对受限公钥、配置、运行编号及部署日志。失败时按 §5 判断回退结果 |
| pages | 校验活动 API，发布同一提交的 Pages，再校验 CORS 和版本 | 后端可能已经更新。核对版本后再决定补发或回退 |
| release | 双端冒烟通过后创建同名 GitHub Release，附项目说明 PDF | 核对 Tag 和写权限。发布记录失败时先查线上实际版本 |

日常发布沿用受限接收协议，发送的固定占位不控制业务开关。真实配置不经 Actions。核对发布结果时分别看四项作业、[API 冒烟逻辑](../../scripts/check-smoke.sh)和用户实际操作。

## 3. 服务器运维

### 服务器命令

| 用途 | 在 Lighthouse 的 dams 账号下执行 |
|---|---|
| 查看进程、版本和改版开关 | `dams status` |
| 阅读最近 80 条服务日志 | `dams logs` |
| 启动、重启、停止 | `dams start`、`dams restart`、`dams stop` |
| 预览可清理的旧制品和快照 | `dams retention` |

主机没有短命令时，旧版仍可用 `bash ~/.local/share/dams/ops/scripts/deploy-lighthouse.sh restart`。若看到找不到 npm，检查是否误用了源码目录里的本地开发脚本。主机由 systemd 托管，退出终端后继续运行。

清理默认只列候选。保留最近 5 个版本并额外保护 current 和 previous，保留最近 14 个非空的加密快照。确认备份可恢复、候选内容可以删除且无其他手动备份操作后，才由操作人执行 `dams prune --apply`。此命令会删除符合规则的文件，未配置定时执行。手动构建继承最近的自动发布序号，防止旧工作流重放。

如果 `dams status` 未找到命令，先试 `~/.local/bin/dams status`。两者都不可用时再检查运维包版本。应用使用 [dams.service](../../deploy/dams.service)，读取 `~/.config/dams/.env` 和活动版本的 `version.env`。`bash scripts/restart.sh` 会在开发机构建前后端，服务器使用已构建的 Go 程序。

### Lighthouse 旧主机仅迁移一次

自动发布只替换应用程序。`427d808` 随仓库交付了新版运维包，P6 未替旧主机执行这一步。短命令已经安装且版本符合要求时无需重复迁移。

1. 在 Mac 仓库运行 `bash scripts/setup-demo-deploy.sh --copy-upgrade`，确认输出的应用 SHA 与运行版本一致。剪贴板只含已跟踪的八个公开运维文件及安装命令。
2. 在 Lighthouse 以 `dams` 用户进入交互终端。若旧助手的 `90-deepseek.conf` 还在，先人工核对来源和生效值，将必要字段合并到私有 `.env` 并停用该覆盖。不要覆盖其他自定义服务设置。
3. 粘贴并执行。迁移会核对版本、账本和服务单元，备份旧工具并重新加载服务定义，保留密钥和运行进程。记录输出的备份路径。
4. 执行 `~/.local/bin/dams status` 核对版本及运行状态。只在应用配置变化时执行 `~/.local/bin/dams restart`，随后复跑 §4。

## 4. 版本核对与业务验收

开发机按 [验收模板](../../deploy/acceptance.env.example) 创建私有 `.env.acceptance`。填写 `RELEASE` 的完整应用 SHA、`DAMS_PUBLIC_API`、`DAMS_PAGES_URL`、`STUDIO_ORIGIN` 和预期开关 `DAMS_EXPECT_EDITS`。验收值只用于比较。该文件不填模型 Key，保持 `DAMS_LIVE_E2E` 为空。只加载自己检查过的设置。

~~~bash
(
  set -a
  source ./.env.acceptance
  set +a
  bash scripts/verify.sh --check smoke
)
~~~

[冒烟](../../scripts/check-smoke.sh)要求健康响应为正式模式，实际 SHA、开关和 CORS 符合预期。填写 Pages URL 后还会比较 `release.txt`。这一步不请求模型。

### 公网数独复验

明确允许真实费用后，在开发机执行下列命令。数独正常路径为创建和修改各一次，每次最多附加一次启动修复。

~~~bash
(
  set -a
  source ./.env.acceptance
  set +a
  export DAMS_EXPECT_EDITS=1 DAMS_LIVE_E2E=approved DAMS_SCENARIO=sudoku
  bash scripts/verify.sh --stage P6 --flow lite --feature project-versions
)
~~~

[数独断言](../../src/web/sudoku.mjs)验证填数、改名、采用、刷新及恢复，逐格比较初始题面。阶段预检或前置检查失败时跳过付费 E2E。未指定数独时，[原网站与看板流程](../../src/web/live.mjs)会创建两件作品，开改版时还会在网站上修改两次，涉及额外费用。不要把两条路径的结果合并计为一次验收。

## 5. 失败定位与回退

| 现象 | 核对位置与处理 |
|---|---|
| 无法启动 | 看服务日志中的 `invalid_configuration`、`ledger_lock_failed`、`listen_failed` 或 `ledger_unavailable`，分别核实字段、重复实例、端口和账本。确认无冲突后再重启 |
| 上传或激活失败 | 主机 `~/.local/share/dams/ops/logs/ssh-*` 和 `deploy-*/result.json`。检查 `exit`、`recovery` 和 `startup.log`。激活失败会尝试切回上个程序，保留当前可信配置和账本。首次失败尝试停服 |
| Pages 与 API 版本不同 | 先确定活动后端提交。需要单独补前端时在[手动工作流](../../.github/workflows/pages.yml)选择该版本的 Tag 并输入对应完整 SHA，目标版本需支持共享 Pages 脚本。发布前后均核验。否则通过新应用提交恢复一致 |
| 页面能打开但无法创建或修改 | 分开看匿名额度、平台可用性、可选渠道和改版开关。用户余额、每日平台预算、渠道准入是独立条件 |
| 需要紧急暂停或恢复 | 停止平台出资设 `DAMS_VERIFIED_RATES=0`，暂停改版设 `DAMS_EDITS_ENABLED=0`，重启后检查。旧作品仍可查看。数据库恢复需先在隔离位置解密、校验并对账 |

发布人员将脱敏的 result.json、startup.log、artifact.sha256、smoke.log 按实际存在情况带回本机同名 `logs/deploy-*/`。预检失败可用 `logs/lighthouse-check-*`。阶段摘要写入 [testing.md](../features/project-versions/testing.md)，原始日志、凭据、账本不入 Git。

## 6. 备用路径与限制

- **手动源码部署**只用于具备 Git、Go、CGO 环境的主机。操作人确保仓库干净且 HEAD 为已审核的完整 `RELEASE` 后，在该版本仓库运行 `bash scripts/deploy-lighthouse.sh check "$RELEASE"` 和 `bash scripts/deploy-lighthouse.sh deploy "$RELEASE"`。新脚本会继承活动版本的发布序号。不要单独调用内部激活脚本。
- **个人 Key** 需先通过供应商准入和真实授权域验证。现有公开 Demo 保持关闭，见[授权页面说明](../../src/keypage/README.md)。
- **其他托管方案** 只做过可行性评估。迁移工作区来源会影响浏览器本地存档和匿名身份。变更前重新评估 API、存储和恢复，详见[架构](../design/architecture.md)。

## 7. GitHub Actions 与 SSH

### 首次安装

1. 在 Mac 仓库根目录执行 `bash scripts/setup-demo-deploy.sh`。私钥写在当前用户的私有配置目录。脚本仅输出 SSH 公钥授权行、备份公钥和本机复制命令。将 SSH 私钥填入 [New repository secret](https://github.com/danielzhou/Dams/settings/secrets/actions/new)，名为 `DAMS_SSH_KEY`。复制后清空剪贴板。备份私钥由负责人保管。
2. 在 Lighthouse 创建独立普通用户 `dams` 并开启 linger。通过可信控制台为该用户添加脚本输出的完整公钥授权行，保留 `restrict` 和 `command` 限制。确认主机 Ed25519 公钥，GitHub 用该公钥校验远端。主机上准备 systemd 用户服务、OpenSSL、age、支持 sqlite3.serialize 的 Python 3.11+、curl、flock 和 sha256sum。age 可安装在部署账号的 `~/.local/bin`。所有 SSH 发布固定走 TCP 22。
3. 首次由部署账号从可信的送测提交安装固定脚本。先用 GitHub 源码归档在临时目录准备该版本，再在解压后的项目根目录执行下列配置。已有主机只需更新脚本及接收入口。日常发布在独立的 ops 目录使用固定脚本，服务器无需拉取应用源码、安装 Go 依赖或编译二进制。

```bash
bash scripts/deploy-lighthouse.sh prepare
ops="$HOME/.local/share/dams/ops"
install -d -m 700 "$ops/scripts/lib" "$ops/deploy"
install -m 700 scripts/{deploy-lighthouse,deploy-dams,backup,check-smoke}.sh "$ops/scripts/"
install -m 600 scripts/lib/{lighthouse-config.sh,retention.py} "$ops/scripts/lib/"
install -m 600 deploy/dams.service "$ops/deploy/"
printf '%s\n' feat/project-versions > "$HOME/.config/dams/branch"
install -m 700 deploy/receive-demo.sh "$HOME/.config/dams/receive-demo.sh"
```

4. 服务器 `~/.config/dams/.env` 填 Pages 的 HTTPS origin、`APP_PORT=18087` 和 `DAMS_EDITS_ENABLED`。沿用初始化生成的 DAMS_SECRET。平台由负责人填写 DEEPSEEK_API_KEY 并核价后开启 DAMS_VERIFIED_RATES。个人授权见 §6。服务器 `~/.config/dams/deploy.env` 填 DAMS_PUBLIC_API、AGE_RECIPIENT。HTTPS 反代上游为 `127.0.0.1:18087`，先核对已有 443 服务与回退路径。保留原 8080 供其他应用使用。
5. [Pages 设置](https://github.com/danielzhou/Dams/settings/pages) 的 Source 选 GitHub Actions。默认地址用项目 URL，Custom domain 留空。在 Environments → github-pages 的部署规则中允许 Tag 模式 `v*.*.*`。到 [Actions Variables](https://github.com/danielzhou/Dams/settings/variables/actions) 创建下表中的公开变量。私钥只填 Secrets。仓库写入者能修改服务代码，只对可信账号授予写入权限。

| Repository variable | 取值 |
|---|---|
| DAMS_PUBLIC_API | HTTPS API origin，域名直接解析至 Lighthouse，同时作为 SSH 主机名 |
| DAMS_PAGES_URL | `https://danielzhou.github.io/Dams/` |
| DAMS_SSH_USER | `dams` |
| DAMS_SSH_HOST_KEY | 主机公钥的前两列，格式为 `ssh-ed25519 <Base64 公钥>`，与 Actions 的客户端公钥区分 |
| DAMS_RECEIVER_CHANNEL | 可选。默认 `feat/project-versions` 对应现有主机的 `~/.config/dams/branch` 固定接收通道。新版接收器也支持 `main`，切换前须先升级并使两端一致 |

原有 DAMS_DEPLOY_BRANCH 和 DAMS_PROMOTE_MAIN 不再控制发布。兼容通道名与当前 Git 分支分开，避免要求旧主机立即换接收器。工作流在构建、上传和创建 Release 前执行[标签检查](../../scripts/lib/release-tag.sh)。主机独立核对通道、运行序号和摘要，不负责向 GitHub 查询标签。

### HTTPS 与配置检查

配置 HTTPS 反代到 `127.0.0.1:18087`，公开 API 主机名还需支持工作流的 SSH 连接。`STUDIO_ORIGIN` 填 `https://danielzhou.github.io`，不含 `/Dams/`，站点 URL 必须包含项目路径。由可信入口覆盖 `X-Real-IP`，不记录鉴权头或正文。个人渠道关闭时不开放独立授权站点。

[应用模板](../../deploy/lighthouse.env.example) 的默认端口为 8080，当前主机使用 18087，须与代理一致。保留初始化的签名和持久账本路径。[部署模板](../../deploy/lighthouse-operator.env.example) 只含 API origin 和加密备份接收公钥。已有版本升级会先备份账本，解密密钥由负责人另行保管。

## 8. DeepSeek 平台配置

应用文件每个环境一份，普通 `KEY=value` 格式，权限 600 或 400。不要把密钥写进 Vite、Actions 变量、验收参数或日志。先核对账号预算和费率，启用时填写 `DEEPSEEK_API_KEY`，将 `DAMS_VERIFIED_RATES` 设为 1。允许修改与版本写入时将 `DAMS_EDITS_ENABLED` 设为 1。浏览器根据鉴权后的接口响应显示能力。

### 项目和轮数

本机和 Lighthouse 都可省略 `DAMS_PROJECT_LIMIT`（默认 3，范围 1–100）和 `DAMS_DAILY_ROUNDS`（默认 10，范围 1–10000）。已填字段必须为范围内整数，空值会导致启动失败。旧主机先按 §3 更新运维包的字段白名单，再写入自定义值。保持默认值无需改动旧配置。重启后检查首页项目数与项目内剩余轮数。北京时间零点只重置轮数，不删除作品。

### Mac

仓库根目录使用 [.env.example](../../.env.example)。已有 `.env` 直接编辑。仅有旧 `.env.deepseek` 的环境可将其改名为 `.env`，保持原签名和模型凭据，不再读取旧文件或 `.env.local` 的应用字段。全新安装才生成签名。

```bash
if [ ! -e .env ]; then
  if [ -f .env.deepseek ]; then
    mv -n .env.deepseek .env
  else
    (umask 077; sed '/^DAMS_SECRET=/d' .env.example > .env && printf 'DAMS_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env)
  fi
fi
chmod 600 .env
nano .env
bash scripts/restart.sh
```

本机和主机分别维护密钥，保留各自的 `DAMS_SECRET`。原有 `.env` 不会被以上命令重建。仅启动模拟环境时无需本节配置。服务器修改 `~/.config/dams/.env` 后通过 §3 的主机命令重启。
