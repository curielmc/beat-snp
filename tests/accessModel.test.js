import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'http://sb'
process.env.SUPABASE_SERVICE_KEY = 'svc'

const { canManageClass } = await import('../api/_lib/supabase.js')
const { scoreRows } = await import('../api/public-leaderboard.js')
const masquerade = (await import('../api/masquerade.js')).default

const CLASS = '10000000-0000-0000-0000-000000000001'

// Fake Supabase: `caller` is signed in, `member` says whether the target is in their class.
function fakeSupabase({ caller, member }) {
  const reply = body => new Response(JSON.stringify(body), { status: 200 })
  global.fetch = async url => {
    const u = String(url)
    if (u.endsWith('/auth/v1/user')) return reply({ id: 'me', email: 'me@t.io' })
    if (u.includes('/profiles?id=eq.me')) return reply([{ role: caller }])
    if (u.includes('/profiles?id=eq.kid')) return reply([{ id: 'kid', role: 'student' }])
    if (u.includes('/class_memberships')) return reply(member ? [{ id: 'm' }] : [])
    if (u.includes('/admin/users/')) return reply({ email: 'kid@t.io' })
    if (u.includes('generate_link')) return reply({ hashed_token: 'h' })
    throw new Error(`unexpected ${u}`)
  }
}

const viewAs = async opts => {
  fakeSupabase(opts)
  const res = await masquerade(new Request('http://x/api/masquerade', {
    method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ target_user_id: 'kid' })
  }))
  return res.status
}

test('a pending teacher cannot impersonate or manage a class', async () => {
  assert.equal(await viewAs({ caller: 'pending_teacher', member: true }), 403)
  assert.equal(await canManageClass('me', 'pending_teacher', CLASS), false)
})

test('an approved teacher can impersonate only a student in their class', async () => {
  assert.equal(await viewAs({ caller: 'teacher', member: true }), 200)
  assert.equal(await viewAs({ caller: 'teacher', member: false }), 403)
})

test('the signed-out leaderboard carries names and scores only', () => {
  const rows = scoreRows(
    [{ id: 'p1', owner_type: 'user', owner_id: 'u1', cash_balance: 90, starting_cash: 100 },
     { id: 'p2', owner_type: 'user', owner_id: 'u2', cash_balance: 100, starting_cash: 100 }],
    [{ portfolio_id: 'p1', ticker: 'A', shares: 2, avg_cost: 1 }],
    [{ id: 'u1', full_name: 'Ann', username: 'ann', is_public: false },
     { id: 'u2', full_name: 'Bo', username: 'bo', is_public: true }],
    [], { A: 10 }
  )
  assert.deepEqual(rows, [
    { name: 'Ann', score: 10, username: null },
    { name: 'Bo', score: 0, username: 'bo' }
  ])
  const [row] = scoreRows([{ id: 'p', owner_type: 'user', owner_id: 'u', cash_balance: 1, starting_cash: 1 }],
    [], [{ id: 'u', full_name: 'kid@school.edu' }], [], {})
  assert.equal(row.name, 'Investor')
})
