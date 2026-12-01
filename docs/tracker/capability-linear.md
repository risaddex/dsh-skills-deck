# Linear backend capability register

The account of what the Linear backend does and does not do, one row per capability. The four verdicts and the rules for choosing between them are written at the top of `src/tracker/contract/capability-answer.ts`; this page is the human-readable view of the data file, and the gate `tests/verify-capability-register.ts` fails when the two disagree.

The rule most easily misremembered: **`partial` is not "not implemented"**. The method is there and the main path really works; what does not match the promise is some kinds of input, which the backend answers with a plain "unsupported" on the spot instead of silently dropping them. Recording those as `provided` would let the account say "everything is fine" about a known gap.

Implementation truth: `src/tracker/rooms/linear/index.ts` (the factory) plus the file named in each row. Two locators are not on the factory instance — `describe` and `issueAddress` live on the module object `linearModule` — and the member set derived from this file names them out on purpose, the same shape the Markdown room uses.

Every `planned` and `partial` row is carried by [#145](https://github.com/risaddex/dsh-skills-deck/issues/145), a task ticket under the map [Wayfinder: Linear room parity](https://github.com/risaddex/dsh-skills-deck/issues/56). That ticket lists each gap with what closing it needs.

This account was written by [#90](https://github.com/risaddex/dsh-skills-deck/issues/90), whose decision also settled the three "this backend has no such notion" rows.

## Operations (24 in total: 11 provided, 7 partial, 3 planned, 3 unsupported by design)

| Capability | Verdict | Evidence |
|---|---|---|
| preflight | provided | `preflight.ts`: resolves the binding and asks the account seam, and reports the configured accounts as metadata. The identification chain calls it every cycle. |
| list | partial | `read.ts`. Narrowing by state, by label and by update time works. Asking to filter by `type` (anything other than `map`), by `parentKey`, by a list of `keys` or by `isPullRequest: true` is answered with "unsupported" rather than a query, because this version cannot translate those fields into Linear's own filter. |
| get | partial | `read.ts`: one ticket by UUID or identifier, with its blocking edges attached. Reading comments works for the host (the oldest N of the newest 200, which the host slices against what it already loaded), but `opts.comments.after` is not honoured, so there is no second page. |
| getDependencies | planned | Not built. The write path already reads the relation connection to work out which edges to delete (`relations.ts`), so the reading half is that same connection projected in both directions. |
| create | partial | `write.ts`: title, body, labels, type, parent and the idempotency anchor all work. `assignees` are refused, because resolving people to Linear users is not implemented and creating the ticket without them would be a guess. |
| close | provided | `write.ts`: moves the ticket to its team's first `completed` state. A close reason is written as a comment before the move, so it can be read back from the timeline. |
| reopen | provided | `write.ts`: moves the ticket to its team's first `unstarted` state. |
| comment | provided | `write.ts` (`commentOnIssue`). |
| update | partial | `write.ts`: the title and the body can be changed. A milestone or a custom field is answered with "unsupported" instead of being cleared, because clearing them would be a guess. |
| setLabels | provided | `labels.ts`: resolves names to the team's labels, creates the missing ones inside that team, and compares `expectedUpdatedAt` before writing. |
| setAssignees | partial | `assignees.ts`: one person, by name or e-mail, with `expectedUpdatedAt` compared before writing. Two or more are refused, because Linear assigns one person per ticket. |
| setParent | provided | `write.ts` (`setParentOfIssue`), with `expectedUpdatedAt` compared before writing. |
| setBlockedBy | provided | `relations.ts`: native `blocks` relations with cover semantics, plus the self-loop and cycle checks that run before anything is written. |
| getCurrentUser | planned | Not built. Linear has a `viewer` query; `research/12-linear-accounts-facts.md` marks its subfields as unverified, so a probe against a real account comes first. |
| initProject | unsupported by design | There is nothing to initialise. The capability promises "create the repository, commit and publish"; Linear tickets live in a team that already exists and the plugin binds to an existing team key, so no such container is ever created from here. |
| listLabels | provided | `label-list.ts`: the team's labels plus the workspace-wide ones, with their colours. It fails as a whole rather than handing back a partial list, because the list items have no place to say "this is incomplete". |
| setLabelColors | planned | Not built. Linear labels carry a colour and `listLabels` already reads it; writing it needs `issueLabelUpdate`. |
| counts | partial | `paging.ts`. Counting uses the same filter translation as `list`, so the same four filter fields are answered with "unsupported". When the walk hits its page cap it refuses to answer with a number that is only a lower bound. |
| listPage | partial | `paging.ts`: cursor paging ordered by creation time, using the same filter translation as `list` and sharing its four refused fields. |
| getRepoPermissions | unsupported by design | `permissions.ts`. Linear has no per-repository push or triage bit: writing follows the logged-in account and its team membership. The room answers in its own words instead of leaving the registry's internal sentence (`backend linear does not implement op …`) as the human-readable answer. |
| listSubIssues | provided | `sub-issues.ts`: pages through the children to the 1000-ticket cap and reports `capped` when it stops before the end, so an incomplete list cannot be mistaken for a complete one. |
| ensureLabelColorsFile | unsupported by design | The colour truth on Linear is the remote label, so a file in the workspace would have no reader and an edit to it would change nothing. The same verdict, with the same reasoning, is recorded for GitHub and GitLab. |
| listMaps | provided | `maps.ts`: the server-side label filter, a second in-memory check, order by update time, and `truncated` when the page cap is reached. |
| readBudget | provided | `paging.ts` (`readBudgetOf`): requests only, reported by the room itself rather than guessed by the caller. |

## Locators (3 in total: 3 provided)

| Capability | Verdict | Evidence |
|---|---|---|
| getRepoKey | provided | On the factory instance, and the answer is always `null`: the identity of this backend is the team named in the binding, so there is no `owner/name` to parse. For a locator the empty answer is an answer, not a failure. The registry does not back-fill locators, which is why this row cannot say "stubbed by the registry". |
| describe | provided | **On the module object** (`linearModule.describe`): builds the repository identity from the workspace directory, which the identification chain uses. `url` stays empty, because the plugin does not invent a Linear address. |
| issueAddress | provided | **On the module object**, and the answer is always the empty string: a ticket address on Linear needs the workspace slug and the ticket slug, and a locator that is handed only a repository reference plus a ticket number cannot know either. The address travels on the ticket itself, in its `url` field. |

## Changes

- 2026-12-01 ([#90](https://github.com/risaddex/dsh-skills-deck/issues/90)): the register is created. Linear was the only room with no capability account, so every row here is a first verdict. Three rows record that this backend has no such notion (`getRepoPermissions`, `initProject`, `ensureLabelColorsFile`); three record work that has not started (`getDependencies`, `getCurrentUser`, `setLabelColors`); seven record inputs that built operations answer with "unsupported" today, which is the part the earlier accounts in this repository would have called `provided`. `getRepoPermissions` is the row the ticket was filed for: the factory now carries an explicit member that says, in Linear's own words, that there is no repository permission to read, instead of letting the registry's internal sentence reach the reader.
- The totals in the two headings are part of the gate: it compares them against the rows below them, so a row that is added or re-judged without updating the heading fails.

## Handover

Delivered with map [#56](https://github.com/risaddex/dsh-skills-deck/issues/56) (Linear room parity), first version by [#90](https://github.com/risaddex/dsh-skills-deck/issues/90). When an implementation moves on, change the data file, the row in this table and, if the tier changes, the heading totals in the same commit; the gate names the row that is out of line.
