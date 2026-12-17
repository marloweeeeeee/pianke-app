# 用 Docker 安装片刻

准备 Docker Engine 28 以上和 Compose v2.24 以上，或近期版本的 Docker Desktop。支持 Linux 容器，架构为 amd64 或 arm64。无需单独安装数据库、Go 或 Node.js。

三条路选一条：[电脑试用](#在自己的电脑上试用) · [装在 NAS 上](#装在-nas-上) · [手机访问](#从手机访问)。三者用同一份 compose.yaml 和同一个 data 目录，之后可迁移，不必重建账号。

## 在自己的电脑上试用

新建一个空文件夹，把[发布页](https://github.com/marloweeeeeee/pianke-app/releases/tag/v1.0.0-rc.5)的 compose.yaml 放进去。在这个文件夹里打开终端，运行以下命令。

~~~bash
docker compose up -d
~~~

首次启动会下载镜像。打开 [http://127.0.0.1:5231](http://127.0.0.1:5231)，创建账号，写一条记录，刷新确认它还在。请保存好密码。这个地址只供本机使用。

<details>
<summary>在 Linux 上用命令下载和校验</summary>

~~~bash
set -euo pipefail
base=https://github.com/marloweeeeeee/pianke-app/releases/download/v1.0.0-rc.5
curl -fLO "$base/compose.yaml"
curl -fLO "$base/SHA256SUMS"
grep -F '  compose.yaml' SHA256SUMS | sha256sum -c -
docker compose up -d
~~~

</details>

**日记在 ./data 里。** 它映射到容器的 /data，里面有数据库和附件。首次启动时 init 容器临时以 root 身份准备空目录，完成后退出，不联网。日记服务以 10001:10001 运行。停止用 `docker compose down`，再次启动仍在原目录执行 `docker compose up -d`。

## 装在 NAS 上

群晖、飞牛等支持 Docker Compose 的 NAS 可以直接用同一份 compose.yaml，无需改镜像。先确认 NAS 是 x86_64 或 arm64，并已安装 Container Manager（群晖）或 Docker 应用（飞牛）。

1. 在共享文件夹里新建一个只放片刻的目录，如 `docker/pianke`，把发布页的 compose.yaml 放进去。日记就在同目录的 `data` 文件夹里，备份时备份整个目录，不要只备份 compose.yaml。
2. 群晖在 Container Manager「项目」里新建项目，路径选这个目录，来源选现有的 compose.yaml；飞牛在 Docker 的 Compose 里导入同一文件。启动后 init 容器显示已退出属于正常现象。
3. 默认只监听 NAS 本机的 127.0.0.1:5231，局域网里的手机、电脑不能直接用 NAS 的 IP 打开。先在 NAS 本机或经 SSH 按上文创建账号，再用 NAS 自带的反向代理（或自己的 HTTPS 代理）把一个域名转发到 127.0.0.1:5231，保留原 Host，并在同目录 .env 里设置 `PIANKE_ORIGIN=https://你的域名` 后重新启动。只改端口映射、或把 5231 转发到公网，都不要做。
4. 升级前先停项目，备份整个目录，再换新版 compose.yaml 启动。数据目录已有内容时不要改属主或放开权限。

没有域名时，先只在 NAS 本机试用；要长期用手机记录，再按[从手机访问](#从手机访问)配置 HTTPS。

## 从手机访问

新服务器请先创建账号，再开启 HTTPS 代理。先下载同一份 compose.yaml，在旁边新建权限为 600 的 .env 文件。把示例域名改成你的地址，不带末尾斜线。

~~~text
PIANKE_ORIGIN=https://journal.example.org
~~~

在 Bash 中运行以下命令。已有账号请跳过初始化。密码至少 10 个字符。

~~~bash
set -eo pipefail
docker compose run --rm init
read -rs -p '片刻密码 ' password
printf '\n'
printf '%s\n' "$password" | docker compose run --rm -T --no-deps --entrypoint pianke pianke -data /data -init-owner owner
unset password
docker compose up -d
~~~

账号名为 owner。配置宿主机上的 HTTPS 代理，将整个站点转发到 127.0.0.1:5231，保留原 Host。示例见 [Caddy 配置](../deploy/Caddyfile.example)。只通过域名登录。保留默认端口映射，勿公开 5231，也不要把不受信任的容器接入此网络。

地图默认离线。需要时将 AMAP_WEB_SERVICE_KEY 和 TIANDITU_BROWSER_KEY 写进 .env，重新执行 `docker compose up -d`。天地图仅填浏览器端密钥。[地图与隐私](map-data.md)

## 备份、升级与回退

- 平时可以在「个人设置 → 数据」导出 ZIP，离线打开日记。ZIP 不含完整登录凭据。
- 升级前先停止写入，执行 `docker compose down`。在容器停止期间备份整个 data 目录，保留属主、权限、旧 compose.yaml 和 .env。备份包含隐私数据，请加密保管。需要在线快照可使用同版本 Linux 安装包里的[备份工具](data.md)。
- 先在新目录恢复一份副本，用原版配置启动验证。确保原实例已停止，核对早期和近期记录、照片和录音。检查完停止副本，再回原目录操作。
- 下载并核对新版 compose.yaml，保留原数据挂载和域名设置，执行 `docker compose pull` 和 `docker compose up -d`。镜像按版本固定。
- 回退时先停服，保留更新后数据。在新目录恢复升级前的备份和旧配置。升级后新增内容不会自动合并。

从二进制版切换时，同样先停服，复制完整数据到新目录的 data。普通 Linux Docker 可对**副本**执行 `sudo chown -R 10001:10001 ./data`，原件留作回退。使用 rootless 或用户命名空间时按实际 UID 映射授权。不要让两个实例同时写同一目录。

## 排错

- 页面打不开时用 `docker compose ps -a` 和 `docker compose logs --tail 30` 查看状态。init 显示 Exited (0) 属于正常现象。
- 遇到权限错误先确认挂载路径、UID 映射和本地磁盘写入权限，已有内容的目录不会被自动改属主。不要将权限放开给所有人。
- 端口被占时先停止占用 5231 的程序。只改宿主机端口会造成 Host 校验失败。
- 配置域名后本机 HTTP 地址被拒绝属正常现象。请检查 HTTPS 地址与 PIANKE_ORIGIN 是否一致。
- NAS 上用局域网 IP 打不开，多半是还没配反向代理：默认只监听 127.0.0.1:5231，见[装在 NAS 上](#装在-nas-上)。不要靠改端口映射绕过。
- 升级后打不开，先看日志和 data 目录是否还在原处，不要新建空目录重装；回退步骤见[备份、升级与回退](#备份升级与回退)。
