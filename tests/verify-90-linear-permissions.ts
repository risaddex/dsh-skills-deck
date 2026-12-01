// tests/verify-90-linear-permissions.ts: on a Linear workspace, `deck_context` stops reporting a read it never attempted (#90).
//
// Why this gate exists: the Linear room had no `getRepoPermissions`, so the registry answered with its internal stub
// ("backend linear does not implement op getRepoPermissions") and `deck_context` turned that into "Write permissions could not be
// read this time" — the voice of a transient failure, inviting a retry that can never succeed. Linear has no per-repository
// push/triage bit at all, so the honest answer is "this backend has no such notion". The maintainer's decision on the ticket:
// the room says so in its own words (no mapping, no network call, no probe), and `deck_context` tells the two cases apart.
// This gate asserts:
//   A. the room's own answer: the factory carries an explicit member, it answers `unsupported` with a Linear sentence instead of
//      the registry's internal one, it costs no request, and it does not depend on the account being resolved;
//   B. the two locators this ticket also settled: `getRepoKey` answers null and `issueAddress` answers the empty string (both are
//      answers for a locator, not failures), and `describe` keeps its identity;
//   C. the account in `src/tracker/rooms/linear/capability-register.ts` matches the instance it describes, row by row: the
//      operations recorded as provided, partial or stubbed-by-the-backend exist, and the two recorded as stubbed by the registry
//      really fall through to the registry stub;
//   D. `deck_context` end to end over that room: the note says the backend has no such notion, not that the read failed.
// 门禁归属: src/tracker/rooms/linear/capability-register.ts
// 门禁归属: src/tracker/rooms/linear/permissions.ts
// 门禁归属: src/tracker/rooms/linear/index.ts
// 门禁归属: src/deck/tools/context.ts
// Run: node --import ./scripts/ts-hook.mts tests/verify-90-linear-permissions.ts
import { printGateResult } from './lib/gate-result.ts'
import { createDeckContext } from '../src/deck/tools/context.ts'
import { createRegistry } from '../src/tracker/registry/core.ts'
import { wrapTracker } from '../src/tracker/registry/shape.ts'
import { createGate } from '../src/refresh/rooms/host/refresh-gate.ts'
import { createLedger } from '../src/refresh/rooms/host/quota-ledger.ts'
import { createLinearBackend, linearModule } from '../src/tracker/rooms/linear/index.ts'
import { LINEAR_CAPABILITY_REGISTER } from '../src/tracker/rooms/linear/capability-register.ts'
import { chooseWorkspace, makeDecideStub } from './lib/deck-decide-stub.ts'
import { ACCOUNT, REPO, node, fake, show } from './lib/linear-maps-fake.ts'

let assertions = 0
let failed = 0
const check = (ok: boolean, msg: string): void => { assertions += 1; if (!ok) failed += 1; console.log((ok ? '  PASS ' : '  FAIL ') + msg) }

/** The registry's own stub sentence: `backend <id> does not implement op <name>`. The room's answer must never be this. */
const REGISTRY_STUB = /does not implement op/

