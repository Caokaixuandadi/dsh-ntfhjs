/**
 * 目录选择器的最小界面契约：返回选中的本机目录，取消返回 null。
 *
 * 正式页面由 DSH 客户端注入实现（桌面端原生文件夹窗口，或本机 Web 所在
 * Host 的目录选择器）；界面组件只 await 这个函数，不直接访问系统 API。
 */
export type DirectoryPicker = () => Promise<string | null>;
