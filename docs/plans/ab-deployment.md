# A+B · Lighthouse 部署与 Pages 验收

适用于 A、B 的 P6 测试环境。操作人手动部署，P6 收齐证据后再由负责人评审 P7。C 暂缓。默认采用 GitHub Pages 的项目地址和 Lighthouse 的独立 API 域；个人 Key 授权域仅在供应商准入后启用。

## 1. 准备并固定版本

- GitHub 仓库默认分支为 `dev`。人工评审后将本次准备变更合入 `dev`，以合入后要送测的完整 SHA 作为下文 `RELEASE`。有必要按功能分支送测时，先确认默认分支已有同名工作流、`github-pages` 环境允许该送测分支。Pages 的手动派发需要默认分支包含工作流。[GitHub 手动工作流](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) · [Pages 工作流配置](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
- GitHub 仓库 Settings → Pages → Build and deployment → Source 选 **GitHub Actions**。从 Pages 确认真实地址。使用项目默认地址时预计为 `https://danielzhou.github.io/Dams/`，`STUDIO_ORIGIN` 对应 `https://danielzhou.github.io`，保留源且去掉路径和尾斜杠。若该 origin 下已有不受你控制的代码，给工作区配置独立 Pages 子域。Pages 用于此开源项目的非商业演示；凭据提交在独立授权域。[Pages 使用限制](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
- 在 DNS 给 API 域添加指向 Lighthouse 公网地址的 A 记录。授权域经批准后单独配置。实例在中国内地时，先核对这些域名的备案或接入备案状态。Lighthouse 防火墙开放业务 TCP 443，远程运维按既有来源规则保留。Go 的 8080、8081 只监听环回。[腾讯云备案要求](https://cloud.tencent.com/document/product/243/19630) · [腾讯云 HTTPS 与防火墙检查](https://cloud.tencent.com/document/product/400/53650)
- 下文主机操作以 Linux、systemd 用户服务及普通部署用户为例。在已有 Nginx/Caddy 的主机复用其 443 入口。Ubuntu/Debian 安装 Caddy 可按[官方安装说明](https://caddyserver.com/docs/install)执行。Go 需 1.26 或更高，构建需 CGO、C 编译器；备份需 `age` 和支持 `sqlite3.Connection.serialize` 的 Python。

**交付方式固定为主机拉源码构建。** Lighthouse 的 Linux 普通部署账号从公开仓库检出人工确认的提交，`deploy-dams.sh` 在该主机上用 Go 和 C 编译器构建含 SQLite CGO 的二进制。GitHub Actions 自己构建静态前端。两边核对同一个完整提交 SHA，本机用于提交评审、生成备份密钥与验收。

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
