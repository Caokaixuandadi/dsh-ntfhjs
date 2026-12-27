import type { OpenFileInput, OpenFileResult } from '../contracts/types.js';
/**
 * 注入给文件打开能力的宿主官方 DesktopFiles 子集。
 * 这里只做结构声明，不把 01 绑定到某一条生成后的 Typert 客户端通道。
 */
export interface DesktopFilesLike {
    canOpen?(): boolean;
    open(request: {
        path: string;
    }, signal: AbortSignal): Promise<{
        opened: boolean;
    }>;
}
export interface WorkbenchFileRegistration {
    projectId: string;
    /** 绝对路径，且登记时必须已存在、是普通文件。 */
    path: string;
    label?: string;
}
export interface RegisteredWorkbenchFile {
    projectId: string;
    path: string;
    label?: string;
    registeredAt: string;
}
/**
 * 宿主内存中的登记簿（不暴露为 RPC 方法）。
 *
 * 它是前端打开文件的第二道门：即便调用者知道任意宿主路径，只要没有先登记，
 * openFile 也只会得到 FILE_NOT_REGISTERED。登记由可信的宿主模块完成，
 * 浏览器无法写入这张表。宿主重启后需要由 05/09 重新登记本次产物。
 */
export declare class WorkbenchFileRegistry {
    private readonly files;
    private disposed;
    register(input: WorkbenchFileRegistration): () => void;
    /** 仅用于宿主测试/诊断，不通过 RPC 暴露。返回规范路径和登记时间副本。 */
    list(projectId?: string): RegisteredWorkbenchFile[];
    private find;
    private assertUsable;
    dispose(): void;
    /**
     * 只把已登记、仍存在的文件交给宿主官方 DesktopFiles.open。
     * 不写文件、不删除、不启动自定义进程。
     */
    openWith(desktopFiles: DesktopFilesLike | undefined, input: OpenFileInput): Promise<OpenFileResult>;
}
