import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  PROJECT_CATALOG_BACKUP_FILE_NAME,
  PROJECT_CATALOG_FILE_NAME,
  PROJECT_CATALOG_SCHEMA_VERSION,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_STATE_DIR_NAME,
  ProjectLibrary,
  createProjectLibrary,
  resolveWorkbenchDataDir,
} from '../../dist/workbench/esm/host/projects/index.js'
import { installWorkbenchHost } from '../../dist/workbench/esm/host/index.js'
import { WorkbenchError } from '../../dist/workbench/esm/contracts/index.js'
import { startRpcServer } from './helpers.mjs'

const IS_WIN = process.platform === 'win32'

/** 断言拒绝原因是指定 code 的 WorkbenchError（可附带消息匹配）。 */
function workError(code, messagePattern) {
  return (error) => {
    assert.ok(error instanceof WorkbenchError, `应为 WorkbenchError，实际是 ${error?.name}: ${error?.message}`)
    assert.equal(error.code, code, `错误码应为 ${code}，实际 ${error.code}（${error.message}）`)
    if (messagePattern) assert.match(error.message, messagePattern)
    return true
  }
}

async function tempDir(t, prefix = 'ntfhjs-workbench-02-') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })
  return dir
}

/** 建一套临时环境：数据区在 root/host-data 下，待绑定的工程目录在 root/projects 下（不存在，按需创建）。 */
async function setup(t) {
  const root = await tempDir(t)
  const dataDir = path.join(root, 'host-data', 'workbench')
  const projectsRoot = path.join(root, 'projects')
  await fs.mkdir(projectsRoot, { recursive: true })
  const library = createProjectLibrary({ dataDir })
  return { root, dataDir, projectsRoot, library }
}

async function readCatalogJson(library) {
  return JSON.parse(await fs.readFile(library.catalogFile, 'utf8'))
}

async function listTmpFiles(dir) {
  const names = await fs.readdir(dir)
  return names.filter((name) => name.endsWith('.tmp'))
}

test('新建多个工程：各自独立目录、同目录预置文件原样保留、元数据只落工作台数据区', async (t) => {
  const { dataDir, projectsRoot, library } = await setup(t)
  assert.ok(library instanceof ProjectLibrary)
  assert.equal(library.dataDir, path.resolve(dataDir))
  assert.equal(library.catalogFile, path.join(library.dataDir, PROJECT_CATALOG_FILE_NAME))
  assert.equal(library.backupFile, path.join(library.dataDir, PROJECT_CATALOG_BACKUP_FILE_NAME))
  assert.equal(library.stateRoot, path.join(library.dataDir, PROJECT_STATE_DIR_NAME))

  assert.deepEqual(await library.listProjects(), [], '全新数据区首次读取为空列表')

  const freshDiagnostics = await library.diagnoseCatalog()
  assert.equal(freshDiagnostics.status, 'missing')
  assert.equal(freshDiagnostics.projectCount, 0)
  assert.equal(freshDiagnostics.backup.status, 'missing')
  assert.equal(freshDiagnostics.backup.projectCount, null)

  // 工程一：目录不存在 → 创建空目录后绑定
  const alphaDir = path.join(projectsRoot, 'alpha')
  const alpha = await library.createProject({ name: '  万科中心 A 座  ', directory: alphaDir })
  assert.match(alpha.id, /^prj_[0-9a-f]{24}$/)
  assert.equal(alpha.name, '万科中心 A 座')
  assert.equal(alpha.directory, path.resolve(alphaDir))
  assert.equal(alpha.createdAt, alpha.updatedAt)
  assert.ok(Number.isFinite(Date.parse(alpha.createdAt)))
  assert.ok((await fs.stat(alphaDir)).isDirectory(), '不存在的目录应被创建')
  assert.deepEqual(await fs.readdir(alphaDir), [], '新建工程目录保持为空，不写任何元数据')

  // 工程二：已存在的目录只绑定 → 原文件、子目录原样保留
  const betaDir = path.join(projectsRoot, 'beta')
  await fs.mkdir(path.join(betaDir, '原始资料'), { recursive: true })
  const keepFile = path.join(betaDir, '原始资料', 'keep.txt')
  await fs.writeFile(keepFile, '原始内容-不可改动')
  const betaBefore = await fs.stat(keepFile)
  const beta = await library.createProject({ name: 'Beta 工程', directory: betaDir })
  assert.equal(beta.directory, path.resolve(betaDir))
  assert.equal(await fs.readFile(keepFile, 'utf8'), '原始内容-不可改动')
  assert.equal((await fs.stat(keepFile)).mtimeMs, betaBefore.mtimeMs)
  assert.deepEqual(await fs.readdir(betaDir), ['原始资料'], '已存在目录的条目不被增删')
  assert.deepEqual(await fs.readdir(path.join(betaDir, '原始资料')), ['keep.txt'])

  // 元数据只出现在工作台数据区
  const catalog = await readCatalogJson(library)
  assert.equal(catalog.version, PROJECT_CATALOG_SCHEMA_VERSION)
  assert.equal(catalog.projects.length, 2)
  assert.deepEqual(catalog.projects, [alpha, beta])
  assert.deepEqual(await fs.readdir(dataDir), [PROJECT_CATALOG_FILE_NAME, PROJECT_CATALOG_BACKUP_FILE_NAME])
  assert.deepEqual(await fs.readdir(alphaDir), [], '工程目录里没有 projects.json 等元数据')
  await assert.rejects(() => fs.access(path.join(betaDir, PROJECT_CATALOG_FILE_NAME)))

  // listProjects / getProject
  const listed = await library.listProjects()
  assert.deepEqual(listed, [alpha, beta], '按创建顺序返回，不含 mode 等额外字段')
  assert.deepEqual(Object.keys(listed[0]).sort(), ['createdAt', 'directory', 'id', 'name', 'updatedAt'])
  listed[0].name = '被调用方改坏'
  listed.push({ ...alpha, id: 'prj_hacked' })
  assert.deepEqual(await library.listProjects(), [alpha, beta], '返回值是副本，调用方修改不影响库内数据')

  assert.deepEqual(await library.getProject(alpha.id), alpha)
  assert.deepEqual(await library.getProject(beta.id), beta)
  assert.notEqual(alpha.id, beta.id)

  await assert.rejects(() => library.getProject('prj_不存在'), workError('PROJECT_NOT_FOUND'))
  await assert.rejects(() => library.getProject(`prj_${'0'.repeat(24)}`), workError('PROJECT_NOT_FOUND'))
  for (const badId of ['', '   ', '\t', null, undefined, 123, {}]) {
    await assert.rejects(() => library.getProject(badId), workError('INVALID_INPUT', /工程标识/))
  }

  // 不同数据区的库互不可见
  const other = createProjectLibrary({ dataDir: path.join(dataDir, '..', '另一份数据区') })
  assert.deepEqual(await other.listProjects(), [])
  await assert.rejects(() => other.getProject(alpha.id), workError('PROJECT_NOT_FOUND'))

  const healthy = await library.diagnoseCatalog()
  assert.equal(healthy.status, 'ok')
  assert.equal(healthy.projectCount, 2)
  assert.equal(healthy.backup.status, 'ok')
  assert.equal(healthy.backup.projectCount, 2)
  assert.equal(healthy.backup.file, library.backupFile)
})

