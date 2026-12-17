# 在服务器上运行片刻

使用 Docker 的用户请先按[容器服务器指南](../docs/docker.md#从手机访问)初始化账号。本页其余步骤适用于二进制安装。

如果只在自己的电脑上写日记，照[本机安装指南](../docs/install.md)做就够了。想从手机访问同一份记录，可以在一台 Linux 服务器上部署片刻。

以下示例使用 systemd 和 Caddy。开始前准备好：一台 Linux x86_64 / ARM64 服务器、一个指向它的域名、80 与 443 端口可用。把示例中的 `journal.example.org` 换成你的域名。只让 Caddy 对外提供 HTTPS，片刻监听本机的 5231 端口，不要把 5231 直接暴露到公网。

**升级前**，若 TIANDITU_BROWSER_KEY 存放的是服务端密钥，请先移除或换成浏览器端密钥，再启动新版。该值会下发给已登录浏览器。

## 1. 准备程序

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

已有实例请直接看[更新和回退](README.md#更新和回退)。[常见问题与配置](../docs/faq.md)

## 2. 创建账号

以下命令只用于全新安装。若已有实例，请保留原来的服务名、配置和数据目录，直接看下方的更新说明。

~~~bash
set -euo pipefail
sudo useradd --system --user-group --home-dir /var/lib/pianke --no-create-home --shell /usr/sbin/nologin pianke
sudo install -d -m 0700 -o pianke -g pianke /var/lib/pianke
sudo install -d -m 0755 /opt/pianke-v1.0.0-rc.5
sudo install -m 0755 pianke /opt/pianke-v1.0.0-rc.5/pianke
sudo install -m 0644 backup.sh snapshot.py /opt/pianke-v1.0.0-rc.5/
sudo install -m 0644 pianke.service /etc/systemd/system/pianke.service
sudo -v
systemd-ask-password '片刻密码' | sudo -n -u pianke /opt/pianke-v1.0.0-rc.5/pianke -data /var/lib/pianke -init-owner owner
~~~

账号名是 `owner`，可在执行前改成喜欢的名字。请保存好密码，至少 10 个字符。服务器模式下网页只提供登录，不开放注册。

## 3. 绑定域名

用 `sudoedit /etc/pianke.conf` 创建配置文件，写入一行。域名末尾不要加斜线。

~~~text
PIANKE_ORIGIN=https://journal.example.org
~~~

启动服务，检查是否能读到版本信息。

~~~bash
sudo systemctl daemon-reload
sudo systemctl enable --now pianke
curl -fsS -H 'Host: journal.example.org' http://127.0.0.1:5231/healthz
~~~

将包内 Caddyfile.example 的站点配置加入 Caddyfile，替换域名，确认 DNS 和防火墙允许 80、443 端口。检查配置后重新加载。

~~~bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
~~~

在手机浏览器打开自己的 HTTPS 地址。登录后发一条测试记录，在电脑上打开同一个地址，确认两边都能看到。麦克风和定位需要浏览器授权。

地图默认离线。需要附近地点或在线底图时，再按[地图配置](../docs/map-data.md)填写 /etc/pianke-maps.conf，本机试用可跳过。

## 4. 定期备份

~~~bash
sudo install -d -m 0700 -o pianke -g pianke /var/backups/pianke
sudo -u pianke bash /opt/pianke-v1.0.0-rc.5/backup.sh /var/lib/pianke /var/backups/pianke
~~~

可以把第二行去掉 `sudo -u pianke` 后加入 pianke 用户的定时任务。备份是明文，请另存加密的异地副本。域名、服务配置和地图密钥单独保管。[验证一次恢复](../docs/data.md)

## 上线前检查

- 手机和电脑用同一 HTTPS 地址都能登录，测试记录两边可见。
- 5231 只在本机监听，公网只能访问 80 / 443。
- 已做一次备份，并按[验证恢复](../docs/data.md#验证恢复)恢复到新目录核对过。
- 密码已妥善保存；片刻没有邮件找回。

## 更新和回退

1. 先暂停写入，停止服务，制作并验证快照。保留当前程序、服务文件和配置。
2. 将新程序安装到独立版本目录。更新服务文件的程序路径，保持原数据目录和域名。执行 `sudo systemctl daemon-reload` 和 `sudo systemctl start pianke`。
3. 检查健康状态，重新打开页面，核对近期记录和附件。失败时先停服并保留更新后的数据。回退到原程序及配置，用升级前快照恢复到新目录，核对后再切换。升级后新增的记录不会自动合并。