// A) the room answers in its own words, and asking costs nothing
{
  const f = fake({ tickets: [] })
  const real: any = createLinearBackend(f.ctx, ACCOUNT)
  check(Object.prototype.hasOwnProperty.call(real, 'getRepoPermissions'), 'A: the factory carries getRepoPermissions itself, so the registry has no stub to fill in')
  // Reached the way the registry reaches it: the module wrapped so a missing operation would show up as the stub.
  const wrapped: any = wrapTracker(linearModule as any, real, null)
  const got: any = await wrapped.getRepoPermissions(REPO, f.ctx)
  const why = got.ok ? 'ok with ' + show(got.data) : String(got.error && got.error.kind) + ': ' + String(got.error && got.error.message)
  check(got.ok === false && got.error && got.error.kind === 'unsupported', 'A: it answers "unsupported" instead of pretending to have read a permission (got ' + why + ')')
  check(!REGISTRY_STUB.test(String(got.error && got.error.message)), 'A: and it is not the registry\'s internal sentence, which reads like a room that has not been built yet (got ' + why + ')')
  check(/Linear/.test(String(got.error && got.error.message)), 'A: the sentence names Linear, so the reader knows whose gap this is (got ' + why + ')')
  check(String(got.error && got.error.message).length <= 200, 'A: the sentence fits the 200 characters deck_context keeps before it slices (got ' + String(got.error && got.error.message).length + ' characters)')
  check(f.calls.length === 0, 'A: asking costs no request: no permission mapping, no probe, nothing goes out (got ' + f.calls.length + ' requests)')
  // The answer does not depend on the account being resolved: with no account and no binding file it is the same sentence,
  // not an `env`/`auth` failure.
  const bare: any = createLinearBackend(f.ctx)
  const same: any = await bare.getRepoPermissions(REPO, f.ctx)
  check(same.ok === false && same.error && same.error.kind === 'unsupported', 'A: with no account resolved and no binding in the workspace the answer is still "unsupported", not a login or environment failure (got ' + (same.ok ? 'ok' : show(same.error && same.error.kind)) + ')')
  check(String(same.error && same.error.message) === String(got.error && got.error.message), 'A: and it is the same sentence word for word, because the answer is about the backend, not about this session')
}

// B) the two locators, and the identity that already worked
{
  const f = fake({ tickets: [] })
  const real: any = createLinearBackend(f.ctx, ACCOUNT)
  check(Object.prototype.hasOwnProperty.call(real, 'getRepoKey'), 'B: getRepoKey is a member of the instance, so the session\'s remote-locator step has something to call')
  const key: any = await real.getRepoKey('/ws/ombrellosolar-backend', f.ctx)
  check(key === null, 'B: and it answers null: the identity of this backend is the bound team, so there is no owner/name to parse (got ' + show(key) + ')')
  check(typeof linearModule.issueAddress === 'function', 'B: issueAddress lives on the module object, the same place describe lives')
  check(linearModule.issueAddress(REPO, 'ENG-1') === '', 'B: and it answers the empty string: a Linear ticket address needs the workspace slug and the ticket slug, which a locator handed only a ref plus a key cannot know (the ticket carries its own url)')
  const ref: any = linearModule.describe({ cwd: '/ws/ombrellosolar-backend' } as any)
  check(ref && ref.refId === '/ws/ombrellosolar-backend' && ref.url === '', 'B: describe still builds the identity from the workspace directory, with no invented url (got ' + show(ref) + ')')
}

// C) the account in the register describes the instance it talks about
{
  const f = fake({ tickets: [] })
  const real: any = createLinearBackend(f.ctx, ACCOUNT)
  const REG: Record<string, any> = LINEAR_CAPABILITY_REGISTER as any
  // Two locators live on the module object on purpose (see the room's member-set type); every other row is about the instance.
  const ON_MODULE = new Set(['describe', 'issueAddress'])
  const wantedOnInstance = Object.keys(REG).filter((name) => {
    const row = REG[name]
    if (ON_MODULE.has(name)) return false
    return row.tier === 'provided' || row.tier === 'partial' || (row.tier === 'unsupported-by-design' && row.stubBy === 'backend')
  })
  const missing = wantedOnInstance.filter((name) => !Object.prototype.hasOwnProperty.call(real, name))
  check(missing.length === 0, 'C: every operation the register records as provided, partial or stubbed by the backend really is on the instance (missing: ' + (missing.length ? missing.join(', ') : 'none') + ')')
  const extra = Object.keys(real).filter((name) => name !== 'id' && !wantedOnInstance.includes(name))
  check(extra.length === 0, 'C: and the instance carries nothing the register leaves out, so the two cannot drift apart in the other direction either (extra: ' + (extra.length ? extra.join(', ') : 'none') + ')')
  // The two rows recorded as stubbed by the registry: no member, and the registry's stub is what a caller meets.
  const wrapped: any = wrapTracker(linearModule as any, real, null)
  for (const name of ['initProject', 'ensureLabelColorsFile']) {
    const row = REG[name]
    const own = Object.prototype.hasOwnProperty.call(real, name)
    const answer: any = await wrapped[name](REPO, 'ENG-1', f.ctx)
    check(row.tier === 'unsupported-by-design' && row.stubBy === 'registry' && own === false,
      'C: ' + name + ' is recorded as stubbed by the registry, and the factory really does not carry it (tier ' + row.tier + ', stubBy ' + row.stubBy + ', member present ' + own + ')')
    check(answer.ok === false && answer.error && answer.error.kind === 'unsupported' && REGISTRY_STUB.test(String(answer.error.message)),
      'C: so a caller still meets an honest "unsupported" for ' + name + ', filled in by the registry (got ' + (answer.ok ? 'ok' : show(answer.error && answer.error.message)) + ')')
  }
  const perms = REG.getRepoPermissions
  check(perms.tier === 'unsupported-by-design' && perms.stubBy === 'backend', 'C: the register records the verdict this ticket decided: getRepoPermissions is unsupported-by-design and the backend supplies the stub (got ' + show(perms) + ')')
  check(f.calls.length === 0, 'C: none of the above went out to Linear (got ' + f.calls.length + ' requests)')
}

