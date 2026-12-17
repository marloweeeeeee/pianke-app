# 在 Linux 电脑上安装二进制包

已有 Docker？推荐[使用 Compose 安装](docker.md)。本页适合 Linux x86_64 / ARM64 电脑本机使用；macOS、Windows 请用 Docker，或访问已部署的 HTTPS 站点。

从 [GitHub Releases](https://github.com/marloweeeeeee/pianke-app/releases/tag/v1.0.0-rc.5) 获取 **v1.0.0-rc.5**。下面的命令在 Bash 中自动选择处理器架构，下载并校验安装包。需要 curl、tar 和 sha256sum。请在新目录中操作，校验失败就停下。

~~~bash
set -euo pipefail
case "$(uname -m)" in
  x86_64) arch=amd64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) echo '暂时没有适合这台机器的安装包'; exit 1 ;;
esac
base=https://github.com/marloweeeeeee/pianke-app/releases/download/v1.0.0-rc.5
pkg=pianke-v1.0.0-rc.5-linux-$arch
curl -fLO "$base/$pkg.tar.gz"
curl -fLO "$base/SHA256SUMS"
grep -F "  $pkg.tar.gz" SHA256SUMS | sha256sum -c -
tar -xzf "$pkg.tar.gz"
cd "$pkg"
./pianke -version
~~~

## 启动

记录和附件保存在主目录下的 Pianke 目录，和程序分开。首次使用请选择全新的空目录。如果该路径已经存放其他文件，请换个名字，并在后续命令中使用同一路径。

在解压后的目录执行下面两行。

~~~sh
mkdir -p -m 700 "$HOME/Pianke"
./pianke -data "$HOME/Pianke"
~~~


打开 [http://127.0.0.1:5231](http://127.0.0.1:5231)，创建自己的账号。密码至少 10 个字符，请妥善保存，片刻没有邮件找回功能。

写一条测试记录，发布后刷新。还能看到它，就可以开始了。

## 下次怎么打开？

在终端按 Ctrl+C 停止。下次进入 解压后的目录，再执行启动命令即可，无需重新安装。若突然出现创建账号页面，先检查是否用错数据目录。

本机模式只适合可信的个人电脑。不要把端口转发到公网。想在手机上访问，请看[服务器安装](../deploy/README.md)。

## 可选的在线底图

本机试用可跳过，足迹默认离线。用域名长期使用、想开启在线底图时，再看[地图配置与隐私](map-data.md)。

## 更新

先按 Ctrl+C 停止，[备份数据目录](data.md#备份整个实例)，再下载新版安装包解压到新目录，用同一数据目录启动。核对记录无误前保留旧程序；出问题就停服，用旧程序和升级前备份恢复。数据格式如有变化，[版本记录](../CHANGELOG.md)会写明。

## 登录电脑后自动启动

使用 systemd 的 Linux 桌面可在解压目录中先按 Ctrl+C 停止程序，再执行以下命令。升级时记得更新 ExecStart 路径。

~~~bash
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/pianke.service" <<UNIT
[Unit]
Description=Pianke
[Service]
ExecStart="$PWD/pianke" -data "%h/Pianke"
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now pianke
~~~

取消自启并停止服务用 `systemctl --user disable --now pianke`。

片刻把网页和服务打包成一个程序，数据单独放一个目录。想装到 NAS 或服务器，见 [Docker Compose 安装](docker.md)。

[常见问题与配置](faq.md) · [从源码构建](../CONTRIBUTING.md)
