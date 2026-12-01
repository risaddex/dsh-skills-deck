/**
 * tests/verify-capability-register.ts —— 能力登记三处对齐门禁（#1172）
 *
 * 门禁归属: src/tracker/contract/capability-answer.ts
 * 门禁归属: src/tracker/rooms/github/support/capability-register.ts
 * 门禁归属: src/tracker/rooms/markdown/capability-register.ts
 * 门禁归属: src/tracker/rooms/gitlab/support/capability-register.ts
 * 门禁归属: src/tracker/rooms/linear/capability-register.ts
 * 门禁归属: docs/tracker
 *
 * 这个门禁回答的问题：「一条能力在一个后端上的归宿，三处记的是不是同一件事。」三处指：
 *   一、数据（真源）—— `src/tracker/rooms/<后端>/capability-register.ts`；
 *   二、给人读的表（视图）—— `docs/tracker/capability-<后端>.md` 里那两张表；
 *   三、实现面的成员集合 —— 各房文件里的 `XBackendMembers`，它由数据推出来（编译期管，见各房注释）。
 *
 * 为什么要它：2026-10-14 之前，同一件事在 md 表里写「当前不支持、未来会开发」，在契约注释里写
 * 「没有本地文件可放」，两句互相矛盾，改文档全靠人记得。现在分类只有数据一份真源，这个门禁逐条
 * 比对 md 表：改了一边不改另一边，它当场红，并指出是哪一行。
 *
 * 顺带守两条纪律：
 *   - `planned`（未来会开发）必须写清承接票号 —— 没有承接人的「未来会开发」就是没人管的欠账；
 *   - 登记数据不许被运行时代码 import（G5：能力只能调用即知，不许查表）。所以 src/ 下引用它的地方
 *     只许写 `import type`，扫出一句值引用就红（转译后不留引用，运行时的包里也就不会加载它）。
 *
 * 用法：node --import ./scripts/ts-hook.mts tests/verify-capability-register.ts
 *       （挂在验证链上跑时钩子由链条自己挂，见 scripts/verify-chain.ts）
 */
import fs from 'node:fs'
import path from 'node:path'
import url from 'node:url'

import { OPERATIONS, LOCATORS } from '../src/tracker/contract/operations-catalog.js'
import { GITHUB_CAPABILITY_REGISTER } from '../src/tracker/rooms/github/support/capability-register.js'
import { MARKDOWN_CAPABILITY_REGISTER } from '../src/tracker/rooms/markdown/capability-register.js'
import { GITLAB_CAPABILITY_REGISTER } from '../src/tracker/rooms/gitlab/support/capability-register.js'
import { LINEAR_CAPABILITY_REGISTER } from '../src/tracker/rooms/linear/capability-register.js'
// 读表那几件（四个档位词、表头与表身的对账、两种语言的括号与分隔符）住在 tests/lib：它们只解析文本，
// 与「哪几家后端、各自哪个文件」无关，分出去也是为了本文件不越过提交前的体积上限（#90）。
import { CATALOG, LOCATOR_LABELS, TIER_OF_LABEL, headingProblems, readMdTable } from './lib/capability-register-md.ts'
import type { RegisterView } from './lib/capability-register-md.ts'

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..')

/** 每一家的两张表叫什么。中文表与非中文表各有自己的标题词，所以标题跟着表走，不写死在判据里。 */
type TableTitles = { readonly operations: string; readonly locators: string }

/** 三张中文表沿用它们一直用的两个标题词。 */
const ZH_TITLES: TableTitles = { operations: '操作', locators: '定位口' }

const BACKENDS: { readonly id: string; readonly register: RegisterView; readonly md: string; readonly room: string; readonly titles?: TableTitles }[] = [
  { id: 'github', register: GITHUB_CAPABILITY_REGISTER, md: 'docs/tracker/capability-github.md', room: 'src/tracker/rooms/github/room/backend.ts' },
  { id: 'markdown', register: MARKDOWN_CAPABILITY_REGISTER, md: 'docs/tracker/capability-markdown.md', room: 'src/tracker/rooms/markdown/index.ts' },
  { id: 'gitlab', register: GITLAB_CAPABILITY_REGISTER, md: 'docs/tracker/capability-gitlab.md', room: 'src/tracker/rooms/gitlab/index.ts' },
  // #90：Linear 是最后一家有登记表的房间。它的表按 ADR 20261113 用英语写，所以这里有英语的档位词、
  // 英语的标题词和半角括号；三张中文表一个字都不用动（`titles` 省略就是中文那套）。
  {
    id: 'linear',
    register: LINEAR_CAPABILITY_REGISTER,
    md: 'docs/tracker/capability-linear.md',
    room: 'src/tracker/rooms/linear/index.ts',
    titles: { operations: 'Operations', locators: 'Locators' },
  },
]

