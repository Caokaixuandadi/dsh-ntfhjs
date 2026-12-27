# 08 结果界面（独占）

本目录归任务 08 所有：只读简略表、计算书状态/生成与导出结果界面。只依赖 `WorkbenchApi` 门面，文件打开走 `api.openFile`。
对外入口为本目录 `index.ts`，由 09 挂入工作台主页面；不要改 01 的 `client/` 或公共契约，完整边界见 `docs/workbench/AGENT_CONTRACT.md`。
