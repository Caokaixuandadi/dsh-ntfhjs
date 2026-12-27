/**
 * 06 项目库的数据 hook：只通过 WorkbenchApi 门面取数，不直接访问文件系统。
 * - 列表与逐项目进度分开管理：一个项目的进度失败只影响这一张卡片。
 * - listSeq / progressSeq 防竞态：切 api、重试、刷新后，旧请求的迟到结果一律丢弃。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { describeError, summarizeProgress } from './model.js';
function uniqueById(projects) {
    const seen = new Set();
    const result = [];
    for (const project of projects) {
        if (!project || typeof project.id !== 'string' || seen.has(project.id))
            continue;
        seen.add(project.id);
        result.push(project);
    }
    return result;
}
export function useProjectLibrary(api) {
    const [list, setList] = useState({ status: 'loading' });
    const [progress, setProgress] = useState({});
    const mountedRef = useRef(true);
    const listRef = useRef(list);
    listRef.current = list;
    const listSeqRef = useRef(0);
    const progressSeqRef = useRef(new Map());
    const bumpAllProgress = useCallback(() => {
        for (const [projectId, seq] of progressSeqRef.current) {
            progressSeqRef.current.set(projectId, seq + 1);
        }
    }, []);
    const loadProgress = useCallback((projectId) => {
        const seq = (progressSeqRef.current.get(projectId) ?? 0) + 1;
        progressSeqRef.current.set(projectId, seq);
        setProgress((prev) => ({ ...prev, [projectId]: { status: 'loading' } }));
        void Promise.resolve()
            .then(() => api.getProgress(projectId))
            .then((view) => {
            if (!mountedRef.current || progressSeqRef.current.get(projectId) !== seq)
                return;
            if (!view || view.projectId !== projectId) {
                // 防御：后端若返回了别的项目进度，绝不把它显示到这张卡片上。
                setProgress((prev) => ({
                    ...prev,
                    [projectId]: {
                        status: 'error',
                        message: '返回的阶段进度不属于当前项目，已忽略该结果。',
                        code: null,
                    },
                }));
                return;
            }
            const summary = summarizeProgress(view);
            setProgress((prev) => ({
                ...prev,
                [projectId]: { status: 'ready', summary, updatedAt: view.updatedAt },
            }));
        })
            .catch((error) => {
            if (!mountedRef.current || progressSeqRef.current.get(projectId) !== seq)
                return;
            const described = describeError(error, '读取该项目的阶段进度失败，请重试。');
            setProgress((prev) => ({
                ...prev,
                [projectId]: { status: 'error', message: described.message, code: described.code },
            }));
        });
    }, [api]);
    const loadList = useCallback(() => {
        const seq = ++listSeqRef.current;
        bumpAllProgress();
        setList({ status: 'loading' });
        setProgress({});
        void Promise.resolve()
            .then(() => api.listProjects())
            .then((projects) => {
            if (!mountedRef.current || listSeqRef.current !== seq)
                return;
            if (!Array.isArray(projects))
                throw new Error('项目列表返回格式无效。');
            const unique = uniqueById(projects);
            setList({ status: 'ready', projects: unique });
            for (const project of unique)
                loadProgress(project.id);
        })
            .catch((error) => {
            if (!mountedRef.current || listSeqRef.current !== seq)
                return;
            const described = describeError(error, '读取项目列表失败，请稍后重试。');
            setList({ status: 'error', message: described.message, code: described.code });
            setProgress({});
        });
    }, [api, bumpAllProgress, loadProgress]);
    useEffect(() => {
        mountedRef.current = true;
        loadList();
        return () => {
            mountedRef.current = false;
            // 卸载或 api 变化：让所有在途请求的结果失效，避免旧数据写进新列表。
            listSeqRef.current += 1;
            bumpAllProgress();
        };
    }, [loadList, bumpAllProgress]);
    const retryProgress = useCallback((projectId) => {
        loadProgress(projectId);
    }, [loadProgress]);
    const createProject = useCallback(async (input) => {
        // 抛错原样交给弹窗：只有后端确认成功才改列表、导航。
        const created = await api.createProject(input);
        if (!mountedRef.current)
            return created;
        if (listRef.current.status === 'loading') {
            // 初始列表快照可能早于本次创建；丢弃旧请求，重新读取权威列表。
            loadList();
            return created;
        }
        // 使在途的旧列表响应失效，避免它用创建前的快照覆盖刚加入的新项目。
        listSeqRef.current += 1;
        setList((prev) => {
            const existing = prev.status === 'ready' ? prev.projects : [];
            const next = existing.some((project) => project.id === created.id)
                ? existing.map((project) => (project.id === created.id ? created : project))
                : [...existing, created];
            return { status: 'ready', projects: next };
        });
        loadProgress(created.id);
        return created;
    }, [api, loadList, loadProgress]);
    return { list, progress, reloadList: loadList, retryProgress, createProject };
}
