# 参与片刻

从一个日常场景开始。你想记下什么，在哪一步遇到了麻烦？如果能用更少的操作解决，我们愿意先试试更简单的办法。

## 修改代码

1. 阅读[产品理念](docs/philosophy.md)，按下文装好构建依赖，从 main 创建分支。使用虚构的日记和图片。
2. 先写一个能重现问题的测试。Go 代码使用 gofmt，前端使用仓库内的 Prettier。代码入口见 [AGENTS.md](AGENTS.md)。
3. 运行 `npm run check` 和 `git diff --check`。在提交说明中写出使用场景、变化、验证结果和未测项。界面改动附合成数据截图。
4. 新增文件时同步 `scripts/source-files.txt`。提交前确认有权按 [AGPL-3.0-only](LICENSE) 授权原创改动，保留第三方署名。[安全问题请私下报告](SECURITY.md)。

## 运行测试

在 Linux 上，除构建依赖外还需 Bash、Chromium、FFmpeg 和 ffprobe、Python 3.11+（SQLite 3.38+）、OpenSSL。若 Chromium 不在 /usr/bin/chromium，请设置 CHROMIUM_BIN。

`npm run check` 会构建网页、检查 Go 代码并在临时目录里启动浏览器测试。测试使用模拟设备。修改录音、拍照和定位时，请再用目标手机验证。

## 生成服务器安装包

在干净的 Git 工作目录里执行。构建会重新运行测试，生成 Linux amd64 和 arm64 两个压缩包。

~~~bash
out=$(mktemp -d)
bash deploy/package.sh "$out"
(cd "$out" && sha256sum -c SHA256SUMS)
echo "$out"
~~~

每个包包含程序、服务配置示例、备份脚本、对应源码和许可。安装步骤见[服务器指南](deploy/README.md)。

## 从源码运行

准备 Linux、Git、Go 1.27、Node.js 24 与 npm。前端随 Go 二进制一起发布，目前没有热更新。改 CSS 或组件后停止测试进程，重新执行最后三行并刷新浏览器。只改 Go 可以跳过前端构建。

~~~bash
git clone https://github.com/marloweeeeeee/pianke-app.git
cd pianke-app
npx -y pnpm@11.0.1 install --frozen-lockfile
demo=$(mktemp -d)
npm run build
go build -o bin/pianke ./cmd/pianke
./bin/pianke -data "$demo" -port 5232
~~~

Debian 12 可用 `sudo apt install chromium ffmpeg openssl python3` 补齐测试工具。Ubuntu 24.04 可装 ffmpeg、openssl 和 python3，浏览器另用 `npx playwright install --with-deps chromium`，然后执行以下命令。

~~~bash
export CHROMIUM_BIN="$(node -p "require('playwright').chromium.executablePath()")"
npm run check
~~~

失败时从 tests/check.sh 中第一条报错的命令开始排查。新增或改名的文件逐项审核并更新 scripts/source-files.txt，提交后用 `python3 scripts/source.py > /dev/null` 验证源码包。

## 从哪里参与

欢迎先用虚构数据复现手机上的问题、补键盘操作测试或改进安装说明。当前优先保证记录、回看和数据恢复可靠。公开社交、多人协作、持久草稿和修改已发布原文不在项目范围内。其他较大改动请先开 Issue 讨论使用场景。

维护者可在 GitHub 创建指向 main 完整提交哈希的候选版草稿，再手动运行 Package draft。它只为匹配该提交的草稿上传附件，公开前仍需核对校验文件与安装流程。
