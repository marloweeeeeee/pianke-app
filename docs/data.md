# 数据与备份

想离开片刻也能阅读，选 **导出 ZIP**。想在硬盘损坏后连同账号一起恢复，选 **整库快照**。两种文件都包含私人内容，请加密保管。

## 平时的数据在哪里？

启动时 `-data` 指定的目录里，`pianke.db` 保存文字和记录之间的关系，`objects/` 保存照片、录音等附件。请保留整个目录，不要在运行中只复制数据库文件。

选图后，照片会先传到自己的服务器，点发布才生成记录。移除或离开时会尝试清理，预传成功 30 分钟后过期，服务重启也会清理暂存。整库快照和 ZIP 均不收录未发布的照片。

「归档」把记录从动态中收起。可以在「个人设置 → 数据 → 归档」恢复。删除无法在应用内撤销，已有备份中仍可能保留副本。

## 导出来读

在「个人设置 → 数据」点「导出片刻」，确认下载。完整解压后，打开「打开片刻.html」。移动时保留整个文件夹，照片和录音依赖其中的相对路径。

<details>
<summary>将片刻 ZIP 导入一个新实例</summary>

以下命令在 Linux 项目目录执行。把 owner 换成导出时的账号名。预先把 ZIP 放在自己有权读取的路径。目标目录必须不存在，父目录需有足够的解压空间。

~~~bash
./bin/pianke -import-zip "$HOME/export.zip" -init-owner owner -data "$HOME/Pianke-import" -dry-run
~~~

校验成功后，执行下面的命令并输入新密码。ZIP 不包含原账号的完整登录凭据，需要重新登记通行密钥。

~~~bash
set -o pipefail
systemd-ask-password '新密码' | ./bin/pianke -import-zip "$HOME/export.zip" -init-owner owner -data "$HOME/Pianke-import"
./bin/pianke -data "$HOME/Pianke-import" -port 5232
~~~

打开 http://127.0.0.1:5232 检查记录和附件。确认无误前保留原数据。

</details>

## 备份整个实例

适用于 Linux、Python 3.11+、SQLite 3.38+，需要支持硬链接和原子改名的本地文件系统。下例在项目根目录执行，假定按[本机安装指南](install.md)启动。服务器用户应改用服务账号和实际数据目录。

~~~bash
mkdir -p -m 700 "$HOME/Pianke-backups"
bash deploy/backup.sh "$HOME/Pianke" "$HOME/Pianke-backups"
~~~

程序运行时也能执行。把第二行加入定时任务即可定期备份。每次生成独立数据库，未变化的附件通过硬链接节省空间。不要编辑快照文件。脚本不会自动删除旧快照，需定期检查空间、退出码和 latest 指向的时间。

备份目录要放在数据目录外。同一块硬盘上的备份无法应对硬盘损坏，请另存加密的异地副本。快照包含密码验证材料，不含现有登录会话。域名、服务配置和地图密钥需另行保管。

## 验证恢复

先恢复到一个不存在的新目录，不要覆盖原数据。

~~~bash
python3 deploy/snapshot.py restore "$HOME/Pianke-backups/latest" "$HOME/Pianke-restored"
./bin/pianke -data "$HOME/Pianke-restored" -port 5232
~~~

用原账号登录 http://127.0.0.1:5232，检查最早和最新的记录，点开照片、播放录音。恢复失败时先保留原目录，检查空间和快照完整性。若用的是服务器，请在受保护的环境中验证，勿将本机模式直接暴露到公网。