let failed = false
const check = (ok: boolean, msg: string) => {
  console.log((ok ? '  PASS ' : '  FAIL ') + msg)
  if (!ok) failed = true
}
const NOTHING = '（没有）'


/** 递归收 src/ 下的 .ts 文件（登记数据自己不算「引用它」）。 */
function listSrcTs(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) { out.push(...listSrcTs(abs)); continue }
    if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) out.push(abs)
  }
  return out.sort()
}

console.log('能力登记三处对齐门禁（数据 ↔ 给人读的表 ↔ 实现面成员集合）')

for (const backend of BACKENDS) {
  const dataNames = Object.keys(backend.register)
  const mdText = fs.readFileSync(path.join(ROOT, backend.md), 'utf8')
  const mdRows = readMdTable(mdText)
  const mdNames = mdRows.map((r) => r.name)

  // —— 一、登记数据本身：27 条齐全、与名录同集（类型层已经管住，这里是运行时的第二道）——
  const dataMissing = CATALOG.filter((n) => !dataNames.includes(n))
  const dataExtra = dataNames.filter((n) => !CATALOG.includes(n))
  check(
    dataMissing.length === 0 && dataExtra.length === 0 && dataNames.length === CATALOG.length,
    backend.id + ' 的登记数据 27 条齐全、与名录同集（共 ' + dataNames.length + ' 条；缺 ' +
      (dataMissing.length ? dataMissing.join('、') : NOTHING) + '；多 ' + (dataExtra.length ? dataExtra.join('、') : NOTHING) + '）',
  )

  // —— 二、md 表与数据逐条一致：名字两个方向 + 档位逐行 ——
  const mdMissing = CATALOG.filter((n) => !mdNames.includes(n))
  const mdDuplicate = mdNames.filter((n, i) => mdNames.indexOf(n) !== i)
  const tierMismatch: string[] = []
  const unknownLabel: string[] = []
  for (const row of mdRows) {
    const tier = TIER_OF_LABEL[row.label]
    if (!tier) { unknownLabel.push(row.name + ' → 「' + row.label + '」'); continue }
    if (tier !== backend.register[row.name].tier) {
      tierMismatch.push(row.name + '：表里写「' + row.label + '」，数据里是 ' + backend.register[row.name].tier)
    }
  }
  const mdOk = mdMissing.length === 0 && mdDuplicate.length === 0 && tierMismatch.length === 0 && unknownLabel.length === 0
  check(
    mdOk,
    backend.md + ' 与登记数据逐条一致（' + mdRows.length + ' 行；' +
      (mdMissing.length ? '表里缺：' + mdMissing.join('、') + '；' : '') +
      (mdDuplicate.length ? '表里重复：' + mdDuplicate.join('、') + '；' : '') +
      (tierMismatch.length ? '档位不符：' + tierMismatch.join('；') + '；' : '') +
      (unknownLabel.length ? '不认识的说法：' + unknownLabel.join('；') + '；' : '') +
      (mdOk ? '两处同集、逐行同档位' : '把两边改成同一件事再提交') + '）',
  )

  // —— 三、两张表的表头数字与表身一致（#1456：表头是总账，最容易与表身脱节）——
  const titles = backend.titles || ZH_TITLES
  const opHeadingProblems = headingProblems(mdText, OPERATIONS, titles.operations)
  const locHeadingProblems = headingProblems(mdText, LOCATORS, titles.locators, LOCATOR_LABELS)
  check(
    opHeadingProblems.length === 0 && locHeadingProblems.length === 0,
    backend.md + ' 两张表的表头数字与表身一致（操作 ' + OPERATIONS.length + ' 条、定位口 ' + LOCATORS.length + ' 条）' +
      (opHeadingProblems.length ? '（操作表头：' + opHeadingProblems.join('；') + '）' : '') +
      (locHeadingProblems.length ? '（定位口表头：' + locHeadingProblems.join('；') + '）' : ''),
  )

  // —— 四、`planned` 必须写清承接票号 ——
  const plannedNoTicket = dataNames.filter((n) => backend.register[n].tier === 'planned' && !String(backend.register[n].ticket || '').trim())
  const planned = dataNames.filter((n) => backend.register[n].tier === 'planned').length
  check(
    plannedNoTicket.length === 0,
    backend.id + ' 的 ' + planned + ' 条「未来会开发」都写了承接票号' +
      (plannedNoTicket.length ? '（没写：' + plannedNoTicket.join('、') + '）' : ''),
  )

  // —— 五、`partial` 必须写清差在哪（`gap`），并且说明这处缺口由谁承接 ——
  // 为什么单独立一条：这一档的全部价值就是「把差在哪写下来」。写不出差在哪，说明这条压根还没审过，
  // 那它就该老老实实是 `provided` 或者 `unsupported-by-design`，不该占着这一档当挡箭牌。
  const partialNoGap = dataNames.filter((n) => backend.register[n].tier === 'partial' && !String(backend.register[n].gap || '').trim())
  const partialNoTicket = dataNames.filter((n) => backend.register[n].tier === 'partial' && !String(backend.register[n].ticket || '').trim())
  const partial = dataNames.filter((n) => backend.register[n].tier === 'partial').length
  check(
    partialNoGap.length === 0 && partialNoTicket.length === 0,
    backend.id + ' 的 ' + partial + ' 条「做了但没做到位」都写清了差在哪、由谁承接' +
      (partialNoGap.length ? '（没写差在哪：' + partialNoGap.join('、') + '）' : '') +
      (partialNoTicket.length ? '（没写承接票：' + partialNoTicket.join('、') + '）' : ''),
  )

  // —— 六、实现面：成员集合由登记推出来，不再手写一份 ——
  const roomText = fs.readFileSync(path.join(ROOT, backend.room), 'utf8')
  check(
    /ProvidedCapability<typeof\s+\w+_CAPABILITY_REGISTER>/.test(roomText),
    backend.room + ' 的成员集合由登记数据推出来（`ProvidedCapability<typeof …>`），没有手写的第二份名单',
  )

  // 概览（不是判定，是给人看的一行账）
  const count = (tier: CapabilityTier) => dataNames.filter((n) => backend.register[n].tier === tier).length
  console.log('  ---- ' + backend.id + '：' + count('provided') + ' 提供 / ' + count('partial') + ' 做了但没做到位 / ' + count('unsupported-by-design') + ' 明确不支持 / ' + count('planned') + ' 未来会开发')
}

