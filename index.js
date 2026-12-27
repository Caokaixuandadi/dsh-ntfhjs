/**
 * dsh-ntfhjs —— 暖通负荷计算插件（1.1.x 重建版）
 *
 * 启动时做四件事，全部只记日志、不阻塞宿主：
 *   1. 把包内 8 个技能同步到技能目录（只覆盖带本插件标记的技能；手改过的先备份）；
 *   2. 清理包外残留（包中已删掉的脚本 / __pycache__ / *.pyc）；
 *   3. 对同步后的 .py 做一遍语法自检（compile），把占位符替换造成的转义错误当场暴露；
 *   4. 探一个可用的 Python 解释器（优先带 ezdxf/shapely/opencv 的），并检查依赖数据 10 项。
 *
 * 自检结果写到 `<dataDir>/_install/last-sync.json`，字段见 writeLastSync()。
 *
 * 与 1.0.0 的差别（按 2026-12-02 体检报告的 8 条）：
 *   - 技能是「带标记才覆盖」；被手改过 → 备份到 <skills>/.ntfhjs-backup/<技能>-<时间戳>，只留最近 3 份；
 *   - copyTree 用相对路径累加，嵌套目录不再丢前缀（旧版会让 prune 把 tools/ 整个删掉）；
 *   - prune 能看见 __pycache__ / *.pyc（dropCache 明确删），技能目录不会越用越脏；
 *   - Python 探测扫 PATH + DSH 自带运行时，跳过 0 字节的商店占位 python.exe；
 *   - 日志自己 format（宿主 logger 不一定支持 printf 的 %s）；
 *   - 同步后做语法自检，结果进 last-sync.json 的 syntax 段。
 *
 * 配置项：skillsDir / dataDir / overwriteSkills / python / keepBackups
 */
import { promises as fs } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PKG_SKILLS = path.join(HERE, 'src', 'ntfhjs', 'skills')
const MARK = '.ntfhjs-installed.json'
const VERSION = '2.0.0'

/** 技能清单：目录名必须与包内 src/ntfhjs/skills/<name> 一一对应。 */
const SKILLS = [
  'read-cad-drawing',
  'extract-ac-rooms',
  'load-calc-envelope',
  'load-std-library',
  'load-book-format',
  'room-load-detail',
  'load-input-tables',
  'cad-batch-edit',
]

/** 同步时永不复制/永不保留的垃圾。 */
const SKIP_NAMES = new Set(['__pycache__', '.DS_Store', 'Thumbs.db', '.ntfhjs-installed.json'])
const SKIP_EXT = new Set(['.pyc', '.pyo'])

/** 依赖数据的 10 项（国标 3 / 模板 4 / _data 3），模板只认最新版。 */
const DATA_ITEMS = [
  { kind: '国标', key: 'GB50736-2012 民用建筑供暖通风与空气调节设计规范（附条文说明）(1).pdf', label: 'GB50736' },
  { kind: '国标', key: '实用供热空调设计手册_第二版_陆耀庆.pdf', label: '陆耀庆手册' },
  { kind: '国标', key: 'GB50189-2015_公共建筑节能设计标准.pdf', label: 'GB50189' },
  { kind: '模板', key: '围护结构参数录入表_v7.xlsx', label: '围护结构参数录入表（最新 v7，围护参数页）' },
  { kind: '模板', key: '室内热源参数表_v18.xlsx', label: '室内热源参数表（最新 v18）' },
  { kind: '模板', key: '工程计算书_模板_v3.xlsx', label: '工程计算书模板（最新 v3）' },
  { kind: '模板', key: '房间负荷计算明细_模板v7.xlsx', label: '房间负荷计算明细模板（最新 v7）' },
  { kind: '_data', key: '城市气象库.json', label: '城市气象库.json' },
  { kind: '_data', key: '规范参数库.json', label: '规范参数库.json' },
  { kind: '_data', key: '规范索引.json', label: '规范索引.json' },
]

/**
 * 旧版式模板：存在就提示，别拿它算。
 * why 直接拼进状态文本，写清楚差在哪，免得用户以为是自己填错了。
 */
const STALE_TEMPLATES = [
  { key: '房间负荷计算明细_模板_v4.xlsx', why: '旧版式，比 v7 少了内围护、渗透/外门、食物显热与潜热拆分' },
  { key: '房间负荷计算明细_模板v5.xlsx', why: '旧版式，没有「邻室（非空调）温度」列，也不含冬季附加/渗透/外门行' },
  { key: '房间负荷计算明细_模板v6.xlsx', why: '旧版式，食物未拆显热/潜热、湿负荷未独立成表；改用随技能走的 v7' },
  { key: '室内热源参数表_v15.xlsx', why: '旧版式，最左边没有 A/B 房间名称与备注列' },
  { key: '室内热源参数表_v16.xlsx', why: '旧版式，缺少 F 列「使用时段备注」（使用时段不是 5–8 小时默认窗口时算不准）' },
  { key: '围护结构参数录入表_v6.xlsx', why: '旧版式，列位与现行 v7 不一致；改用 v7 围护参数页，不要用旧脚本回填' },
  { key: '室内热源参数表_v17.xlsx', why: '旧版式，沿用旧功能名/参数口径且没有 v18 的更新；改用现行 v18' },
  { key: '工程计算书模板.xlsx', why: '旧版式，没有简略表单位/房间参数表/汇总表；改用 工程计算书_模板_v3.xlsx' },
]