test('目录绑定：尾斜杠/大小写/正斜杠/相对段均视为同一目录，非法目录明确拒绝且不落空记录', async (t) => {
  const { root, dataDir, projectsRoot, library } = await setup(t)
  const boundDir = path.join(projectsRoot, '已绑定目录')
  await fs.mkdir(boundDir)
  await fs.writeFile(path.join(boundDir, 'unrelated.txt'), '不要动我')
  const first = await library.createProject({ name: '绑定一号', directory: boundDir })

  const aliasInputs = [
    boundDir,
    `${boundDir}${path.sep}`,
    `${boundDir}${path.sep}nested${path.sep}..`,
    `${boundDir}${path.sep}.`,
  ]
  if (IS_WIN) {
    aliasInputs.push(boundDir.toUpperCase(), boundDir.replace(/\\/g, '/'), boundDir.replace(/\\/g, '/') + '/')
  }
  let index = 0
  for (const alias of aliasInputs) {
    index += 1
    await assert.rejects(
      () => library.createProject({ name: `别名重复-${index}`, directory: alias }),
      (error) => {
        assert.equal(error.code, 'DIRECTORY_ALREADY_BOUND')
        assert.equal(error.details.projectId, first.id)
        assert.match(error.message, /已绑定/)
        return true
      },
    )
  }
  assert.equal((await library.listProjects()).length, 1, '被拒绝的绑定不能落进记录')
  assert.equal(await fs.readFile(path.join(boundDir, 'unrelated.txt'), 'utf8'), '不要动我')

  // 已存在但不是文件夹
  const filePath = path.join(projectsRoot, '其实是文件.txt')
  await fs.writeFile(filePath, 'file')
  await assert.rejects(
    () => library.createProject({ name: '拿文件当目录', directory: filePath }),
    (error) => {
      assert.equal(error.code, 'INVALID_INPUT')
      assert.equal(error.details.reason, 'NOT_A_DIRECTORY')
      assert.equal(error.message, '工程目录路径已存在但不是文件夹，不能绑定为工程目录。')
      return true
    },
  )
  assert.equal(await fs.readFile(filePath, 'utf8'), 'file')

  // 相对路径、空、非文本、根目录
  const rootDir = path.parse(root).root
  const badDirectories = [
    ['', /工程目录不能为空/],
    ['   ', /工程目录不能为空/],
    ['relative\\some-dir', /绝对路径/],
    ['some-dir', /绝对路径/],
    ['.', /绝对路径/],
    [null, /必须是文本路径/],
    [undefined, /必须是文本路径/],
    [123, /必须是文本路径/],
    [{}, /必须是文本路径/],
    [`${root}${path.sep}非法\u0000目录`, /控制字符/],
  ]
  for (const [directory, pattern] of badDirectories) {
    await assert.rejects(() => library.createProject({ name: '非法目录测试', directory }), workError('INVALID_INPUT', pattern))
  }
  await assert.rejects(() => fs.access(path.join(process.cwd(), 'relative', 'some-dir')))
  await assert.rejects(() => library.createProject({ name: '根目录', directory: rootDir }), workError('INVALID_INPUT', /根目录/))
  if (IS_WIN) {
    await assert.rejects(() => library.createProject({ name: '非法字符', directory: path.join(projectsRoot, 'bad*name') }), workError('INVALID_INPUT', /不允许的字符/))
    await assert.rejects(() => library.createProject({ name: '非法字符二', directory: path.join(projectsRoot, 'bad|name') }), workError('INVALID_INPUT'))
    await assert.rejects(() => library.createProject({ name: '冒号', directory: 'C:\\foo:bar\\x' }), workError('INVALID_INPUT'))
    await assert.rejects(() => library.createProject({ name: '保留名', directory: path.join(projectsRoot, 'CON') }), workError('INVALID_INPUT', /保留/))
    await assert.rejects(() => library.createProject({ name: '设备路径', directory: `\\\\?\\${path.join(projectsRoot, 'x')}` }), workError('INVALID_INPUT'))
    await assert.rejects(() => library.createProject({ name: '盘符相对', directory: 'C:foo' }), workError('INVALID_INPUT'))
    await assert.rejects(() => library.createProject({ name: '句点结尾', directory: path.join(projectsRoot, 'trailing.') }), workError('INVALID_INPUT'))
  }

  // 工作台自己的数据目录及其子目录不能当工程目录
  await library.createProject({ name: '已存在数据区测试', directory: path.join(projectsRoot, 'ok-placeholder') })
  await assert.rejects(() => library.createProject({ name: '数据区本身', directory: dataDir }), workError('INVALID_INPUT', /工作台自己的数据目录/))
  await assert.rejects(() => library.createProject({ name: '数据区子目录', directory: path.join(dataDir, 'state') }), workError('INVALID_INPUT', /工作台自己的数据目录/))
  await assert.rejects(() => library.createProject({ name: '数据区下级', directory: path.join(dataDir, 'nested', 'deeper') }), workError('INVALID_INPUT'))
  await assert.rejects(() => library.createProject({ name: '数据区别名', directory: `${dataDir}${path.sep}state${path.sep}..` }), workError('INVALID_INPUT'))
  await assert.rejects(() => fs.access(path.join(dataDir, 'state')), '被拒绝的数据区子目录不创建')

  // 入参形状
  for (const input of [null, undefined, 'string', 42, []]) {
    await assert.rejects(() => library.createProject(input), workError('INVALID_INPUT'))
  }
  const afterAll = await library.listProjects()
  assert.deepEqual(afterAll.map((item) => item.name), ['绑定一号', '已存在数据区测试'])
  const onDisk = await readCatalogJson(library)
  assert.deepEqual(onDisk.projects, afterAll, '被拒绝的输入不污染 projects.json')
  assert.equal((await fs.readdir(projectsRoot)).includes('relative'), false)
})

