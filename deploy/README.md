# 片刻 v1.0.0-rc.2 · 私有 VPS 安装与验收

RC2 不变更数据库结构。部署前在独立目录验证快照能恢复，禁止用生产卷试验。升级后核对关于页的发布候选版标识、构建提交与包内 REVISION。回退至 v1.0.0-rc.1 前先停写并保护新增记录，保留原测试卷。

临时照片目录 objects/.pending 权限 0700，整卷备份请排除该目录。最多暂存 18 张及缩略图，预留磁盘空间，代理允许 64 MiB 请求体。回退前先停止写入并重启新版清理暂存。

更新后先确认旧页面无未发内容，再刷新所有标签页加载新版前端。用合成图片核对搜索地点和选点不发出 POST /api/entries，手动发布只发一次且包含地点。
仅供私人测试，先在开发机审核，通过后由部署者在独立测试域名操作。仅用可丢弃的测试账号和内容。提供在线及停服快照，未提供密码找回或正式数据兼容承诺。不要向公网开放后端端口。不要在 VPS 编译。

## 选包与复核

1. 在开发机核实包中 REVISION，审核该提交，复跑 npm run check。独立构建使用已安装锁定依赖的干净检出，在仓库外创建空目录，运行 bash deploy/package.sh "$out"。开发环境依赖见仓库首页。
2. VPS 上 uname -m 为 x86_64 选 amd64，为 aarch64 选 arm64。用 sha256sum 核对所选包与独立提供的摘要，再解包。核实 ./pianke -version 输出 v1.0.0-rc.2 和所审核的完整提交号。仅使用对应架构。无需 Node、Go 或外部数据库。
3. 预留独立域名、127.0.0.1:5231、系统用户 pianke、目录 /opt/pianke-v1.0.0-rc.2 与 /var/lib/pianke-trial。任一与已有服务冲突时先停止操作，另定名称与端口并同步修改服务和反代。建议至少有 512 MiB 可用内存及足够磁盘，未做小内存压力测试。建议仅通过 VPN 或 IP 白名单访问。

## 首次安装

以下示例用于采用 systemd 的 Linux，只有在目标路径、用户、单元均未使用时执行。进入已核验解压目录，用 Bash 操作。

~~~bash
set -euo pipefail
sudo useradd --system --user-group --home-dir /var/lib/pianke-trial --no-create-home --shell /usr/sbin/nologin pianke
sudo install -d -m 0755 /opt/pianke-v1.0.0-rc.2
sudo install -m 0755 pianke /opt/pianke-v1.0.0-rc.2/pianke
sudo install -d -m 0700 -o pianke -g pianke /var/lib/pianke-trial
sudo install -m 0644 pianke.service /etc/systemd/system/pianke-trial.service
sudo -v
systemd-ask-password '片刻测试账号的新密码' | sudo -n -u pianke /opt/pianke-v1.0.0-rc.2/pianke -data /var/lib/pianke-trial -init-owner tester
~~~

密码至少 10 字符，建议用密码管理器生成。不要把密码写进命令、日志或仓库。初始化不创建会话，已有账号不会被覆盖。初始化失败先核对数据目录和原因。不要清空目录后再试。

在 /etc/pianke-trial.conf 中写入一行 PIANKE_ORIGIN=https://journal.example.org，替换成实际 HTTPS 来源，不能包含末尾斜线、路径或默认端口。文件由 root 管理。服务通过本机反代接收原始 Host 和 Origin。使用 -origin 时拒绝空实例，网页初始化永久禁用。省略该参数仅适用于可信开发机，禁止转发。确认配置值非空并验证服务的启动参数。

~~~bash
sudo systemctl daemon-reload
sudo systemctl start pianke-trial
sudo systemctl status pianke-trial --no-pager
curl -fsS -H 'Host: journal.example.org' http://127.0.0.1:5231/healthz
~~~

上例 Host 同样要替换。参照 Caddyfile.example 添加独立站点，先保留原代理配置，按实际版本验证配置再平滑加载。确保使用有效证书、HTTP 跳转 HTTPS、请求体上限 64 MiB、禁共享缓存、禁请求正文和敏感头日志，关闭代理自动改写 Host。不要信任客户端提供的转发头。若用其他反代，保留浏览器 Origin、Cookie、Set-Cookie 和 Range。不要开启跨域访问。