// —— 反证：表头数字不是抄的。把真文档里的一处总数改错一位，同一个判据必须抓到（#1456）——
const ghText = fs.readFileSync(path.join(ROOT, 'docs/tracker/capability-github.md'), 'utf8')
const badOpText = ghText.split('23 条明确提供功能').join('22 条明确提供功能')
const badOpHeading = headingProblems(badOpText, OPERATIONS, '操作')
check(
  ghText.indexOf('23 条明确提供功能') >= 0 && badOpHeading.length > 0,
  '反证：把「23 条明确提供功能」改成 22 条之后，表头判据必须抓到它' +
    (badOpHeading.length ? '（抓到：' + badOpHeading.join('；') + '）' : '（没抓到，判据失效）'),
)
const badLocText = ghText.split('3 条全部提供').join('4 条全部提供')
const badLocHeading = headingProblems(badLocText, LOCATORS, '定位口', LOCATOR_LABELS)
check(
  ghText.indexOf('3 条全部提供') >= 0 && badLocHeading.length > 0,
  '反证：把「3 条全部提供」改成 4 条之后，表头判据必须抓到它' +
    (badLocHeading.length ? '（抓到：' + badLocHeading.join('；') + '）' : '（没抓到，判据失效）'),
)

// —— 七、G5：登记数据只许被 `import type` 引用（运行时不读它）——
const valueImports: string[] = []
for (const abs of listSrcTs(path.join(ROOT, 'src'))) {
  if (path.basename(abs) === 'capability-register.ts') continue
  const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    if (!/capability-register\.js['"]/.test(lines[i])) continue
    if (/^\s*import\s+type\b/.test(lines[i])) continue
    valueImports.push(path.relative(ROOT, abs).replace(/\\/g, '/') + ':' + (i + 1) + ' ' + lines[i].trim())
  }
}
check(
  valueImports.length === 0,
  '全仓 src/ 只有 `import type` 引用登记数据（运行时不读它；G5 红线：能力只能调用即知）' +
    (valueImports.length ? '：' + valueImports.join('；') : ''),
)

console.log(failed ? '\n存在失败 — 能力登记三处没对齐' : '\n全部通过 — 能力登记三处对齐（数据是唯一真源，表是它的视图）')
process.exit(failed ? 1 : 0)
