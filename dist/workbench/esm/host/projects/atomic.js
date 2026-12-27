import { randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
export function errorCodeOf(error) {
    if (error && typeof error === 'object') {
        const code = error.code;
        if (typeof code === 'string' && code.length > 0 && code.length < 64)
            return code;
        const name = error.name;
        if (typeof name === 'string' && name.length > 0)
            return name;
    }
    return 'UNKNOWN';
}
/**
 * 进程内按 key 串行化的队列：同一个 key 上的任务严格按入队顺序执行，前一个失败不会阻塞后面的任务。
 * 队列尾一旦空闲就从表里清理，不会保留对已完成任务的引用。
 */
const queues = new Map();
export function runExclusive(key, task) {
    const previous = queues.get(key) ?? Promise.resolve();
    const result = previous.then(() => task());
    const tail = result.then(() => undefined, () => undefined);
    queues.set(key, tail);
    void tail.then(() => {
        if (queues.get(key) === tail)
            queues.delete(key);
    });
    return result;
}
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
async function renameWithWindowsRetry(from, to) {
    for (let attempt = 0;; attempt += 1) {
        try {
            await fsp.rename(from, to);
            return;
        }
        catch (error) {
            if (process.platform === 'win32' && RETRYABLE_RENAME_CODES.has(errorCodeOf(error)) && attempt < 5) {
                await delay(20 * (attempt + 1));
                continue;
            }
            throw error;
        }
    }
}
/**
 * 原子写文本文件（临时文件 + fsync + 同目录 rename）：
 *   - 临时文件与目标同目录，保证 rename 不跨卷；
 *   - 任一步失败都清理临时文件并抛出，目标文件保持写入前的内容；
 *   - 成功时目标文件只会是“旧内容”或“完整新内容”，不会出现半截 JSON。
 */
export async function writeTextFileAtomic(targetPath, text, options = {}) {
    const directory = path.dirname(targetPath);
    await fsp.mkdir(directory, { recursive: true });
    const tempPath = `${targetPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    let handle;
    try {
        handle = await fsp.open(tempPath, 'wx', 0o600);
        await handle.writeFile(text, 'utf8');
        await handle.sync();
        await handle.close();
        handle = undefined;
        if (options.hooks?.beforeReplace)
            await options.hooks.beforeReplace({ targetPath, tempPath });
        await renameWithWindowsRetry(tempPath, targetPath);
    }
    catch (error) {
        if (handle) {
            try {
                await handle.close();
            }
            catch {
                // 清理阶段尽力而为，真正要上抛的是原始失败。
            }
        }
        try {
            await fsp.unlink(tempPath);
        }
        catch {
            // 临时文件可能尚未创建或已被移走。
        }
        throw error;
    }
}