// ---------------------------------------------------------------- 小工具

function homeDir() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

function skillsDir(config) {
  if (config?.skillsDir) return path.resolve(config.skillsDir)
  return path.join(homeDir(), 'skills')
}

function dataDir(config) {
  if (config?.dataDir) return path.resolve(config.dataDir)
  return path.join(homeDir(), 'ntfhjs')
}

/** 宿主 logger 不保证支持 printf，自己拼。 */
function makeLogger(ctx) {
  const raw = ctx?.logger?.('ntfhjs')
  const fmt = (args) => {
    const [tpl, ...rest] = args
    let i = 0
    const text = typeof tpl === 'string' ? tpl.replace(/%[sdj]/g, () => String(rest[i++])) : String(tpl)
    return rest.length > i ? `${text} ${rest.slice(i).map(String).join(' ')}` : text
  }
  const emit = (level) => (...args) => {
    const msg = fmt(args)
    try {
      if (raw?.[level]) raw[level](msg)
      else if (level === 'warn') console.warn(msg)
      else if (level === 'error') console.error(msg)
      else console.log(msg)
    } catch {
      /* 日志失败不许影响启动 */
    }
  }
  return { info: emit('info'), warn: emit('warn'), error: emit('error'), debug: emit('debug') }
}

async function exists(p) {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

async function statOrNull(p) {
  try {
    return await fs.stat(p)
  } catch {
    return null
  }
}

/** 需要做占位符替换的文本后缀。 */
const TEXT_EXT = new Set(['.md', '.py', '.json', '.txt', '.yml', '.yaml', '.js', '.html', '.csv', '.tsv'])

/**
 * 技能文档里写的是占位符（{GB} / {TPL} / {DATA} …），按实际安装位置解析。
 * 与 1.0.0 相比多了一项 {SCRATCH}，并把 python 也做成占位符，换机不用改文档。
 */
function makeVars(config, pythonPath) {
  const data = dataDir(config)
  return {
    '{GB}': path.join(data, '国标'),
    '{TPL}': path.join(data, '模板'),
    '{DATA}': path.join(data, '_data'),
    '{WORK}': data,
    '{TOOLS}': path.join(data, '_tools'),
    '{DOCS}': path.join(data, '_docs'),
    '{SKILLS}': skillsDir(config),
    '{SCRATCH}': path.join(os.tmpdir(), 'ntfhjs'),
    '{PY}': pythonPath || process.env.NTFHJS_PY || 'python',
  }
}

function resolveVars(text, vars) {
  let out = text
  for (const [k, v] of Object.entries(vars)) out = out.split(k).join(v)
  return out
}

function isSkipped(name) {
  return SKIP_NAMES.has(name) || SKIP_EXT.has(path.extname(name).toLowerCase())
}

/**
 * 递归复制目录。rel 一路累加，嵌套目录不再丢前缀（1.0.0 的 bug）。
 * 返回 { written, files: [相对路径(正斜杠)] }。
 */
async function copyTree(from, to, vars, rel = '') {
  const entries = await fs.readdir(from, { withFileTypes: true })
  const files = []
  let written = 0
  for (const e of entries) {
    if (isSkipped(e.name)) continue
    const src = path.join(from, e.name)
    const dst = path.join(to, e.name)
    const relPath = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) {
      const r = await copyTree(src, dst, vars, relPath)
      written += r.written
      files.push(...r.files)
      continue
    }
    if (!e.isFile()) continue
    await fs.mkdir(path.dirname(dst), { recursive: true })
    if (vars && TEXT_EXT.has(path.extname(e.name).toLowerCase())) {
      const raw = await fs.readFile(src, 'utf8')
      await fs.writeFile(dst, resolveVars(raw, vars), 'utf8')
    } else {
      await fs.copyFile(src, dst)
    }
    written += 1
    files.push(relPath)
  }
  return { written, files }
}

/** 列出目录下全部文件（相对路径，正斜杠），不跟进 __pycache__。 */
async function listFiles(dir, rel = '') {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const out = []
  for (const e of entries) {
    if (e.name === '__pycache__') continue
    const relPath = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await listFiles(path.join(dir, e.name), relPath)))
    else if (e.isFile()) out.push(relPath)
  }
  return out
}