test('名称校验与同名冲突：trim 后存储、空/超长/控制字符拒绝、同名（含大小写）PROJECT_NAME_CONFLICT', async (t) => {
  const { projectsRoot, library } = await setup(t)
  const first = await library.createProject({ name: 'Alpha', directory: path.join(projectsRoot, 'd1') })

  for (const name of ['Alpha', '  Alpha  ', 'alpha', 'ALPHA', 'aLpHa']) {
    await assert.rejects(
      () => library.createProject({ name, directory: path.join(projectsRoot, `dup-${Math.random().toString(16).slice(2)}`) }),
      (error) => {
        assert.equal(error.code, 'PROJECT_NAME_CONFLICT')
        assert.equal(error.details.name, 'Alpha')
        assert.match(error.message, /同名工程/)
        return true
      },
    )
  }
  // 同名冲突时不创建目录、不改动记录
  assert.deepEqual((await fs.readdir(projectsRoot)).sort(), ['d1'])
  assert.equal((await library.listProjects()).length, 1)

  // 非法名称
  const badNames = [
    ['', /不能为空/],
    ['   ', /不能为空/],
    ['\t\n', /不能为空/],
    ['换行\n名字', /控制字符/],
    ['制表\t名字', /控制字符/],
    [123, /必须是文本/],
    [null, /必须是文本/],
    [undefined, /必须是文本/],
    [{ name: 'x' }, /必须是文本/],
    ['x'.repeat(PROJECT_NAME_MAX_LENGTH + 1), /不能超过/],
  ]
  let n = 0
  for (const [name, pattern] of badNames) {
    n += 1
    await assert.rejects(
      () => library.createProject({ name, directory: path.join(projectsRoot, `bad-name-${n}`) }),
      workError('INVALID_INPUT', pattern),
    )
  }
  assert.deepEqual((await fs.readdir(projectsRoot)).sort(), ['d1'], '非法名称不创建目录')

  // 边界：恰好 100 个字符可以；按 Unicode 码点计数
  const maxName = '工'.repeat(PROJECT_NAME_MAX_LENGTH)
  const maxed = await library.createProject({ name: maxName, directory: path.join(projectsRoot, 'd2') })
  assert.equal(maxed.name, maxName)
  assert.equal(Array.from(maxed.name).length, PROJECT_NAME_MAX_LENGTH)
  await assert.rejects(
    () => library.createProject({ name: `${maxName}多`, directory: path.join(projectsRoot, 'd3') }),
    workError('INVALID_INPUT', /不能超过/),
  )

  // 去空白后存储；首尾空白 + 全半角不同的名称不冲突
  const spaced = await library.createProject({ name: '  Beta 工程  ', directory: path.join(projectsRoot, 'd4') })
  assert.equal(spaced.name, 'Beta 工程')
  assert.equal((await library.getProject(first.id)).name, 'Alpha')
  assert.deepEqual((await readCatalogJson(library)).projects.map((p) => p.name), ['Alpha', maxName, 'Beta 工程'])
})

test('持久化与数据区解析：服务重新实例化后记录仍在；dataDir/pluginDataDir/dshHome/DSH_HOME 推导正确', async (t) => {
  const root = await tempDir(t)
  const dataDir = path.join(root, '直接指定')
  const projectsRoot = path.join(root, 'projects')
  await fs.mkdir(projectsRoot)
  const fixedNow = new Date('2026-03-04T05:06:07.000Z')
  const libA = createProjectLibrary({ dataDir, now: () => fixedNow })
  const created = await libA.createProject({ name: '跨实例工程', directory: path.join(projectsRoot, 'p1') })
  assert.equal(created.createdAt, fixedNow.toISOString())
  assert.equal(created.updatedAt, fixedNow.toISOString())
  assert.equal(created.id.length, 'prj_'.length + 24)

  // 重新实例化（无内存共享），记录与时间戳完全一致
  const libB = createProjectLibrary({ dataDir })
  assert.deepEqual(await libB.listProjects(), [created])
  assert.deepEqual(await libB.getProject(created.id), created)
  const second = await libB.createProject({ name: '后来者', directory: path.join(projectsRoot, 'p2') })
  assert.notEqual(second.id, created.id)
  assert.ok(Date.parse(second.createdAt) >= Date.parse(created.createdAt))
  assert.equal((await libA.listProjects()).length, 2, '旧实例再次读取会看到新实例的提交')

  // 不同数据区互不可见
  const libOther = createProjectLibrary({ dataDir: path.join(root, '另一份') })
  assert.deepEqual(await libOther.listProjects(), [])
  await assert.rejects(() => libOther.getProject(created.id), workError('PROJECT_NOT_FOUND'))

  // ---- 数据区推导 ----
  const resolvedDirect = path.join(root, 'x')
  assert.equal(resolveWorkbenchDataDir({ dataDir: resolvedDirect }), path.resolve(resolvedDirect))
  assert.equal(
    resolveWorkbenchDataDir({ dataDir: resolvedDirect, pluginDataDir: path.join(root, 'ignored'), dshHome: path.join(root, 'ignored2'), env: { DSH_HOME: path.join(root, 'ignored3') } }),
    path.resolve(resolvedDirect),
    'dataDir 优先级最高',
  )
  assert.equal(resolveWorkbenchDataDir({ pluginDataDir: path.join(root, 'plugin-data') }), path.join(path.resolve(root, 'plugin-data'), 'workbench'))
  assert.equal(resolveWorkbenchDataDir({ dshHome: path.join(root, 'home-a') }), path.join(path.resolve(root, 'home-a'), 'ntfhjs', 'workbench'))
  assert.equal(resolveWorkbenchDataDir({ env: { DSH_HOME: path.join(root, 'home-b') } }), path.join(path.resolve(root, 'home-b'), 'ntfhjs', 'workbench'))
  assert.equal(
    resolveWorkbenchDataDir({ dshHome: path.join(root, 'home-a'), env: { DSH_HOME: path.join(root, 'home-b') } }),
    path.join(path.resolve(root, 'home-a'), 'ntfhjs', 'workbench'),
    '显式 dshHome 优先于 env',
  )
  assert.equal(resolveWorkbenchDataDir({ env: { DSH_HOME: '   ' } }), path.join(os.homedir(), '.dsh', 'ntfhjs', 'workbench'))
  assert.equal(resolveWorkbenchDataDir({ pluginDataDir: path.join(root, 'p'), env: { DSH_HOME: path.join(root, 'ignored') } }), path.join(path.resolve(root, 'p'), 'workbench'))
  assert.equal(resolveWorkbenchDataDir(), path.join(os.homedir(), '.dsh', 'ntfhjs', 'workbench'), '未给任何选项时按 ~/.dsh 推导，不写死开发机路径')
  assert.throws(() => resolveWorkbenchDataDir({ dataDir: '   ' }), TypeError)
  assert.throws(() => createProjectLibrary({ pluginDataDir: 42 }), TypeError)

  // 以 DSH_HOME 环境变量命名的临时 home：真实落盘位置是 <dshHome>/ntfhjs/workbench
  const tempHome = path.join(root, 'fake-dsh-home')
  const homeLib = createProjectLibrary({ dshHome: tempHome })
  const homeProject = await homeLib.createProject({ name: 'HOME 工程', directory: path.join(projectsRoot, 'home-proj') })
  assert.equal(homeLib.dataDir, path.join(tempHome, 'ntfhjs', 'workbench'))
  assert.equal(homeLib.catalogFile, path.join(tempHome, 'ntfhjs', 'workbench', 'projects.json'))
  assert.ok(JSON.parse(await fs.readFile(homeLib.catalogFile, 'utf8')).projects.some((p) => p.id === homeProject.id))
  assert.equal((await fs.readdir(path.join(projectsRoot, 'home-proj'))).length, 0)

  // 以插件 dataDir（pluginDataDir）传入：落在 <pluginDataDir>/workbench
  const pluginRoot = path.join(root, 'plugin-root')
  const pluginLib = createProjectLibrary({ pluginDataDir: pluginRoot })
  assert.equal(pluginLib.dataDir, path.join(pluginRoot, 'workbench'))
  await pluginLib.createProject({ name: '插件数据根工程', directory: path.join(projectsRoot, 'plugin-proj') })
  assert.ok((await fs.stat(path.join(pluginRoot, 'workbench', 'projects.json'))).isFile())

  // 通过 env 对象传 DSH_HOME（不依赖 process.env）
  const envHome = path.join(root, 'env-home')
  const envLib = createProjectLibrary({ env: { DSH_HOME: envHome } })
  assert.equal(envLib.dataDir, path.join(envHome, 'ntfhjs', 'workbench'))
})