## 上线前试验与撤回

- 从允许的设备访问 /healthz，版本与本机一致。无会话 GET /api/entries 和 /api/album 应返回 401，网页只有登录入口。用真实域名验证 Cookie 具备 Secure、HttpOnly、SameSite=Strict。登录失败限流按整个实例计数，5 次失败后等待一分钟。
- 测试中文、照片排序和轻点退出、相册、归档搜索、恢复与取消删除。用专门的合成记录做确认删除，核实原件及缩略图均不可访问。退出后重新核实匿名拒绝，重启服务确认持久性。核对内存、磁盘和反代缓存。通过后再决定是否启用开机启动。
- 任何身份异常、意外注册页、内容缺失或跨用户泄露均立刻撤回代理入口并停止服务。撤回时先恢复代理配置，sudo systemctl stop pianke-trial，确认退出，保留完整数据目录含 SQLite 伴随文件、原件与配置的加密副本。若启用过自启则禁用。不得用旧二进制直接读写未验证的新卷，不删除测试目录。
- 回报提交号、包摘要、架构、浏览器、验证范围、异常和回退结果，不贴密码、Cookie、真实域名或个人内容。

## v1.0.0-rc.2 停服快照、恢复和回滚

首次部署直接用 v1.0.0-rc.2。已有 v0.2 至 v0.4 测试卷时先停止服务并确认所有写入和清理任务退出。v0.2 不识别目录锁。切勿在共用卷、网络盘或不可信路径上操作。仅快照工具需要 Linux Python 3.11+、SQLite 3.38+。下例从已核验的包目录执行，私有父目录和两个目标目录均须尚未使用。先确保磁盘能容纳两份副本。

~~~bash
set -euo pipefail
sudo systemctl stop pianke-trial
sudo install -m 0644 snapshot.py /opt/pianke-v1.0.0-rc.2/snapshot.py
sudo install -d -m 0700 -o pianke -g pianke /var/lib/pianke-rehearsal
tool=/opt/pianke-v1.0.0-rc.2/snapshot.py
base=/var/lib/pianke-rehearsal
sudo -u pianke python3 "$tool" backup /var/lib/pianke-trial "$base/before"
sudo -u pianke python3 "$tool" restore "$base/before" "$base/restored"
~~~

快照含密码验证材料、正文和原件，未加密。仅在受保护的加密存储中操作，配置、程序与校验摘要另外保管。还原会清除会话，缩略图缺失时回退到原件。数据库摘要仅用于发现损坏。备份不可从不可信来源恢复。失败立即停止，保留原卷，换全新路径重试。

隔离演练可在开发机用独立端口和恢复目录启动匹配程序。确认出现登录页，核对原件、引用、归档及重启后读写。升级只在恢复副本上执行。首次用 v1.0.0-rc.2 打开会自动将 schema 1 或 2 升至 3。若在 VPS 使用副本，先将服务的 WorkingDirectory 和 -data 都指向副本，StateDirectory 改为对应受管目录或移除并用 ReadWritePaths 放行副本，核实用户权限、-origin 与二进制路径后再加载单元。

回滚先停服，封存升级后卷，恢复旧服务文件和升级前原卷。旧程序不能打开 schema 3。新增内容没有自动反向合并，存在需保留的新记录时保持停服，交由负责人决策。

## v1.0.0-rc.2 录音和位置试用

回退须使用升级前快照。首次部署只装 v1.0.0-rc.2。使用独立 HTTPS 域名，确保反代没有禁用本站 microphone、geolocation、AudioWorklet 和 Range。地图底图与城市表已内嵌，无须设置密钥。Leaflet 许可随包提供，地理数据来自公共领域 Natural Earth。

启用高德后，点地点并授权定位即经实例向高德查附近。若不希望发送位置，请停用高德服务配置。只用合成坐标做验收。

真机验收使用虚构地点、模拟坐标与测试音，避免采集私人谈话或真实位置。先拒绝权限并用城市搜索，再检查录音试听和进度拖动。核对切后台、切页面、退出时麦克风指示灯熄灭。检查足迹地图、数字和底部动态面板，验证匿名访问 /api/places 和 /api/audio/任意编号 返回 401。快照包含精确坐标和音频，恢复后复核地点、时长、播放和原件 SHA-256。每分钟 WAV 约 1.92 MB，按使用量预留存储。不得将试用卷或截图作为公开样本。

