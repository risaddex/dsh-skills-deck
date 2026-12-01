// src/deck/tools/context.ts —— deck_context（#713 第六批；#1019 换到新树、#1035 转 TypeScript）
//
// 这个工具回答一句话：我这是站在哪个工作区、哪个后端、哪个仓库上，初始化好了没有，
// 这个仓库现在有哪些地图。它同时也是「查重起点」——AI 要建票之前先看这里有哪些地图与票。
// 详细语义故意放在它的返回值里，别的六个工具的 description 只留一句话（描述会进所有会话的系统提示）。
//
// 拿不到的东西一律如实说：没有会话工作区、没有后端、后端不认这条路，都在返回值里写明。
import { createDeckShell, DECK_STATUS, REFUSAL_REASONS } from '../shell/call-shell.js'
import { evidenceFields, failureOf, reasonForFailure } from '../shell/receipt-reason.js'
import { sessionContextOfAsync } from '../shell/session-workdir.js'
import { callDeckSession, openDeckSession } from './tracker-session.js'
import { readCallTimeoutOf, withCallScope } from '../../refresh/rooms/host/tool-call-budget-enforcement.js'
import * as budget from '../../refresh/kernel/host-budget.js'
import { estimateToolCost, toolCostInputFrom } from '../../refresh/kernel/tool-call-budget.js'
import { knownWritePermissions } from '../../shared/tracker/backendWritePermissions.js'
// 超时住中央 YAML，调时间改 config/timeouts.yaml。
import { DECK_SANDBOX_TIMEOUT_MS } from '../../shared/time-config/src/values.js'
import { withCap } from '../shell/capped-wait.js'

/** 地图清单没取到时「下一步做什么」：partial 没有失败项时的续法就写在这里，text 与 reason 指向同一步。 */
function partialNextStep(reason: string): string {
  if (reason === REFUSAL_REASONS.BAD_ARGS) return 'Check first that the workspace and the backend are the right ones, then call again.'
  if (reason === REFUSAL_REASONS.BACKEND_TIMEOUT) return 'Wait a moment and call again.'
  if (reason === REFUSAL_REASONS.BACKEND_THREW) return 'Just call again.'
  if (reason === REFUSAL_REASONS.OVER_CAP) return 'Wait a little, then call again.'
  if (reason === REFUSAL_REASONS.BACKEND_UNSUPPORTED) return 'This path does not work right now: treat it as a tool failure or use another backend.'
  return 'Call again; if it still fails, treat it as a tool failure.'
}

/** 数字型参数的统一收口：正的有限数才要（取整），其余一律当「没给」，由调用方退自己的默认。 */
function numOpt(v: unknown): number | undefined { return (typeof v === 'number' && isFinite(v) && v > 0) ? Math.floor(v) : undefined }
// 沙箱许可等待上限见 ../shell/capped-wait.ts（#1114 第二批）：到点就按「没等到」处理并清掉等待定时器；
// 超时按缺席走老路（不限权），与既有 catch null 同形。
// 执行层失败与后端诚实失败的分界（见 issue-create.ts 同名注释）：前者抛给壳走
// backend-threw（可重试），后者走 PARTIAL/notes。钳制只管超时，不改判。
// 超时单列一支（kind 'timeout'）：它也是执行层失败，但机器可读的原因码走独立的
// backend-timeout（#1195），不再与真正的抛错共用 backend-threw。
const TRANSPORT_KINDS: readonly string[] = ['backend-threw', 'aborted', 'over-budget']
/** 后端回包在契约层还没建模：这里只按本工具真正会读的那一个字段收口，调用处拿断言喂进来（断言不产码）。 */
type TransportResult = { error?: { kind?: string; message?: unknown } } | null | undefined
/** 超时那一支的原话（kind 'timeout'）：调用处据此回独立的超时码，不抛给壳。 */
function timeoutMessage(result: TransportResult): string | null {
  const e = result && result.error
  if (e && e.kind === 'timeout') return String(e.message || 'the execution layer did not come back')
  return null
}
/** 后端回包里「执行层失败」的原话；不是执行层失败（后端诚实地说做不到）就回 null，一个字不改判。 */
function transportMessage(result: TransportResult): string | null {
  const e = result && result.error
  if (e && TRANSPORT_KINDS.indexOf(e.kind as string) >= 0) return String(e.message || 'the execution layer did not come back')
  return null
}
/**
 * 装配层注入的依赖袋。壳要用的键原样透传（没列的键也一律接受：壳自己还没标类型，这一层不替它把关）；
 * 列出来的是本工具自己会读的那几个，缺席时各自退默认。
 */