test('并发创建：单实例与双实例同时写都不丢记录、不产生重复 id/目录、不留临时文件；同名/同目录竞争只有一个胜出', async (t) => {
  const { dataDir, projectsRoot, library } = await setup(t)

  // 同一实例并发 12 个
  const created = await Promise.all(
    Array.from({ length: 12 }, (_, i) => library.createProject({ name: `并发-${i}`, directory: path.join(projectsRoot, `single-${i}`) })),
  )
  assert.equal(new Set(created.map((p) => p.id)).size, 12)
  assert.equal(new Set(created.map((p) => p.directory)).size, 12)
  let listed = await library.listProjects()
  assert.equal(listed.length, 12)
  assert.deepEqual(listed.map((p) => p.name), Array.from({ length: 12 }, (_, i) => `并发-${i}`), '按成功提交的顺序追加')
  let onDisk = await readCatalogJson(library)
  assert.equal(onDisk.projects.length, 12)
  const backup = JSON.parse(await fs.readFile(library.backupFile, 'utf8'))
  assert.equal(backup.projects.length, 12)
  for (let i = 0; i < 12; i += 1) assert.ok((await fs.stat(path.join(projectsRoot, `single-${i}`))).isDirectory())
  assert.deepEqual(await listTmpFiles(dataDir), [])

  // 两个实例（同一数据区、无共享内存）交错并发 10 个
  const libA = createProjectLibrary({ dataDir })
  const libB = createProjectLibrary({ dataDir })
  const mixed = await Promise.all(
    Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? libA : libB).createProject({ name: `双实例-${i}`, directory: path.join(projectsRoot, `mixed-${i}`) })),
  )
  assert.equal(new Set(mixed.map((p) => p.id)).size, 10)
  listed = await library.listProjects()
  assert.equal(listed.length, 22)
  assert.equal(new Set(listed.map((p) => p.id)).size, 22)
  assert.deepEqual((await readCatalogJson(library)).projects, listed)
  assert.deepEqual(await listTmpFiles(dataDir), [])

  // 同名竞争（跨实例）：一个成功，一个 PROJECT_NAME_CONFLICT，失败方不创建目录
  const [nameA, nameB] = await Promise.allSettled([
    libA.createProject({ name: '唯一名称', directory: path.join(projectsRoot, 'race-name-a') }),
    libB.createProject({ name: '唯一名称', directory: path.join(projectsRoot, 'race-name-b') }),
  ])
  const nameOk = [nameA, nameB].filter((r) => r.status === 'fulfilled')
  const nameBad = [nameA, nameB].filter((r) => r.status === 'rejected')
  assert.equal(nameOk.length, 1)
  assert.equal(nameBad.length, 1)
  assert.equal(nameBad[0].reason.code, 'PROJECT_NAME_CONFLICT')
  const winnerDir = nameOk[0].value.directory
  const losingDir = winnerDir.endsWith('race-name-a') ? path.join(projectsRoot, 'race-name-b') : path.join(projectsRoot, 'race-name-a')
  await assert.rejects(() => fs.access(losingDir), '失败方不创建目录')
  assert.ok((await fs.stat(winnerDir)).isDirectory())

  // 同目录竞争（跨实例、不同名称）：一个成功，一个 DIRECTORY_ALREADY_BOUND
  const raceDir = path.join(projectsRoot, 'race-dir')
  await fs.mkdir(raceDir)
  const [dirA, dirB] = await Promise.allSettled([
    libA.createProject({ name: '目录竞争甲', directory: raceDir }),
    libB.createProject({ name: '目录竞争乙', directory: raceDir }),
  ])
  const dirOk = [dirA, dirB].filter((r) => r.status === 'fulfilled')
  const dirBad = [dirA, dirB].filter((r) => r.status === 'rejected')
  assert.equal(dirOk.length, 1)
  assert.equal(dirBad.length, 1)
  assert.equal(dirBad[0].reason.code, 'DIRECTORY_ALREADY_BOUND')
  assert.equal(dirBad[0].reason.details.projectId, dirOk[0].value.id)
  assert.equal((await fs.readdir(raceDir)).length, 0, '并发绑定不向已存在目录写入任何东西')

  listed = await library.listProjects()
  assert.equal(listed.length, 24)
  assert.equal(new Set(listed.map((p) => p.id)).size, 24)
  assert.equal(new Set(listed.map((p) => p.directory.toLowerCase())).size, 24)
  onDisk = await readCatalogJson(library)
  assert.deepEqual(onDisk.projects, listed)
})

