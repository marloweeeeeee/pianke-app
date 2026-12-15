# Pianke v1.0.0-rc.2 协作约定

先读 README、docs/philosophy.md、SECURITY.md。用一个场景描述改动、应保持的行为与失败路径。只用合成样本，不接触生产数据。保持单人私密、主动发布、原文不可改、无持久草稿。不得将用户内容发送给模型。

网页入口 web/src/main.tsx，发布 compose.tsx，预传 preupload.ts，音频 voice.tsx 和 clip.ts。HTTP 边界 internal/httpapi，身份 internal/identity，记录、导入导出 internal/journal，迁移 internal/database，快照 deploy/snapshot.py。

先补回归，运行 npm run check 和 git diff --check。新增文件同步 scripts/source-files.txt，新增依赖说明许可与替代方案。更新 README、CHANGELOG、版本说明及相关部署文档。交接列出实测、未测、数据兼容与回退。发布须经维护者审核。
