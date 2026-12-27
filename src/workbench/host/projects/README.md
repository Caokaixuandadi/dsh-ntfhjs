# 02 项目库（独占）

本目录归任务 02 所有：多项目登记、宿主目录绑定与持久化、`ProjectRecord` 读写等。
对外入口为本目录 `index.ts`，由 09 合成到 `WorkbenchDataBackend`。
不要修改 `contracts/`、`client/`、`mock/` 或 01 的 Host 桥；完整边界见 `docs/workbench/AGENT_CONTRACT.md`。
