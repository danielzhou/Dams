# A+B · Lighthouse 部署与 Pages 验收

**当前 Demo 请直接使用 [§7 GitHub Actions 与 SSH](#7-github-actions-与-ssh)。** §1–5 为原手动流程和验收参考。

适用于 A、B 的 P6 测试环境。操作人手动部署，P6 收齐证据后再由负责人评审 P7。C 暂缓。默认采用 GitHub Pages 的项目地址和 Lighthouse 的独立 API 域；个人 Key 授权域仅在供应商准入后启用。

## 1. 准备并固定版本

- 现行手动流程按 B 的评审顺序从功能分支送测。先单独把 Pages 手动工作流接入默认分支 `dev`，确认 `github-pages` 环境允许送测分支。下文 `RELEASE` 使用送测分支的完整提交 SHA。P6 后再判断功能合并。拟议的自动化流程见 §6。[B 评审](../features/project-versions/code-review.md) · [GitHub 手动工作流](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) · [Pages 工作流配置](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
- GitHub 仓库 Settings → Pages → Build and deployment → Source 选 **GitHub Actions**。从 Pages 确认真实地址。使用项目默认地址时预计为 `https://danielzhou.github.io/Dams/`，`STUDIO_ORIGIN` 对应 `https://danielzhou.github.io`，保留源且去掉路径和尾斜杠。若该 origin 下已有不受你控制的代码，给工作区配置独立 Pages 子域。Pages 用于此开源项目的非商业演示；凭据提交在独立授权域。[Pages 使用限制](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
- 在 DNS 给 API 域添加指向 Lighthouse 公网地址的 A 记录。授权域经批准后单独配置。实例在中国内地时，先核对这些域名的备案或接入备案状态。Lighthouse 防火墙开放业务 TCP 443，远程运维按既有来源规则保留。Go 的 8080、8081 只监听环回。[腾讯云备案要求](https://cloud.tencent.com/document/product/243/19630) · [腾讯云 HTTPS 与防火墙检查](https://cloud.tencent.com/document/product/400/53650)
- 下文主机操作以 Linux、systemd 用户服务及普通部署用户为例。在已有 Nginx/Caddy 的主机复用其 443 入口。Ubuntu/Debian 安装 Caddy 可按[官方安装说明](https://caddyserver.com/docs/install)执行。Go 需 1.26 或更高，构建需 CGO、C 编译器；备份需 `age` 和支持 `sqlite3.Connection.serialize` 的 Python。

**手动回退方式采用主机拉源码构建。Demo 自动化见 §7。** Lighthouse 的 Linux 普通部署账号从公开仓库检出人工确认的提交，`deploy-dams.sh` 在该主机上用 Go 和 C 编译器构建含 SQLite CGO 的二进制。GitHub Actions 自己构建静态前端。两边核对同一个完整提交 SHA，本机用于提交评审、生成备份密钥与验收。

### 首次检出与初始化（Lighthouse）

从腾讯云控制台登录主机，在普通部署账号的 Bash 会话执行。初次评审合入后，从 GitHub 复制送测提交的完整 SHA。安装 Go 1.26 或更高的稳定版。Ubuntu/Debian 缺基础工具时，可按实际系统安装 `git build-essential curl python3 age openssl util-linux`。Go 依赖也在 Lighthouse 按 `go.mod` 和 `go.sum` 下载校验，主机要能访问已配置的 Go 模块源。

```bash
git clone https://github.com/danielzhou/Dams.git "$HOME/dams-deploy"
cd "$HOME/dams-deploy"
git fetch origin
read -r -p "粘贴 GitHub 上已评审的完整提交 SHA: " DAMS_RELEASE_SHA
git switch --detach "$DAMS_RELEASE_SHA"
bash scripts/deploy-lighthouse.sh prepare
```

`prepare` 创建数据与发布目录、用户服务单元、受保护的配置文件，并在首次生成稳定签名密钥。重新执行会沿用已有文件。如果用户级服务要在退出会话后继续运行，管理员在 Lighthouse 一次性执行 `sudo loginctl enable-linger "$(id -un)"`，参数为部署账号。

### 服务端 .env

| 字段 | 第一轮基础设施验收 |
|---|---|
| `STUDIO_ORIGIN` | Pages 的 HTTPS origin，例如 `https://danielzhou.github.io` |
| `DAMS_DB` | `prepare` 填入部署账号持久目录的绝对路径，升级和回退都指向同一账本 |
| `APP_PORT`、`DAMS_SECRET` | 端口 8080。沿用初始化生成的密钥，后续部署保持稳定 |
| `DEEPSEEK_API_KEY`、`DAMS_VERIFIED_RATES` | 首次留空和 0。确认真实模型预算后在此私有文件填平台 Key，将费率开关改为 1 |
| `DAMS_EDITS_ENABLED` | 首次 0，浏览器兼容读制品先就位。进入 B 的线上验收时改为 1 |
| `KEY_ORIGIN`、`BYOK_APPROVED`、`QWEN_WORKSPACE` | 首次均留空。仅在渠道取得明确准入后填写 |

每次部署复制这份私有文件到该次激活的版本目录，旧目录和密钥文件都由同一部署用户保护。GitHub 变量只填 API origin 和改版开关。平台 Key、匿名服务密钥及个人 Key 均留在各自授权路径。

主机的两个配置文件使用普通 `KEY=value`，值不加引号，行内不加空格或注释；注释放独立行。仓库保留[运行模板](../../deploy/lighthouse.env.example)和[部署模板](../../deploy/lighthouse-operator.env.example)。

### HTTPS 反代

已有代理时增加两个独立站点。使用 Caddy 且仅向公网开放 443 时，可按以下配置使用 TLS-ALPN-01。替换示例域名。授权未开放时只添加 API 站点。若前面已有 CDN 或其他 TLS 层，按现有架构选对应的证书验证方式。由直接面向访问者的可信代理覆盖 `X-Real-IP`；授权站点保留原始 Host，Go 用它核对来源。代理日志禁止收集认证头、请求体和查询串。[Caddy TLS 配置](https://caddyserver.com/docs/caddyfile/directives/tls#acme) · [Caddy 反代请求头](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#headers) · [Go 来源判定](../../src/server.go)

```caddyfile
dams-api.example.com {
    tls {
        issuer acme {
            disable_http_challenge
        }
    }
    reverse_proxy 127.0.0.1:8080 {
        header_up X-Real-IP {http.request.remote.host}
    }
}
dams-keys.example.com {
    tls {
        issuer acme {
            disable_http_challenge
        }
    }
    reverse_proxy 127.0.0.1:8081 {
        header_up X-Real-IP {http.request.remote.host}
    }
}
```

Caddy 已启用本机管理 API 时，把站点块加入现有配置，然后由部署人员手动调用脚本。脚本先校验，再使用同一文件平滑重载。若主机已有不同代理，沿用其现有的站点发布流程。[Caddy 命令行说明](https://caddyserver.com/docs/command-line#caddy-reload)

```bash
read -r -p "输入当前 Caddyfile 的绝对路径: " DAMS_CADDYFILE
bash scripts/deploy-lighthouse.sh proxy "$DAMS_CADDYFILE"
```

## 2. 部署关写版本并检查 A

在本机生成或选用独立备份密钥。将公钥接收者 `age1...` 填给主机的 `AGE_RECIPIENT`；解密私钥由你在本机保管。首次上线后再次运行后端部署前，脚本会先创建加密账本备份。

```bash
install -d -m 700 "$HOME/.config/dams-backup"
if [[ ! -e "$HOME/.config/dams-backup/lighthouse.agekey" ]]; then
  (umask 077; age-keygen -o "$HOME/.config/dams-backup/lighthouse.agekey")
fi
age-keygen -y "$HOME/.config/dams-backup/lighthouse.agekey"
```

在 Lighthouse 的仓库目录执行。编辑 `deploy.env` 时填写 API 的 HTTPS origin，粘贴刚才在本机生成的 `age1…` 公钥。首次部署可先留空公钥，已有版本后必须配置，脚本才能执行加密备份。

```bash
cd "$HOME/dams-deploy"
"${EDITOR:-vi}" "$HOME/.config/dams/.env"
"${EDITOR:-vi}" "$HOME/.config/dams/deploy.env"
read -r -p "粘贴已评审并检出的完整提交 SHA: " DAMS_RELEASE_SHA
bash scripts/deploy-lighthouse.sh check "$DAMS_RELEASE_SHA" &&
  bash scripts/deploy-lighthouse.sh deploy "$DAMS_RELEASE_SHA"
```

`check` 检查 Linux 构建工具、固定提交、Git 是否干净、配置及用户级 systemd，写入 `logs/lighthouse-check-*`。`deploy` 重新预检后调用既有发布脚本。脚本在 Lighthouse 编译二进制，按需要备份账本，切换版本链接，启动并检查环回与公网 API；失败会回退到旧制品和旧配置。成功后设置用户服务开机启用。编译产物保存在 `~/.local/share/dams/releases/<SHA>-<编号>/dams`，账本默认在 `~/.local/share/dams/data/dams.sqlite`。

下次升级时，在同一 Lighthouse 检出运行 `git fetch origin`，用 `git switch --detach "$DAMS_RELEASE_SHA"` 检出新审核的 SHA，再运行上面的 check 和 deploy。只改平台费率或 B 开关时沿用同一 SHA，修改服务器配置后重新调用 deploy，初始化只做一次。

在 GitHub Actions 的仓库变量配置 `DAMS_PUBLIC_API` 和 `DAMS_EDITS_ENABLED=0`。Actions → **Dams Pages (manual)** → 选与 Lighthouse 相同 SHA 所在分支，填 `release` 为完整 SHA 后手动运行。只有 SHA 一致才会构建，制品内生成 `release.txt` 与 `edits.txt`。

在 **本机仓库根目录** 编辑 `.env.acceptance`，模板为 [acceptance.env.example](../../deploy/acceptance.env.example)。填 `RELEASE`、`DAMS_PUBLIC_API`、`STUDIO_ORIGIN`、`DAMS_PAGES_URL`（含项目路径），`DAMS_EXPECT_EDITS=0`。先跑只读检查：

```bash
(
  set -a
  source ./.env.acceptance
  set +a
  bash scripts/verify.sh --check smoke
)
```

通过条件为公开 HTTPS 健康端点、API 和 Pages SHA 相同、后端与 Pages 改版开关为 0、两条 API 路径 CORS 放行正确 origin 和必要请求头。

负责人确认实际计费、预算与模型可用性后，在 Lighthouse 私有 `.env` 中填写平台专用 `DEEPSEEK_API_KEY` 并设 `DAMS_VERIFIED_RATES=1`，按同一后端部署命令重新激活，Pages 静态制品使用原 SHA 即可。2026-12-15 查得 `deepseek-flash` 峰时缓存未命中输入、输出分别为每百万 token 0.30 和 1.20 美元；官方公布上下文 1M。代码按 1,048,576 输入和 8,192 输出上限，每次最多先占 0.324404 美元，取得 usage 后以峰时价格计算归账，未知费用保留占用。需由你确认实际账户费率、限额与收费信息，变更时重新核价。[DeepSeek 计价](https://api-docs.deepseek.com/quick_start/pricing/) · [DeepSeek token 口径](https://api-docs.deepseek.com/quick_start/token_usage/) · [账本实现](../../src/ledger.go)

批准真实调用后，仅在本机 `.env.acceptance` 中将 `DAMS_LIVE_E2E=approved`，为 A 执行：

```bash
(
  set -a
  source ./.env.acceptance
  set +a
  bash scripts/verify.sh --stage P6 --feature generate-preview
)
```

自动流程验证站点真实创建网站和看板、重开无需新调用；人工用新描述各生成一份并操作关键交互，核对实际耗时、账本与账户计费，无需记录完整提示或凭据。平台自动修复最多增加一次实际调用。

## 3. 开放 B 并验证真实改版

确认关写兼容制品可重开已有项目。Lighthouse 私有 `.env` 设置 `DAMS_EDITS_ENABLED=1`，再次运行 §2 的后端部署命令，观察 `/healthz` 的 `editsEnabled=true`。随后 GitHub Actions 仓库变量 `DAMS_EDITS_ENABLED=1`，对同一 SHA 再手动运行 Pages。把本机 `.env.acceptance` 改为 `DAMS_EXPECT_EDITS=1`，保持真实调用授权仅在验收期间启用。

```bash
(
  set -a
  source ./.env.acceptance
  set +a
  bash scripts/verify.sh --stage P6 --feature project-versions
)
```

B 的线上检查从网站 V1 开始；加周三晚场、试用、采用、刷新重开、基于 V2 再改标题、放弃并恢复 V1。应只有两次改版请求，重开与采用恢复不额外调用。加上 A 的网站和看板创建，组合检查计划发起四次主动平台请求；每次允许的启动修复另计。执行前让测试来源避开其他试用流量；若命中来源限流，按时间窗口复验并保留首次失败证据。针对真实生成文案和行为再按 [B-AC06](../features/project-versions/requirement.md#9-验收标准) 人工操作一轮。

## 4. 个人 Key 与发布门槛

DeepSeek 允许把平台 API 集成到面向终端用户的应用，同时要求账户持有人不要与其他人共享 API Key。阿里云将第三方中转列入密钥泄漏风险。因此两家个人 Key 的公开中转尚无明确许可，保持 `BYOK_APPROVED` 空白。先让 A+B 的平台付费路径取得真实证据，完整 MVP 的 E8 保持待核准。取得供应商许可后，再配置独立 HTTPS 授权域和已批准渠道，逐家用允许的专用验收 Key 验证单次消费、取消、失败不切平台和日志及账本无凭据。无许可时回需求评审确认 E8 的替代交付口径。[DeepSeek 开放平台条款 §1.1、§2.2](https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html) · [阿里云 Model Studio 密钥指引](https://docs.modelstudio.console.alibabacloud.com/en/model-studio/api-key-leak-prevention) · [A 的 G3 闸门](../features/generate-preview/gate-review.md)

## 5. 回退与交回证据

- 后端脚本切换失败会尝试取回前一版本的二进制及其配置快照，再检查本地健康和 SHA。首次失败会尝试停服务。检查 `result.json` 的 `exit` 与 `recovery`。
- 需要立即暂停改版时，把 Pages 的 `DAMS_EDITS_ENABLED` 改回 0 后运行兼容读工作流，Lighthouse 同一已批准 SHA 也以 0 重新部署。需要停平台出资时，把服务端 `DAMS_VERIFIED_RATES` 置 0，再通过同一部署脚本激活。已保存的 v2 使用支持双读的客户端重开；保留当前账本以保留已消费额度。备份恢复另在独立路径演练解密与 SQLite `quick_check`，得到明确恢复授权后才考虑替换活动账本。
- Lighthouse 进入业务部署后会打印 `Deployment evidence:` 目录。只把该目录的 `result.json`、`startup.log`、`artifact.sha256`、`smoke.log`（实际存在的文件）放回本机同名 `logs/deploy-*/`。如果预检失败，先交回脚本打印的 `logs/lighthouse-check-*`。另提供 Pages workflow run 链接、实际验收 URL 和通过、失败或未执行的用例编号。本机 P6 原始证据写到 `logs/verify-*/`。密钥、部署源配置、运行时配置和账本留在你的环境。

## 6. Demo 托管与部署选择

2026-12-18 核对了仓库与当前 Sites 能力。现有工作区是 React/Vite，构建后的静态文件可用于 Sites。创建、改版、额度和密钥授权依赖 Go API。浏览器通过 `VITE_API_ORIGIN` 选择后端，服务端限制 `STUDIO_ORIGIN`。换前端站点时还要核对 HTTPS、跨域和站点来源。原浏览器的 IndexedDB 作品及匿名身份按 origin 隔离，新域名首次访问需要重新建档。[工作区](../../src/web/core.ts) · [API 来源检查](../../src/server.go)

| 部署选择 | 对现有工程的影响 |
|---|---|
| GitHub Actions + SSH + Lighthouse | 复用 Go、SQLite 和前端 Pages，推送触发自动化。SSH 使用专用低权限账号，平台 API Key 只填服务器 |
| Sites 前端 + Lighthouse | 可以用 Sites 托管静态目录，仍需上线 Go API。当前可用的 Sites 发布工具按版本部署，GitHub push 直接同步到 Sites 的入口尚未核实 |
| 全部迁到 Sites | 当前服务端入口为 Worker ES 模块，结构化数据可用 D1。需重写 Go HTTP 接口，迁移 SQLite 事务并复验并发扣次、幂等回执、单次授权与独立密钥域。原服务依赖 CGO，无法直接把现有二进制作为 Worker 上传 |

若仅为了尽快验证真实生成和改版，优先复用现有 Go 服务。若目标变为免运维独立站点，先在私有 Sites 验证服务端 Secret、第三方模型连通性及账本事务，再评估完整迁移。[Sites 指南](https://learn.chatgpt.com/docs/sites) · [账本实现](../../src/ledger.go)

## 7. GitHub Actions 与 SSH

2026-12-18，负责人选定 Demo 使用推送触发。公开仓库由 GitHub 托管 runner 执行测试和前端构建，Actions 在 Linux x86_64 上构建静态 Go 二进制，主机仅接收校验后的可执行文件。模型 Key 和签名密钥归主机管理。此授权适用于 Demo。正式 P7 仍需记录线上验证结论。

### 一次性设置

1. 在 Mac 仓库根目录执行 `bash scripts/setup-demo-deploy.sh`。私钥写在当前用户的私有配置目录。脚本仅输出 SSH 公钥授权行、备份公钥和本机复制命令。将 SSH 私钥填入 [New repository secret](https://github.com/danielzhou/Dams/settings/secrets/actions/new)，名为 `DAMS_SSH_KEY`。复制后清空剪贴板。备份私钥由负责人保管。
2. 在 Lighthouse 创建独立普通用户 `dams` 并开启 linger。通过可信控制台为该用户添加脚本输出的完整公钥授权行，保留 `restrict` 和 `command` 限制。确认主机 Ed25519 公钥，GitHub 用该公钥校验远端。主机上准备 Git、Go 1.26+、C 编译器、age、Python 3.11、curl、flock。Go 和 age 可安装在部署账号的 `~/.local/bin`。所有 SSH 发布固定走 TCP 22。
3. 首次由部署账号从可信的送测提交安装固定脚本。先用 GitHub 源码归档在临时目录准备该版本，再在解压后的项目根目录执行下列配置。已有主机只需更新脚本及接收入口。日常发布在独立的 ops 目录使用固定脚本，服务器无需拉取应用源码、安装 Go 依赖或编译二进制。

```bash
bash scripts/deploy-lighthouse.sh prepare
ops="$HOME/.local/share/dams/ops"
install -d -m 700 "$ops/scripts/lib" "$ops/deploy"
install -m 700 scripts/{deploy-lighthouse,deploy-dams,backup,check-smoke}.sh "$ops/scripts/"
install -m 600 scripts/lib/lighthouse-config.sh "$ops/scripts/lib/"
install -m 600 deploy/dams.service "$ops/deploy/"
printf '%s\n' feat/project-versions > "$HOME/.config/dams/branch"
install -m 700 deploy/receive-demo.sh "$HOME/.config/dams/receive-demo.sh"
```

4. 服务器 `~/.config/dams/.env` 填 Pages 的 HTTPS origin、`APP_PORT=18087` 和与 GitHub 一致的 `DAMS_EDITS_ENABLED`。沿用初始化生成的 DAMS_SECRET。平台由负责人填写 DEEPSEEK_API_KEY 并核价后开启 DAMS_VERIFIED_RATES。个人授权仍按 §4。服务器 `~/.config/dams/deploy.env` 填 DAMS_PUBLIC_API、AGE_RECIPIENT。HTTPS 反代上游为 `127.0.0.1:18087`，先核对已有 443 服务与回退路径。保留原 8080 供其他应用使用。
5. [Pages 设置](https://github.com/danielzhou/Dams/settings/pages) 的 Source 选 GitHub Actions。默认地址用项目 URL，Custom domain 留空。到 [Actions Variables](https://github.com/danielzhou/Dams/settings/variables/actions) 创建下表中的公开变量。私钥只填 Secrets。仓库写入者能修改服务代码，只对可信账号授予写入权限。

| Repository variable | 取值 |
|---|---|
| DAMS_PUBLIC_API | HTTPS API origin，域名直接解析至 Lighthouse，同时作为 SSH 主机名 |
| DAMS_PAGES_URL | `https://danielzhou.github.io/Dams/` |
| DAMS_SSH_USER | `dams` |
| DAMS_SSH_HOST_KEY | 主机公钥的前两列，格式为 `ssh-ed25519 <Base64 公钥>`，与 Actions 的客户端公钥区分 |
| DAMS_EDITS_ENABLED | 默认 0，主机和 Pages 同步开 B 时设 1 |
| DAMS_DEPLOY_BRANCH | 默认 `feat/project-versions`。P6 后切换到 dev 时，同步调整主机 branch 文件 |
| DAMS_PROMOTE_MAIN | P6 后可设 1，允许验证成功的 dev 提交创建或快进 main |

### 每次发布及验证

推送到指定分支就运行 [Dams Demo](../../.github/workflows/deploy-demo.yml)。仓库变量不齐时仅跑 CI。全部就绪后，推送新提交或在 Actions 重新运行当前最新提交的工作流。首次工作流尚未合入默认分支时使用 push 入口。

- verify 执行仓库预检、lint、单测、构建和隔离 Chrome 集成。正式 Pages 包只包含公开 API 地址、开关和 SHA。
- backend 独立作业使用 OpenSSH 固定主机公钥，临时密钥文件仅当前用户可读，退出时清理。从本次工作流下载 `dams-linux-amd64-<SHA>`，经 SHA-256 校验后 SSH 发送单个二进制。主机入口检查命令格式、来源分支、运行序号、50 MiB 上限、摘要和改版开关。验证通过后备份已有账本，写入独立版本目录并切换 current 链接，重启用户服务。失败时查主机 `~/.local/share/dams/ops/logs/ssh-*` 和同级 `deploy-*/`，切换失败尝试恢复旧版本。
- 服务使用 `~/.local/share/dams/releases/current/dams`，本机 `~/.config/dams/.env` 在部署时复制为该版本的 `service.env`，`version.env` 注入 RELEASE。修改运行配置后重新发布生效。`~/.config/dams/deploy.env` 只给发布脚本读取 API 地址和备份公钥。
- pages 仅在后端通过后执行，发布同一 SHA，等待缓存更新并检查 API、CORS、版本和改版开关。页面发布失败时工作流标红，此时后端可能已切至新版。重新执行最新提交以恢复一致。付费 E2E 按 §2–3 验收，日常 push 只执行免费的冒烟。
- promote 仅在 dev、开关开启且两端验证成功时快进，分叉时停止。首次功能分支送测独立于正式发布。

验收需核对以上各作业状态和实际版本。首轮还需核对主机日志、真实模型和账本证据。[GitHub 工作流触发](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow) · [GitHub Secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) · [OpenSSH 公钥命令限制](https://man.openbsd.org/sshd.8#AUTHORIZED_KEYS_FILE_FORMAT)

## 8. DeepSeek 平台配置

先用本机完成一次真实创建和一次修改，确认后才推送或操作服务器。为两个环境分别创建项目专用 Key。使用平台 DeepSeek 模式，浏览器里的“个人密钥”属于另一条授权路径。隐藏输入的凭据保存在权限为 0600 的本机或服务器文件中，勿把文件内容粘贴到聊天、云助手命令或工作流变量。[DeepSeek 控制台](https://platform.deepseek.com/api_keys) · [官方计价](https://api-docs.deepseek.com/quick_start/pricing/) · [空配置模板](../../deploy/deepseek.env.example)

### Mac 先试用

在 Dams 仓库根目录运行以下命令。等提示后粘贴 Key，核准费用后输入大写 YES。脚本生成 `.env.deepseek`，复用已有本地签名密钥或生成一个新随机值，设置 `DAMS_VERIFIED_RATES=1` 和 `DAMS_EDITS_ENABLED=1`，重启本地 Go 与工作区。

```bash
bash scripts/deepseek.sh local setup
bash scripts/deepseek.sh local status
```

使用新的浏览器窗口或无痕会话打开 [本机工作区](http://127.0.0.1:4173/)，保留原浏览器项目。确认显示平台 DeepSeek、余额可用且没有“本地模拟”标记。选择俱乐部网站创建，输入“增加周三晚场，保留原有两个场次”，同意发送本次基准，试用、采用、刷新后重新打开并确认场次仍在。

也可以独立运行以下自动验收。它在临时浏览器里创建并修改一个测试项目，检查首版可打开、V2 可保存且重新打开后仍包含周三晚场。仅使用回环工作区和 API。一次正常执行会发起两次真实生成请求，符合条件的启动错误每轮最多追加一次修复。手动与自动各跑一遍会分别计费。验收记录写入 `logs/deepseek-test-*`。

```bash
bash scripts/deepseek.sh local test --confirm-cost
```

再次启动用 `bash scripts/deepseek.sh local start`。切回模拟并保留配置用 `bash scripts/restart.sh --fixture`。移除专用配置中的 Key 并切回模拟用 `bash scripts/deepseek.sh local disable`。供应商侧撤销在控制台执行。

### Lighthouse 在本地验收后配置

当前服务器接收二进制制品，配置助手需单独安装。在 Mac 仓库执行以下命令，它只将公开脚本的安装命令放到剪贴板。

```bash
bash scripts/deepseek.sh copy-server
```

在腾讯云 OrcaTerm 交互终端中以管理员身份执行 `sudo -iu dams`，已是 dams 用户时跳过。粘贴刚才复制的安装命令并回车，看到安装成功后执行：

```bash
bash "$HOME/.config/dams/deepseek.sh" server setup
bash "$HOME/.config/dams/deepseek.sh" server status
```

仅在隐藏提示出现后输入服务器专用 Key，确认费用后输入 YES。助手将 `DEEPSEEK_API_KEY` 和 `DAMS_VERIFIED_RATES` 写到 `/home/dams/.config/dams/deepseek.env`。通过用户服务的 `dams.service.d/90-deepseek.conf` 最后加载，覆盖版本配置中同名的两项。原 `.env` 继续保存签名密钥、账本路径和改版开关，模型 Key 留空。该方式优先于 §2 的手动配置说明。服务端状态命令报告的是文件状态。下次成功部署时，原有脚本会重新加载 systemd 并重启服务，使配置生效。

先按 §2 验收 A。进入 B 时在同一终端执行 `bash "$HOME/.config/dams/deepseek.sh" server edits-on`，将 [GitHub 仓库变量](https://github.com/danielzhou/Dams/settings/variables/actions) 的 `DAMS_EDITS_ENABLED` 同步设为 1，再发布。用 `server edits-off` 和 GitHub 变量 0 恢复关写。用 `server disable` 清空平台配置后重新部署生效。若需立即停止支出，先在供应商控制台撤销 Key。
