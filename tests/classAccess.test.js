import test from 'node:test'
import assert from 'node:assert/strict'

import { canManageClass } from '../api/_lib/supabase.js'

const CLASS_ID = '11111111-2222-3333-4444-555555555555'

function stubClass(teacherId) {
  globalThis.fetch = async () => new Response(JSON.stringify([{ teacher_id: teacherId }]), { status: 200 })
}

test('a teacher manages only their own class', async () => {
  stubClass('owner')
  assert.equal(await canManageClass('owner', 'teacher', CLASS_ID), true)
  assert.equal(await canManageClass('someone-else', 'teacher', CLASS_ID), false)
  assert.equal(await canManageClass('owner', 'student', CLASS_ID), false)
})

test('admins manage any class, and ids carrying extra filters are refused', async () => {
  stubClass('owner')
  assert.equal(await canManageClass('admin-id', 'admin', CLASS_ID), true)
  assert.equal(await canManageClass('admin-id', 'admin', `${CLASS_ID}&select=*`), false)
})