## v1.0.0-rc.2 账号与通行密钥

1. 测试前确定稳定的独立 HTTPS 域名。RP ID 取配置域名，Origin 同时校验协议和端口。不支持直接使用 IP 登记。本机 HTTP 模式只提供密码。反代不得缓存会话、挑战或个人设置，不记录凭据、Cookie 和响应正文。
2. 用专用测试账号登录，在右上角个人设置检查数据页底部的归档入口、深浅色切换与设备。用测试用通行密钥登记，重启后重新登录。另开独立浏览器会话，检查退出其他设备、旧密码失效与改密后全部退出。改密不会删除已登记密钥。移除服务端登记后可自行清理设备端对应的测试凭据。
3. 快照含密码验证材料、用户句柄、头像、通行密钥公钥及计数。恢复不复制登录会话。旧快照可能恢复旧密码或已撤销密钥。保持实例仅限隔离访问，核对恢复点与设备，重设有风险的密码并移除过期登记后再开放试用。更换域名后应使用密码登录并重新登记。原域名的登记仍保留，重新使用原域名前须复核。
4. 确保保管可用密码。没有邮件找回、管理员绕过入口或自动迁移设备私钥。不可用账号不得通过重新初始化覆盖。v1.0.0-rc.2 仅用于合成资料试用。

## 从 v0.5 至 v0.9.8 更新至 v1.0.0-rc.2

本次无数据库迁移，仍为 schema 3。已有试用实例无需重新初始化。核对测试目录、停服快照与程序版本后，保留旧程序和原服务配置，仅将程序路径切换到核验过的 v1.0.0-rc.2，保持 -data、-origin 和端口不变。重载单元并重启，核实 /healthz 和浏览器页脚均显示 v1.0.0-rc.2。确认编辑器没有未发内容后再刷新页面。反代请求体上限保持至少 64 MiB。若已写入 HEIC 或超过 2000 万像素的原件，旧版无法完整处理。保留当前卷并另做快照，在新目录恢复升级前快照并配套旧版验证，另行核对升级后新增内容，禁止覆盖当前卷。已发布的 JPG 副本不能还原成手机原图。

前端和服务端须一起更新，引用接口已更换旧摘要字段。请先处理未发布内容再刷新旧页面。检查升级前的多图、录音引用，无需重发或重新上传。使用可丢弃的合成记录测试归档和删除，切勿删除个人记录。回退至 v0.5.1 或更早的试用包后引用恢复摘要展示，关联不变。

## v1.0.0-rc.2 导出和离线回读

在个人设置 → 数据下载 ZIP。只用可信的个人导出，保留原 ZIP，不重新压缩。解压到私有目录，用桌面浏览器打开「打开片刻.html」。文件含账号名、精确坐标、原始照片及录音，未加密。不要用公共在线解压工具。反代应允许流式下载，不缓存正文，留足超时。不要覆盖首页 Referrer-Policy，否则浏览器可能拒绝同源下载表单。

导入只在 Linux 本机运行。下例先准备私有父目录，ZIP 已放入其中并仅允许 pianke 读取。把 tester 改为导出时的账号名。要求父目录所在文件系统支持原子禁止覆盖改名，空闲空间至少为展开大小再加 64 MiB。目标路径必须不存在。校验会在同一父目录临时重建，成功退出仍不会生成目标。正式导入另设新密码，重新登记通行密钥。

~~~sh
sudo install -d -m 0700 -o pianke -g pianke /var/lib/pianke-rehearsal
bin=/opt/pianke-v1.0.0-rc.2/pianke
base=/var/lib/pianke-rehearsal
sudo -u pianke "$bin" -import-zip "$base/export.zip" -init-owner tester -data "$base/new" -dry-run
# 仅在上一步成功、确认来源和目标后执行
systemd-ask-password '新实例密码' | sudo -n -u pianke "$bin" -import-zip "$base/export.zip" -init-owner tester -data "$base/new"
sudo -u pianke "$bin" -data "$base/new" -port 5232
~~~

