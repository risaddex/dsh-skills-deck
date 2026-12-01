/**
 * src/tracker/rooms/linear/capability-register.ts —— Linear 后端对 27 条能力的回答（数据；#90 建立）
 *
 * 四类的判据、为什么写成联合、以及「运行时不读它」这条 G5 纪律，都写在
 * `src/tracker/contract/capability-answer.ts` 的文件头，这里不重复。
 *
 * ── 这一家的账，两种欠账都记在案 ───────────────────────────────────────────────
 * 本房是最后一家有登记表的房间，登记时没有把「实现了」当成「每种输入都对得上」：
 *   · 3 条操作根本没做（`getDependencies`、`getCurrentUser`、`setLabelColors`），记 `planned`；
 *   · 7 条操作做了，但每一种都有一类合法输入当场如实回「本房不认它」，记 `partial` 并写明差在哪；
 *   · 3 条形态不存在（仓库权限、建仓、配色文件），记 `unsupported-by-design`。
 * 所有欠账由 #145 承接（`ticket` 那一格），它是地图 #56「Linear room parity」下的任务票。
 *
 * ── 与谁是一对 ──────────────────────────────────────────────────────────────────
 *   - 给人读的表：`docs/tracker/capability-linear.md`（视图，门禁逐条比对，两边不许打架）
 *   - 实现真源：`src/tracker/rooms/linear/index.ts`（工厂交出来的成员由本文件推出来）
 *   - 依据（哪份文件实现的、为什么不做）写在 md 表的人读的那两列，这里不重复一份。
 *
 * ── 改这里之前先看三条（与 GitHub 那份同一套规矩）──────────────────────────────
 *   1. 先改本文件，再改实现（`provided` 与 `partial` 多一条少一条，编译期当场红），最后改 md 表；
 *      门禁 `tests/verify-capability-register.ts` 会告诉你哪一行还没对齐。
 *   2. 把一条能力从「未来会开发」改成「明确不支持」是一次**判定**，不是修字：判据是
 *      「这条能力在这个后端上的形态存不存在」。本房的 `initProject` 与 `ensureLabelColorsFile` 就是这种判定。
 *   3. 本文件只有数据：没有函数、没有分支、没有 import 运行时值。谁把它接进运行时代码，
 *      谁就撞上了 G5 红线（能力只能调用即知，不许查表）。
 */
import type { CapabilityRegister } from '../../contract/capability-answer.js'

/**
 * Linear 后端：27 条能力里 14 条真提供（11 条操作 + 3 条定位口）、7 条做了但有对不上的输入、
 * 3 条今天没做、3 条按设计明确不支持。
 *
 * 顺序照契约名录（24 条操作在前、3 条定位口在后），读的人可以两边对着看。
 */