// D) deck_context end to end: the settled "no such notion" is not dressed up as a failed read
{
  const f = fake({ tickets: [node(1), node(2)] })
  const backendId = 'linear-90-probe'
  const cwd = '/virtual/linear-90-permissions'
  const registry = createRegistry({} as never)
  registry.register({
    id: backendId, label: 'Linear (#90 probe)', matches: () => false,
    budget: { kind: 'requests-only', countsRequests: true, countsPoints: false, independentBuckets: false },
    describe: () => ({ backend: backendId, refId: 'fixture', name: 'fixture', url: '' }),
    create: () => {
      // Every operation is the real room; only preflight is stubbed to ok so the read does not need a workspace on disk.
      // getRepoPermissions is deliberately NOT overridden: it is the thing under test.
      const real: any = createLinearBackend(f.ctx, ACCOUNT)
      return { ...real, id: backendId, preflight: async () => ({ ok: true }), listMaps: (repo: any) => real.listMaps(repo, f.ctx) }
    },
  } as never)
  chooseWorkspace(cwd, backendId)
  const clock = 1700000000000
  const model = { kind: 'requests-only', countsRequests: true, countsPoints: false, independentBuckets: false }
  const gate = createGate({ ledger: createLedger({ now: () => clock }), now: () => clock, budgetModelOf: () => model } as never)
  const deps: any = {
    registry, gate, now: () => clock, backendCtx: {}, handleFor: () => ({ cwd }),
    decideBackend: makeDecideStub(registry), log: { fire: () => {} },
    getCachedReading: async () => ({ known: false, reason: 'not-measured' }),
    admit: async () => ({ allowed: true, reason: 'test-read' }), accountPort: async () => {},
  }
  const exec = { agent: { session: { id: 'permissions-90', cwd } } }
  const context: any = await createDeckContext(deps).run(exec, {})
  const notes: string[] = (context.notes || []) as string[]
  const settled = notes.find((n) => n.includes('has no notion of repository write permissions')) || ''
  const transient = notes.find((n) => n.includes('could not be read this time')) || ''
  check(context.status === 'ok', 'D: deck_context on a Linear workspace answers ok (got status ' + show(context.status) + ', text ' + show(String(context.text || '').slice(0, 160)) + ')')
  check(settled.length > 0, 'D: and a note says plainly that this backend has no notion of repository write permissions (notes: ' + show(notes) + ')')
  check(transient.length === 0, 'D: no note invites a retry for a read that can never succeed (found: ' + show(transient) + ')')
  check(settled.includes('Linear has no repository permission'), 'D: the note carries the room\'s own sentence, which is the thing that says why (got ' + show(settled) + ')')
  const permissions: any = context.data && context.data.repo && context.data.repo.permissions
  check(permissions && permissions.unknown === true, 'D: the permission cell stays "unknown" rather than inventing a boolean (got ' + show(permissions) + ')')
  check(!(permissions && permissions.push === false), 'D: and it is not mistaken for a read-only repository (a Linear workspace must not be told to fork itself) (got ' + show(permissions) + ')')
}

printGateResult('verify-90-linear-permissions', assertions, failed)
if (failed) process.exit(1)
