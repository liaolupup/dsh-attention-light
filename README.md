# 页面呼吸灯 · dsh-attention-light

DeepSeek Harness（DSH）插件：在会话页常驻一枚 18px 的 **Attention Light**，把需要你处理的**审批、提问、计划审阅**，以及**正在执行**和**已完成未读**的主 Agent 会话，收进一个呼吸灯、通知胶囊和毛玻璃任务列表里。

![展开后的任务列表（示例数据）](docs/screenshots/01-tasks-dark.png)

> 截图使用示例数据，展示深色/浅色主题下的界面效果。

## 功能

- **通知胶囊 → 任务列表**：有新的人工待办时，呼吸灯展开为通知胶囊；点击后打开任务列表，点击条目跳转到对应会话。子 Agent 不进入提醒。
- **会话页专属**：只在对话页面（Conversation）显示；切换到插件、自动化等页面自动隐藏，返回后恢复，不会改动设置。
- **位置模式**：默认固定到对话窗口右上角；也可以在插件页的设置中改为自由拖动（双击复位）。
- **设置**：显示开关、位置模式、排除工作区（支持工作区树的父子联动），位于 **插件 → 页面呼吸灯 → 设置**。
- **外观与无障碍**：自动跟随 DSH 深/浅色主题；支持键盘操作、`aria-live` 与 `prefers-reduced-motion`。

完整行为与边界见 [详细说明](docs/DETAIL.zh.md) · [English](docs/DETAIL.md)。

## 截图

| 通知胶囊 | 设置（插件页） |
|---|---|
| ![通知胶囊](docs/screenshots/02-notice-dark.png) | ![插件页设置](docs/screenshots/04-settings-dark.png) |

![浅色主题下的任务列表](docs/screenshots/03-tasks-light.png)

## 安装

要求 DSH `^0.4.0-rc.1`。

```sh
# 从 npm 安装到 profile（示例 profile 为 desktop）
dsh plugin --profile desktop add dsh-attention-light

# 或安装本地源码目录
dsh plugin --profile desktop add /path/to/dsh-attention-light
```

也可以在 **Plugins → 实验性插件** 启用 **Custom plugin indexes**，再到 **Plugins → Discover → Add index source** 添加：

- 社区市场索引：`https://dshopen.org/index.json`
- 本仓库索引：`https://github.com/liaolupup/dsh-attention-light`

## 数据与隐私

- 只读取 DSH 客户端内置会话状态、会话与工作区信息；不新增 Host 路由，不联网，不读凭据，不写文件或通知历史。
- 设置保存在当前浏览器 `localStorage`（位置、位置模式、显示开关、排除工作区）。
- 固定位置模式仅在对话页且浮层可见时读取主对话内容区几何（每 400ms 一次）用于定位，不修改 DSH 页面。

## 开发

```sh
npm test        # node:test：状态机、几何、设置与打包校验
npm run check   # 语法检查
npm pack --dry-run
```

发布到 npm、更新插件索引与社区市场收录流程见 [docs/RELEASING.md](docs/RELEASING.md)。

## 许可证

[MIT](LICENSE)