test('原子写与故障注入：替换前失败 → INTERNAL_ERROR，旧项目库与旧备份完好，无残留临时文件，之后可正常重试', async (t) => {
  const { dataDir, projectsRoot, library } = await setup(t)
  const first = await library.createProject({ name: '稳定的工程', directory: path.join(projectsRoot, 'stable') })
  const beforeText = await fs.readFile(library.catalogFile, 'utf8')
  const beforeBackup = await fs.readFile(library.backupFile, 'utf8')
  assert.equal(beforeBackup, beforeText)

  const hookCalls = []
  const faulty = createProjectLibrary({
    dataDir,
    beforeReplace: (info) => {
      hookCalls.push({ ...info })
      throw new Error('simulated-crash-before-replace')
    },
  })
  const failedDir = path.join(projectsRoot, 'failed-project')
  await assert.rejects(
    () => faulty.createProject({ name: '将失败的工程', directory: failedDir }),
    (error) => {
      assert.ok(error instanceof WorkbenchError)
      assert.equal(error.code, 'INTERNAL_ERROR')
      assert.equal(error.message, '保存工程库失败，原有记录未受破坏。')
      assert.equal(error.details.operation, 'saveCatalog')
      assert.equal(error.details.reason, 'Error')
      return true
    },
  )
  assert.equal(hookCalls.length, 1, '钩子只在主文件替换前被调用一次（备份写入不触发）')
  assert.equal(hookCalls[0].targetPath, library.catalogFile)
  assert.ok(hookCalls[0].tempPath.startsWith(library.catalogFile))
  await assert.rejects(() => fs.access(hookCalls[0].tempPath), '失败后临时文件必须被清理')

  assert.equal(await fs.readFile(library.catalogFile, 'utf8'), beforeText, 'projects.json 保持旧内容')
  assert.equal(await fs.readFile(library.backupFile, 'utf8'), beforeBackup, '备份保持旧内容')
  assert.deepEqual(await listTmpFiles(dataDir), [])
  assert.deepEqual(await library.listProjects(), [first], '失败后仍只有旧记录')
  assert.deepEqual(await readCatalogJson(library), JSON.parse(beforeText))
  // 新目录在提交前已按需创建（留作空目录）；失败不会回滚用户目录
  assert.deepEqual(await fs.readdir(failedDir), [])

  // 钩子不抛出时记录正常提交，且只对主文件调用一次
  const goodCalls = []
  const hookedOk = createProjectLibrary({
    dataDir,
    beforeReplace: async (info) => {
      goodCalls.push(info.targetPath)
      await Promise.resolve()
    },
  })
  const second = await hookedOk.createProject({ name: '重试成功', directory: path.join(projectsRoot, 'retry-ok') })
  assert.deepEqual(goodCalls, [library.catalogFile])
  assert.deepEqual((await library.listProjects()).map((p) => p.name), ['稳定的工程', '重试成功'])
  assert.equal((await readCatalogJson(library)).projects.length, 2)
  assert.deepEqual((await readCatalogJson(library)).projects[1], second)
  assert.equal(await fs.readFile(library.backupFile, 'utf8'), await fs.readFile(library.catalogFile, 'utf8'))
  assert.deepEqual(await listTmpFiles(dataDir), [])

  // 备份写失败只记告警、不影响已提交结果（制造 backups 位置的写失败：让备份路径变成目录）
  const warnings = []
  const libForBackupFail = createProjectLibrary({ dataDir, logger: { warn: (...args) => warnings.push(args.join(' ')) } })
  await fs.rm(library.backupFile, { force: true })
  // 用一个同名目录顶替 projects.json.bak，模拟备份写入持续失败
  await fs.mkdir(library.backupFile)
  const third = await libForBackupFail.createProject({ name: '备份失败但提交成功', directory: path.join(projectsRoot, 'backup-fail') })
  assert.equal((await library.listProjects()).length, 3)
  assert.equal((await library.getProject(third.id)).name, '备份失败但提交成功')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /项目库备份写入失败/)
  assert.deepEqual((await readCatalogJson(library)).projects[2], third)
})

test('损坏诊断与显式恢复：坏 JSON/结构非法 → STORAGE_CORRUPT（不误判为空、不改文件）；从 .bak 恢复并隔离损坏副本', async (t) => {
  const { dataDir, projectsRoot, library } = await setup(t)
  const p1 = await library.createProject({ name: '科室一', directory: path.join(projectsRoot, 'p1') })
  const p2 = await library.createProject({ name: '科室二', directory: path.join(projectsRoot, 'p2') })
  const goodCatalog = await fs.readFile(library.catalogFile, 'utf8')
  const goodBackup = await fs.readFile(library.backupFile, 'utf8')
  assert.equal(goodBackup, goodCatalog)

  // ---- 1) 坏 JSON ----
  const corruptText = '{ 这不是合法的 JSON 项目库…\n'
  await fs.writeFile(library.catalogFile, corruptText, 'utf8')
  for (const call of [() => library.listProjects(), () => library.getProject(p1.id), () => library.createProject({ name: '损坏时的新工程', directory: path.join(projectsRoot, 'during-corrupt') })]) {
    await assert.rejects(call, (error) => {
      assert.ok(error instanceof WorkbenchError)
      assert.equal(error.code, 'STORAGE_CORRUPT')
      assert.match(error.message, /已损坏|无法读取/)
      assert.match(error.message, /已停止读取并保留原文件/)
      assert.equal(error.details.store, PROJECT_CATALOG_FILE_NAME)
      assert.equal(error.details.backupFile, PROJECT_CATALOG_BACKUP_FILE_NAME)
      assert.equal(error.details.backupAvailable, true)
      assert.equal(typeof error.details.reason, 'string')
      assert.ok(error.details.reason.length > 0)
      return true
    })
  }
  assert.equal(await fs.readFile(library.catalogFile, 'utf8'), corruptText, '读取/创建失败都不能改写损坏的原文件')
  await assert.rejects(() => fs.access(path.join(projectsRoot, 'during-corrupt')), '损坏时 createProject 拒绝创建目录')

  const diagnosed = await library.diagnoseCatalog()
  assert.equal(diagnosed.dataDir, library.dataDir)
  assert.equal(diagnosed.catalogFile, library.catalogFile)
  assert.equal(diagnosed.status, 'corrupt')
  assert.equal(diagnosed.projectCount, null)
  assert.equal(typeof diagnosed.reason, 'string')
  assert.equal(diagnosed.backup.status, 'ok')
  assert.equal(diagnosed.backup.projectCount, 2)
  assert.equal(diagnosed.backup.file, library.backupFile)

  const restored = await library.restoreCatalogFromBackup()
  assert.equal(restored.restored, true)
  assert.equal(restored.reason, 'restored-from-backup')
  assert.equal(restored.projectCount, 2)
  assert.match(restored.quarantinedFile, /^backups\/projects\.corrupt-.+\.json$/)
  const quarantinePath = path.join(dataDir, ...restored.quarantinedFile.split('/'))
  assert.equal(await fs.readFile(quarantinePath, 'utf8'), corruptText, '损坏副本被原样隔离保存')
  assert.deepEqual(await library.listProjects(), [p1, p2], '恢复后记录完整')
  assert.deepEqual(await library.getProject(p2.id), p2)
  assert.equal(await fs.readFile(library.catalogFile, 'utf8'), goodCatalog)
  const afterRestore = await library.diagnoseCatalog()
  assert.equal(afterRestore.status, 'ok')
  assert.equal(afterRestore.backup.status, 'ok')
  assert.equal(afterRestore.projectCount, 2)

  // 健康时再调 restore：不动作、不产生新隔离副本
  const backupDir = path.join(dataDir, 'backups')
  const quarantinedBefore = await fs.readdir(backupDir)
  const noop = await library.restoreCatalogFromBackup()
  assert.deepEqual(noop, { restored: false, reason: 'catalog-healthy', projectCount: 2 })
  assert.deepEqual(await fs.readdir(backupDir), quarantinedBefore)

  // ---- 2) 结构非法（能解析但不满足记录约束）同样归为 corrupt ----
  const structuralBad = JSON.stringify({
    version: 1,
    projects: [
      p1,
      { ...p2, directory: 'relative-not-absolute' },
      { id: 'same-id', name: 'X', directory: path.join(projectsRoot, 'other'), createdAt: p1.createdAt, updatedAt: p1.updatedAt, extra: 'ignored' },
      { id: 'bad id', name: 'Y', directory: path.join(projectsRoot, 'other2'), createdAt: p1.createdAt, updatedAt: p1.updatedAt },
      'not-a-record',
    ],
  })
  await fs.writeFile(library.catalogFile, structuralBad, 'utf8')
  await assert.rejects(() => library.listProjects(), workError('STORAGE_CORRUPT', /已损坏/))
  assert.equal((await library.diagnoseCatalog()).status, 'corrupt')

  // 版本不对/缺字段
  for (const bad of [
    JSON.stringify({ version: 99, projects: [] }),
    JSON.stringify({ version: 1 }),
    JSON.stringify({ version: 1, projects: 'no' }),
    JSON.stringify([1, 2, 3]),
    JSON.stringify({ version: 1, projects: [{ ...p1, name: '' }] }),
    JSON.stringify({ version: 1, projects: [{ ...p1, createdAt: '不是时间' }] }),
    JSON.stringify({ version: 1, projects: [{ ...p1 }, { ...p2, directory: p1.directory }] }),
    JSON.stringify({ version: 1, projects: [{ ...p1 }, { ...p2, name: p1.name }] }),
  ]) {
    await fs.writeFile(library.catalogFile, bad, 'utf8')
    await assert.rejects(() => library.listProjects(), workError('STORAGE_CORRUPT'))
  }
  // 恢复到健康状态
  assert.equal((await library.restoreCatalogFromBackup()).restored, true)
  assert.deepEqual(await library.listProjects(), [p1, p2])

  // ---- 3) 主文件缺失：不动作、不凭空造数据 ----
  const freshLib = createProjectLibrary({ dataDir: path.join(dataDir, '..', 'fresh-empty') })
  const missingResult = await freshLib.restoreCatalogFromBackup()
  assert.deepEqual(missingResult, { restored: false, reason: 'catalog-missing', projectCount: 0 })
  assert.deepEqual(await freshLib.listProjects(), [])

  // ---- 4) 备份缺失 ----
  const noBackup = createProjectLibrary({ dataDir: path.join(dataDir, '..', 'no-backup') })
  await noBackup.createProject({ name: '有备份时创建的工程', directory: path.join(projectsRoot, 'nb-1') })
  await fs.rm(noBackup.backupFile)
  const nbCorrupt = '{"version":1,"projects":'
  await fs.writeFile(noBackup.catalogFile, nbCorrupt, 'utf8')
  await assert.rejects(() => noBackup.listProjects(), (error) => {
    assert.equal(error.code, 'STORAGE_CORRUPT')
    assert.equal(error.details.backupAvailable, false)
    return true
  })
  const nbDiag = await noBackup.diagnoseCatalog()
  assert.equal(nbDiag.status, 'corrupt')
  assert.equal(nbDiag.backup.status, 'missing')
  await assert.rejects(() => noBackup.restoreCatalogFromBackup(), (error) => {
    assert.equal(error.code, 'STORAGE_CORRUPT')
    assert.equal(error.details.backupAvailable, false)
    assert.match(error.details.recoveryFailure, /读取备份失败/)
    assert.match(error.message, /无法自动恢复/)
    return true
  })
  assert.equal(await fs.readFile(noBackup.catalogFile, 'utf8'), nbCorrupt, '恢复失败不改动原文件')
  assert.deepEqual(await readdirSafe(path.join(noBackup.dataDir, 'backups')), [], '备份不可用时不做隔离复制/恢复')

  // ---- 5) 备份同样损坏 ----
  const badBackup = createProjectLibrary({ dataDir: path.join(dataDir, '..', 'bad-backup') })
  await badBackup.createProject({ name: '备份也坏的工程', directory: path.join(projectsRoot, 'bb-1') })
  const bbCorrupt = 'not-json-at-all'
  await fs.writeFile(badBackup.catalogFile, bbCorrupt, 'utf8')
  await fs.writeFile(badBackup.backupFile, '{坏了', 'utf8')
  await assert.rejects(() => badBackup.listProjects(), (error) => {
    assert.equal(error.code, 'STORAGE_CORRUPT')
    assert.equal(error.details.backupAvailable, false)
    assert.equal(typeof error.details.backupReason, 'string')
    return true
  })
  const bbDiag = await badBackup.diagnoseCatalog()
  assert.equal(bbDiag.backup.status, 'corrupt')
  await assert.rejects(() => badBackup.restoreCatalogFromBackup(), (error) => {
    assert.equal(error.code, 'STORAGE_CORRUPT')
    assert.match(error.details.recoveryFailure, /备份文件也无法解析/)
    return true
  })
  assert.equal(await fs.readFile(badBackup.catalogFile, 'utf8'), bbCorrupt)
})