export const LINEAR_CAPABILITY_REGISTER = {
  // —— 操作 24 条：11 条真提供（每种合法输入都对得上承诺）——
  preflight: { tier: 'provided' },
  close: { tier: 'provided' },
  reopen: { tier: 'provided' },
  comment: { tier: 'provided' },
  setLabels: { tier: 'provided' },
  setParent: { tier: 'provided' },
  setBlockedBy: { tier: 'provided' },
  listLabels: { tier: 'provided' },
  listSubIssues: { tier: 'provided' },
  listMaps: { tier: 'provided' },
  readBudget: { tier: 'provided' },

  // —— 操作 24 条：7 条做了，但有一类合法输入当场如实回「本房不认它」（差在哪写在 gap 里）——
  // 三条读写共用的筛选翻译表（read.ts 的 unsupportedFilters）只翻得动状态、标签与更新时间窗口，
  // 另外四格翻不动；翻不动就整体拒绝，不发明一套「看起来筛过了」的名单。三处同一个成因，写三条同一个差。
  list: {
    tier: 'partial',
    gap: 'The filter can narrow by state, by label and by update time only. Asking to filter by `type` (anything other than `map`), by `parentKey`, by a list of `keys`, or by `isPullRequest: true` is answered with "unsupported" instead of a query, because the room cannot translate those fields into Linear\'s own filter yet.',
    ticket: '#145',
  },
  counts: {
    tier: 'partial',
    gap: 'Counting shares the filter translation used by `list`, so the same four filter fields (`type` other than `map`, `parentKey`, `keys`, `isPullRequest: true`) are answered with "unsupported" instead of a number.',
    ticket: '#145',
  },
  listPage: {
    tier: 'partial',
    gap: 'Paging shares the filter translation used by `list`, so the same four filter fields (`type` other than `map`, `parentKey`, `keys`, `isPullRequest: true`) are answered with "unsupported" instead of a page.',
    ticket: '#145',
  },
  // 评论游标：契约的 `after` 是「从这条之后接着给」，本房不理它，永远回「最新 200 条里最旧的 N 条」。
  // 今天唯一的调用方（宿主）自己按已加载条数切，所以它看不出差别；换一个调用方就会拿到同一段。
  get: {
    tier: 'partial',
    gap: 'The comment cursor `opts.comments.after` is not honoured: the room always returns the oldest N of the newest 200 comments, and the one host caller compensates by slicing off what it already loaded. A caller that asks to continue after a given comment gets that same window again.',
    ticket: '#145',
  },
  // 建票：标题、正文、标签、类型、父票都写得了，唯独认领人不行 —— 把名字解析成 Linear 用户这一版没做，
  // 丢掉它建票等于「看起来做了」，所以当场拒绝。
  create: {
    tier: 'partial',
    gap: 'A ticket can be created with a title, a body, labels, a type and a parent, but not with assignees: resolving people to Linear users is not implemented, and creating the ticket without them would be a guess, so that input is answered with "unsupported".',
    ticket: '#145',
  },
  // 改票：标题与正文写得了；里程碑与自定义字段写不了，清空它们等于猜，所以当场拒绝。
  update: {
    tier: 'partial',
    gap: 'The title and the body can be changed; a milestone or a custom field cannot. A Linear ticket has both, but this room has no place to write them yet, and clearing them would be a guess, so those inputs are answered with "unsupported".',
    ticket: '#145',
  },
  // 改认领：Linear 一张票只有一个人，给两个人等于挑一个，所以拒绝而不是静默只留第一个。
  setAssignees: {
    tier: 'partial',
    gap: 'One person per ticket. Linear assigns a single person, so asking for two or more is answered with "unsupported" rather than silently keeping the first and reporting success.',
    ticket: '#145',
  },

  // —— 操作 24 条：3 条今天没做（形态成立、说得通，只是没做，由 #145 承接）——
  // 读阻塞边：本房已经会写边（setBlockedBy 就读 inverseRelations 算要删哪些），读回来只差把同一份连接投影两边。
  getDependencies: { tier: 'planned', ticket: '#145' },
  // 当前登录人：Linear 有 viewer 查询；研究笔记把 viewer 的子字段标为未核对，所以先探一次再实现。
  getCurrentUser: { tier: 'planned', ticket: '#145' },
  // 改标签颜色：Linear 的标签自带颜色（IssueLabel.color），listLabels 已经在读它；写只差 issueLabelUpdate。
  setLabelColors: { tier: 'planned', ticket: '#145' },

  // —— 操作 24 条：3 条形态不存在（明确不支持，不是欠账）——
  // 仓库权限（#90 的判定）：Linear 没有「每个仓库的推 / 整理」这种位，写票跟的是登录账号与团队归属。
  // 本房自己在实例上放一条如实回 unsupported 的成员（工厂里的 getRepoPermissions），所以是 backend 补的桩：
  // 注册表那句内部话（backend linear does not implement op …）不该成为给人看的答案。
  getRepoPermissions: { tier: 'unsupported-by-design', stubBy: 'backend' },
  // 建仓：这条能力承诺的是「建远端仓库、提交、推上去」。Linear 的票住在已经存在的团队里，
  // 插件也只认已经存在的团队（绑定声明写的是团队 key），没有「初始化一个容器」这一步。
  initProject: { tier: 'unsupported-by-design', stubBy: 'registry' },
  // 配色文件：与 GitHub、GitLab 同一把尺子 —— 这条能力承诺的不只是「文件存在」，还有「改了算数」。
  // Linear 的颜色真源是远端标签，工作区里放一份手改不会生效的文件只会误导人，属于形态不合。
  ensureLabelColorsFile: { tier: 'unsupported-by-design', stubBy: 'registry' },

  // —— 定位口 3 条：全部提供 ——
  // getRepoKey 在工厂实例上，答案恒为空：Linear 的身份是「绑定声明里那个团队」，没有 owner/name 可解析。
  // 契约对定位口的口径是「答案是名字或者空，空也是答案，不是失败」（#1174 决策 2），所以这不是一条失败桩。
  // 注册表只按 24 条操作那个名录补桩、不给定位口补桩，所以这里不能填「由注册表补桩」——
  // 那样实例上会压根没有这个方法，调用方一调就抛类型错误。
  getRepoKey: { tier: 'provided' },
  describe: { tier: 'provided' },
  // issueAddress 在模块对象上，答案恒为空串：一条 Linear 票的地址要工作区 slug 与票的 slug 才拼得出来，
  // 而定位口只拿得到「仓库引用 + 编号」。票的地址随票走（票的 `url` 字段），与本地 Markdown 同一处理。
  issueAddress: { tier: 'provided' },
} as const satisfies CapabilityRegister
