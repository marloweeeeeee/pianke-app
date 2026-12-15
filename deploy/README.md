# 在服务器上运行片刻

如果只在自己的电脑上写日记，照[本机安装指南](../docs/install.md)做就够了。想从手机访问同一份记录，可以在一台 Linux 服务器上部署片刻。

以下示例使用 systemd 和 Caddy。准备一个指向服务器的域名，把示例中的 `journal.example.org` 换成你的域名。只让 Caddy 对外提供 HTTPS，片刻监听本机的 5231 端口。

## 1. 准备程序

本页对应 **v1.0.0-rc.2**。文档链接可在[线上手册](https://github.com/marloweeeeeee/pianke-app/tree/main/deploy)中打开。在 Linux 构建机上按[贡献指南](../CONTRIBUTING.md)打包。服务器上用 `uname -m` 查看架构，x86_64 选择 amd64，aarch64 选择 arm64。把对应压缩包传到服务器，与构建机的 SHA256SUMS 核对摘要，解压后进入包目录。

## 2. 创建账号

以下命令只用于全新安装。若已有实例，请保留原来的服务名、配置和数据目录，直接看下方的更新说明。

~~~bash
set -euo pipefail
sudo useradd --system --user-group --home-dir /var/lib/pianke --no-create-home --shell /usr/sbin/nologin pianke
sudo install -d -m 0700 -o pianke -g pianke /var/lib/pianke
sudo install -d -m 0755 /opt/pianke-v1.0.0-rc.2
sudo install -m 0755 pianke /opt/pianke-v1.0.0-rc.2/pianke
sudo install -m 0644 backup.sh snapshot.py /opt/pianke-v1.0.0-rc.2/
sudo install -m 0644 pianke.service /etc/systemd/system/pianke.service
sudo -v
systemd-ask-password '片刻密码' | sudo -n -u pianke /opt/pianke-v1.0.0-rc.2/pianke -data /var/lib/pianke -init-owner owner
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

地图默认可离线使用。需要附近地点或在线底图时，再看[地图配置](../docs/map-data.md)。

## 4. 定期备份

~~~bash
sudo install -d -m 0700 -o pianke -g pianke /var/backups/pianke
sudo -u pianke bash /opt/pianke-v1.0.0-rc.2/backup.sh /var/lib/pianke /var/backups/pianke
~~~

可以把第二行去掉 `sudo -u pianke` 后加入 pianke 用户的定时任务。备份是明文，请另存加密的异地副本。域名、服务配置和地图密钥单独保管。[验证一次恢复](../docs/data.md)

## 更新和回退

1. 先暂停写入，停止服务，制作并验证快照。保留当前程序、服务文件和配置。
2. 将新程序安装到独立版本目录。更新服务文件的程序路径，保持原数据目录和域名。执行 `sudo systemctl daemon-reload` 和 `sudo systemctl start pianke`。
3. 检查健康状态，重新打开页面，核对近期记录和附件。失败时先停服并保留更新后的数据。回退到原程序及配置，用升级前快照恢复到新目录，核对后再切换。升级后新增的记录不会自动合并。
