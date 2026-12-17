# 在 Linux 电脑上安装二进制包

已有 Docker？推荐[使用 Compose 安装](docker.md)。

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

天地图可能拦截部分海外服务器的出口 IP。片刻默认使用离线轮廓，点「使用天地图」后才由浏览器直接取图，能否加载取决于设备网络。需要在线底图时，在天地图控制台创建「浏览器端」应用，域名白名单只填实际站点域名（如 journal.example.org，不含协议、路径和端口），将密钥填入 TIANDITU_BROWSER_KEY。未配置时不显示按钮。 本机试用可跳过。使用域名时请看[地图配置与隐私](map-data.md)。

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

片刻把网页和服务打包成一个程序，数据单独放一个目录。也可使用 [Docker Compose 安装](docker.md)。macOS 和 Windows 用户可以在 Linux 虚拟机中运行，或用浏览器访问已部署的 HTTPS 站点。

[常见问题与配置](faq.md) · [从源码构建](../CONTRIBUTING.md)
