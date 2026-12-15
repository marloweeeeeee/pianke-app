# 参与片刻开发

先读[产品哲学](docs/philosophy.md)和[协作约定](AGENTS.md)。提交前确认有权按 [AGPL-3.0-only](LICENSE) 授权原创改动，并保留第三方署名。

1. 用一个日常场景说明改动和不应改变的行为。说明影响的数据与兼容范围。从当前开发分支创建工作分支。
2. 按 [README](README.md) 安装锁定依赖。前端入口在 web/src/main.tsx，HTTP 边界在 internal/httpapi，记录规则在 internal/journal，数据升级在 internal/database。
3. 只用生成的样本。修复问题先写能复现的测试。Go 使用 gofmt，前端使用仓库内 Prettier，提交前执行 npm run check 和 git diff --check。
4. 提交说明包含范围、验证结果、兼容性、撤回方式。界面变化附合成样本的手机截图。按协作约定同步文档，等待独立审核。

请阅读[安全报告指南](SECURITY.md)。不要在公开讨论、截图、日志或模型输入中放入账号、Cookie、原始记录、数据库、私有地址或生产配置。
