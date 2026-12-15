# 科研小盒发布

在本机的 `micro-tools` 仓库运行。首次配置运行 `npm run setup:sync`，准备工作和网站路径见[网页版说明](../web/english/README.md)。使用本机 Git 与 GitHub CLI 的 Asa12138 登录。插件市场使用已有的 [Asa12138/ZTools-plugins](https://github.com/Asa12138/ZTools-plugins) fork。

1. 在 `plugin.json`、README 和 CHANGELOG 更新产品版本，测试后提交。可先用 `npm run build:all` 检查本地构建。
2. 运行 `npm run push:all`。命令会同步本地扩展和小程序，推送主项目及网站，发布 GitHub Release，核验线上网页，最后向 [ZTools 插件市场](https://github.com/ZToolsCenter/ZTools-plugins/pulls) 提交更新 PR，并打印链接。
3. 查看 PR 的构建、审核与合并状态。市场维护者负责接收更新。浏览器扩展和微信小程序仍需各自上架。

## 单独补交或重试

若主项目已发布且网页已核实，运行 `npm run market:pr`。本地需保留对应版本的 `dist/micro-tools-v版本号.zpx` 和发布提交。工具会比对 Release 资产的 SHA256，并将包内文件与版本标签的 Git 对象逐项核对。市场只收录这些文件及该标签下的 `pack.sh`、`.gitignore`、`scripts/check-package.cjs`。只修改 `plugins/micro-tools/`。

- 每个版本使用独立分支 `plugin/micro-tools-v版本号`。相同版本已提交或合并时，命令会返回原链接。若分支已创建但提交中断，可沿用内容一致的分支。
- 若已有另一个待审版本、同版本 PR 被关闭且未合并、市场目录多出文件或校验不一致，先按提示核实，再重试。脚本不会强推、自动关闭或合并 PR。
- 仅维护发布工具、发布说明和相关测试时，`npm run push:all` 允许在已发布版本上同步这些改动，保留原标签、安装包和网页，并核对市场 PR。修改插件或网页后须升级版本。
