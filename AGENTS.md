# 页面呼吸灯（dsh-attention-light）

## 工作范围

本目录是独立的 DeepSeek Harness 客户端插件，提供页面上的呼吸灯/通知胶囊/待办列表。入口 `index.js` 为空 Host（只负责挂载），主要逻辑在 `client.js`，配套 `package.json`、`cordis.patch.yml`、`locale/`、`test/`、`docs/`。

DSH 中显示标题为“页面呼吸灯”，磁盘目录名 `dsh-attention-light` 保持不变。

## 依赖与边界

- 运行时只依赖 DSH 提供的客户端服务（`package.json` 的 `dsh.client.inject`），不调用任何通知插件，不发送通知，不联网，不需要 API Key，不写自动化状态。
- 本目录是独立插件，不依赖其他项目；不要引入其他私有插件的依赖，也不要把功能并入其他项目。
- 本地开发时可通过 `dsh plugin --profile <name> add <本目录路径>` 或 profile 的 `link:` 依赖安装本目录。移动/改名目录后需同步更新 profile 安装路径。

## 修改与验证

- 只改本目录；不要在本目录创建自动化脚本、凭据或业务数据。
- 测试命令（在本目录执行）：`npm test`；语法检查：`npm run check`。
- 详细功能、安装与隐私说明见本目录 `README.md`。
