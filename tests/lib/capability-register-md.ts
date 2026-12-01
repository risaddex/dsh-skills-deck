// tests/lib/capability-register-md.ts: reading one capability table's markdown (both the Chinese tables and the English one).
//
// Why this lives outside the gate: tests/verify-capability-register.ts is a pre-commit size-limited file, and the reading rules
// (which word in the "verdict" column means which tier, where a section starts and ends, and whether the totals in a heading agree
// with the rows under it) are one coherent group that the gate itself does not need to grow for (#90).
//
// What stays in the gate: which backends there are, where their files live, and the seven checks. This file only parses text,
// so it can be exercised against a deliberately broken copy of a real table without touching any source tree.
//
// Two languages, one ruler: three tables are written in Chinese and the Linear table is written in English (ADR 20261113). The
// English labels and the half-width bracket are recognised here, next to the Chinese ones, so that translating any table later
// does not make the gate red.
import type { CapabilityTier } from '../../src/tracker/contract/capability-answer.js'
import { OPERATIONS, LOCATORS } from '../../src/tracker/contract/operations-catalog.js'

/** 契约名录的全部 27 个名字（24 条操作 + 3 条定位口）。读表时用它认「第一格是不是一条能力的名字」，
 *  表头与分隔行因此被跳过；门禁自己报数时也读这一份，所以名字的真源仍然只有契约名录一处。 */
export const CATALOG: string[] = [...OPERATIONS, ...LOCATORS]

/** 一份登记数据在门禁眼里的样子（只读，够比对用）。
 *  档位那一格直接用契约里的 `CapabilityTier`，本门禁不自己抄一份词——四档的词只有一个真源（#1180）。 */
export type RegisterView = { readonly [name: string]: { readonly tier: CapabilityTier; readonly gap?: string; readonly ticket?: string } }
/** md 表「登记」列里那四个词 ↔ 数据里的四档。前三个词是 2026-10-14 #1147 决策 9 定下的，
 *  第四个（`partial`）是 #1174 加的第四档：形态成立、有实现，但有某几种输入与承诺对不上。
 *  多一个没登记在这里的词就是有人新造了第五档——那要先改契约里的判据，不是在 md 表里随手写个新词。
 *  档位的取值照契约定（`unsupported-by-design`，不叫 `unsupported`：那个词属于错误档位那一轴，#1180）。 */
export const TIER_OF_LABEL: { [label: string]: CapabilityTier } = {
  明确提供功能: 'provided',
  做了但没做到位: 'partial',
  明确不支持: 'unsupported-by-design',
  '当前不支持、未来会开发': 'planned',
  // 英语说法（#90）：ADR 20261113「English first」把面向人的文档定为英语，Linear 那张表因此从第一天起
  // 就用英语写。两张表说的是同一个档位，所以在同一份映射里给英语一个等价词，而不是让门禁认语言。
  // 三张中文表不受影响：中文词照旧在这张表里；两边都认，翻译哪一张都不会让这条门禁变红。
  provided: 'provided',
  partial: 'partial',
  'unsupported by design': 'unsupported-by-design',
  planned: 'planned',
}
/** 从一份 md 里取「能力 → 『登记』列那个词」。行形如 `| 名字 | 登记 | 依据 |`；表头与分隔行按「第一格不是名录里的名字」跳过。 */
export function readMdTable(text: string): { name: string; label: string }[] {
  const rows: { name: string; label: string }[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line.startsWith('|')) continue
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
    if (cells.length < 2) continue
    const name = cells[0].replace(/`/g, '')
    if (!CATALOG.includes(name)) continue
    rows.push({ name, label: cells[1].replace(/`/g, '') })
  }
  return rows
}

/** 定位口表格头用的是缩写（「3 条全部提供」），表身那一列写的是正式档位词；这一处只做这一条映射。 */
export const LOCATOR_LABELS: { [label: string]: string } = { 提供: '明确提供功能' }

/**
 * 从一份 md 里切出一节：标题行 `## <title>（…）` 或英语写法 `## <title> (…)`，到下一个 `## ` 或文件尾。
 * 两种括号都认（#90）：三张中文表用全角括号，Linear 那张英语表用半角括号，说的是同一件事。
 * 找不到返回 null。
 */
export function readMdSection(text: string, title: string): { heading: string; body: string } | null {
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const head = lines[i].trim()
    if (!head.startsWith('## ' + title)) continue
    const rest = head.slice(3 + title.length)
    if (!rest.startsWith('（') && !rest.startsWith(' (')) continue
    let end = i + 1
    while (end < lines.length && !lines[end].trim().startsWith('## ')) end++
    return { heading: head, body: lines.slice(i + 1, end).join('\n') }
  }
  return null
}

