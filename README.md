# 片刻 Pianke

一个人的私密时间记录。写下此刻，日后按时间、照片、地点或一句话找回它。

**v1.0.0-rc.2 · 发布候选版**　[使用与部署](deploy/README.md) · [产品哲学](docs/philosophy.md) · [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md)

单人自托管，Go 服务内嵌网页，SQLite 和本地文件保存记录。支持文字、照片、录音、地点和引用。通过日历、相册、足迹和搜索回看。ZIP 可离线阅读和导回新实例。

## 在自己的电脑上试用

下面以 Linux 为例，准备 Go 1.27、Node.js 24、npm 和 Git。在可信机器上执行，使用空测试目录。

~~~sh
git clone https://github.com/marloweeeeeee/pianke-app.git
cd pianke-app
npx -y pnpm@11.0.1 install --frozen-lockfile
npm run build
go build -o bin/pianke ./cmd/pianke
./bin/pianke -data ./var
~~~

打开 http://127.0.0.1:5231 设置账号和至少 10 个字符的密码。Ctrl+C 停止，同一目录重新启动可继续使用。首次注册页面仅限本机，禁止转发到公网。部署前请按[部署手册](deploy/README.md)离线初始化并配置 HTTPS。

## 数据由你保管

- 点击发布或在正文按 Ctrl/Cmd + Enter 定稿。没有持久草稿。照片选中后即向自己的服务器临时预传，移除时请求清理，成功预传后 30 分钟过期。普通照片可能缩小，原始文件请另行保存。
- 个人设置 → 数据 → 导出片刻。解压后打开「打开片刻.html」。ZIP 可能包含私人录音、时间和精确位置，请加密保管。迁移、升级和回滚前先做可恢复的整卷快照，详见[部署手册](deploy/README.md)。
- 默认可离线查看地图，在线地点服务可选。[地图隐私与来源](docs/map-data.md)

## 验证与许可

完整检查另需 Chromium、FFmpeg 和 ffprobe、Python 3.11+（SQLite 3.38+）、OpenSSL 及 Bash。Chromium 不在 /usr/bin/chromium 时设置 CHROMIUM_BIN。运行 npm run check。用干净 Git 检出执行 bash deploy/package.sh 并传入仓库外空目录可生成 Linux amd64 和 arm64 试用包。

原创代码采用 [AGPL-3.0-only](LICENSE)，[第三方许可与源码](THIRD_PARTY.md)另列。候选版仍在验证，请先用合成样本试用。