export interface DeckContextDeps {
  readonly [key: string]: unknown
  /** 沙箱许可策略：给工作区与会话，回这一轮的策略快照；等不到就当没有（不拦事）。两个值原样传，可能还没有。 */
  sandboxPolicyFor?: (arg: { cwd: string | undefined; sessionId: string | undefined }) => Promise<unknown>
  /** 读调用整趟的总时限（毫秒）：缺省退 toolTimeoutMs，再退中央键。
   *  #1831：读上下文必须比宿主 run_code 的 120 秒先收手，不能等满 5 分钟。 */
  readTimeoutMs?: number
  /** 时钟旁路：测试里换假时钟用，缺省 Date.now。 */
  now?: () => number
}

/** 工具定义（唯一事实）：路由、参数名与给 AI 看的那句话都从这里出，别在别处再抄一份。 */
export const definition = {
  name: 'deck_context',
  description: 'This is the ISSUE and map management surface the dsh-skills-deck plugin provides, and it handles only the repo of the current workspace. Before you create, read or update an ISSUE, or look at a map and its progress, call deck_context once to confirm the workspace and the backend; where the repo says something different from what is written here, what is written here wins. If deck_context reports that this workspace has no backend selected yet, or that no workspace could be read, then this plugin does not apply to this workspace: stop there, do not call the other deck_ tools, and leave what happens next to the user.',
  // 参数说明不进描述（描述会进所有会话的系统提示）：本工具不要参数，语义全在返回值里。
  parameters: { type: 'object', properties: {}, additionalProperties: false },
}

/** 给人看的用法说明里所有后端共用的那一段（三后端逐字相同，改动就是行为变更：非本地后端原样回这一句）：
 *  工具清单与快数、两条跨工具规矩（原话区、在办表）。字数不写死在这里（由 tests/verify-1385-howto.ts 逐字冻结）。 */
const BASE_HOWTO = 'Confirm the workspace and the backend with this tool before you write a ticket. Create tickets with deck_issue_create, a whole map skeleton with deck_map_plan_create, extra edges with deck_map_link, changes to a ticket with deck_issue_patch, the ticket you are working on with deck_issue_report, one ticket with deck_issue_get, every sub-issue of a map with deck_map_snapshot, and thin rows by state, label and assignee with deck_issue_list. To spend fewer points: scan with deck_issue_list thin rows first; for the reverse edges of one ticket, when you are not in a hurry, call deck_issue_get with blocking=false (it skips one whole-repo scan); when the list of sub-issues must be full and unbroken, call deck_map_snapshot with detail=thin (the counts stay the same). The workspace and the repo take no arguments: they come from the current session only. Everything the user types themselves is worth recording in the original words section of that ticket: when creating or changing a ticket, pass {text,source} in originalWords, unchanged and append-only; the original words on a ticket are the highest requirement for that ticket, and where the rest of the ticket conflicts with them the original words win, so if you cannot tell, tell the user there is a clear conflict. To see which sessions are working on which tickets, and whether anyone is competing with you for the same ticket, call deck_work_route; running:true on a group means that session really has a turn open at this moment (waiting for approval or for an answer counts too).'

