# dsh-attention-light · 页面呼吸灯

一个独立的 DeepSeek Harness（DSH）客户端插件：页面上常驻一枚可自由拖动或固定在对话窗口右上角的 18px 圆形呼吸灯，合并展示**需要你处理的审批 / 提问 / 计划审阅**、**正在执行的会话**以及**已完成但尚未读的会话**，只提醒主 Agent，不把子 Agent 纳入提醒。有新的人工待办时在呼吸灯中心展开为通知胶囊，点击后才会展开毛玻璃任务列表；点击条目可跳转到对应会话。

> 本插件完全独立：**不依赖任何通知插件、不发送通知、不调用任何网络接口、不写通知历史、不需要 API Key**。

## 功能

- **常驻呼吸灯**：18px 磨砂圆点主体，无外圈；默认“不固定位置”，可拖到任意位置（位置存当前浏览器 `localStorage`，双击复位）。
- **显示开关**：在 **设置 → 页面呼吸灯** 提供“显示呼吸灯”开关（默认开启），状态保存在当前浏览器 `localStorage`（`dsh-attention-light.visible.v1`）。关闭后立即隐藏整个浮层——呼吸圆、通知胶囊、任务列表和播报区域——但保留位置、位置模式与排除工作区设置；隐藏时会自动收起已展开的列表，重新开启后按当前会话状态恢复显示。
- **通知形态**：当有会话需要人处理（审批 / 提问 / 计划审阅）且列表未展开时，呼吸灯在自身中心周围散开成一颗矮胶囊（高 36px，宽度随文字自适应，主要为横向展开），显示“有 N 个会话需要你处理”（英文按单复数显示）。它和呼吸灯是同一个按钮：点击打开任务列表，展开后点击/收起会回到通知形态；当没有任何需要处理的会话时，胶囊收回呼吸圆（仅正在执行不会触发通知形态）。固定位置时通知胶囊以对话窗口右上角为边界**向左/向下拓宽**，留在窗口内；自由拖动模式时仍以当前呼吸灯位置为中心。形变沿用列表的 340ms 回弹缓动，颜色圆面与文字立即交叉淡变。
- **位置模式设置**：在 **DSH 设置 → 页面呼吸灯**（英文界面为 Attention Light）中切换：
  - **不固定位置（可随意拖动）**：保持原有的自由拖放行为；
  - **固定位置（对话窗口右上角）**：呼吸灯停在主对话窗口内容区的右上角（距上、右各 10px），不随左侧栏开合而移动；当对话窗口自身右缘/上缘变化（如右侧栏开合）时，等待 20ms 后以 340ms Q 弹回弹贴到新的右上角。通知胶囊和展开列表都以这个右上角为边界，向左/向下展开并始终留在对话窗口内。真正的位移会延迟 20ms 后以 340ms Q 弹回弹更新；打开/收起列表只改变宽高和圆角，不改变 right/top、不走延迟也不触发位移，因此不会带着呼吸灯滑动。固定模式下不能拖动/双击复位，切回自由模式会恢复之前拖放的位置。
- **排除工作区**：设置页提供可多选的工作区下拉框，选项来自 DSH 当前工作区（显示标题与路径），并按与左侧工作区树相同的规则（路径最近的已注册祖先）缩进展示层级。勾选父工作区会连带排除其整个子树（包括之后新注册的子工作区），子项显示为已勾选且不可单独取消；取消父工作区会恢复该子树，已单独勾选的子项在选择父级时并入父级选择，无关选择保持不变。选中状态即时生效并写入当前浏览器 `localStorage`（`dsh-attention-light.excluded-workspaces.v1`）：被排除工作区中的会话**整体不进入提醒列表、不触发通知胶囊、不计入数字角标与播报数量**；会话优先按工作区成员关系匹配，缺失时按规范化 `cwd` 与工作区路径匹配。全部会话被排除后回到空闲态；可逐项取消或点“清除”恢复全部。
- **已完成未读**：已完成但尚未读（DSH `completionUnread`）的主 Agent 会话会让呼吸灯进入独立的**冰蓝“已完成”活动态**，并在**右上角直接显示冰蓝数字**（无底框/无边框，带文字阴影，随呼吸灯同节奏呼吸），数字为已完成未读数量（超过 99 显示 `99+`），列表里增加“已完成”条目；不触发通知胶囊、不向屏幕阅读器播报，也不自动展开列表。**空闲态不会有角标**；打开对应会话后由 DSH 自动标为已读，数字角标消失；列表展开时角标隐藏。
- **状态颜色与呼吸**：所有状态使用同一套极简磨砂点样式——半透明磨砂圆底（`backdrop-filter`）、细边缘光、低饱和柔和状态渐变与轻微内高光，无镜面光球、无暗部球体、无彩色外发光：
  - 无任务（空闲）：中性磨砂灰，冻结在呼吸周期的最小帧（`scale(0.85)`），静止不呼吸且不显示任何角标；有活动时从最小帧向上呼吸到原尺寸；
  - 已完成未读：冰蓝渐变，属于活动态，正常呼吸并显示数字角标；
  - 仅正在执行：青绿色渐变（绿色色系），不自动展开、不播报；
  - 待审批：暖琥珀渐变；待回答：雾蓝渐变；计划待审阅：灰紫渐变；多种待办：柔和分段渐变。
  - **深色 / 浅色主题**：自动跟随 DSH。深色为深色磨砂底、浅色文字和柔和状态色；浅色自动切换为浅色磨砂底、深色文字、加深后的状态色与更轻的阴影边框，面板/通知胶囊/列表同步适配。
