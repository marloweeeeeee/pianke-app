# 片刻 Pianke

[![Check](https://github.com/marloweeeeeee/pianke-app/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/marloweeeeeee/pianke-app/actions/workflows/check.yml)

**一本自己保管的私人日记。** 装在自己的电脑或服务器上，打开浏览器就能写。

A self-hosted journal for one. Write, record and revisit your days. Export an offline copy you can read in a browser.

[Docker 快速安装](docs/docker.md) · [Linux 二进制](docs/install.md) · [服务器部署](deploy/README.md) · [常见问题](docs/faq.md)

与 Memos 这类可多人使用、可公开分享的笔记不同，片刻只服务一个人：没有公开动态、关注和点赞，发布即定稿。

| 你想怎么用 | 从这里开始 |
| --- | --- |
| 先在自己电脑上试几分钟 | [Docker 快速安装](docs/docker.md#在自己的电脑上试用) |
| 装在家里的 NAS 上 | [装在 NAS 上](docs/docker.md#装在-nas-上) |
| 部署到服务器，手机随时记 | [Docker 手机访问](docs/docker.md#从手机访问) 或[服务器部署](deploy/README.md) |
| 不用 Docker，Linux 直接运行 | [Linux 二进制安装](docs/install.md) |

推荐使用 Docker Compose，支持 Linux x86_64 与 ARM64，无需编译，也无需单独装数据库。手机访问还需一个域名和 HTTPS。数据始终在你指定的目录里，可随时导出带走。

> 风停了。帆船还在慢慢往山那边走。

傍晚在湖边拍了张照片，想留下的也许就这么一句。打开片刻，选张照片，写下来，点「发布」。不用起标题、选分类，也不用考虑谁会看见。这里的「发布」，只是把它记进自己的日记。

<p align="center">
  <img src="docs/images/journal.jpg" width="32%" alt="动态，五月二十三日傍晚的西湖和帆船" />
  <img src="docs/images/calendar.jpg" width="32%" alt="日历，选中五月二十三日，回看当天的两条记录" />
  <img src="docs/images/album.jpg" width="32%" alt="相册，按日期翻看湖边的日落和松林" />
</p>

*Journal · Calendar · Album*

| 想做的事 | 片刻的选择 |
| --- | --- |
| 随手记 | 文字、照片、录音和地点自由组合，不要求标题或分类 |
| 安静地写 | 单人使用，没有公开动态、关注和点赞，也没有内置 AI 分析 |
| 随时翻阅 | 浅色与深色、日历、相册、足迹和关键词搜索 |
| 自己保管 | 密码与通行密钥登录，支持导出、导入和备份 |

<details>
<summary>看看足迹、深色模式和电脑上的片刻 · Map, dark mode & desktop</summary>

<p align="center">
  <img src="docs/images/map.jpg" width="36%" alt="足迹地图 · Map" />
  <img src="docs/images/dark.jpg" width="36%" alt="夜间记录 · Dark mode" />
</p>

![电脑上的动态 · Desktop journal](docs/images/desktop.jpg)

</details>

## 忘了是哪一天，也能找回来

记得是五月的某个周六，就翻翻**日历**。只记得那片橘色的天，就去**相册**。想看看自己去过几次西湖，在**足迹**里点一下地图上的数字。要是脑海里只剩下「帆船」两个字，搜一下也行。

第一次打开片刻，从「动态」里的「记录此刻…」开始。只写一句话、只发一张照片，或录下几秒钟的风声，都可以。地点由你选择。

片刻不留待写的草稿。发布后，原文和时间就定下来了。隔了一年再看到这条记录，有了新的感受，点「⋮ → 引用」，把今天的话写在今天。

## 记录可以跟你走

一个实例，一个人的账号。文字、照片和录音保存在你指定的目录里。日常记录无需配置地图服务，也不需要 AI 密钥。

如果有一天不想再运行片刻，去「个人设置 → 数据 → 导出片刻」。解压后打开 **打开片刻.html**，就能在浏览器里读日记、看照片、听录音。

选图后，照片会提前传到你的实例，让你打字时就能完成一部分上传。照片可能缩小，也可能保留时间和位置。需要原图请另外保存。[了解数据与备份](docs/data.md) · [地点与隐私](docs/map-data.md)

## 开始使用

已安装 Docker 和 Compose 的用户，在一个新建的空目录下载 [compose.yaml](https://github.com/marloweeeeeee/pianke-app/releases/download/v1.0.0-rc.5/compose.yaml)，执行以下命令。

~~~bash
docker compose up -d
~~~

在这台电脑打开 http://127.0.0.1:5231 创建账号。日记保存在当前目录的 **data** 文件夹。请保留它，并定期备份。

[Docker 安装与升级](docs/docker.md) · [在 Linux 电脑上安装](docs/install.md) · [部署到服务器，用手机记录](deploy/README.md)

如果你有能操作电脑的 AI 编程助手，也可以把下面这段话发给它。

> 请帮我安装片刻 https://github.com/marloweeeeeee/pianke-app 。先读安装指南，检查这台电脑的环境，下载对应的官方候选包并核对 SHA256，在新目录安装，只允许本机访问。启动后告诉我打开地址、数据存在哪里、下次怎么启动。账号和密码由我自己填写。

想让正文大一点，或给自己做一个特别的版本？[这里有四个可以直接复制的例子](docs/ai.md)，从安装、测试到调整界面和二次开发。

---

当前为 **v1.0.0-rc.5 发布候选版**。适合只给自己写日记的人；需要多人协作、公开分享或邮件找回密码，请选其他工具。长期使用前，建议用几条测试记录试一次[备份和恢复](docs/data.md#验证恢复)。上图为实际界面，使用虚构日记与示例插画。

[为什么做片刻](docs/philosophy.md) · [架构](docs/architecture.md) · [参与开发](CONTRIBUTING.md) · [安全](SECURITY.md) · [AGPL-3.0](LICENSE) · [第三方许可](THIRD_PARTY.md)