通过受控回环访问核对登录、首尾记录、归档、原件数量、图片顺序、录音与引用。重新导出，核对 memos、attachments 各项摘要与清单计数。与旧实例分开运行，不把新目录指向旧服务。若中断或磁盘故障，检查是否已原子生成目标，不要强行重试覆盖。清理仅限已确认无进程使用的临时目录。恢复账号及密钥需用完整快照。

## 日常在线备份

在独立私有本地文件系统准备备份目录。需要 Linux、Python 3.11+、SQLite 3.38+、flock、GNU coreutils、支持硬链接和 renameat2 的文件系统。先用合成数据演练。

~~~sh
sudo install -m 0644 snapshot.py backup.sh /opt/pianke-v1.0.0-rc.2/
sudo install -d -m 0700 -o pianke -g pianke /var/backups/pianke-trial
sudo -u pianke bash /opt/pianke-v1.0.0-rc.2/backup.sh /var/lib/pianke-trial /var/backups/pianke-trial
~~~

建议以 pianke 用户运行定时任务。以下为用户 crontab 示例，按实际需求调整频率并监控退出码与最近成功时间。

~~~cron
15 3 * * * bash /opt/pianke-v1.0.0-rc.2/backup.sh /var/lib/pianke-trial /var/backups/pianke-trial
~~~

每次生成 UTC 时间目录，latest 指向最近一次成功的本地快照。内容仅为 pianke.db、objects/ 原件、DATABASE.sha256。每次重建独立数据库并清除会话。相邻快照用硬链接共享已验证原件，绝不链接运行卷。禁止编辑快照，损坏共享文件会影响多个日期。每轮仍需读取原件验证。并发删除导致缺件会中止，保留上次快照并需重跑。迁移或清理期间不要调度。升级前继续做停服快照。

脚本不自动删除备份，需根据容量和保留策略清理旧日期目录，不删 latest 指向的目录。此副本仍受本机故障及服务账号权限影响。请另做加密异地备份。若已安装并初始化 Restic，可由私有任务环境提供 RESTIC_REPOSITORY 和 RESTIC_PASSWORD_FILE 的绝对路径，脚本会追加 restic backup。不要把密钥放入备份目录或仓库。远端失败时脚本非零退出，latest 只证明本地成功。独立检查 restic snapshots、restic check 和异地恢复，不依赖文件名判断成功。

~~~sh
sudo -u pianke python3 /opt/pianke-v1.0.0-rc.2/snapshot.py restore /var/backups/pianke-trial/latest /var/lib/pianke-rehearsal/recovered
~~~

还原到不存在的目录后按上文隔离演练。所有快照均含身份验证材料，应加密保管。恢复服务还需另行保留部署版本、域名与外部配置。

## v1.0.0-rc.2 回看验收

用合成记录测试删除取消和确认、设置中取消退出、日期筛选及导出。权限、通行密钥验证、选文件和下载保留系统界面。

用合成录音测试试听、发布、引用、进度拖动和播放结束。检查深浅色及窄屏下的文字、照片与播放控件。

检查附近与搜索选点后显示城市名，确认未改写已有记录。使用 iPhone 分别在正常和减少动态效果下复核大图开合、切图及返回位置。

用手机核对日历顶部对齐、跨年选月和相册取消筛选。切换深浅色后分别打开照片，检查背景模糊、缩放和关闭后的滚动位置。

从 v0.6.0 更新时保持 schema 3、卷、端口和域名。升级前做停服快照，保留旧程序和服务配置。若已有定时任务，请核对脚本路径，勿重复配置。前后端同时更新，确认输入内容已处理后再刷新旧页面。没有新服务、端口或长连接要求。禁止缓存 /api/session，前台每个活跃页面约每分钟 12 次会话检查，反代限流请计入正常阅读请求。不要记录请求正文。

用两个浏览器的独立登录会话和合成记录。甲翻到第二页，乙发布、归档、恢复、删除，观察甲的原位置与输入。切后台再恢复，模拟离线后重新联网。以日历切月、相册打开原动态、地图取消和确认选点复核。检查退出后匿名访问以及旧页面撤销登录。回退时停服，换回 v0.6.0 服务配置及程序，原卷可继续使用，不要用较旧快照覆盖新增内容。

