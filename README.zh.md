![DSH Forge](assets/banner.png)

# DSH Forge

**独立的 DeepSeek Harness 构建 —— 拥有自己的代码、数据和 AI 编辑器。**

[English](README.md) · [Русский](README.ru.md) · [架构](docs/ARCHITECTURE.md) · [上架商城](docs/MARKET.md) · [更新日志](CHANGELOG.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![DSH](https://img.shields.io/badge/DeepSeek%20Harness-%3E%3D0.2.1--rc.1-4f8cff)](https://github.com/deepseek-ai)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078d4)](#requirements)
[![Languages](https://img.shields.io/badge/languages-ru%20%7C%20en%20%7C%20zh-2f9e44)](#languages)

DSH Forge 是一个 DeepSeek Harness 插件，把已安装的应用变成一个小型锻造工坊：
它创建 **DSH 的物理副本**。一个构建就是一个真实目录，拥有自己的应用代码、
自己的 `data` 目录和自己的窗口。你可以修改构建的代码、与原始版本并行运行、
弄坏它，再恢复它。原始安装永远不会被触碰。

构建可以用手修改，也可以用内置的 **AI 编辑器**：用自然语言描述任务，助手会
读取构建中的文件、修改它们，并在构建目录里运行检查。

---

## 功能

| | |
| --- | --- |
| **独立构建** | 完整的 DSH：解包的 `resources\app`、`resources\runtime`、Electron 框架，以及作为 `DSH_HOME` 的独立 `data`。不从来源安装解析任何内容。 |
| **启动与停止** | 每个构建作为独立进程运行，拥有干净的 DSH 环境和 `<build>\.forge\launch.log` 日志。支持停止、打开目录和启动脚本。 |
| **AI 编辑器** | 场景标签（版本、名称、主题、面板、工具、自启动、模型、自定义任务）和带工具的流式对话：读取、列出、搜索、写入、编辑和运行命令 —— 只在选中的构建内。 |
| **构建库** | 搜索、置顶、标签和备注、复制、重命名、完整性校验（基于清单的 SHA-256）、编辑历史、回收站。 |
| **安全网** | AI 修改前自动创建快照、一键恢复、快照轮换，以及用于跨机器迁移的 `.dshbuild` 归档。 |
| **多语言** | 开箱支持俄语、英语和中文；在设置中切换语言。 |
| **无需构建** | 纯 ESM，零运行时依赖。安装插件不会运行编译器、打包器或生命周期脚本。 |

## 系统要求

- **Windows 10/11 x64** —— 构建复用已安装 DSH 的 Electron 框架和运行时，因此
  Forge 必须在 Windows 的 DSH Desktop 中运行。其他平台仍可安装并打开：面板、
  目录和构建库可正常使用，创建构建时会给出清晰的说明，而不是静默失败。
- **DeepSeek Harness `>= 0.2.1-rc.1`** —— 无上限。宿主只使用长期稳定的契约
  （`webServer`、`tools`、`llm`）并带有可选服务保护，因此较新的 DSH 版本仍可工作。
- **磁盘空间**：每个构建约 **1.3 GB**。同一磁盘上框架和运行时使用硬链接；
  应用目录会解包（约 450 MB）。
- AI 编辑器使用 **DSH 中已配置的模型**，无需额外 API 密钥或账号。没有 `llm`
  服务时编辑器返回 `LLM_UNAVAILABLE`，手动流程仍然可用。

## 安装

```powershell
dsh plugin --profile web add github:LabrotWOW/dsh-forge
```

或在 DSH 中打开 **插件 → 添加插件**，粘贴 `https://github.com/LabrotWOW/dsh-forge`。
安装后重新加载 DSH 窗口（客户端插件在页面启动时加载），侧边栏会出现
**DSH Forge** 图标。

仓库根目录 **就是** 插件包：不需要 `npm install`，也没有构建脚本。

## 快速开始

1. 在侧边栏打开 **DSH Forge** 面板。
2. **构建 → 新建构建**：输入名称和可选描述。Forge 会取已安装的 DSH、解包应用、
   复制运行时、播种配置并写入构建清单，大约需要 20–30 秒。
3. 点击 **启动**：会打开一个独立的 DSH 窗口，拥有自己的配置、会话、存储和设置。
4. **AI 编辑器 → 选择构建 → 选择场景 → 描述任务。** 例如：
   “把 resources\app\package.json 的版本改为 0.3.0，并把窗口标题改为 Nightly”。
   查看工具调用和变更文件，然后再次启动构建。
5. 弄坏了？**⋯ → 恢复 AI 快照**，或在实验前导出 `.dshbuild`。归档会保存到
   系统的“下载”文件夹，导出后面板会显示完整路径，也可在设置中改到别处。

## 构建内容

| 路径 | 用途 |
| --- | --- |
| `<名称>.exe`、`*.dll`、`locales\` | Electron 框架（尽可能硬链接） |
| `resources\runtime\` | DSH 使用的 Node.js 和 pnpm |
| `resources\app\` | 应用本体：`lib\main.js`、`dsh\`、`renderer\` |
| `resources\app-update.yml` | **有意删除**：构建不会自动更新成普通 DSH |
| `data\` | 构建的 `DSH_HOME`：配置、会话、存储、凭据 |
| `dsh-forge-build.json` | Forge 清单：id、来源版本和哈希、设置、计数 |
| `launch-forge.cmd`、`launch-forge.ps1` | 带正确 `DSH_HOME` 的启动脚本 |
| `.forge\launch.log` | 最近一次启动输出 |
| `.forge\snapshots\` | AI 修改前的文件快照 |
| `.forge\backups\` | 循环保留的修改前副本 |

`resources\app\package.json` 中的应用名始终为 ASCII：Electron 用它生成
`%APPDATA%\<name>`，非 ASCII 路径会导致启动失败。人类可读名称保存在
`dshForge.buildName` 中。

## AI 编辑器

它是 DSH LLM 服务之上的一个小型代理循环：

- 系统提示描述构建结构和规则：先读后改、不离开构建、不安装软件包、
  用 `run_command` 运行检查。
- 六个工具：`list_files`、`read_file`、`write_file`、`edit_file`、`find_text`、
  `run_command`。所有路径都解析在构建内；`..` 和外部绝对路径会被拒绝。
- 每个任务最多 24 个模型步骤。文本和推理通过 SSE 流式传到面板。
- 每个被写入或编辑的文件都会先创建快照；在构建卡片中一键恢复。
- `run_command` 在构建目录中运行 `pwsh -NoProfile -NonInteractive -Command`，
  默认超时 120 秒，输出通过临时文件捕获，因此在禁止管道的沙箱中也能工作。

同一个代理也作为工具暴露给 DSH 助手。

## HTTP API

所有路由位于 DSH Web 服务器的 `/api/forge/` 下，只接受本机请求：
`state`、`create`、`duplicate`、`action`、`catalog`、`settings`、`files`、`file`、
`file/write`、`chat/start`、`chat/cancel`、`chat/events`（SSE）、`llm/probe`、`routes`。
桥接是可选的：没有 `webServer` 时插件仍会注册面板和工具，只记录警告。

## 兼容性

- `engines.dsh: ">=0.2.1-rc.1"`，**没有上限**；清单字段不绑定具体 DSH 版本。
- 宿主：所有集成点都是可选的，`ctx.get` 结果都会检查，缺少服务会给出可读状态。
- 客户端：`inject: []`，面板不依赖特定 UI 包；缺少 `slots` 时只记录警告。
- 构建来自**实际安装**的 DSH，因此继承其 Node、pnpm 和包版本。
- 如果未来的 DSH 重命名了服务，插件会报告服务缺失并让其余功能继续工作。

## 数据与隐私

- 一切都在本地。Forge 没有遥测、分析或自己的网络请求；AI 编辑器通过 DSH
  的 LLM 服务与模型通信。
- HTTP 桥接位于 DSH 已认证的 Web 服务器之后，并拒绝非 loopback 请求。
- 构建有自己的凭据。复制来源凭据**默认关闭**，由单独设置开启。
- 从面板删除构建会移入回收站，不会在没有明确操作的情况下永久删除。
- 快照和备份保存在构建内部，而不是插件目录。

## 开发

```
node test\tools.test.mjs    # 文件工具：路径保护、读写、搜索、命令
node test\host.test.mjs     # 路由、设置、工具模式、保护
node test\client.test.mjs   # 客户端包、插槽注册、词典
node test\snapshot.test.mjs # 快照与安全恢复
node scripts\validate.mjs   # 清单、语言包、文件、语法、本地路径
```

## 故障排查

**面板不见了。** 安装或更新插件后重新加载 DSH 窗口一次。

**“无法连接宿主”。** 面板已加载但桥接没有响应。确认插件在 **插件** 页面已启用
并刷新页面；旧版本对面板请求返回 `405`，1.0.0 已修复。

**构建无法启动。** 查看 `<构建>\.forge\launch.log`。常见原因是杀毒软件锁住了
刚复制的 `*.exe`，稍等几秒重试或把构建目录加入排除项。

**磁盘空间。** 一个构建约 1.3 GB；硬链接只在同一卷上有效。

**`.dshbuild` 导出的体积限制。** 归档是 classic ZIP（无 ZIP64），单个归档必须
小于 4 GiB。

## 许可证

[MIT](LICENSE)。DeepSeek Harness 本身是独立产品，拥有自己的许可证；DSH Forge
只操作你机器上已安装的副本。