/** 删掉 __pycache__ 与散落的 *.pyc/*.pyo，返回删掉的相对路径。 */
async function dropCache(dir, rel = '') {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const removed = []
  for (const e of entries) {
    const relPath = rel ? `${rel}/${e.name}` : e.name
    const abs = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === '__pycache__') {
        await fs.rm(abs, { recursive: true, force: true })
        removed.push(`${relPath}/`)
      } else {
        removed.push(...(await dropCache(abs, relPath)))
      }
    } else if (e.isFile() && SKIP_EXT.has(path.extname(e.name).toLowerCase())) {
      await fs.rm(abs, { force: true })
      removed.push(relPath)
    }
  }
  return removed
}

/** 备份手改过的技能，只留最近 keep 份。 */
async function backupSkill(skillsRoot, name, keep = 3) {
  const root = path.join(skillsRoot, '.ntfhjs-backup')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)
  const target = path.join(root, `${name}-${stamp}`)
  await fs.mkdir(root, { recursive: true })
  const r = await copyTree(path.join(skillsRoot, name), target, null)
  // 只留最近 keep 份
  const mine = (await fs.readdir(root, { withFileTypes: true }))
    .filter((e) => e.isDirectory() && e.name.startsWith(`${name}-`))
    .map((e) => e.name)
    .sort()
  for (const old of mine.slice(0, Math.max(0, mine.length - keep))) {
    await fs.rm(path.join(root, old), { recursive: true, force: true })
  }
  return { dir: target, files: r.written }
}

/** 目标技能是否被手改过（mtime 晚于标记文件的 at）。 */
async function isLocallyModified(skillDir, markAt) {
  if (!markAt) return false
  const markTime = Date.parse(markAt)
  if (!Number.isFinite(markTime)) return false
  const files = await listFiles(skillDir)
  for (const rel of files) {
    if (rel.endsWith(MARK)) continue
    const st = await statOrNull(path.join(skillDir, rel))
    if (st && st.mtimeMs > markTime + 1000) return true
  }
  return false
}

// ---------------------------------------------------------------- Python 探测

const CAD_LIBS = 'ezdxf, shapely, cv2'

async function pythonVersion(exe) {
  try {
    const { stdout } = await execFileAsync(exe, ['-c', 'import sys;print(sys.version.split()[0])'], {
      timeout: 8000,
      windowsHide: true,
    })
    return stdout.trim() || null
  } catch {
    return null
  }
}

async function pythonHasCad(exe) {
  try {
    const { stdout } = await execFileAsync(exe, ['-c', `import importlib.util as u;print(int(all(u.find_spec(m) for m in "${CAD_LIBS}".split(", "))))`], {
      timeout: 10000,
      windowsHide: true,
    })
    return stdout.trim().startsWith('1')
  } catch {
    return false
  }
}

/**
 * 探一个可用的 Python：
 *   显式配置 → 环境变量 → DSH 自带运行时 → PATH。
 * 商店占位 python.exe（0 字节/几十 KB 的 stub）跑 --version 会失败，自然被跳过。
 */