### v1.0.0-rc.2 照片复核

代理须允许同源静态分块和 blob Worker，保留应用返回的 CSP。用合成 HEIF 和下载图片混选发布，检查预览与 ZIP 内的拍摄信息。不要用个人照片。

HEIC 解码器编入程序，包中包含 h265-LICENSE.txt。无需安装系统编解码器。试用前用合成大图监测峰值内存和 CPU，尤其是 10 位 HEIC、连续多图、并发导出与大图查看。不要把开发机的速度和内存表现直接套用到 VPS。保留 /assets/probe.heic 的同源访问。ZIP 有兼容图，日常快照仅保存数据库与附件原件。

## v1.0.0-rc.2 从 V2.5.1 冻结副本导入

独立环境演练，不能对在线 V2 目录执行。使用同一时间点的完整 SQLite 备份与附件副本，数据库旁不得有 WAL、SHM、journal。停写后通过 SQLite 备份接口产生独立数据库，不能只复制运行中的主文件。源目录只读挂载，目标父目录私有可写并保证足够空间。Linux 运行者需能读取副本。若含旧录音、视频，迁移和 ZIP 回读机器须安装 ffprobe。预检会临时生成新库并逐个处理附件，正常退出时移除临时目录。

示例中的路径、用户名和原路径前缀均为合成环境占位。-v2-prefix 是旧库绝对路径中原数据根的前缀，-v2-root 是今天同一目录的离线副本。相对路径不需要前缀。不要将旧根设为整个文件系统。

~~~bash
set -euo pipefail
umask 077
args=(-import-v2 /srv/fixture/frozen.db -v2-root /srv/fixture/files -v2-prefix /old/data -init-owner alice -data /srv/trial/new)
./pianke "${args[@]}" -dry-run
~~~

检查退出码、Verified、Entries、Attachments、Unbound、OrderTies、Passkeys 与源清单。清点旧浏览器未发内容。预检不会验证密码。只有独立核对完成、明确批准后才向新目录实际导入。原密码至少 10 个字符、至多 72 字节。无需再次初始化新库。

~~~bash
systemd-ask-password 'V2 测试账号密码' | ./pianke "${args[@]}"
~~~

默认不导入通行密钥。只有沿用原 HTTPS 主机、确知原 RP 和来源可信，才在两次命令中明确加入 -v2-rp 原主机名，不带协议或端口。只处理完全匹配的 RP，核对 KeysImported。先测密码和退出重登，随后在原 RP 隔离演练。更换域名时不加该参数，重登后重新注册。不要把旧服务的签名密钥配给新实例。

Published 为真后，先用隔离端口打开新目录，核对归档、引用、顺序、地点、播放、账号和导出后再导入。若同步阶段报错，先检查 Published 和目录状态，不覆盖重试。旧 V2 和原试用卷均保留。切换域名、停写与正式上线均须另行授权。撤回时先冻结并另存新卷，核对切换后新增记录，再恢复旧服务。含旧格式的迁入卷禁止直接交给旧二进制。

## 可选地图密钥

仅在受控主机使用 V2 的纯 dotenv 配置副本。脚本只识别四个变量，忽略无关变量，不执行 shell 展开，不接受重复有效值。不要把真实配置放在仓库、普通 ZIP、命令参数或技术支持消息中。空值视为未设置。

~~~bash
sudo python3 maps.py /srv/fixture/v2.env --dry-run
sudo python3 maps.py /srv/fixture/v2.env --output /etc/pianke-maps.conf
~~~

输出权限 0600，必须为全新文件。单元已包含可选 EnvironmentFile，更新单元并在试用实例重启后生效。AMAP_WEB_SERVICE_KEY 启用高德文字、附近及逆地理查询，TIANDITU_BROWSER_KEY 启用天地图。AMAP_JS_API_KEY 和 AMAP_JS_SECURITY_CODE 仅单独保留，未启用高德 JS SDK。不要复用未获代理许可的密钥。若服务商要求更换类型、授权域名或出口 IP，先在控制台完成授权。撤回可移走单独配置并重启试用实例，基础功能不依赖地图。密钥文件需与实例快照分开加密保管。
