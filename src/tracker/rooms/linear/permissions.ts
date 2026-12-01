/**
 * src/tracker/rooms/linear/permissions.ts —— getRepoPermissions 在 Linear 上的答案（#90）
 *
 * ── Linear 没有「仓库权限」这回事 ──────────────────────────────────────────────
 * 契约这条能力要的是两个布尔：能不能推（写票、评论、改标签）、能不能整理别人的票。
 * GitHub 从仓库自己的 `.permissions` 读，GitLab 从账号在远端上的角色折出来，本地 Markdown 回 unsupported。
 * Linear 的权限不是按仓库发的：票住在一个工作区里的团队里，能不能写跟的是**登录账号**与它在团队里的角色，
 * 没有「这个仓库上你能不能推」这一位可读。所以本房如实回 unsupported，而不是编两个布尔。
 *
 * ── 为什么由本房自己开口，而不是让注册表补桩 ────────────────────────────────────
 * 注册表给缺的成员补的那句桩是**内部话**（`backend linear does not implement op getRepoPermissions`），
 * 它读起来像「这间房还没做到」，而真相是「这件事在这个后端上不存在」。宿主的 `deck_context`
 * 会把这句话原样带到给人看的提示里，于是人看到的是一个永远不会成功的重试邀请。
 * 本房放一条显式成员，用它自己的话把「没有这种概念」说出来（#90 决定 1）。
 *
 * ── 这一条不打网络、不碰绑定、不解析账号 ────────────────────────────────────────
 * 答案不随账号变，也不随工作区变：没有绑定、没登录，答案还是这一句。
 * 所以它不调 `using()`，失败也只有一种（unsupported），不存在「连不上」这类要重试的路。
 * 反例：不要为了「至少读一次」而先解析账号 —— 那会把一个定下来的答案变成一次可能失败的出站。
 */
import type { OpContext } from '../../contract/contexts.js'
import type { RepositoryRef } from '../../contract/entities.js'
import type { OpResult, RepoPermissions } from '../../contract/results.js'
import { ERROR_KIND } from '../../contract/vocabulary.js'
import { failLinear } from './errors.js'

/**
 * 给人看的那一句。写成英语的完整句子（ADR 20261113 第 3 条：面给人的文字是英语），
 * 并且压在宿主的 200 字符截断以内（`src/deck/tools/context.ts` 会把失败消息切片后原样带上），
 * 免得提示在一句话中间被切断。
 */
const NO_PERMISSION_MODEL =
  'Linear has no repository permission to read: writing there follows the logged-in account and its team membership, not a push or triage bit per repository.'

/**
 * 仓库写权限在 Linear 上的答案：诚实回「本后端没有这种概念」。
 *
 * 入参一个都不用：这条答案与仓库、与账号都无关（理由见文件头）。两个参数按契约形状保留，
 * 因为它们决定调用点的形状，而不是这条答案的内容。
 */
export function getRepoPermissionsOf(_repo: RepositoryRef, _ctx: OpContext): Promise<OpResult<RepoPermissions>> {
  return Promise.resolve(failLinear(ERROR_KIND.UNSUPPORTED, NO_PERMISSION_MODEL))
}