async function checkPython(config, logger) {
  const tried = []
  const candidates = []
  const push = (p, source) => {
    if (p && !candidates.some((c) => c.p === p)) candidates.push({ p, source })
  }

  if (config?.python) push(path.resolve(config.python), 'config')
  if (process.env.NTFHJS_PY) push(process.env.NTFHJS_PY, 'env')
  push(path.join(homeDir(), 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'), 'bundled-runtime')
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue
    push(path.join(dir, process.platform === 'win32' ? 'python.exe' : 'python3'), 'PATH')
    push(path.join(dir, process.platform === 'win32' ? 'python3.exe' : 'python'), 'PATH')
  }

  for (const c of candidates) {
    if (!(await exists(c.p))) continue
    const st = await statOrNull(c.p)
    if (st && st.size < 1024) {
      tried.push(`${c.p}（${st.size} B，疑似商店占位）`)
      continue
    }
    const ver = await pythonVersion(c.p)
    if (!ver) {
      tried.push(`${c.p}（跑不起来）`)
      continue
    }
    const cadLibs = await pythonHasCad(c.p)
    return { ok: true, python: c.p, source: c.source, version: ver, cadLibs, tried }
  }
  if (logger) logger.warn('[ntfhjs] 没找到可用 Python，技能脚本要自己设 NTFHJS_PY 或插件配置 python')
  return { ok: false, python: null, source: null, version: null, cadLibs: false, tried }
}

// ---------------------------------------------------------------- 语法自检

/**
 * 对同步后的每个 .py 做 compile()。用解释器跑 py_compile 而不是自己解析，
 * 这样「占位符把 Windows 路径塞进非 raw 字符串」这类错误也能抓到。
 */
async function checkSyntax(skillsRoot, pythonPath, logger) {
  if (!pythonPath) return { ok: false, checked: 0, bad: [], skipped: 'no-python' }
  const targets = []
  for (const name of SKILLS) {
    const dir = path.join(skillsRoot, name)
    if (!(await exists(dir))) continue
    for (const rel of await listFiles(dir)) {
      if (rel.toLowerCase().endsWith('.py')) targets.push(path.join(dir, rel))
    }
  }
  if (!targets.length) return { ok: true, checked: 0, bad: [] }

  const bad = []
  for (const file of targets) {
    try {
      // 内存里 compile，不留 .pyc（py_compile 会往技能目录写 __pycache__，等于自己制造垃圾）
      await execFileAsync(
        pythonPath,
        [
          '-c',
          'import sys,tokenize\np=sys.argv[1]\nwith tokenize.open(p) as f:\n    src=f.read()\ncompile(src,p,"exec")\n',
          file,
        ],
        { timeout: 20000, windowsHide: true },
      )
    } catch (err) {
      const msg = String(err?.stderr || err?.message || err)
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .slice(-3)
        .join(' ')
      bad.push({ file: path.basename(file), error: msg.slice(0, 300) })
    }
  }
  if (bad.length && logger) for (const b of bad) logger.warn('[ntfhjs] 语法自检未过 %s：%s', b.file, b.error)
  return { ok: bad.length === 0, checked: targets.length, bad }
}

// ---------------------------------------------------------------- 数据检查

// ---------------------------------------------------------------- 依赖目录骨架

/** 依赖目录里必须有的子目录；启动时缺哪个建哪个。 */
const DATA_DIRS = ['国标', '模板', '_data']

/** 首次运行时写给用户看的目录说明；已存在不覆盖。 */
function dataReadmeText(root) {
  return [
    'ntfhjs 插件依赖数据目录',
    '========================',
    '',
    '插件本体已装好，国标 PDF、模板和参数库要自己放。本目录由插件启动时自动创建，',
    '按下面的位置把文件拖进来即可（目录结构不对，脚本就找不到）。',
    '',
    '国标\\   GB50736-2012 …pdf、GB50189-2015 …pdf、陆耀庆《实用供热空调设计手册》…pdf',
    '        常用还有：GB55015-2021、GB55016-2021、GBT50034-2024、GB51251-2017',
    '',
    '模板\\   围护结构参数录入表_v7.xlsx、室内热源参数表_v18.xlsx、',
    '        工程计算书_模板_v3.xlsx、房间负荷计算明细_模板v7.xlsx（只放这四个最新版）',
    '        明细模板 v7 与技能 assets 里那份是同一个文件，两处都留着方便你直接打开；',
    '        旧版的 围护结构参数录入表_v6、热源表_v15/v16/v17、工程计算书模板.xlsx、明细模板 v4/v5/v6 可以直接删掉。',
    '        两张参数录入表由工作台接管：固定交接文件在工程内 工作台记录\\输入\\ 下，',
    '        用户在工作台填写、保存草稿并发布；Agent 读最新发布件，不覆盖、不要求用户导出 Excel。',
    '',
    '_data\\  城市气象库.json、规范参数库.json、规范索引.json',
    '',
    '读 DWG 图纸（可选，装插件不必配）',
    '  只认 AutoCAD 2018+ 自带的 accoreconsole.exe：插件会自动找（插件配置 acad →',
    '  NTFHJS_ACAD 环境变量 → Windows 注册表 → 常见安装目录 → PATH），找到后先试跑一次。',
    '  自查：<python> "%USERPROFILE%\\.dsh\\skills\\read-cad-drawing\\tools\\dwg_dump.py" --diagnose',
    '  天正/鸿业画的图要先在原软件里「图形导出 / 另存 T3 / 炸开」，否则文字是代理对象读不出来。',
    '  (LT、中望、浩辰没有 accoreconsole，用不了这条路；只能让别人导出 DXF 给你。)',
    '',
    '当前数据目录：' + root,
    '',
    '放完重启 DSH：自检结果写到本目录 _install\\last-sync.json，',
    '也可以在会话里让我跑 ntfhjs_status 看还缺哪一项。',
    '',
    '想换位置（比如放 D 盘）：插件配置里把 dataDir 指过去，重启后技能文档里的路径会自动改。',
    '',
    'PDF 与手册版权归原出版方，仅供本机计算查表，不要随插件分发。',
    '',
  ].join('\r\n')
}

async function ensureDataSkeleton(config, logger) {
  const root = dataDir(config)
  const created = []
  for (const name of [...DATA_DIRS, '_install']) {
    const dir = path.join(root, name)
    if (await exists(dir)) continue
    try {
      await fs.mkdir(dir, { recursive: true })
      created.push(name)
    } catch (err) {
      logger.warn('[ntfhjs] 建目录失败 %s：%s', dir, err?.message ?? err)
    }
  }
  const readme = path.join(root, 'README.txt')
  let wroteReadme = false
  if (!(await exists(readme))) {
    try {
      await fs.writeFile(readme, dataReadmeText(root), 'utf8')
      wroteReadme = true
    } catch (err) {
      logger.warn('[ntfhjs] 写 README.txt 失败：%s', err?.message ?? err)
    }
  }
  const welcome = path.join(root, '_install', 'welcome.txt')
  if (!(await exists(welcome))) {
    try {
      await fs.writeFile(welcome, welcomeText(root), 'utf8')
    } catch (err) {
      logger.warn('[ntfhjs] 写 welcome.txt 失败：%s', err?.message ?? err)
    }
  }
  return { root, created, readme: wroteReadme ? readme : null }
}

/** 首次运行的三步引导：放在 _install\welcome.txt，读完可以删。 */
function welcomeText(root) {
  return [
    'dsh-ntfhjs 装好了，按下面三步就能开始用（这台机器上只需做一次）',
    '='.repeat(60),
    '',
    '第一步　放依赖数据',
    '  把「ntfhjs 插件依赖」压缩包解压到：',
    '    ' + root,
    '  解压后本目录下应该是 国标\\  模板\\  _data\\  三个文件夹（现在缺什么见末尾自检清单）。',
    '  想放别的盘：插件配置里把 dataDir 指过去，重启 DSH 后技能文档里的路径会自动跟着变。',
    '',
    '第二步　装 Python 库（没装过才需要）',
    '  在会话里让我跑 ntfhjs_status，看「库」那一行；缺库它会直接给出 pip 命令，复制执行即可。',
    '  脚本只用普通 pip 包（openpyxl / pymupdf / ezdxf / shapely / opencv-python-headless / rapidocr_onnxruntime）。',
    '',
    '第三步　确认能算',
    '  重启 DSH → 让我跑 ntfhjs_status，看到「依赖数据 10/10 项就位」且没有缺库即可。',
    '  然后直接说需求，比如「按这张平面图（.dwg）框空调房间」「出北京某办公室的房间负荷明细」。',
    '',
    '读 DWG 图纸（可选）',
    '  需要 AutoCAD 2018+（用它的 accoreconsole.exe 把 DWG 转 DXF 再读），插件自己会找；',
    '  找不到会告诉你试过哪些地方。天正/鸿业图请先在原软件里「图形导出 / 另存 T3 / 炸开」。',
    '  自查命令：<python> "%USERPROFILE%\\.dsh\\skills\\read-cad-drawing\\tools\\dwg_dump.py" --diagnose',
    '',
    '自检报告：本目录 _install\\last-sync.json（每次启动都会刷新）',
    '',
  ].join('\r\n')
}

// ---------------------------------------------------------------- Python 库

/** 脚本真正 import 的库：module 是 import 名，pip 是装包名，alt 是旧模块名。 */
const PY_LIBS = [
  { module: 'openpyxl', pip: 'openpyxl', alt: null, why: 'room-load-detail 填明细表' },
  { module: 'pymupdf', pip: 'pymupdf', alt: 'fitz', why: 'load-std-library 查 PDF 条文' },
  { module: 'ezdxf', pip: 'ezdxf', alt: null, why: 'read-cad-drawing / extract-ac-rooms 读 DWG' },
  { module: 'shapely', pip: 'shapely', alt: null, why: 'extract-ac-rooms 几何运算' },
  { module: 'cv2', pip: 'opencv-python-headless', alt: null, why: 'extract-ac-rooms 栅格化' },
  { module: 'rapidocr_onnxruntime', pip: 'rapidocr_onnxruntime', alt: null, why: 'read-cad-drawing OCR 兜底' },
]

const PIP_MIRROR = 'https://mirrors.aliyun.com/pypi/simple'

/** 一次 python 调用问清 6 个库在不在；找不到解释器时全算缺。 */
async function pythonLibStatus(exe) {
  const all = PY_LIBS.map((l) => ({ ...l }))
  const pkgsOf = (list) => [...new Set(list.map((l) => l.pip))]
  const unknown = { ok: false, checked: false, missing: all, pip: '' }
  if (!exe) return unknown
  const spec = {}
  for (const lib of PY_LIBS) spec[lib.module] = lib.alt
  const code = [
    'import importlib.util as u, json, sys',
    'spec = json.loads(sys.argv[1])',
    'out = {}',
    'for name, alt in spec.items():',
    '    ok = False',
    '    for m in ([name] + ([alt] if alt else [])):',
    '        try:',
    '            if u.find_spec(m) is not None:',
    '                ok = True',
    '                break',
    '        except Exception:',
    '            pass',
    '    out[name] = ok',
    'print(json.dumps(out))',
  ].join('\n')
  let parsed
  try {
    const r = await execFileAsync(exe, ['-c', code, JSON.stringify(spec)], { timeout: 30000, windowsHide: true })
    parsed = JSON.parse(r.stdout)
  } catch {
    // 解释器能跑但探测失败（超时、子进程被禁）：报「说不准」，别谎称缺库
    return { ...unknown, pip: `"${exe}" -m pip install -i ${PIP_MIRROR} ${pkgsOf(all).join(' ')}` }
  }
  const missing = PY_LIBS.filter((l) => !parsed[l.module]).map((l) => ({ ...l }))
  const pip = missing.length ? `"${exe}" -m pip install -i ${PIP_MIRROR} ${pkgsOf(missing).join(' ')}` : ''
  return { ok: missing.length === 0, checked: true, missing, pip }
}

async function checkData(config) {
  const root = dataDir(config)
  const found = []
  const missing = []
  for (const item of DATA_ITEMS) {
    const p = path.join(root, item.kind, item.key)
    // 模板/国标按前缀匹配：文件名可能带版本后缀
    let ok = await exists(p)
    if (!ok) {
      const dir = path.join(root, item.kind)
      if (await exists(dir)) {
        const entries = await fs.readdir(dir).catch(() => [])
        const stem = item.key.replace(/\.[^.]+$/, '')
        ok = entries.some((n) => n.startsWith(stem))
      }
    }
    if (ok) found.push(`${item.kind}/${item.label}`)
    else missing.push(`${item.kind}/${item.label}`)
  }
  const stale = []
  for (const item of STALE_TEMPLATES) {
    if (await exists(path.join(root, '模板', item.key))) stale.push(item)
  }
  return { root, found, missing, stale }
}

// ---------------------------------------------------------------- 技能同步

async function syncSkills(config, logger, pythonPath) {
  const target = skillsDir(config)
  if (!(await exists(PKG_SKILLS))) {
    logger.warn('[ntfhjs] 包内技能目录缺失：%s', PKG_SKILLS)
    return { ok: false, reason: 'package-skills-missing', target, installed: [], skipped: [], failed: SKILLS }
  }

  const overwrite = config?.overwriteSkills !== false
  const keep = Number.isFinite(config?.keepBackups) ? Math.max(0, config.keepBackups) : 3
  const report = { ok: true, installed: [], skipped: [], failed: [], target, version: VERSION }

  await fs.mkdir(target, { recursive: true })

  for (const name of SKILLS) {
    const src = path.join(PKG_SKILLS, name)
    if (!(await exists(src))) {
      report.failed.push(name)
      continue
    }
    const dst = path.join(target, name)
    const markFile = path.join(dst, MARK)
    const mark = await fs.readFile(markFile, 'utf8').then(JSON.parse).catch(() => null)

    let backup = null
    if (await exists(dst)) {
      // 别人的同名技能：没有本插件标记就一律不动（README 的规矩，与 overwriteSkills 无关）
      if (!mark) {
        report.skipped.push(name)
        continue
      }
      // 自己装过，但配置成不覆盖
      if (!overwrite) {
        report.skipped.push(name)
        continue
      }
      // 自己装过、又被人手改过：先备份再覆盖
      if (await isLocallyModified(dst, mark.at)) {
        try {
          const b = await backupSkill(target, name, keep)
          backup = b.dir
          logger.info('[ntfhjs] %s 有本地改动，已备份到 %s', name, backup)
        } catch (err) {
          logger.warn('[ntfhjs] %s 备份失败（继续覆盖）：%s', name, err?.message ?? err)
        }
      }
    }

    try {
      const r = await copyTree(src, dst, makeVars(config, pythonPath))
      // 包外残留：包中已删掉的脚本、缓存
      const keepSet = new Set(r.files.map((p) => p.replace(/\\/g, '/')))
      const before = (await listFiles(dst)).map((p) => p.replace(/\\/g, '/'))
      const removed = []
      for (const rel of before) {
        if (rel === MARK || keepSet.has(rel)) continue
        await fs.rm(path.join(dst, rel), { force: true })
        removed.push(rel)
      }
      removed.push(...(await dropCache(dst)))
      // 删空目录
      await pruneEmptyDirs(dst).catch(() => {})

      await fs.writeFile(
        markFile,
        JSON.stringify({ plugin: 'dsh-ntfhjs', version: VERSION, at: new Date().toISOString() }, null, 2),
        'utf8',
      )
      report.installed.push({ name, files: r.written, removed, backup })
    } catch (err) {
      report.failed.push(name)
      logger.warn('[ntfhjs] 技能 %s 同步失败：%s', name, err?.message ?? err)
    }
  }

  report.ok = report.failed.length === 0
  return report
}

async function pruneEmptyDirs(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const sub = path.join(dir, e.name)
    await pruneEmptyDirs(sub)
    if (!(await fs.readdir(sub)).length) await fs.rmdir(sub).catch(() => {})
  }
}

