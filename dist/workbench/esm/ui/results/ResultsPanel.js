import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { errorMessageOf, describeSheetReview, filterSummaryRows, formatTimestamp, isAbsoluteDirectoryPath, isTerminalJobStatus, pendingReviewItemCount, sheetReviewOf, sortSummaryRows, } from './format.js';
import { Notice, ToneBadge, cardStyle, mutedText } from './shared.js';
import { SheetReviewNotice } from './SheetReviewNotice.js';
import { tokens, toneColor, resultsCss } from './theme.js';
import SummaryTable from './SummaryTable.js';
import RoomSheetsPanel from './RoomSheetsPanel.js';
const DEFAULT_POLL_INTERVAL_MS = 1500;
function isJobBusy(job) {
    return job !== null && (job.status === 'starting' || job.status === 'running' || job.status === 'poll_error');
}
/** 运行时校验后端给出的任务状态；未知状态不当作成功处理。 */
function isKnownJobStatus(value) {
    return value === 'running' || value === 'completed' || value === 'completed_with_errors' || value === 'failed';
}
function toSummaryPhase(view) {
    if (view && view.status === 'missing') {
        return { phase: 'missing', reason: typeof view.reason === 'string' && view.reason.trim() ? view.reason : null };
    }
    if (view && view.status === 'invalid') {
        return {
            phase: 'invalid',
            reason: typeof view.reason === 'string' && view.reason.trim() ? view.reason : '源表内容无法识别。',
            ...(view.source ? { source: view.source } : {}),
        };
    }
    if (view && view.status === 'ready') {
        return { phase: 'ready', table: view.table };
    }
    return { phase: 'failed', error: { message: '工作台返回了无法识别的简略表状态。', code: 'UNEXPECTED_RESPONSE' } };
}
/**
 * 08 结果与出书总成：简略表 + 房间计算书 + 生成任务 + 导出。
 *
 * 只通过 WorkbenchApi 工作（不直接读写文件、不重新计算负荷、不伪造任务）；
 * 所有异步结果在落地前都校验当前工程/简略表版本/请求序号，防止旧响应污染新状态。
 */
