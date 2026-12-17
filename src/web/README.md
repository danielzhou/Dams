# Dams 工作区

首页输入自然语言，App.tsx 协调草稿、单次模型调用、澄清、预览、修复及保存。Landscape.tsx 绘制首页背景。core.ts 管理匿名会话、HTTP 与 IndexedDB 中的加密快照。preview.ts 使用仅允许脚本的隔离帧、CSP 和一次性消息端口。切换到源码时只显示文本。

VITE_API_ORIGIN 是前端构建时的公开地址，不得包含密钥。浏览器清除站点数据后作品与身份均可能丢失。当前支持单项目。不能保证任意脚本正常退出或自动确认业务正确性。禁止输入秘密和敏感数据。

studio.test.tsx 用模拟预览覆盖状态与存储；browser.mjs 在本地 Chrome 执行真实 iframe 交互；live.mjs 是后续授权环境的最小在线检查。使用[仓库脚本](../README.md)操作。

改版流程由 VersionPanel.tsx 和 edit.ts 管理。先确认发送范围并试用候选，再单独选择采用。versions.ts 区分作品版本和本地修订号。当前版与上一版在一次 IndexedDB 事务中保存，候选仅留在内存。新版客户端可读取 A 的单版本快照。改版状态来自已认证的 `/v1/providers`。关闭或未知时只读，发送、采用和恢复前重新确认。sudoku.mjs 与 sudoku-live.mjs 共用夹具、本机和公网的数独验收路径，比较改名前后及恢复版的全部已知数。
