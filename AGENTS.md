# 给编程助手的指南

先读 [README](README.md) 和[产品理念](docs/philosophy.md)。从用户的具体操作开始，检查现有行为，优先用小改动解决问题。不要读取个人日记、导出文件或真实配置。只用临时目录和合成样本。

先看[架构](docs/architecture.md)。增删或重命名文件时同步审查 scripts/source-files.txt。发布包按已提交的清单收录源码，漏列可能导致打包失败或文档缺失。不要加入个人配置、数据或构建产物。

|要改什么|从哪里开始|
|---|---|
|页面与导航|web/src/main.tsx、web/src/style.css|
|发布与照片预传|web/src/compose.tsx、web/src/preupload.ts、tests/confirmation.mjs|
|录音与播放|web/src/voice.tsx、web/src/clip.ts、tests/playback.mjs|
|登录与权限|internal/httpapi、internal/identity|
|记录和数据结构|internal/journal、internal/database|
|备份与恢复|deploy/snapshot.py、tests/portable.mjs|

保持单人私密。只有明确发布才能创建记录。搜索地点、预传照片都不能发布。不要持久保存草稿，保留原文、时间和附件顺序。

按[贡献指南](CONTRIBUTING.md)补测试并检查改动。界面截图用合成数据。同步更新用户实际会读到的说明，列出未验证的情况和撤回方法。未经请求不要部署。
