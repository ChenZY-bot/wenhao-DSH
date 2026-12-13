# 大文豪 · DSH 模式插件

M0 验证版 `0.1.0-alpha.1`，适配 DSH `0.3.0-rc.1`。用于验证一会话一部小说、作者访谈与决定回查。请用虚构材料试用。本版只支持一句试写，尚不支持正式正文、章节批准或导出。

## 试用

通过 DSH 的插件管理器将仓库根目录作为本地 bundle 安装。包名为 `@local/dsh-wenhao`，入口 `dist/index.js` 已构建。重启后在新会话选择「大文豪 · 开发版」。保留安装目录，卸载时使用插件管理器。

1. 输入 `/wenhao init 雾城` 建档。另一本书需另开会话。用 `/wenhao status` 查看当前书。
2. 输入 `/wenhao guide` 回答固定示例问题。重复执行会返回已有结果。请模型继续提问可触发 `wenhao_interview`。中断后用 `/wenhao resume`。
3. 用 `/wenhao show` 核对，或用 `/wenhao interview` 查原始记录。弹窗关闭后可重新查询。
4. 输入 `/wenhao confirm q1` 并在独立提问中确认。用 `/wenhao correct q1` 修订，新答需按新编号确认才会替换原决定。
5. 让模型调用 `wenhao_context` 回查生效决定。可要求试写一句，经作者单独确认后由 `wenhao_sample` 保存，最多 240 字，仅保留最近一次试写。

作品数据在工作区的 `wenhao/bindings/` 与 `wenhao/receipts/`，请一起备份，勿提交到代码仓库。模型上下文工具过滤未确认原答，宿主历史仍可能保留交互内容。分叉可能继承聊天记录。仅支持单客户端操作同一本书。

## 构建和测试

使用 Node.js 24.14.0，无需安装依赖。运行 `npm run build` 从 TypeScript 源码生成入口，构建仅剥离类型。测试需要本机可信的同版本 DSH 安装包。PowerShell 示例：

```powershell
$env:DSH_ASAR = '<DSH 安装目录>\resources\app.asar'
npm test
```

测试从该文件加载文件操作模块，模拟会话、提问和权限服务，使用临时目录。宿主程序和任何真实会话均未打包。