async function readdirSafe(dir) {
  try {
    return await fs.readdir(dir)
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

test('项目状态作用域：projectScope 隔离读写、并发 updateJson 不丢增量、故障注入与非法文件名拒绝、坏状态报 STORAGE_CORRUPT', async (t) => {
  const { dataDir, projectsRoot, library } = await setup(t)
  const p1 = await library.createProject({ name: '作用域甲', directory: path.join(projectsRoot, 'scope-a') })
  const p2 = await library.createProject({ name: '作用域乙', directory: path.join(projectsRoot, 'scope-b') })

  await assert.rejects(() => library.projectScope('prj_不存在'), workError('PROJECT_NOT_FOUND'))
  await assert.rejects(() => library.projectScope(''), workError('INVALID_INPUT', /工程标识/))
  await assert.rejects(() => library.projectScope(42), workError('INVALID_INPUT'))

  const scope1 = await library.projectScope(p1.id)
  const scope2 = await library.projectScope(p2.id)
  assert.equal(scope1.projectId, p1.id)
  assert.equal(scope2.projectId, p2.id)
  assert.equal(scope1.directory, path.join(library.stateRoot, p1.id))
  assert.equal(scope2.directory, path.join(library.stateRoot, p2.id))
  assert.notEqual(scope1.directory, scope2.directory)
  assert.ok(scope1.directory.startsWith(library.dataDir + path.sep), '状态目录在工作台数据区之下')
  assert.equal(scope1.filePath('progress.json'), path.join(scope1.directory, 'progress.json'))

  // 未调用 ensureDirectory 前 readJson 也是安全的 undefined
  assert.equal(await scope1.readJson('progress.json'), undefined)
  // ensureDirectory 创建该项目的状态目录
  const ensured = await scope1.ensureDirectory()
  assert.equal(ensured, scope1.directory)
  assert.ok((await fs.stat(scope1.directory)).isDirectory())
  assert.ok((await fs.stat(scope2.directory).catch(() => null)) === null, '另一个项目还没有状态目录')
  await assert.rejects(() => fs.access(path.join(scope1.directory, 'nonexistent')))

  await assert.rejects(() => scope1.readJson('..\\escape.json'), workError('INVALID_INPUT'))
  await assert.rejects(() => scope1.readJson('../escape.json'), workError('INVALID_INPUT'))

  // writeJson / readJson / deleteJson
  const state = { currentStageId: 'load_params', completed: ['project_prep'], nested: { n: 1, list: ['a', 'b'] } }
  assert.equal(await scope1.writeJson('progress.json', state), undefined)
  assert.deepEqual(await scope1.readJson('progress.json'), state)
  assert.deepEqual(await fs.readdir(scope1.directory), ['progress.json'])
  assert.deepEqual(await fs.readdir(p1.directory), [], '状态文件不写进用户工程目录')
  assert.deepEqual(
    (await fs.readdir(library.dataDir)).sort(),
    [PROJECT_CATALOG_BACKUP_FILE_NAME, PROJECT_CATALOG_FILE_NAME, PROJECT_STATE_DIR_NAME].sort(),
    '数据区顶层为项目库主文件、备份与 state 目录',
  )

  // 项目间隔离
  assert.equal(await scope2.readJson('progress.json'), undefined)
  await scope2.writeJson('progress.json', { currentStageId: 'envelope_params' })
  assert.deepEqual(await scope1.readJson('progress.json'), state)
  assert.deepEqual(await scope2.readJson('progress.json'), { currentStageId: 'envelope_params' })

  // 覆盖写 + 坏文件名
  await scope1.writeJson('progress.json', { ...state, currentStageId: 'finish' })
  assert.equal((await scope1.readJson('progress.json')).currentStageId, 'finish')
  await scope1.writeJson('progress.json', state)

  const badNames = ['', ' ', 'progress.json ', ' progress.json', '.', '..', '../x.json', '..\\x.json', 'sub/x.json', 'sub\\x.json', '/abs.json', 'C:\\abs.json', 'a\u0000b.json', 'a\nb.json', 'bad:name.json', 'bad*name.json', 'name.', 'name ', 'CON', 'nul.json', 'x'.repeat(121)]
  for (const name of badNames) {
    await assert.rejects(() => scope1.writeJson(name, { x: 1 }), workError('INVALID_INPUT'), `文件名 ${JSON.stringify(name)} 应被拒绝`)
    await assert.rejects(() => scope1.readJson(name), workError('INVALID_INPUT'))
    await assert.rejects(() => scope1.deleteJson(name), workError('INVALID_INPUT'))
    assert.throws(() => scope1.filePath(name), workError('INVALID_INPUT'))
  }
  // 路径穿越尝试没有在作用域外留下文件
  assert.deepEqual((await fs.readdir(scope1.directory)).sort(), ['progress.json'])
  assert.equal(await fs.stat(path.join(library.dataDir, 'x.json')).catch(() => null), null)
  await assert.rejects(() => fs.access(path.join(library.dataDir, 'state', 'x.json')))

  // 不可序列化值 → INVALID_INPUT，且旧内容保持
  const cyclic = { name: 'cyclic' }
  cyclic.self = cyclic
  for (const badValue of [undefined, () => {}, 10n, cyclic, Symbol('s')]) {
    await assert.rejects(() => scope1.writeJson('progress.json', badValue), workError('INVALID_INPUT'), `不可序列化值 ${typeof badValue} 应被拒绝`)
  }
  assert.deepEqual(await scope1.readJson('progress.json'), state, '序列化失败不破坏旧状态')

  // ---- updateJson：同一 scope 并发 10 次 ----
  await scope1.writeJson('counter.json', { count: 0 })
  await Promise.all(
    Array.from({ length: 10 }, () =>
      scope1.updateJson('counter.json', async (current) => {
        await new Promise((resolve) => setTimeout(resolve, 2))
        return { count: (current?.count ?? 0) + 1 }
      }),
    ),
  )
  assert.deepEqual(await scope1.readJson('counter.json'), { count: 10 })

  // ---- updateJson：两个不同 library 实例的 scope，针对同一文件并发 10 次 ----
  const libB = createProjectLibrary({ dataDir })
  const scope1B = await libB.projectScope(p1.id)
  assert.equal(scope1B.directory, scope1.directory)
  const updater = (current) => ({ count: (current?.count ?? 0) + 1 })
  await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? scope1 : scope1B).updateJson('counter.json', updater)))
  assert.deepEqual(await scope1.readJson('counter.json'), { count: 20 })
  // 首次 update（current === undefined）
  const firstValue = await scope1.updateJson('brand-new.json', (current) => {
    assert.equal(current, undefined)
    return { created: true }
  })
  assert.deepEqual(firstValue, { created: true })
  assert.deepEqual(await scope1.readJson('brand-new.json'), { created: true })
  // 非函数 updater
  await assert.rejects(() => scope1.updateJson('counter.json', 'not-a-function'), workError('INVALID_INPUT'))
  // updater 抛错：普通异常包成 INTERNAL_ERROR 且不写盘；WorkbenchError 原样上抛；锁随后仍可用
  await assert.rejects(
    () => scope1.updateJson('counter.json', () => { throw new Error('updater-boom') }),
    (error) => {
      assert.ok(error instanceof WorkbenchError)
      assert.equal(error.code, 'INTERNAL_ERROR')
      assert.equal(error.message, '更新项目工作台状态失败，原有状态未被破坏。')
      assert.equal(error.details.store, 'project-state')
      assert.equal(error.details.projectId, p1.id)
      assert.equal(error.details.file, 'counter.json')
      assert.equal(error.details.reason, 'Error')
      return true
    },
  )
  await assert.rejects(
    async () => scope1.updateJson('counter.json', async () => { throw new WorkbenchError('INVALID_INPUT', '上层业务拒绝') }),
    (error) => error instanceof WorkbenchError && error.code === 'INVALID_INPUT' && error.message === '上层业务拒绝',
  )
  assert.deepEqual(await scope1.readJson('counter.json'), { count: 20 }, 'updater 抛错不能改动旧状态')
  assert.deepEqual(await scope1.updateJson('counter.json', updater), { count: 21 }, 'updater 抛错后锁必须释放')
  assert.deepEqual(await scope1.updateJson('counter.json', () => ({ count: 20 })), { count: 20 })

  // ---- 故障注入：状态文件替换前失败 → INTERNAL_ERROR、旧状态与旧 JSON 保持、无临时文件 ----
  const faulty = createProjectLibrary({ dataDir, beforeReplace: () => { throw new Error('inject-state-failure') } })
  const faultyScope = await faulty.projectScope(p1.id)
  await assert.rejects(
    () => faultyScope.writeJson('progress.json', { corrupted: true }),
    (error) => {
      assert.ok(error instanceof WorkbenchError)
      assert.equal(error.code, 'INTERNAL_ERROR')
      assert.equal(error.message, '写入项目工作台状态失败，原有状态未被破坏。')
      assert.equal(error.details.store, 'project-state')
      assert.equal(error.details.projectId, p1.id)
      assert.equal(error.details.file, 'progress.json')
      assert.equal(error.details.reason, 'Error')
      return true
    },
  )
  assert.deepEqual(await scope1.readJson('progress.json'), state, '失败的写入不能破坏旧状态')
  assert.deepEqual(await listTmpFiles(scope1.directory), [])
  await assert.rejects(() => faultyScope.updateJson('counter.json', (c) => ({ count: (c?.count ?? 0) + 1 })), workError('INTERNAL_ERROR'))
  assert.deepEqual(await scope1.readJson('counter.json'), { count: 20 })
  // 故障库仍可读取、删除
  assert.deepEqual(await faultyScope.readJson('counter.json'), { count: 20 })

  // ---- 坏状态 JSON → STORAGE_CORRUPT（不清空、不删除）；deleteJson 可移除后再读为 undefined ----
  await fs.writeFile(scope1.filePath('broken.json'), '{ 这不是 JSON', 'utf8')
  await assert.rejects(() => scope1.readJson('broken.json'), (error) => {
    assert.equal(error.code, 'STORAGE_CORRUPT')
    assert.match(error.message, /该项目的工作台状态数据已损坏/)
    assert.equal(error.details.store, 'project-state')
    assert.equal(error.details.projectId, p1.id)
    assert.equal(error.details.file, 'broken.json')
    return true
  })
  await assert.rejects(() => scope1.updateJson('broken.json', () => ({ fixed: true })), workError('STORAGE_CORRUPT'))
  assert.equal(await fs.readFile(scope1.filePath('broken.json'), 'utf8'), '{ 这不是 JSON', '损坏状态不被静默覆盖')

  // deleteJson
  assert.equal(await scope1.deleteJson('brand-new.json'), true)
  assert.equal(await scope1.readJson('brand-new.json'), undefined)
  assert.equal(await scope1.deleteJson('brand-new.json'), false)
  assert.equal(await scope1.deleteJson('never-existed.json'), false)
  assert.equal(await scope1.deleteJson('broken.json'), true)
  assert.equal(await scope1.readJson('broken.json'), undefined)

  // UTF-8 BOM 的状态文件仍可读
  await fs.writeFile(scope1.filePath('bom.json'), '\uFEFF{"from":"notepad"}', 'utf8')
  assert.deepEqual(await scope1.readJson('bom.json'), { from: 'notepad' })
  // 非对象 JSON 也可存储/读出（数组、null、数字）
  await scope1.writeJson('array.json', [1, 2, 3])
  assert.deepEqual(await scope1.readJson('array.json'), [1, 2, 3])
  await scope1.writeJson('null.json', null)
  assert.equal(await scope1.readJson('null.json'), null)
  await scope1.writeJson('number.json', 0)
  assert.equal(await scope1.readJson('number.json'), 0)

  // 项目目录里没有任何状态/元数据文件
  assert.deepEqual(await fs.readdir(p1.directory), [])
  assert.deepEqual(await fs.readdir(p2.directory), [])
  // 所有状态都位于各自作用域
  assert.ok((await fs.readdir(scope1.directory)).includes('progress.json'))
  assert.deepEqual(await fs.readdir(scope2.directory), ['progress.json'])

  // 作用域仅属于已存在项目：若项目不在目录里（伪造 projectId 的目录不会被服务使用）
  await assert.rejects(() => library.projectScope(`${p1.id}-forged`), workError('PROJECT_NOT_FOUND'))
})