// ---------------------------------------------------------------- 落盘

async function writeLastSync(config, report) {
  try {
    const dir = path.join(dataDir(config), '_install')
    await fs.mkdir(dir, { recursive: true })
    const file = path.join(dir, 'last-sync.json')
    await fs.writeFile(file, JSON.stringify(report, null, 2), 'utf8')
    return file
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 入口

export const name = 'ntfhjs'

/** 依赖状态汇总：数据 10 项 + Python + 库；自检日志和 ntfhjs_status 共用。 */
async function buildStatus(config, python, skeleton) {
  const data = await checkData(config)
  const libs = python?.ok ? await pythonLibStatus(python.python) : await pythonLibStatus(null)
  // 探测失败只算「说不准」，不能把 ready 打成 false
  const libsOk = libs.checked ? libs.ok : true
  const ready = data.missing.length === 0 && Boolean(python?.ok) && libsOk

  const lines = []
  lines.push(`数据目录：${data.root}`)
  if (skeleton?.created?.length) lines.push(`本次新建：${skeleton.created.join('、')}`)
  lines.push('')
  lines.push(`依赖数据 ${data.found.length}/${data.found.length + data.missing.length} 项就位`)
  if (data.missing.length) {
    lines.push(`缺：${data.missing.join('、')}`)
    lines.push(`处置：把「ntfhjs 插件依赖」压缩包里的 国标/、模板/、_data/ 解压到 ${data.root}（或在插件配置里改 dataDir）。目录已建好，直接拖进去即可。`)
  }
  if (data.stale.length) {
    lines.push(`注意：${data.stale.map((s) => `${s.key}（${s.why}）`).join('、')}，别拿它算`)
  }
  lines.push('')
  if (!python?.ok) {
    lines.push('Python：没找到可用解释器')
    lines.push('处置：装 Python 3.11+，或在插件配置 python / 环境变量 NTFHJS_PY 里指到一个能跑的 python.exe')
  } else {
    lines.push(`Python：${python.python}（${python.version}，来自 ${python.source}）`)
    if (!libs.checked) {
      lines.push(`库：探测失败，未能确认；保险起见可以装一遍：${libs.pip}`)
    } else if (libs.missing.length) {
      lines.push(`缺库：${libs.missing.map((l) => l.module).join('、')}`)
      lines.push(`处置：${libs.pip}`)
    } else {
      lines.push(`库：脚本要的 ${PY_LIBS.length} 个库都在`)
    }
  }

  const missing = [...data.missing]
  if (libs.checked) for (const lib of libs.missing) missing.push(`python:${lib.module}`)

  lines.push('')
  lines.push('读 DWG：需要 AutoCAD 2018+ 的 accoreconsole.exe（插件自动探测）；自查用')
  lines.push(`  "<python>" "<技能目录>\\read-cad-drawing\\tools\\dwg_dump.py" --diagnose`)

  return {
    ready,
    dataDir: data.root,
    missing,
    text: lines.join('\n'),
    data,
    libs,
  }
}

/** 注册 ntfhjs_status：会话里随时查依赖缺什么。注册失败不影响技能同步。 */
function registerStatusTool(ctx, config, logger) {
  const definition = {
    name: 'ntfhjs_status',
    description: 'Report the dependency state of the dsh-ntfhjs HVAC load-calculation plugin: the national-standard PDFs, Excel templates and _data JSONs in its user data directory, plus the discovered Python interpreter and the Python packages its scripts import. Returns exact local paths, which items are missing, and the command that fixes it. Read-only: it never downloads or writes dependency files. Call it after installing ntfhjs on another machine, whenever a skill or a tool script reports missing data, or before first use of an ntfhjs skill.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ready: { type: 'boolean' },
          dataDir: { type: 'string' },
          missing: { type: 'array', items: { type: 'string' } },
          text: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
    },
    async execute() {
      const python = await checkPython(config, logger)
      const status = await buildStatus(config, python, null)
      return { ready: status.ready, dataDir: status.dataDir, missing: status.missing, text: status.text }
    },
  }

  /** 真正注册：拿到 tools 服务后挂上去，并跟随作用域销毁。 */
  const install = (scoped, tools) => {
    const svc = tools ?? scoped?.tools ?? (typeof scoped?.get === 'function' ? scoped.get('tools') : undefined)
    if (!svc || typeof svc.register !== 'function') {
      logger.info('[ntfhjs] 没有 tools 服务，跳过 ntfhjs_status（依赖自检仍写 last-sync.json）')
      return
    }
    try {
      if (typeof scoped?.effect === 'function') scoped.effect(() => svc.register(definition))
      else svc.register(definition)
    } catch (err) {
      logger.warn('[ntfhjs] ntfhjs_status 注册失败：%s', err?.message ?? err)
    }
  }

  // Cordis 的 tools 是可选服务：启动时可能还没就绪，用 inject 等它就位再注册
  // （此前用 ctx.get('tools') 取不到就永久跳过，导致工具列表里看不到 ntfhjs_status）。
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['tools'], (scoped) => install(scoped, scoped?.tools))
      return
    } catch (err) {
      logger.warn('[ntfhjs] tools 注入失败，退回直接取：%s', err?.message ?? err)
    }
  }
  let tools
  try {
    tools = typeof ctx?.get === 'function' ? ctx.get('tools') : undefined
  } catch {
    tools = undefined
  }
  install(ctx, tools)
}