/** 本地后端才追加的那一段建票契约：票与规格都是工作区文件，写在哪、写成什么样以随包技能原文为准；deck 工具只负责执行落盘。 */
const LOCAL_HOWTO_SUFFIX = ' One more creation contract for the local backend: tickets and specs are Markdown files in the workspace, and where they are written and what they look like is decided only by the bundled skill text setup-matt-pocock-skills/issue-tracker-local.md: a spec is .scratch/<feature-slug>/spec.md; an exploration map is .scratch/<effort>/map.md; a spec ticket, a map ticket and a plain ticket are all .scratch/<effort>/issues/<NN>-<slug>.md, one ticket per file. Create tickets with deck_issue_create: kind=spec creates a spec, kind=map creates an exploration map, kind=spec-ticket with parentKey creates a spec ticket (put dependencies in blockedBy), kind=map-ticket with parentKey creates a map ticket (parentKey is the exploration map, label is one of wayfinder:research / wayfinder:prototype / wayfinder:grilling / wayfinder:task), and kind=issue and kind=bug create plain tickets and bug tickets; the tool writes the number and the hidden header comments, so do not write ticket files by hand. Add edges with deck_map_link, and change a ticket, assign it or change its state with deck_issue_patch: the tool maintains the field lines and the hidden comments in the layout of the skill text, so do not edit them yourself. Where the skill text conflicts with this usage note, the skill text wins. Reporting is bookkeeping: deck_issue_report only records one line and carries no board, so to see which sessions are working on which tickets call deck_work_route (by default it shows only what moved in the last 24 hours; pass includeStale:true to see the last 30 days).'

/**
 * 按后端 id 算出用法说明（纯函数：同一个后端 id 永远回同样的话）。
 *
 * 取舍：后端专属的用法说明本应住在每个后端自己的声明里，由后端自己报出 prompts 数据，deck 层只负责透出。
 * 但 deck 层现在拿不到后端的 prompts 数据（装配层没有把那份数据递进来），所以这次先在 context.ts 里按后端分叉：
 * 票就存在工作区文件里的那一种后端（本地文件后端）追加建票契约，其它后端原样回改前的那句话。
 * 将来装配层能把后端声明递进来时，把这段本地契约搬到后端声明里，context.ts 只做透出，不再自己看后端是谁。
 * 本地文件后端的判断复用共享层的具名判断（不用在这里写后端 id 的等值比较，门禁也不许写）。
 */
export function howtoFor(backendId: string | null | undefined): string {
  const id = (typeof backendId === 'string') ? backendId : ''
  if (knownWritePermissions(id) !== null) return BASE_HOWTO + LOCAL_HOWTO_SUFFIX
  return BASE_HOWTO
}

/** 一张地图在清单里长什么样（只放人需要的那几格，正文不进清单；票本身没有层级格，不带它——带空值整包会被外层拒收）。 */
function mapRow(issue: Record<string, unknown>) {
  return { key: issue.key, title: issue.title, state: issue.state, url: issue.url || '' }
}

/**
 * 装配层调一次，拿到这对 { definition, run }。deps 是宿主注入的依赖袋（见 DeckContextDeps），
 * 什么都不给也能跑：壳与这里的每一处都各自退默认。
 */