- **展开 / 通知态流光**：展开面板和通知胶囊带一条 1px 的低对比流光描边，沿边缓慢扫过（4s 周期）；深色使用冷白微光、浅色使用蓝灰微光，普通呼吸态不显示边框流光；`prefers-reduced-motion` 下停用动画。
- **同一元素变形**：点击圆形后，同一个 DOM 元素在约 **340ms** 内以轻微回弹（spring 缓动，目标尺寸约 5% 的小幅超调后回落）平滑变宽变高为毛玻璃列表面板（`backdrop-filter`）；放大与收起时圆面/内容都在 180–220ms 内**立即开始**交叉淡变（不再设置 20/60/70ms 的内容延迟），与尺寸的 340ms 回弹重叠；展开/收起不会因内容等待延迟而显得慢一拍。
- **列表规则**：只包含主 Agent（子 Agent 的审批、提问、完成都不进入提醒列表，也不计入角标/通知数量）；待办在前、已完成未读其次、正在执行的会话最后；同一会话只占一项；最多显示 3 条（每条 60px，上下内边距 8px），超过 3 条在灯内滚动且滚动条隐藏；无任务时显示“暂无正在执行的任务”。
- **条目排布**：每行顶部优先展示显眼的**工作区标签**（带小图标；缺失显示“未知工作区”），右侧是着色类型标签（需要授权/需要回答/计划待审阅/已完成/正在执行），并整行垂直居中；下方只保留会话标题（与工作区同名时不重复），不再显示第三行动作详情（工具名/提问标题仅留在悬停提示中）；最右为进入会话的箭头。自由模式下面板按空间自动向右下（默认）或左上生长，整体限制在视口内；固定模式以对话窗口右上角为边界向左/向下生长。
- **通知与展开规则**：出现**新的需要人处理的请求**时只显示通知胶囊并播报，**不会自动展开列表**；列表仅在点击/键盘激活呼吸灯或通知胶囊后打开，并保持到用户关闭（无自动收起计时器）。窗口失焦、点击外部（含 DSH 标题/头部拖动区）、Esc 或跳转条目时收起。点击列表条目会**先收起面板再跳转**，并短暂抑制播报，避免跳转瞬间状态刷新让通知闪烁。仅正在执行或已完成未读的会话不触发通知胶囊、不播报；子 Agent 完全不进入提醒。
- **无障碍**：可键盘 Enter/Space 展开；展开后 Tab 进入条目；`aria-expanded`、`aria-controls`、`aria-live` 与 `prefers-reduced-motion` 支持。

## 环境与安装

- DSH：`>=0.3.0-rc.4 <0.4.0-0`（当前使用环境为 desktop 0.3.0-rc.5；需要 `useSessionStatus`、`useSessions`、`useWorkspaces` 与 `uiWorkspace.openSession`）
- 客户端模块依赖：`@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-client-ui-session-status`、`@deepseek-ai/dsh-client-ui-workspace`、`@deepseek-ai/dsh-client-ui-settings`、`@deepseek-ai/dsh-client-ui-settings-general`（`package.json` 的 `dsh.client.inject` 已声明）
- Node.js `>=22`（仅开发/测试需要）

安装方式：