export function apply(ctx, config = {}) {
  const logger = makeLogger(ctx)
  registerStatusTool(ctx, config, logger)
  // 工作台的真实业务层与报告工具共用这份配置；路径与旧技能同步完全一致
  // （config.dataDir 是插件数据根，工作台数据在其 workbench/ 下，数据库在其 _data/ 下）。
  const workbenchIntegration = {
    pluginDataDir: dataDir(config),
    dataDirectory: dataDir(config),
    skillsDirectory: skillsDir(config),
    ...(typeof config?.python === 'string' && config.python.trim()
      ? { python: path.resolve(config.python) }
      : {}),
    logger,
  }

  // 阶段回报工具是宿主侧 Agent 入口，不依赖 webServer 是否可用；它先创建/复用同一
  // 已装配业务层，随后 installWorkbenchHost 把真实文件登记簿接到这份业务层上。
  Promise.resolve()
    .then(async () => {
      const { registerWorkbenchReportTool } = await import('./dist/workbench/esm/host/index.js')
      registerWorkbenchReportTool(ctx, workbenchIntegration)
    })
    .catch((err) => logger.warn('[ntfhjs] 阶段回报工具未注册：%s', err?.stack ?? err))

  const run = async () => {
    const python = await checkPython(config, logger)
    const skeleton = await ensureDataSkeleton(config, logger)
    const sync = await syncSkills(config, logger, python?.python)
    const syntax = await checkSyntax(skillsDir(config), python?.python, logger)
    const status = await buildStatus(config, python, skeleton)

    const report = {
      plugin: 'dsh-ntfhjs',
      version: VERSION,
      at: new Date().toISOString(),
      skeleton,
      python: {
        ok: Boolean(python?.ok),
        python: python?.python ?? null,
        source: python?.source ?? null,
        version: python?.version ?? null,
        cadLibs: Boolean(python?.cadLibs),
        libsChecked: Boolean(status.libs.checked),
        missingLibs: status.libs.checked ? status.libs.missing.map((l) => l.module) : [],
        pip: status.libs.pip,
        tried: python?.tried ?? [],
      },
      sync,
      syntax,
      data: status.data,
    }
    const file = await writeLastSync(config, report)

    if (sync.ok) logger.info('[ntfhjs] 技能已就位 %d 个 → %s', sync.installed.length, skillsDir(config))
    else if (sync.failed?.length) logger.warn('[ntfhjs] 未写入：%s', sync.failed.join('、'))
    if (syntax.checked) logger.info('[ntfhjs] 语法自检 %d 个脚本，%s', syntax.checked, syntax.ok ? '全过' : `${syntax.bad.length} 个失败`)
    if (skeleton.created.length) logger.info('[ntfhjs] 已建依赖目录：%s → %s', skeleton.created.join('、'), skeleton.root)
    if (status.data.missing.length) {
      logger.info(
        '[ntfhjs] 还缺依赖数据：%s —— 目录已建好，把「ntfhjs插件依赖」里的 %s 三个目录拖进 %s 即可',
        status.data.missing.join('、'),
        DATA_DIRS.join('/'),
        status.data.root,
      )
    }
    if (status.data.found.length) logger.info('[ntfhjs] 依赖数据已就位：%s', status.data.found.join('、'))
    if (status.data.stale.length) logger.info('[ntfhjs] 提示：%s 是旧版式，别拿它算（当前用 v3 计算书 / v7 围护参数 / v18 热源 / v7 明细）', status.data.stale.map((s) => s.key).join('、'))
    if (python?.ok && status.libs.missing.length) logger.info('[ntfhjs] 缺 Python 库：%s —— %s', status.libs.missing.map((l) => l.module).join('、'), status.libs.pip)
    if (file) logger.info('[ntfhjs] 自检结果 → %s', file)
    return report
  }

  // 图形工作台是可选能力：只在宿主提供 webServer 时挂载，失败只记日志，不影响技能同步与 ntfhjs_status。
  // Cordis 根插件 Context 上不能直接读取未声明的服务：必须用 ctx.inject 声明依赖。
  // 注册簿仍以原 ctx 为键，09 的 getInstalledWorkbenchHost(ctx) 才能取回同一安装。
  Promise.resolve()
    .then(() => {
      if (!ctx || typeof ctx.inject !== 'function') return
      ctx.inject(['webServer'], (webCtx) => {
        const webServer = webCtx.webServer
        Promise.resolve()
          .then(async () => {
            const { installWorkbenchHost } = await import('./dist/workbench/esm/host/index.js')
            const installation = installWorkbenchHost(ctx, {
              webServer,
              integration: workbenchIntegration,
              getDesktopFiles: () => {
                try {
                  return webCtx.get('desktopFiles')
                } catch {
                  return undefined
                }
              },
            })
            webCtx.on('dispose', () => installation.dispose())
            logger.info('[ntfhjs] 工作台底座已挂载 → /__ntfhjs/workbench/rpc')
          })
          .catch((err) => logger.warn('[ntfhjs] 工作台底座未挂载：%s', err?.stack ?? err))
      })
    })
    .catch((err) => logger.warn('[ntfhjs] 工作台底座未挂载：%s', err?.stack ?? err))

  Promise.resolve().then(run).catch((err) => logger.warn('[ntfhjs] 初始化失败：%s', err?.stack ?? err))
}

export default { name, apply }