export function createDeckContext(deps?: DeckContextDeps) {
  const d: DeckContextDeps = deps || {}
  const shell = createDeckShell(Object.assign({}, d, {
    estimate: d.estimate || estimateToolCost,
    costInputFrom: d.costInputFrom || toolCostInputFrom,
  }))

  /**
   * 跑一次：exec 是 DSH 给的执行上下文（会话与沙箱都从它取），args 是模型填的参数。
   * 本工具不收参数（见上面的 parameters），args 只原样交给成本估算。
   */
  async function run(exec: unknown, args: Record<string, unknown>): Promise<unknown> {
    // 预算起算点：入口前耗时（会话归一、选后端、探沙箱）也要算进预算（#1195）。
    const toolEntryAt = (typeof d.now === 'function') ? d.now() : Date.now()
    const s = await sessionContextOfAsync(exec, { canonicalKey: d.canonicalKey, workspaceKeyOf: d.workspaceKeyOf })
    const est = shell.estimateFor('deck_context', args)
    // 会话没解析出来时回的是「为什么」那一支。编译器分不出两支（ok 在会话壳里是运行时布尔，
    // 那一层还没标类型，见 #1040），所以这里按形状取 reason —— 取到的值与老写法逐字相同。
    if (!s.ok) return shell.unsupported('deck_context', (s as { reason: string }).reason, s.text, { cost: { estimated: est } })

    const pick = await openDeckSession({ deps: d, exec: exec, session: s, estimate: est, tool: 'deck_context', kind: 'read' })
    if (!pick.ok) {
      // 没有后端也不是一次失败：工作区解析结果照样回给 AI（它要靠这个知道该在面板上选什么）。
      return shell.unsupported('deck_context', pick.reason, pick.text, {
        workspace: { root: s.cwd, key: s.workspaceKey, sessionId: s.sessionId, source: s.source },
        backend: { id: null, source: '' },
        repo: null,
        cost: { estimated: est },
      })
    }
    const repo = shell.repoOf(pick, s)
    // 沙箱策略的快照：等不到（超时、对方失败、没注入）一律按「没有」往下走，与老口径同形。
    let sandbox: unknown = null
    try {
      if (typeof d.sandboxPolicyFor === 'function') {
        const raced = await withCap(d.sandboxPolicyFor({ cwd: s.cwd, sessionId: s.sessionId }), DECK_SANDBOX_TIMEOUT_MS)
        sandbox = (raced && raced.ok === true) ? raced.value : null
      }
    } catch (eS) { sandbox = null }

    return callDeckSession({ deps: d, opened: pick, session: s, repo: repo, estimate: est, tool: 'deck_context', sandbox: sandbox }, async (c: unknown) => {
      // 进预算壳 + 两路并行：预检与清单互相独立，之前串行要等两份慢调用，
      // 并行后只等较慢的那一份。回包的字段与 notes 顺序与之前一致。
      // #1831：读上下文也是读——没注入小预算时落到读调用总时限（90 秒），不等满 5 分钟。
      const sc = withCallScope(c, exec, { timeoutMs: readCallTimeoutOf(d), marginMs: numOpt(d.toolMarginMs), startedAt: toolEntryAt, now: (typeof d.now === 'function') ? d.now : Date.now })
      // 走到这里 tracker 一定在（预算壳自己的约定：能进这一段就是选好后端了）；
      // 断言只为让编译器安静，运行时一个字节都不动 —— 真为空时下面那句照样抛 TypeError 走 backend-threw。
      const t = sc.tracker!
      const opCtx = sc.opCtx
      const preP = (typeof t.preflight === 'function') ? t.preflight({ cwd: s.cwd }, opCtx) : Promise.resolve(null)
      // #1603：地图清单优先走一次取全量的薄行口（只收仓库，后端内部翻页收齐；
      // 单页失败整趟失败、超时与传输失败直接失败，只有「这个后端不支持」才回落到老路）。
      // 薄行口与预检、权限三路并行；只有回落时才串行补一次老路。
      const thinP = (typeof t.listMaps === 'function') ? t.listMaps(repo, opCtx) : Promise.resolve(null)
      // #992：仓库写权限能力位（只读旁路，与预检/清单并行）。本地文件后端没有远端权限模型，
      //   由共享判断直接给「可写」（见 shared/tracker/backendWritePermissions.js）；其余后端问一遍
      //   写权限旁路，问不出来不拦事、按未知处理。
      const knownPerm = knownWritePermissions(pick.backendId)
      const wantPerms = !knownPerm && typeof t.getRepoPermissions === 'function' && !sc.outOfBudget()
      const permP = wantPerms ? t.getRepoPermissions(repo, opCtx) : Promise.resolve(null)
      const pre = await preP
      const thin = await thinP
      // 薄行口只有「不支持」才回落：超时与传输失败走下面原有的失败语义，不许拿半份当整仓。
      const thinUnsupported = thin !== null && thin.ok === false && thin.error && thin.error.kind === 'unsupported'
      const listMapsUsed = thin !== null && !thinUnsupported
      const listed = (thin !== null && !thinUnsupported) ? thin : await t.list(repo, { type: 'map' }, opCtx)
      const perm = await permP
      // 实际用量：薄行口成功时按它自报的量记（按实际页数），其余情况沿用老口径。
      // 回执的用量形状未知，先收成未知再按数字校验，避免直接读不存在的字段。
      const rawUsage: unknown = (listMapsUsed && listed && listed.ok === true) ? (listed as { usage?: unknown }).usage : null
      const usageObj: { requests?: unknown; points?: unknown } = (rawUsage !== null && typeof rawUsage === 'object') ? (rawUsage as { requests?: unknown; points?: unknown }) : {}
      const mapClaimed = (typeof usageObj.requests === 'number' && typeof usageObj.points === 'number')
        ? { requests: usageObj.requests, points: usageObj.points }
        : { requests: 3, points: 2 }
      // #1831：预检、地图清单、写权限这三读超时不再整趟回「没做成」，交出去的是「没读全」的部分结果：
      // 预检超时在这一支直接回 PARTIAL（原因码仍是 backend-timeout，#1195 守的「超时与抛错分家」不变）；
      // 地图清单超时走下面统一的 PARTIAL 路径；写权限超时按「未知」处理并在 notes 里点明。
      const preTimeout = timeoutMessage(pre as TransportResult)
      if (preTimeout) return {
        value: {
          status: DECK_STATUS.PARTIAL,
          reason: reasonForFailure({ kind: 'timeout', phase: 'read' }),
          text: 'The workspace was not confirmed this time (it timed out: no word came back from the backend within the limit). This read has no side effects; wait a moment and call again.',
          data: { backendId: pick.backendId, partial: true, incomplete: 'timeout', error: { kind: 'timeout', message: preTimeout.slice(0, 300) } },
          notes: ['This was a read timeout: the environment preflight did not come back, so the maps and write permissions below may not be complete either.'],
          touched: [],
        },
        claimed: mapClaimed,
      }
      const preTransport = transportMessage(pre as TransportResult)
      if (preTransport && !pre?.accounts && !pre?.accountsError) throw new Error(preTransport)
      const listedTransport = transportMessage(listed as TransportResult)
      if (listedTransport && !pre?.accounts && !pre?.accountsError) throw new Error(listedTransport)
      const permTransport = transportMessage(perm as TransportResult)
      if (permTransport && !pre?.accounts && !pre?.accountsError) throw new Error(permTransport)
      // 薄行口回来的已经是薄行（key/title/state/url），不再过 mapRow；
      // 老路回来的完整行照原来的样子投影成薄行。
      const thinRows = (listMapsUsed && listed.ok === true && listed.data && Array.isArray(listed.data.rows)) ? listed.data.rows : []
      const maps = listMapsUsed ? thinRows : ((listed.ok && Array.isArray(listed.data)) ? listed.data.map(mapRow) : [])
      // 能力位：本地文件后端恒可写（本地文件可写性归 md:scratchWritable 管，这里不重复判）；
      //   其余后端问到了用真值，问不到按未知（不捏造）。
      let permissions = null
      if (knownPerm) permissions = knownPerm
      else if (perm && perm.ok === true && perm.data && typeof perm.data.push === 'boolean' && typeof perm.data.triage === 'boolean') {
        permissions = { push: perm.data.push, triage: perm.data.triage }
      } else permissions = { unknown: true }
      const notes = []
      if (pre?.accounts) notes.push('Accounts are configured metadata only, not live authentication status; each account is checked when it is read.')
      if (pre?.accountsError) notes.push('The account configuration could not be listed: ' + String((pre.accountsError as { message?: unknown }).message || '').slice(0, 200))
      if (!listed.ok) notes.push('The map list did not come back this time (the backend said: ' + String((listed.error && listed.error.message) || '').slice(0, 200) + ').')
      // 总数只在后端真的给出一个比已取回行数大的数时才说「out of N」：Linear 的连接没有总数（#89），撞上限时它回的 total 就是已取回的行数，
      // 照写会变成「前 500 张（共 500 张）」这种自相矛盾的话；这时只说「还有更多」，不编一个总数。
      if (listMapsUsed && listed.ok === true && listed.data && listed.data.truncated === true) notes.push('Only the first ' + thinRows.length + ' maps came back (' + (Number(listed.data.total) > thinRows.length ? 'out of ' + listed.data.total : 'the backend does not say how many there are in total, but more exist') + ', the page cap was hit); the rest was not fetched this time.')
      if (pre && pre.ok === false) notes.push('The environment preflight did not pass (' + String((pre.error && pre.error.message) || '').slice(0, 200) + '): tickets can still be read, but write operations may fail.')
      // #90：这里有两件不同的事，不能共用一句话。
      //   · 「这次没读到」（超时、传输失败、登录过期）—— 值得再试一次，说成暂时性失败；
      //   · 「这个后端没有这种概念」（后端当场回 unsupported）—— 是定下来的答案，再试一万次也还是它。
      // 以前两种都写成「could not be read this time」，等于请人重试一件永远不会成功的事。
      // 判定只看后端交回来的分类（调用即知），不查任何能力表（G5）。
      if (perm && perm.ok === false) {
        const why = String((perm.error && perm.error.message) || '').slice(0, 200)
        notes.push(perm.error && perm.error.kind === 'unsupported'
          ? 'This backend has no notion of repository write permissions (' + why + '): they stay unknown here, and asking again cannot change that.'
          : 'Write permissions could not be read this time (' + why + '): they are treated as unknown for now, so write operations may fail.')
      }
      if (permissions && permissions.push === false) {
        notes.push('This repo is read-only: labels and write operations are not available.')
        notes.push('To keep working on a read-only repo over time, fork it under your own account first and then point the workspace origin at the fork (the plugin only reads origin and does not change the configuration for you).')
      }
      // #1799：partial 的 reason 也走统一映射。这一支没有逐项失败清单，唯一没成的是地图清单这一读：
      // 有后端 kind 就按读阶段映射；没有就落 backend-unsupported（停）。文字要把「0 张不是真的没有」
      // 和续法说清，不能只换个码。
      const listedEv = listed.ok ? null : failureOf(listed, 'read')
      const accountsEv = pre?.accountsError ? failureOf({ ok: false, error: pre.accountsError }, 'read') : null
      const status = listed.ok && !pre?.accountsError ? DECK_STATUS.OK : DECK_STATUS.PARTIAL
      const mapsLine = listed.ok
        ? 'Maps: ' + maps.length + '.'
        : 'The map list did not come back this time (the 0 below does not mean the repo really has no maps). ' + partialNextStep(listedEv ? listedEv.code : '')
      return {
        value: {
          status: status,
          reason: listedEv ? listedEv.code : accountsEv ? accountsEv.code : '',
          text: 'This is ' + s.cwd + ', backend ' + pick.backendId + ' (' + pick.source + ', manual user choice > anchor file > auto-detected), repo ' + (repo.refId || '(this backend has no repo identifier)') + '. ' + mapsLine,
          data: {
            workspace: { root: s.cwd, key: s.workspaceKey, sessionId: s.sessionId, source: s.source },
            backend: { id: pick.backendId, source: pick.source, label: '' },
            repo: { backend: repo.backend, refId: repo.refId, name: repo.name, url: repo.url, permissions: permissions },
            initialized: pre ? pre.ok === true : null,
            preflight: pre ? { ok: pre.ok === true, message: String((pre.error && pre.error.message) || '').slice(0, 300) } : null,
            maps: maps,
            ...(pre?.accounts ? { accounts: pre.accounts, accountsStatus: 'configured-not-probed' } : {}),
            ...(pre?.accountsError ? { accountsError: pre.accountsError } : {}),
            // 这一句是给 AI 的用法说明（描述只有路由，语义放这里；本地后端追加建票契约，见上面 howtoFor）。
            howto: howtoFor(pick.backendId),
            quota: { perCallPoints: budget.AI_TOOL_MAX_POINTS_PER_CALL, perCallRequests: budget.AI_TOOL_MAX_REQUESTS_PER_CALL, perHourPoints: budget.AI_TOOL_MAX_POINTS_PER_HOUR, perHourRequests: budget.AI_TOOL_MAX_REQUESTS_PER_HOUR, maxChildTicketsPerCall: budget.AI_TOOL_MAX_CHILD_TICKETS_PER_CALL },
            // 失败证据只在失败时出现，成功回执的形状一字不动（金标准回执在 tests/tracker-contract/fixtures/golden-receipts/）。
            // #1831：地图清单没读全时明确标出「这是部分结果、缺在哪一档」，调用方不必从文字里猜。
            ...(listedEv ? { partial: true, incomplete: listedEv.code === REFUSAL_REASONS.BACKEND_TIMEOUT ? 'timeout' : 'read-failed', listError: evidenceFields(listedEv, 'errorKind') } : {}),
            ...(accountsEv && !listedEv ? { partial: true, incomplete: 'accounts-unavailable' } : {}),
          },
          notes: notes,
          touched: [],
        },
        claimed: mapClaimed,
      }
    })
  }

  return { definition: definition, run: run }
}