- 从本地源码目录安装到 profile（示例 profile 为 `desktop`，在插件目录的上一级执行）：`dsh plugin --profile desktop add ./dsh-attention-light`
- 发布到 npm 后：`dsh plugin --profile desktop add dsh-attention-light`
- 在 **Plugins → 实验性插件** 启用 **Custom plugin indexes** 后，于 **Plugins → Discover** 添加索引源并安装。DSH 官方 Discover 不内置任何索引源；社区市场 dshopen.org 收录后，可添加 `https://dshopen.org/index.json`。

## 数据与隐私

- 只读取 DSH 客户端内置的 `useSessionStatus`（`pendingInteraction` / `running`）、`useSessions`（标题/工作空间）与 `useWorkspaces`（可选排除的工作区）。
- 不新增 Host 路由、不发网络请求、不读凭据、不写文件或历史。固定位置模式只在本页内测量主对话内容区的位置（启用时一次，之后每 400ms，并监听窗口尺寸变化与 ResizeObserver），仅用于把浮层锚定在会话右上角，不修改 DSH 页面。
- 位置、位置模式、显示开关与排除工作区仅保存在当前浏览器 `localStorage`（`dsh-attention-light.position.v1`、`dsh-attention-light.position-mode.v1`、`dsh-attention-light.visible.v1`、`dsh-attention-light.excluded-workspaces.v1`），不跨设备。
- 开关：在 DSH 插件管理中启用/停用本插件即可；停用后不渲染任何浮层。

## 发布（npm + 插件市场索引）

本仓库使用 DSH **插件索引 format 1**。DSH 官方 Discover 只读取用户自行添加的索引源，当前版本没有官方的集中提交/审核后台；把插件发布到 npm（或 Git），再把 `index.json` 放到静态主机或 Git 仓库根目录，用户把它添加为插件索引源即可。若想收录进社区开放插件市场（dshopen.org），按 [其提交入口](https://github.com/polang233/dsh-plugin-index/issues/new?template=plugin-add.yml) 提交**公开源码仓库 + 可安装的 npm 版本（或固定 Git 提交）**，并确保 `package.json` 包含 `repository`、`license` 与 DSH bundle 声明；这一步需要你的 GitHub/npm 账号，本机无法代办。

以下命令请在**仓库根目录**执行（`scripts/` 与 `test/` 已随仓库提供；`npm pack` 也会包含 `scripts/`，但不包含 `test/`）：

```bash
# 1. 登录 npm（首次发布前）
npm login
# 2. 检查并打包/发布
npm test
npm run check
npm run pack:check
npm publish
# 3. 发布后生成索引（图标会内联为 data URL；npm source 指向已发布版本）
npm run market:index
# 4. 把 index.json（以及本包/README/icon）放到可公开访问的 HTTPS 静态地址
#    或提交到你的 GitHub 仓库根目录；在 DSH: Plugins → Discover → Add index source
```

- `npm run market:index` 会读取 `package.json` 的 `name/version/author/engines.dsh`，用当前时间或 `PUBLISH_TIMESTAMP`/`--timestamp` 写入 `publishTimestamp`。
- `index.json` 的 `icon` 已内联 `data:image/svg+xml;base64,...`，因此既可直接作为 HTTP JSON 索引，也可作为 Git 索引源（`git+https://...`）读取。
- 如果发布到自定义 npm registry，请在 `index.json` 对应版本的 `source` 里加上 `registry`；如使用 Git 安装，请按 DSH 索引格式把 `source` 改成带固定 commit 的 `{ "type": "git", "url": "...", "commit": "..." }`。
- 发布前请确认 `package.json` 的 `author`、`license` 与 `LICENSE` 文件符合实际署名，并填写 `repository`（例如 `{"type":"git","url":"git+https://github.com/<owner>/dsh-attention-light.git"}`）；社区插件市场缺该字段是常见退回原因。`homepage`/`bugs` 可选。修改元数据后请重新运行 `npm run market:index`。

## 开发与测试

```bash
npm test        # Node 内置测试：客户端状态机/几何/无障碍 + 打包与索引校验
npm run check   # node --check
npm run pack:check
```

目录结构：

```
client.js             客户端浮层（React 通过 DSH 模块表加载，无需打包）
index.js              空 Host 入口（bundle 挂载用）
cordis.patch.yml      bundle 插入行
locale/{zh,en}.json   DSH 插件元数据（标题、描述、detail 文档）
docs/DETAIL*.md       Discover 详情页文档
icon.svg              插件图标
index.json            生成的插件市场索引（format 1）
scripts/make-market-index.mjs
test/                 独立测试（不依赖其他插件）
```

细节见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md) / [docs/DETAIL.md](docs/DETAIL.md)。
