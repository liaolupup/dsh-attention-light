# 发布与维护

## 发布前

1. 更新 `package.json` 的 `version`（已发布版本不可覆盖）。
2. 同步 `package.json` 的 `description`、`keywords` 与 `locale/{zh,en}.json` 的展示元数据。
3. 运行检查：

```sh
npm test
npm run check
npm pack --dry-run
```

## 发布到 npm

本机默认 registry 可能是国内镜像，发布时显式指定官方 registry：

```sh
npm publish --registry=https://registry.npmjs.org/
```

npm 当前要求发布时完成 2FA（security key / passkey）。在真实终端中执行，npm 会打印授权链接并打开浏览器，确认后自动继续发布。TOTP 验证器方式已不再支持新增。

新包首次发布后 registry 可能先出现 `0.0.0-stage` 占位版本并提示 processing；等待 1–3 分钟后用 `--prefer-online` 验证：

```sh
npm view dsh-attention-light version --registry=https://registry.npmjs.org/ --prefer-online
```

## 更新索引

发布后更新 `index.json` 的版本与发布时间：

```sh
npm run market:index
# 也可指定实际发布时间（Unix 秒）：
PUBLISH_TIMESTAMP=$(date +%s) npm run market:index
```

`index.json` 使用 DSH 插件索引 format 1，包含内联图标、描述与 npm 关键词。提交并推送后，可在 DSH 的 **Plugins → Discover** 中添加 Git 索引源：

```text
https://github.com/liaolupup/dsh-attention-light
```

## 社区插件市场

DSH 官方 Discover 只读取用户自行添加的索引源，当前没有官方集中收录后台。社区开放市场 dshopen.org 的收录申请已提交：

- https://github.com/polang233/dsh-plugin-index/issues/1272
- 收录申请模板：https://github.com/polang233/dsh-plugin-index/issues/new?template=plugin-add.yml

社区市场默认跟随 npm 的 `latest`。发布新版本后可在原 Issue 回复版本号，方便维护者复核；新版本如需「已审查」标签可能需要重新审查。
