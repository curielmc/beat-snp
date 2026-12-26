export const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
export const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY
export const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
// FMP_API_KEY is the preferred name; the older VITE_ name is still read.
export const FMP_KEY = process.env.FMP_API_KEY || process.env.VITE_FMP_API_KEY

export async function sbFetch(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    ...options,
    headers: {
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...options.headers
    }
  })

  if (!res.ok) {
    throw new Error(await res.text())
  }

  if (res.status === 204) return null
  const text = await res.text()
  if (!text) return null
  return JSON.parse(text)
}

export async function sbRpc(fn, body) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  })

  if (!res.ok) {
    throw new Error(await res.text())
  }

  return res.json()
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Admins manage every class; a teacher only their own. The UUID check keeps a
// caller-supplied id from adding filters to these service-key queries.
export async function canManageClass(userId, role, classId) {
  if (!UUID.test(String(classId))) return false
  if (role === 'admin') return true
  if (role !== 'teacher') return false
  const rows = await sbFetch(`/classes?id=eq.${classId}&select=teacher_id`)
  return rows?.[0]?.teacher_id === userId
}

export function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

export async function fetchUserFromToken(token) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`
    }
  })
  if (!res.ok) return null
  return res.json().catch(() => null)
}

export async function loadProfile(userId) {
  const data = await sbFetch(
    `/profiles?id=eq.${userId}&select=id,role,email,full_name,date_of_birth,parent_email,parent_language,parental_consent_status,parental_consent_at,parental_consent_expires_at&limit=1`
  )
  return data?.[0] || null
}
