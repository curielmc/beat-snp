export const config = { runtime: 'edge' }

import { SUPABASE_URL, SUPABASE_SERVICE_KEY, sbFetch, jsonResponse } from './_lib/supabase.js'
import { renderNewsletterHtml, htmlToText } from './_lib/newsletterRender.js'
import { sendMail, mailConfigured } from './_lib/mail.js'

const APP_BASE = process.env.APP_BASE_URL || 'https://beat-snp.com'

export default async function handler(req) {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  const authHeader = req.headers.get('authorization')
  if (!authHeader) return jsonResponse({ error: 'Unauthorized' }, 401)
  const token = authHeader.replace('Bearer ', '')

  const ADMIN_SECRET = process.env.NEWSLETTER_ADMIN_SECRET
  let role = null
  let userId = null

  if (ADMIN_SECRET && token === ADMIN_SECRET) {
    // Service-level admin access — bypass user JWT auth
    role = 'admin'
  } else {
    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_SERVICE_KEY }
    })
    if (!userRes.ok) return jsonResponse({ error: 'Unauthorized' }, 401)
    const user = await userRes.json()
    userId = user.id

    const profile = await sbFetch(`/profiles?id=eq.${user.id}&select=role`)
    role = profile?.[0]?.role
    if (role !== 'teacher' && role !== 'admin') return jsonResponse({ error: 'Forbidden' }, 403)
  }

  const { newsletter_id, subject, intro_html } = await req.json().catch(() => ({}))
  if (!newsletter_id) return jsonResponse({ error: 'newsletter_id required' }, 400)

  const rows = await sbFetch(`/newsletters?id=eq.${newsletter_id}&select=*`)
  const nl = rows?.[0]
  if (!nl) return jsonResponse({ error: 'Newsletter not found' }, 404)

  const cls = await sbFetch(`/classes?id=eq.${nl.class_id}&select=id,class_name,teacher_id,public_slug`)
  const klass = cls?.[0]
  if (!klass) return jsonResponse({ error: 'Class not found' }, 404)
  if (role !== 'admin' && klass.teacher_id !== userId) return jsonResponse({ error: 'Forbidden' }, 403)

  const teacherProfile = await sbFetch(`/profiles?id=eq.${klass.teacher_id}&select=email`)
  const replyTo = teacherProfile?.[0]?.email || null
  const ccList = ['martin@myecfo.com']

  if (nl.status === 'sent') return jsonResponse({ error: 'Newsletter already sent' }, 409)

  if (!mailConfigured()) return jsonResponse({ error: 'Email not configured' }, 500)

  // Apply edits
  const finalSubject = (subject || nl.subject || '').trim()
  const finalIntro = intro_html || nl.intro_html || ''

  // Recipients: students minus unsubscribes + confirmed parents minus unsubscribes
  const memberships = await sbFetch(
    `/class_memberships?class_id=eq.${nl.class_id}&select=user_id,profiles:profiles(email,full_name,newsletter_token)`
  ) || []
  const unsubs = await sbFetch(
    `/newsletter_unsubscribes?class_id=eq.${nl.class_id}&select=user_id`
  ) || []
  const unsubSet = new Set(unsubs.map(u => u.user_id))

  const studentRecipients = memberships
    .map(m => ({
      email: m.profiles?.email,
      token: m.profiles?.newsletter_token,
      kind: 'student',
      user_id: m.user_id
    }))
    .filter(r => r.email && r.token && !unsubSet.has(r.user_id))

  const parentSubs = await sbFetch(
    `/newsletter_parent_subscribers?class_id=eq.${nl.class_id}&confirmed_at=not.is.null&unsubscribed_at=is.null&select=email,token`
  ) || []
  const parentRecipients = parentSubs.map(p => ({
    email: p.email,
    token: p.token,
    kind: 'parent'
  }))

  // De-dupe by email (in case a parent uses the student's email)
  const seenEmails = new Set()
  const recipients = [...studentRecipients, ...parentRecipients].filter(r => {
    const e = r.email.toLowerCase()
    if (seenEmails.has(e)) return false
    seenEmails.add(e)
    return true
  })

  if (!recipients.length) {
    return jsonResponse({ error: 'No eligible recipients' }, 400)
  }

  const classSignupUrl = klass.public_slug ? `${APP_BASE}/newsletter/subscribe/${klass.public_slug}` : null

  // Send in parallel chunks — sequential sends hit the 25s Edge timeout on large classes.
  let sentCount = 0
  const errors = []
  const CHUNK_SIZE = 10

  async function sendOne(r) {
    const unsubscribeUrl = `${APP_BASE}/api/newsletter-unsubscribe?token=${encodeURIComponent(r.token)}&class_id=${nl.class_id}`
    const html = renderNewsletterHtml({
      subject: finalSubject,
      introHtml: finalIntro,
      payload: nl.payload,
      unsubscribeUrl,
      classSignupUrl
    })
    try {
      const res = await sendMail({
          to: [r.email],
          reply_to: replyTo ? [replyTo] : undefined,
          subject: finalSubject,
          html,
          text: htmlToText(html),
          headers: {
            'List-Unsubscribe': `<${unsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
          }
        })
      if (res.ok) sentCount++
      else {
        let errBody = null
        try { errBody = await res.json() } catch { try { errBody = await res.text() } catch {} }
        errors.push({ email: r.email, status: res.status, detail: errBody })
      }
    } catch (e) {
      errors.push({ email: r.email, error: e.message })
    }
  }

  for (let i = 0; i < recipients.length; i += CHUNK_SIZE) {
    await Promise.all(recipients.slice(i, i + CHUNK_SIZE).map(sendOne))
  }

  // Send a single internal copy so Martin can see what went out.
  if (sentCount > 0) {
    const internalHtml = renderNewsletterHtml({
      subject: finalSubject,
      introHtml: finalIntro,
      payload: nl.payload,
      unsubscribeUrl: `${APP_BASE}/api/newsletter-unsubscribe?token=internal&class_id=${nl.class_id}`,
      classSignupUrl
    })
    const internalSubject = `[copy] ${finalSubject} — sent to ${sentCount} of ${recipients.length}`
    for (const internalTo of ccList) {
      await sendMail({
          to: [internalTo],
          reply_to: replyTo ? [replyTo] : undefined,
          subject: internalSubject,
          html: internalHtml
        }).catch(() => null)
    }
  }

  // Mark sent
  await sbFetch(`/newsletters?id=eq.${newsletter_id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      status: 'sent',
      sent_at: new Date().toISOString(),
      subject: finalSubject,
      intro_html: finalIntro,
      recipients_count: sentCount
    })
  })

  return jsonResponse({ sent: sentCount, total: recipients.length, errors })
}