export function ResultsPanel({ api, projectId, pollIntervalMs, pageSize, pickDirectory }) {
    const [summary, setSummary] = useState({ phase: 'loading' });
    const [refreshingSummary, setRefreshingSummary] = useState(false);
    const [states, setStates] = useState({ phase: 'idle' });
    const [selection, setSelection] = useState(() => new Set());
    const [job, setJob] = useState(null);
    const [exportPhase, setExportPhase] = useState({ phase: 'idle' });
    const [destination, setDestination] = useState('');
    const [feedback, setFeedback] = useState(null);
    const [exportFeedback, setExportFeedback] = useState(null);
    const [pickingDestination, setPickingDestination] = useState(false);
    const [pickDirectoryError, setPickDirectoryError] = useState(null);
    // 后端以 SUMMARY_CHANGED 拒绝生成时，重读简略表会让旧任务/勾选被清空；这条说明单独保留到下一次生成或换工程。
    const [summaryChangedNotice, setSummaryChangedNotice] = useState(null);
    const [openingExportedPath, setOpeningExportedPath] = useState(null);
    const [pollNonce, setPollNonce] = useState(0);
    // 简略表的筛选/排序由本组件持有，使“表头全选当前筛选结果”与“隐藏的已选房间”提示使用同一份可见行。
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState(null);
    const destinationId = useId();
    const destinationHintId = useId();
    const pickErrorId = useId();
    // ---- 可变引用：异步落地守卫 + 跨渲染的最新业务状态 ----
    const isLive = useRef(true);
    const projectIdRef = useRef(projectId);
    projectIdRef.current = projectId;
    const tableRef = useRef(null);
    const jobRef = useRef(null);
    // 当前任务是在哪个工程下提交的：切工程的那次渲染里 job 状态尚未被 effect 清掉，
    // 轮询 effect 必须先比对它，避免切换瞬间又为旧工程的任务多发一次查询。
    const jobProjectRef = useRef('');
    const summarySeq = useRef(0);
    const statesSeq = useRef(0);
    const jobSeq = useRef(0);
    const exportSeq = useRef(0);
    const exportingRef = useRef(false);
    const pickingDestinationRef = useRef(false);
    const updateJob = useCallback((updater) => {
        const next = updater(jobRef.current);
        if (next !== jobRef.current) {
            jobRef.current = next;
            setJob(next);
        }
    }, []);
    /**
     * 丢弃所有依赖当前简略表的结果（勾选、房间状态、任务、导出结果、打开回执），并让
     * 仍在途中的旧请求全部失效。不触碰 destination —— 保留上次填写的导出目录。
     */
    const dropDerived = useCallback(() => {
        tableRef.current = null;
        statesSeq.current += 1;
        jobSeq.current += 1;
        exportSeq.current += 1;
        jobRef.current = null;
        jobProjectRef.current = '';
        setJob(null);
        setStates({ phase: 'idle' });
        setSelection(new Set());
        setExportPhase({ phase: 'idle' });
        setExportFeedback(null);
        setPickDirectoryError(null);
        setOpeningExportedPath(null);
        setFeedback(null);
        setQuery('');
        setSort(null);
    }, []);
    /** 把一次 getSummary 的返回落到界面；相同版本的 ready 简略表保留对象身份与用户选择。 */
    const applyView = useCallback((view) => {
        if (view && view.status === 'ready') {
            const next = view.table;
            if (!next ||
                typeof next !== 'object' ||
                typeof next.fingerprint !== 'string' ||
                !Array.isArray(next.columns) ||
                !Array.isArray(next.rows)) {
                dropDerived();
                setSummary({
                    phase: 'failed',
                    error: { message: '工作台返回的简略表数据格式不正确。', code: 'UNEXPECTED_RESPONSE' },
                });
                return;
            }
            const previousTable = tableRef.current;
            if (previousTable &&
                previousTable.fingerprint === next.fingerprint &&
                previousTable.source?.file === next.source?.file &&
                previousTable.source?.modifiedAt === next.source?.modifiedAt) {
                // 同一版本：保留旧 table 对象，排序/筛选/勾选/任务等状态原样保留。
                setSummary({ phase: 'ready', table: previousTable });
                return;
            }
            dropDerived();
            tableRef.current = next;
            setSummary({ phase: 'ready', table: next });
            return;
        }
        dropDerived();
        setSummary(toSummaryPhase(view));
    }, [dropDerived]);
    const loadSummary = useCallback(async (manual) => {
        const seq = ++summarySeq.current;
        if (manual)
            setRefreshingSummary(true);
        else
            setSummary({ phase: 'loading' });
        setFeedback(null);
        try {
            const view = await api.getSummary(projectId);
            if (!isLive.current || seq !== summarySeq.current || projectIdRef.current !== projectId)
                return;
            applyView(view);
        }
        catch (error) {
            if (!isLive.current || seq !== summarySeq.current || projectIdRef.current !== projectId)
                return;
            dropDerived();
            setSummary({ phase: 'failed', error: errorMessageOf(error) });
        }
        finally {
            if (isLive.current && seq === summarySeq.current)
                setRefreshingSummary(false);
        }
    }, [api, projectId, applyView, dropDerived]);
    // 工程/接口实例切换：立即清掉旧结果并重新读取简略表。
    useEffect(() => {
        isLive.current = true;
        summarySeq.current += 1;
        dropDerived();
        setSummaryChangedNotice(null);
        setSummary({ phase: 'loading' });
        setRefreshingSummary(false);
        void loadSummary(false);
    }, [api, projectId, dropDerived, loadSummary]);
    // 真正卸载时让所有异步回调失效。
    useEffect(() => () => {
        isLive.current = false;
    }, []);
    const loadStates = useCallback(async (table, quiet) => {
        const seq = ++statesSeq.current;
        if (!quiet)
            setFeedback(null);
        if (tableRef.current !== table)
            return;
        setStates({ phase: 'loading' });
        const roomIds = [];
        const seen = new Set();
        for (const row of table.rows) {
            if (!seen.has(row.roomId)) {
                seen.add(row.roomId);
                roomIds.push(row.roomId);
            }
        }
        if (roomIds.length === 0) {
            setStates({ phase: 'ready', byRoom: new Map(), fingerprint: table.fingerprint });
            return;
        }
        try {
            const result = await api.getRoomSheetStates(projectId, roomIds, table.fingerprint);
            if (!isLive.current || seq !== statesSeq.current || tableRef.current !== table)
                return;
            if (!Array.isArray(result)) {
                setStates({ phase: 'failed', error: { message: '工作台返回的房间计算书状态格式不正确。', code: 'UNEXPECTED_RESPONSE' } });
                return;
            }
            const byRoom = new Map();
            for (const entry of result) {
                if (entry && typeof entry === 'object' && typeof entry.roomId === 'string') {
                    byRoom.set(entry.roomId, entry);
                }
            }
            setStates({ phase: 'ready', byRoom, fingerprint: table.fingerprint });
        }
        catch (error) {
            if (!isLive.current || seq !== statesSeq.current || tableRef.current !== table)
                return;
            setStates({ phase: 'failed', error: errorMessageOf(error) });
        }
    }, [api, projectId]);
    const readyTable = summary.phase === 'ready' ? summary.table : null;
    // 当前筛选+排序后的可见行（与 SummaryTable 显示完全同源；分页只影响渲染哪一页）。
    const visibleRows = useMemo(() => readyTable
        ? sortSummaryRows(filterSummaryRows(readyTable.rows, readyTable.columns, query), readyTable.columns, sort)
        : [], [readyTable, query, sort]);
    const visibleRowIdSet = useMemo(() => new Set(visibleRows.map((row) => row.roomId)), [visibleRows]);
    // 筛选之外仍保留的已选房间数量：只提示，不改变选择。
    const hiddenSelectedCount = useMemo(() => {
        if (!readyTable)
            return 0;
        const allIds = new Set(readyTable.rows.map((row) => row.roomId));
        let count = 0;
        for (const id of selection) {
            if (allIds.has(id) && !visibleRowIdSet.has(id))
                count += 1;
        }
        return count;
    }, [readyTable, selection, visibleRowIdSet]);
    // 表头/单行复选框的可选条件：状态已就绪、对应当前指纹、且不是 unavailable。
    const canSelectRoom = useCallback((roomId) => {
        if (states.phase !== 'ready' || !readyTable || states.fingerprint !== readyTable.fingerprint)
            return false;
        const state = states.byRoom.get(roomId);
        return state !== undefined && state.state !== 'unavailable';
    }, [states, readyTable]);
    // 简略表就绪/换版时读取每间房的现状（与 SummaryTable 的筛选排序无关）。
    useEffect(() => {
        if (!readyTable)
            return;
        void loadStates(readyTable, true);
    }, [readyTable, loadStates]);
    // 状态刷新后，把已勾选集合收窄到“仍在当前简略表中且并非不可用”的房间。
    useEffect(() => {
        if (states.phase !== 'ready' || !readyTable || states.fingerprint !== readyTable.fingerprint)
            return;
        setSelection((previous) => {
            if (previous.size === 0)
                return previous;
            const allowed = new Set();
            for (const row of readyTable.rows) {
                const state = states.byRoom.get(row.roomId);
                if (previous.has(row.roomId) && state && state.state !== 'unavailable')
                    allowed.add(row.roomId);
            }
            if (allowed.size === previous.size && [...previous].every((id) => allowed.has(id)))
                return previous;
            return allowed;
        });
    }, [states, readyTable]);
    const refreshStates = useCallback((quiet = false) => {
        const table = tableRef.current;
        if (!table)
            return;
        void loadStates(table, quiet);
    }, [loadStates]);
    const toggleRoom = useCallback((roomId) => {
        if (isJobBusy(jobRef.current))
            return;
        setSelection((previous) => {
            const next = new Set(previous);
            if (next.has(roomId))
                next.delete(roomId);
            else
                next.add(roomId);
            return next;
        });
    }, []);
    const setSelectedRooms = useCallback((roomIds) => {
        if (isJobBusy(jobRef.current))
            return;
        const table = tableRef.current;
        if (!table)
            return;
        const known = new Set(table.rows.map((row) => row.roomId));
        setSelection(new Set(roomIds.filter((id) => known.has(id))));
    }, []);
    /** 表头复选框批量勾选/取消“当前筛选结果”中的可生成房间；只增删给定房间，不碰筛选之外已选。 */
    const setRoomsSelected = useCallback((roomIds, selected) => {
        if (isJobBusy(jobRef.current))
            return;
        const table = tableRef.current;
        if (!table)
            return;
        const known = new Set(table.rows.map((row) => row.roomId));
        setSelection((previous) => {
            const next = new Set(previous);
            for (const id of roomIds) {
                if (!known.has(id))
                    continue;
                if (selected)
                    next.add(id);
                else
                    next.delete(id);
            }
            return next;
        });
    }, []);
    // ---- 生成任务 ----
    const generate = useCallback(async (regenerate = false, explicitIds) => {
        const table = tableRef.current;
        if (!table || isJobBusy(jobRef.current))
            return;
        // 双重保险：只有用户勾选、当前简略表中存在、且最新状态允许生成的房间才发送。
        if (states.phase !== 'ready' || states.fingerprint !== table.fingerprint)
            return;
        const ids = [];
        const seen = new Set();
        const wanted = explicitIds ?? selection;
        for (const row of table.rows) {
            if (!wanted.has(row.roomId) || seen.has(row.roomId))
                continue;
            seen.add(row.roomId);
            const state = states.byRoom.get(row.roomId);
            if (state && state.state !== 'unavailable')
                ids.push(row.roomId);
        }
        if (ids.length === 0)
            return;
        const seq = ++jobSeq.current;
        exportSeq.current += 1;
        exportingRef.current = false;
        setSummaryChangedNotice(null);
        setExportPhase({ phase: 'idle' });
        setExportFeedback(null);
        setOpeningExportedPath(null);
        setFeedback(null);
        const fingerprint = table.fingerprint;
        jobProjectRef.current = projectId;
        updateJob(() => ({ jobId: '', status: 'starting', job: null, error: null, summaryFingerprint: fingerprint }));
        try {
            const ref = await api.startRoomSheets({
                projectId,
                roomIds: ids,
                summaryFingerprint: fingerprint,
                ...(regenerate ? { regenerate: true } : {}),
            });
            if (!isLive.current || seq !== jobSeq.current || tableRef.current !== table || projectIdRef.current !== projectId)
                return;
            const returnedJobId = ref && typeof ref.jobId === 'string' ? ref.jobId.trim() : '';
            if (!returnedJobId) {
                updateJob(() => ({
                    jobId: '',
                    status: 'start_failed',
                    job: null,
                    error: { message: '工作台没有返回有效的任务编号，无法查询生成结果。', code: 'UNEXPECTED_RESPONSE' },
                    summaryFingerprint: fingerprint,
                }));
                return;
            }
            updateJob((previous) => previous && previous.status === 'starting' && previous.summaryFingerprint === fingerprint
                ? { ...previous, jobId: returnedJobId, status: 'running' }
                : previous);
        }
        catch (error) {
            if (!isLive.current || seq !== jobSeq.current || tableRef.current !== table || projectIdRef.current !== projectId)
                return;
            const info = errorMessageOf(error);
            updateJob((previous) => previous && previous.status === 'starting' && previous.summaryFingerprint === fingerprint
                ? { ...previous, jobId: '', status: 'start_failed', error: info }
                : previous);
            if (info.code === 'SUMMARY_CHANGED') {
                // 宿主以指纹已变拒绝：旧勾选/旧任务结果不能继续沿用。重读简略表与房间状态，
                // 单独保留一条说明（重读新版本会清空旧任务面板，不能只靠任务卡片里的错误）。
                setSummaryChangedNotice('简略表内容已发生变化（SUMMARY_CHANGED），本次生成请求已被拒绝。已重新读取简略表并刷新各房间的计算书状态；请按最新简略表重新选择房间后再生成，旧的已选与任务结果不会沿用到新版本。');
                void loadSummary(true);
                refreshStates(true);
            }
        }
    }, [api, projectId, selection, states, updateJob, loadSummary, refreshStates]);
    const refreshAfterJob = useCallback((fingerprint) => {
        const current = tableRef.current;
        if (!current || current.fingerprint !== fingerprint)
            return;
        // 任务结束后静默重取房间现状；不清空用户的勾选。
        void loadStates(current, true);
    }, [loadStates]);
    const retryPoll = useCallback(() => {
        updateJob((previous) => previous && previous.jobId && previous.status === 'poll_error'
            ? { ...previous, status: 'running', error: null }
            : previous);
        setPollNonce((value) => value + 1);
    }, [updateJob]);
    // 轮询：串行等待上一次 getRoomSheetJob 返回后再安排下一次；结束后停止并刷新房间现状。
    const jobId = job?.jobId ?? '';
    const jobStatus = job?.status;
    const jobFingerprint = job?.summaryFingerprint ?? '';
    const readyFingerprint = readyTable?.fingerprint ?? '';
    const interval = typeof pollIntervalMs === 'number' && Number.isFinite(pollIntervalMs)
        ? Math.max(50, Math.floor(pollIntervalMs))
        : DEFAULT_POLL_INTERVAL_MS;
    useEffect(() => {
        if (!jobId || jobStatus !== 'running' || !readyFingerprint || jobFingerprint !== readyFingerprint)
            return;
        // 工程已切换但本任务的 clear 状态还没提交：旧工程的任务不得在新工程下继续轮询。
        if (jobProjectRef.current !== projectId)
            return;
        let cancelled = false;
        let timer;
        const pollOnce = async () => {
            try {
                const next = await api.getRoomSheetJob(jobId);
                if (cancelled || !isLive.current)
                    return false;
                if (tableRef.current?.fingerprint !== jobFingerprint)
                    return false;
                if (!next || typeof next !== 'object' || !Array.isArray(next.items) || !isKnownJobStatus(next.status)) {
                    throw new Error('任务状态响应格式不正确。');
                }
                if (typeof next.jobId === 'string' && next.jobId && next.jobId !== jobId) {
                    throw new Error(`任务状态响应中的任务编号（${next.jobId}）与正在查询的任务（${jobId}）不一致。`);
                }
                if (typeof next.summaryFingerprint === 'string' && next.summaryFingerprint && next.summaryFingerprint !== jobFingerprint) {
                    throw new Error('任务对应的简略表版本与当前简略表不一致，无法确认该任务的结果适用于当前简略表。');
                }
                const status = next.status;
                updateJob((previous) => previous &&
                    previous.jobId === jobId &&
                    previous.summaryFingerprint === jobFingerprint &&
                    previous.status === 'running'
                    ? { jobId, status, job: next, error: null, summaryFingerprint: jobFingerprint }
                    : previous);
                if (isTerminalJobStatus(status)) {
                    refreshAfterJob(jobFingerprint);
                    return false;
                }
                return true;
            }
            catch (error) {
                if (cancelled || !isLive.current)
                    return false;
                if (tableRef.current?.fingerprint !== jobFingerprint)
                    return false;
                const info = errorMessageOf(error);
                updateJob((previous) => previous && previous.jobId === jobId && previous.summaryFingerprint === jobFingerprint
                    ? { ...previous, status: 'poll_error', error: info }
                    : previous);
                return false;
            }
        };
        const loop = async () => {
            const again = await pollOnce();
            if (cancelled || !again)
                return;
            timer = setTimeout(() => {
                void loop();
            }, interval);
        };
        void loop();
        return () => {
            cancelled = true;
            if (timer !== undefined)
                clearTimeout(timer);
        };
    }, [api, projectId, jobId, jobStatus, jobFingerprint, readyFingerprint, pollNonce, interval, refreshAfterJob, updateJob]);
    // ---- 导出 ----
    const exportableJob = job && job.job && readyTable && job.summaryFingerprint === readyTable.fingerprint &&
        (job.status === 'completed' || job.status === 'completed_with_errors')
        ? job.job
        : null;
    const exportSucceededCount = useMemo(() => (exportableJob ? exportableJob.items.filter((item) => item.status === 'succeeded').length : 0), [exportableJob]);
    const exportPendingReviewCount = exportableJob ? pendingReviewItemCount(exportableJob.items) : 0;
    const exportResultPendingCount = exportPhase.phase === 'done' ? exportPhase.result.files.filter((file) => sheetReviewOf(file).needsReview).length : 0;
    const exportResultWarningCount = exportPhase.phase === 'done'
        ? exportPhase.result.files.reduce((total, file) => total + sheetReviewOf(file).warningCount, 0)
        : 0;
    const destinationTrimmed = destination.trim();
    const destinationFilled = destinationTrimmed.length > 0;
    const destinationValid = destinationFilled && isAbsoluteDirectoryPath(destinationTrimmed);
    const directoryPicker = typeof pickDirectory === 'function' ? pickDirectory : undefined;
    const destinationHint = (!destinationFilled
        ? '请填写绝对路径的目录，例如 D:\\交回（或网络共享 \\\\服务器\\共享）。'
        : destinationValid
            ? '已填写绝对路径。导出只写入这个目录，不会覆盖已有同名文件。'
            : '导出目录必须是绝对路径，例如 D:\\交回（或 \\\\服务器\\共享）。') +
        (directoryPicker ? ' 也可点「选择文件夹…」选择本机目录。' : '');
    const exporting = exportPhase.phase === 'exporting';
    const handlePickDirectory = async () => {
        if (!directoryPicker || pickingDestinationRef.current || exportingRef.current)
            return;
        pickingDestinationRef.current = true;
        setPickingDestination(true);
        setPickDirectoryError(null);
        const pickedForProject = projectId;
        try {
            const selected = await directoryPicker();
            if (!isLive.current || projectIdRef.current !== pickedForProject)
                return;
            if (typeof selected === 'string' && selected.trim() !== '') {
                // 与手动修改目录一致：写入同一个受控输入框，并作废旧导出结果；不自动提交导出。
                setDestination(selected.trim());
                setExportPhase((phase) => phase.phase === 'failed' || phase.phase === 'done' ? { phase: 'idle' } : phase);
                setExportFeedback(null);
            }
            // 取消（null/空串）：不改目录、不清旧结果。
        }
        catch (error) {
            if (!isLive.current || projectIdRef.current !== pickedForProject)
                return;
            const info = errorMessageOf(error);
            setPickDirectoryError(info.message.trim() || '未知错误');
        }
        finally {
            pickingDestinationRef.current = false;
            if (isLive.current)
                setPickingDestination(false);
        }
    };
    const handleExport = async () => {
        if (exportingRef.current)
            return;
        const target = exportableJob;
        if (!target)
            return;
        const dest = destination.trim();
        if (!dest) {
            setExportPhase({
                phase: 'failed',
                error: { message: '请先填写导出目录的绝对路径，例如 D:\\交回。' },
                destination: true,
            });
            return;
        }
        if (!isAbsoluteDirectoryPath(dest)) {
            setExportPhase({
                phase: 'failed',
                error: { message: `导出目录必须是绝对路径：「${dest}」不是绝对路径。` },
                destination: true,
            });
            return;
        }
        exportingRef.current = true;
        const seq = ++exportSeq.current;
        setExportPhase({ phase: 'exporting' });
        setExportFeedback(null);
        setOpeningExportedPath(null);
        try {
            // 省略 roomIds：由后端只导出该任务中成功生成的计算书。
            const result = await api.exportRoomSheets({ jobId: target.jobId, destinationDirectory: dest });
            if (!isLive.current)
                return;
            if (seq !== exportSeq.current || tableRef.current?.fingerprint !== target.summaryFingerprint || jobRef.current?.jobId !== target.jobId || projectIdRef.current !== projectId) {
                return;
            }
            if (!result || typeof result !== 'object' || !Array.isArray(result.files)) {
                throw new Error('导出响应中没有有效的文件清单。');
            }
            setExportPhase({ phase: 'done', result });
        }
        catch (error) {
            if (!isLive.current)
                return;
            if (seq !== exportSeq.current || tableRef.current?.fingerprint !== target.summaryFingerprint || jobRef.current?.jobId !== target.jobId || projectIdRef.current !== projectId) {
                return;
            }
            setExportPhase({ phase: 'failed', error: errorMessageOf(error) });
        }
        finally {
            if (seq === exportSeq.current)
                exportingRef.current = false;
        }
    };
    const handleOpenExported = async (path, label) => {
        if (openingExportedPath !== null)
            return;
        const openedForProject = projectId;
        setExportFeedback(null);
        setOpeningExportedPath(path);
        try {
            await api.openFile({ projectId, path });
            if (!isLive.current || projectIdRef.current !== openedForProject)
                return;
            setExportFeedback({ tone: 'success', message: `已打开「${label}」的计算书：${path}` });
        }
        catch (error) {
            if (!isLive.current || projectIdRef.current !== openedForProject)
                return;
            const info = errorMessageOf(error);
            setExportFeedback({
                tone: 'danger',
                message: `无法打开「${label}」的计算书：${info.message}`,
                ...(info.code ? { code: info.code } : {}),
            });
        }
        finally {
            if (isLive.current && projectIdRef.current === openedForProject)
                setOpeningExportedPath(null);
        }
    };
    const generating = isJobBusy(job);
    const mock = api.mode === 'mock';
    return (_jsxs("section", { className: "ntfhjs-results", "aria-label": "\u7ED3\u679C\u4E0E\u51FA\u4E66", style: {
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            color: tokens.labelPrimary,
            fontSize: 14,
            lineHeight: 1.6,
            minWidth: 0,
        }, children: [_jsx("style", { children: resultsCss }), _jsxs("div", { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }, children: [_jsx("h2", { style: { margin: 0, fontSize: 17, fontWeight: 650, color: tokens.labelPrimary }, children: "\u7ED3\u679C\u4E0E\u51FA\u4E66" }), _jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => void loadSummary(true), disabled: summary.phase === 'loading' || refreshingSummary, children: refreshingSummary ? '正在刷新简略表…' : '刷新简略表' })] }), mock ? (_jsxs(Notice, { tone: "warning", children: [_jsx("strong", { children: "\u6A21\u62DF\u6570\u636E\uFF08\u975E\u771F\u5B9E\u5DE5\u7A0B\uFF09" }), "\uFF1A\u5F53\u524D\u754C\u9762\u8FDE\u63A5\u7684\u662F\u6A21\u62DF\u5DE5\u4F5C\u53F0\uFF0C\u300C\u7B80\u7565\u8868\u300D\u300C\u623F\u95F4\u8BA1\u7B97\u4E66\u300D\u300C\u751F\u6210\u4EFB\u52A1\u300D\u4E0E\u5BFC\u51FA\u5185\u5BB9\u5168\u90E8\u662F\u793A\u4F8B\u6570\u636E\uFF0C\u4E0D\u4EE3\u8868\u771F\u5B9E\u5DE5\u7A0B\uFF0C\u4E5F\u4E0D\u4F1A\u8BFB\u5199\u60A8\u7684\u771F\u5B9E\u6587\u4EF6\u3002"] })) : null, summaryChangedNotice ? (_jsx("div", { "data-testid": "summary-changed-notice", children: _jsx(Notice, { tone: "warning", children: summaryChangedNotice }) })) : null, summary.phase === 'loading' ? (_jsx("div", { style: cardStyle(), children: _jsx("p", { style: mutedText({ margin: 0 }), role: "status", children: "\u6B63\u5728\u8BFB\u53D6\u7B80\u7565\u8868\u2026" }) })) : null, summary.phase === 'failed' ? (_jsxs("div", { style: cardStyle(), children: [_jsxs(Notice, { tone: "danger", children: [_jsx("strong", { children: "\u8BFB\u53D6\u7B80\u7565\u8868\u5931\u8D25" }), summary.error.code ? `（${summary.error.code}）` : '', "\uFF1A", summary.error.message] }), _jsx("div", { children: _jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => void loadSummary(false), children: "\u91CD\u8BD5\u8BFB\u53D6\u7B80\u7565\u8868" }) })] })) : null, summary.phase === 'missing' ? (_jsxs("div", { style: cardStyle(), children: [_jsxs("div", { style: {
                            border: `1px dashed ${tokens.softBorder}`,
                            borderRadius: 8,
                            padding: '18px 16px',
                            color: tokens.labelSecondary,
                            fontSize: 13,
                            lineHeight: 1.7,
                            textAlign: 'center',
                        }, children: [_jsx("strong", { style: { color: tokens.labelPrimary, fontSize: 14 }, children: "\u5C1A\u672A\u627E\u5230\u8BE5\u5DE5\u7A0B\u7684\u7B80\u7565\u8868" }), _jsx("br", {}), summary.reason ? _jsxs(_Fragment, { children: ["\u540E\u7AEF\u8BF4\u660E\uFF1A", summary.reason, _jsx("br", {})] }) : null, "\u8BF7\u5148\u5728\u300C\u7B80\u7565\u8868\u300D\u6B65\u9AA4\u5B8C\u6210\u5E76\u4FDD\u5B58\u7B80\u7565\u8868\uFF0C\u7136\u540E\u70B9\u51FB\u4E0B\u65B9\u6309\u94AE\u91CD\u65B0\u68C0\u67E5\u3002"] }), _jsx("div", { children: _jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => void loadSummary(false), children: "\u91CD\u65B0\u68C0\u67E5\u7B80\u7565\u8868" }) })] })) : null, summary.phase === 'invalid' ? (_jsxs("div", { style: cardStyle(), children: [_jsxs(Notice, { tone: "danger", children: [_jsx("strong", { children: "\u7B80\u7565\u8868\u5185\u5BB9\u65E0\u6CD5\u4F7F\u7528" }), "\uFF1A", summary.reason] }), summary.source ? (_jsxs("p", { style: mutedText({ margin: 0, overflowWrap: 'anywhere' }), children: ["\u6E90\u8868\uFF1A", summary.source.file, " \u00B7 \u6700\u540E\u4FEE\u6539 ", formatTimestamp(summary.source.modifiedAt)] })) : null, _jsx("p", { style: mutedText({ margin: 0 }), children: "\u8BF7\u4FEE\u6B63\u6216\u91CD\u65B0\u751F\u6210\u7B80\u7565\u8868\u540E\u518D\u5237\u65B0\uFF1B\u5728\u6B64\u4E4B\u524D\u4E0D\u4F1A\u628A\u65E0\u6CD5\u8BC6\u522B\u7684\u5185\u5BB9\u663E\u793A\u6210\u8868\u683C\uFF0C\u4E5F\u4E0D\u80FD\u636E\u6B64\u51FA\u4E66\u3002" }), _jsx("div", { children: _jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => void loadSummary(false), children: "\u91CD\u65B0\u68C0\u67E5\u7B80\u7565\u8868" }) })] })) : null, readyTable ? (_jsxs(_Fragment, { children: [_jsxs("div", { style: cardStyle(), children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }, children: [_jsx("h3", { style: { margin: 0, fontSize: 15, fontWeight: 650, color: tokens.labelPrimary }, children: "\u7B80\u7565\u8868" }), _jsxs("span", { style: { color: tokens.labelSecondary, fontSize: 13 }, children: ["\u5171 ", readyTable.rows.length, " \u4E2A\u623F\u95F4 \u00B7 ", readyTable.columns.length, " \u5217 \u00B7 \u6E90\u8868\u66F4\u65B0\u4E8E ", formatTimestamp(readyTable.source.modifiedAt)] })] }), _jsx(SummaryTable, { table: readyTable, pageSize: pageSize, query: query, onQueryChange: setQuery, sort: sort, onSortChange: setSort, selection: {
                                    selectedIds: selection,
                                    canSelect: canSelectRoom,
                                    disabled: generating,
                                    onToggle: toggleRoom,
                                    onSetSelected: setRoomsSelected,
                                } }, readyTable.fingerprint)] }), _jsx(RoomSheetsPanel, { api: api, projectId: projectId, table: readyTable, states: states, selection: selection, hiddenSelectedCount: hiddenSelectedCount, generating: generating, job: job, onRefreshStates: refreshStates, onSetSelection: setSelectedRooms, onGenerate: () => void generate(), onRegenerate: (roomIds) => void generate(true, new Set(roomIds)), onRetryPoll: retryPoll, onFeedback: setFeedback }), feedback ? (_jsxs(Notice, { tone: feedback.tone === 'success' ? 'success' : 'danger', children: [feedback.message, feedback.code && feedback.tone === 'danger' ? `（${feedback.code}）` : ''] })) : null, exportableJob && exportSucceededCount > 0 ? (_jsxs("div", { style: cardStyle(), children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }, children: [_jsx("h3", { style: { margin: 0, fontSize: 15, fontWeight: 650, color: tokens.labelPrimary }, children: "\u5BFC\u51FA\u623F\u95F4\u8BA1\u7B97\u4E66" }), _jsxs("span", { style: { color: tokens.labelSecondary, fontSize: 13 }, children: ["\u672C\u6B21\u6210\u529F ", exportSucceededCount, " \u95F4\u53EF\u5BFC\u51FA", exportPendingReviewCount > 0 ? `（其中 ${exportPendingReviewCount} 间待核对）` : ''] })] }), exportPendingReviewCount > 0 ? (_jsxs(Notice, { tone: "warning", children: ["\u672C\u6B21\u4EFB\u52A1\u6709 ", exportPendingReviewCount, " \u95F4\u8BA1\u7B97\u4E66\u5F85\u6838\u5BF9\uFF08\u8F93\u5165\u5047\u8BBE\u4ECD\u9700\u8BBE\u8BA1\u4EBA\u786E\u8BA4\uFF0C\u786E\u8BA4\u524D\u4E0D\u8981\u76F4\u63A5\u4F7F\u7528\uFF09\u3002\u5BFC\u51FA\u4E0D\u4F1A\u6E05\u9664\u8FD9\u4E9B\u8B66\u544A\uFF1B\u4E0B\u65B9\u5BFC\u51FA\u6E05\u5355\u4F1A\u9010\u4E2A\u6587\u4EF6\u5217\u51FA\u3002"] })) : null, _jsx("p", { style: mutedText({ margin: 0 }), children: "\u628A\u672C\u6B21\u4EFB\u52A1\u6210\u529F\u751F\u6210\u7684\u8BA1\u7B97\u4E66\u5BFC\u51FA\u5230\u60A8\u6307\u5B9A\u7684\u76EE\u5F55\u3002\u53EA\u5BFC\u51FA\u6210\u529F\u751F\u6210\u7684\u8BA1\u7B97\u4E66\uFF1B\u5931\u8D25\u6216\u8DF3\u8FC7\u7684\u623F\u95F4\u4E0D\u4F1A\u51FA\u73B0\u5728\u7ED3\u679C\u6E05\u5355\u91CC\uFF0C\u5DF2\u6709\u540C\u540D\u6587\u4EF6\u4E0D\u4F1A\u88AB\u8986\u76D6\u3002" }), _jsxs("form", { onSubmit: (event) => {
                                    event.preventDefault();
                                    void handleExport();
                                }, style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: [_jsx("label", { htmlFor: destinationId, style: { fontSize: 13, fontWeight: 550, color: tokens.labelPrimary }, children: "\u5BFC\u51FA\u76EE\u5F55\uFF08\u7EDD\u5BF9\u8DEF\u5F84\uFF09" }), _jsxs("div", { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }, children: [_jsx("input", { id: destinationId, className: "ntfhjs-input", type: "text", value: destination, onChange: (event) => {
                                                    setDestination(event.target.value);
                                                    setPickDirectoryError(null);
                                                    if (exportPhase.phase === 'failed' || exportPhase.phase === 'done')
                                                        setExportPhase({ phase: 'idle' });
                                                }, placeholder: '例如 D:\\交回', disabled: exporting || pickingDestination, spellCheck: false, autoComplete: "off", "aria-invalid": destinationFilled && !destinationValid, "aria-describedby": pickDirectoryError ? `${destinationHintId} ${pickErrorId}` : destinationHintId, style: { flex: '1 1 320px' } }), directoryPicker ? (_jsx("button", { type: "button", className: "ntfhjs-btn", "data-testid": "export-directory-pick", onClick: () => void handlePickDirectory(), disabled: exporting || pickingDestination, children: pickingDestination ? '正在选择…' : '选择文件夹…' })) : null, _jsx("button", { type: "submit", className: "ntfhjs-btn ntfhjs-btn-primary", disabled: exporting || pickingDestination || !destinationValid, children: exporting
                                                    ? '正在导出…'
                                                    : exportPendingReviewCount > 0
                                                        ? `导出 ${exportSucceededCount} 间计算书（含 ${exportPendingReviewCount} 间待核对）`
                                                        : `导出 ${exportSucceededCount} 间成功计算书` })] }), _jsx("p", { id: destinationHintId, style: mutedText({
                                            margin: 0,
                                            fontSize: 12,
                                            color: destinationFilled && !destinationValid ? toneColor.danger : tokens.labelSecondary,
                                        }), children: destinationHint }), pickDirectoryError ? (_jsxs("p", { id: pickErrorId, role: "alert", "data-testid": "export-directory-pick-error", style: mutedText({ margin: 0, fontSize: 12, color: toneColor.danger }), children: ["\u65E0\u6CD5\u6253\u5F00\u6587\u4EF6\u5939\u9009\u62E9\u7A97\u53E3\uFF1A", pickDirectoryError, "\u3002\u4ECD\u53EF\u76F4\u63A5\u586B\u5199\u7EDD\u5BF9\u8DEF\u5F84\u540E\u5BFC\u51FA\u3002"] })) : null] }), exportPhase.phase === 'failed' ? (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: [_jsxs(Notice, { tone: "danger", children: [_jsx("strong", { children: "\u5BFC\u51FA\u5931\u8D25" }), exportPhase.error.code ? `（${exportPhase.error.code}）` : '', "\uFF1A", exportPhase.error.message] }), exportPhase.destination ? (_jsx("p", { style: mutedText({ margin: 0, fontSize: 12 }), children: "\u8BF7\u68C0\u67E5\u300C\u5BFC\u51FA\u76EE\u5F55\u300D\u662F\u5426\u6309\u63D0\u793A\u586B\u5199\u6B63\u786E\u540E\u91CD\u8BD5\u3002" })) : null] })) : null, exportPhase.phase === 'done' ? (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 8 }, "data-testid": "export-result", children: [_jsxs(Notice, { tone: exportPhase.result.files.length > 0 && exportResultPendingCount === 0 ? 'success' : 'warning', children: [exportPhase.result.files.length > 0
                                                ? exportResultPendingCount > 0
                                                    ? `导出完成：本次实际写出 ${exportPhase.result.files.length} 个文件，其中 ${exportResultPendingCount} 个文件待核对（共 ${exportResultWarningCount} 项警告）。输入假设仍需设计人确认，确认前不要直接使用；导出不会清除这些警告。`
                                                    : `导出完成：本次实际写出 ${exportPhase.result.files.length} 个文件。`
                                                : '导出请求已完成，但本次没有写出任何文件（文件清单为空）。', _jsx("br", {}), "\u5BFC\u51FA\u76EE\u5F55\uFF1A", exportPhase.result.directory || '（后端未返回目录）'] }), exportPhase.result.files.length > 0 ? (_jsx("div", { style: { border: `1px solid ${tokens.softBorder}`, borderRadius: 8, overflow: 'hidden' }, children: exportPhase.result.files.map((file, index) => {
                                            const fileReview = sheetReviewOf(file);
                                            return (_jsxs("div", { "data-testid": "export-file", "data-room-id": file.roomId, "data-needs-review": fileReview.needsReview ? 'true' : 'false', style: {
                                                    display: 'flex',
                                                    alignItems: 'flex-start',
                                                    gap: 10,
                                                    padding: '7px 12px',
                                                    borderTop: index === 0 ? 'none' : `1px solid ${tokens.softBorder}`,
                                                    fontSize: 13,
                                                    flexWrap: 'wrap',
                                                }, children: [_jsx("span", { style: { fontWeight: 500, color: tokens.labelPrimary, minWidth: 70 }, children: file.roomLabel || file.roomId }), _jsx(ToneBadge, { display: describeSheetReview(file) }), _jsx("span", { style: { flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere', color: tokens.labelSecondary, fontSize: 12 }, children: file.filePath }), _jsx("button", { type: "button", className: "ntfhjs-link", onClick: () => void handleOpenExported(file.filePath, file.roomLabel || file.roomId), disabled: openingExportedPath !== null, "aria-label": `打开导出的「${file.roomLabel || file.roomId}」计算书`, children: openingExportedPath === file.filePath ? '打开中…' : '打开' }), fileReview.needsReview ? (_jsx("div", { style: { flex: '1 1 100%', minWidth: 0 }, children: _jsx(SheetReviewNotice, { review: file, heading: "\u672C\u5BFC\u51FA\u6587\u4EF6\u5F85\u6838\u5BF9" }) })) : null] }, `${file.filePath}-${index}`));
                                        }) })) : null, exportFeedback ? (_jsxs(Notice, { tone: exportFeedback.tone === 'success' ? 'success' : 'danger', children: [exportFeedback.message, exportFeedback.code && exportFeedback.tone === 'danger' ? `（${exportFeedback.code}）` : ''] })) : null] })) : null] })) : null] })) : null] }));
}
export default ResultsPanel;