test('HTTP 集成：把项目库装配进 01 宿主桥后，createProject/listProjects/getProject 经 RPC 工作并按契约映射错误', async (t) => {
  const { dataDir, projectsRoot, library } = await setup(t)
  const routes = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {
          const index = routes.indexOf(route)
          if (index >= 0) routes.splice(index, 1)
        }
      },
    },
  }
  const backend = {
    listProjects: () => library.listProjects(),
    createProject: (input) => library.createProject(input),
    getProject: (projectId) => library.getProject(projectId),
  }
  const installation = installWorkbenchHost(ctx, { backend })
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, '/__ntfhjs/workbench/rpc')
  const server = await startRpcServer(routes[0].handler)
  const rpc = async (method, ...params) => {
    const response = await server.rpc({ method, params })
    return { status: response.status, body: await response.json() }
  }
  try {
    const empty = await rpc('listProjects')
    assert.equal(empty.status, 200)
    assert.deepEqual(empty.body, { ok: true, value: [] })

    const httpDir = path.join(projectsRoot, 'http-project')
    const created = await rpc('createProject', { name: 'HTTP 工程', directory: httpDir })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    assert.equal(created.body.ok, true)
    assert.match(created.body.value.id, /^prj_[0-9a-f]{24}$/)
    assert.equal(created.body.value.name, 'HTTP 工程')
    assert.equal(created.body.value.directory, path.resolve(httpDir))
    assert.equal(created.body.value.mode, undefined)
    assert.ok((await fs.stat(httpDir)).isDirectory())
    const projectId = created.body.value.id

    const listed = await rpc('listProjects')
    assert.equal(listed.status, 200)
    assert.equal(listed.body.ok, true)
    assert.deepEqual(listed.body.value, [created.body.value])

    const got = await rpc('getProject', projectId)
    assert.equal(got.status, 200)
    assert.deepEqual(got.body, { ok: true, value: created.body.value })

    // 同名冲突 → 400 + PROJECT_NAME_CONFLICT
    const conflict = await rpc('createProject', { name: 'HTTP 工程', directory: path.join(projectsRoot, 'http-project-2') })
    assert.equal(conflict.status, 400)
    assert.equal(conflict.body.ok, false)
    assert.equal(conflict.body.error.code, 'PROJECT_NAME_CONFLICT')
    assert.match(conflict.body.error.message, /同名工程/)
    await assert.rejects(() => fs.access(path.join(projectsRoot, 'http-project-2')), '冲突请求不产生目录')

    // 同目录重复绑定 → 400 + DIRECTORY_ALREADY_BOUND
    const sameDir = await rpc('createProject', { name: '别名工程', directory: `${httpDir}${path.sep}` })
    assert.equal(sameDir.status, 400)
    assert.equal(sameDir.body.error.code, 'DIRECTORY_ALREADY_BOUND')

    // 非法目录/非法名称 → INVALID_INPUT
    const invalidDir = await rpc('createProject', { name: '相对目录', directory: 'relative\\x' })
    assert.equal(invalidDir.status, 400)
    assert.equal(invalidDir.body.error.code, 'INVALID_INPUT')
    const invalidName = await rpc('createProject', { name: '   ', directory: path.join(projectsRoot, 'http-project-3') })
    assert.equal(invalidName.status, 400)
    assert.equal(invalidName.body.error.code, 'INVALID_INPUT')
    assert.match(invalidName.body.error.message, /不能为空/)

    // 找不到工程 → PROJECT_NOT_FOUND
    const notFound = await rpc('getProject', 'prj_not_exist')
    assert.equal(notFound.status, 400)
    assert.equal(notFound.body.ok, false)
    assert.equal(notFound.body.error.code, 'PROJECT_NOT_FOUND')

    // 记录真实落盘在工作台数据区，而不是工程目录或别处
    const onDisk = JSON.parse(await fs.readFile(path.join(dataDir, PROJECT_CATALOG_FILE_NAME), 'utf8'))
    assert.equal(onDisk.version, PROJECT_CATALOG_SCHEMA_VERSION)
    assert.deepEqual(onDisk.projects, [created.body.value])
    assert.deepEqual(await fs.readdir(httpDir), [])
  } finally {
    await server.close()
    installation.dispose()
  }
  assert.equal(routes.length, 0, 'dispose 后路由应被撤销')
})