/**
 * 校验一张能力表的**表头数字**与表身逐项一致：表头说 23 条、表身就得是这 23 行；表头说「22 条明确提供功能」，
 * 表身这一档就得正好 22 行。表头是给人看的总账，最容易与表身脱节（改一条能力忘了改上面那个数），
 * 所以它也要门禁，不能靠人记得。
 *
 * 标题形如：
 *   `## 操作（23 条中：22 条明确提供功能、1 条明确不支持）` —— 分档，右侧按「、」分组成「N 条<标签>」；
 *   `## 定位口（3 条全部提供）` —— 不分档，全体同一档；
 *   `## Operations (24 in total: 11 provided, 7 partial, …)` —— 英语写法（#90），分档，逗号分隔。
 * 三种写法都在同一处解析，因为它们是同一件事的三种写法，不是三套判据。
 * 返回没对上的那些项（空数组 = 全对上）。`aliases` 只给「全部提供」这类缩写用。
 */
export function headingProblems(
  text: string,
  catalog: string[],
  title: string,
  aliases: { [label: string]: string } = {},
): string[] {
  const section = readMdSection(text, title)
  if (!section) return ['找不到「## ' + title + '（…）」这一节']
  const zhOpen = section.heading.indexOf('（')
  // 英语写法里左括号前面有一个空格（`## Operations (…)`）：括号本身从空格的下一位开始，
  // 不然括注里第一格就会带上那个左括号，读出来的总数变成 `(24`。
  const enOpen = section.heading.indexOf(' (')
  const open = zhOpen >= 0 ? zhOpen : (enOpen >= 0 ? enOpen + 1 : -1)
  const close = zhOpen >= 0 ? section.heading.lastIndexOf('）') : section.heading.lastIndexOf(')')
  if (open < 0 || close < open) return ['表头没有括注总数：' + section.heading]
  // 括注里那一段：中文与英语都取「左括号之后到右括号之前」，所以只有括号位置区分两种写法。
  const inner = section.heading.slice(open + 1, close)
  const problems: string[] = []
  let declaredTotal = -1
  let groups: { label: string; count: number }[] = []
  const split = /^(\d+) 条中[：:](.+)$/.exec(inner) || /^(\d+) in total[：:]\s*(.+)$/.exec(inner)
  const all = /^(\d+) 条全部(.+)$/.exec(inner)
  if (split) {
    declaredTotal = Number(split[1])
    // 分档按顿号（中文）或逗号（英语）切，但档位词本身可能带顿号（「当前不支持、未来会开发」）：
    // 只在分隔符后面跟着「数字 + 条」（中文）或「数字 + 空格」（英语）时才切。
    groups = split[2].split(/、(?=\d+ 条)|,\s*(?=\d+\s)/).map((part) => {
      const m = /^(\d+)\s*条?\s*(.+)$/.exec(part.trim())
      if (!m) problems.push('表头分档「' + part.trim() + '」读不出条数与标签')
      return m ? { label: m[2].trim(), count: Number(m[1]) } : { label: part.trim(), count: -1 }
    })
  } else if (all) {
    declaredTotal = Number(all[1])
    groups = [{ label: all[2].trim(), count: Number(all[1]) }]
  } else {
    return ['表头读不懂（既不是「N 条中：…」也不是「N 条全部…」）：' + inner]
  }
  const rows = readMdTable(section.body)
  if (declaredTotal !== catalog.length) {
    problems.push('表头总数写 ' + declaredTotal + '，名录里是 ' + catalog.length + ' 条')
  }
  if (rows.length !== catalog.length) {
    problems.push('表里实际 ' + rows.length + ' 行，名录里是 ' + catalog.length + ' 条')
  }
  const actual: { [label: string]: number } = {}
  for (const row of rows) actual[row.label] = (actual[row.label] || 0) + 1
  for (const group of groups) {
    const label = aliases[group.label] || group.label
    const got = actual[label] || 0
    if (group.count !== got) problems.push('表头写「' + group.count + ' 条' + group.label + '」，表身是 ' + got + ' 行')
  }
  const declaredLabels = groups.map((g) => aliases[g.label] || g.label)
  for (const label of Object.keys(actual)) {
    if (!declaredLabels.includes(label)) problems.push('表身有「' + label + '」这一档，表头没列它的条数')
  }
  return problems
}
