# 一条记录如何保存

浏览器加载 Go 程序内嵌的 React 页面，向同源 /api/ 发请求。单个进程管理一个人的数据，日常记录不需要外部数据库或地图密钥。

| 入口 | 职责 |
| --- | --- |
| web/src/main.tsx | 页面与导航，发布流程见 compose.tsx 和 preupload.ts |
| cmd/pianke/main.go | 解析启动参数、锁定数据目录、打开数据库、启动本机 HTTP 服务 |
| internal/httpapi | 检查请求来源和登录状态，处理 API、附件读取与地图查询 |
| internal/identity | 密码和账号认证相关逻辑 |
| internal/journal | 发布、归档、查询、媒体处理、导出及导入 |
| internal/database | SQLite 连接与结构升级，见 open.go、schema.sql、account.sql |

## 从选图到回看

1. 选图后即显示预览，后台预传。暂存照片没有日记条目，取消时尝试删除，超时或重启清理。
2. 点发布才提交正文、地点和附件顺序。只选地点、确认搜索结果或完成上传都不能创建记录。
3. 服务端校验请求，将记录和关联写入 SQLite。动态、日历、相册和足迹读取同一份记录，按记录时的时间信息回看。
4. 已发布内容保持原样。引用只保留一层。归档可恢复，删除无法在应用内撤销。

## 数据目录

- pianke.db 保存账号、记录、引用和附件索引。当前 PRAGMA user_version 为 3。entry 保存 UID、时间、时区或偏移、正文、状态与地点，media 关联所属记录。
- objects/ 保存附件。暂存区 .pending 不属于已发布内容。
- SQLite 在运行中可能有 WAL 等伴随文件。请用 [在线快照](data.md)，不要单独复制主库。恢复和 ZIP 导入都先写到新目录。

改动数据结构时同时检查已有实例升级、旧记录读取、导出再导入和快照恢复。开发入口与测试见 [AGENTS.md](../AGENTS.md) 和[贡献指南](../CONTRIBUTING.md)。
