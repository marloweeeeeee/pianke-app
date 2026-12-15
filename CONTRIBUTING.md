# 参与片刻

从一个日常场景开始。你想记下什么，在哪一步遇到了麻烦？如果能用更少的操作解决，我们愿意先试试更简单的办法。

## 修改代码

1. 阅读[产品理念](docs/philosophy.md)，按[本机安装指南](docs/install.md)装好依赖，从 main 创建分支。使用虚构的日记和图片。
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
