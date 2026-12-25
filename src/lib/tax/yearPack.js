// The year-end pack: one ZIP for one tax year, to hand to the company. It
// holds summary.html (a printable table per person) and every document that
// backs a claim, in one folder per person.
//
// Never in the pack: bank account numbers, IFSC codes, the bank's or the
// account holder's name, the last 4 digits, or a date of birth (only the age
// on December 31). Nothing here reads person.bank except to know what to
// strike out of free text. The documents themselves go in exactly as they
// were uploaded: what a receipt shows, it still shows.
import { RELATION_LABEL, SLOT_LABEL, kindLabel, ruleSentence, sentDay, todayInJapan, yen } from '../../components/tax/labels'
import { ROUTES, STATUS_LABEL, ageOnDec31, transferCount } from './family'
import { rulesFor } from './rules'

const HIDDEN = '•••'
const STATUS_MARK = { ready: '✓', action: '!', no: '✕' }

const escapeHtml = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const digitsOf = (v) => String(v || '').replace(/\D/g, '')

// What must never show: every person's account number (as typed, and as
// digits only), IFSC, holder name and birth date.
function secretsOf(cards) {
  const hard = new Set()
  const holders = new Set()
  const births = new Set()
  for (const { person } of cards) {
    const bank = person?.bank && typeof person.bank === 'object' ? person.bank : {}
    for (const v of [bank.number, bank.ifsc]) if (typeof v === 'string' && v.trim().length >= 6) hard.add(v.trim())
    if (digitsOf(bank.number).length >= 6) hard.add(digitsOf(bank.number))
    if (typeof bank.holder === 'string' && bank.holder.trim().length >= 3) holders.add(bank.holder.trim())
    if (typeof person?.birth === 'string' && person.birth) births.add(person.birth)
  }
  return { hard: [...hard], holders: [...holders], births: [...births] }
}

// Free text typed by hand (a name, a transfer service) with anything secret
// struck out, and any long run of digits too: it could be an account number.
function makeScrub(secrets) {
  const strike = (text, words) =>
    [...words].sort((a, b) => b.length - a.length).reduce((s, w) => s.replace(new RegExp(escapeRegExp(w), 'gi'), HIDDEN), text)
  return (value, { keepHolder = false } = {}) => {
    let s = String(value ?? '').normalize('NFKC')
    s = strike(s, [...secrets.hard, ...secrets.births, ...(keepHolder ? [] : secrets.holders)])
    return s.replace(/\d(?:[ -]?\d){8,}/g, HIDDEN).trim()
  }
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

// A folder name that works on every phone and computer.
export function safeFileName(value, fallback = 'person') {
  const s = String(value ?? '')
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
  const cut = [...s].slice(0, 40).join('').replace(/[. ]+$/, '')
  if (!cut || cut === HIDDEN) return fallback
  return RESERVED.test(cut) ? `_${cut}` : cut
}

const EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif' }

function extensionOf(file) {
  const known = EXT[String(file?.mime || '').toLowerCase()]
  if (known) return known
  const b = file?.bytes
  if (b?.[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf'
  if (b?.[0] === 0xff && b[1] === 0xd8) return 'jpg'
  if (b?.[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  return 'bin'
}

const countedOf = (card, year) =>
  (card.yearTransfers || [])
    .map((t) => ({ transfer: t, count: transferCount(t, card.person.id, year) }))
    .filter((x) => x.count.counts)
    .sort((a, b) => sentDay(a.transfer).localeCompare(sentDay(b.transfer)))

const isFileId = (v) => typeof v === 'string' && v && v !== 'not-needed'

// The documents one person's claim rests on: their own (relationship proof,
// translation, exception proof) and, for each transfer that counts, the
// receipt and its translation.
function docsFor(card, year) {
  const { person } = card
  const docs = person.docs || {}
  const slots = ['relationship', 'translation', ...(person.exception && person.exception !== 'none' ? ['exception'] : isFileId(docs.exception) ? ['exception'] : [])]
  const out = slots.map((slot) => ({
    role: slot,
    label: SLOT_LABEL[slot],
    fileId: isFileId(docs[slot]) ? docs[slot] : null,
    state: docs[slot] === 'not-needed' ? 'Not needed' : isFileId(docs[slot]) ? 'Attached' : 'Missing',
  }))
  for (const { transfer } of countedOf(card, year)) {
    const day = sentDay(transfer)
    out.push({
      role: 'receipt',
      label: `Receipt for the ${day} transfer`,
      fileId: isFileId(transfer.receiptFileId) ? transfer.receiptFileId : null,
      state: isFileId(transfer.receiptFileId) ? 'Attached' : 'Missing',
    })
    if (isFileId(transfer.translationFileId)) {
      out.push({ role: 'receipt-translation', label: `Translation of the ${day} receipt`, fileId: transfer.translationFileId, state: 'Attached' })
    }
  }
  return out
}

// Every document the pack needs, so the caller knows what to decrypt.
export function packFileIds({ year, cards }) {
  const ids = new Set()
  for (const card of cards || []) for (const d of docsFor(card, year)) if (d.fileId) ids.add(d.fileId)
  return [...ids]
}

const CSS = `
body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;color:#111;background:#fff;margin:0 auto;padding:24px 16px;max-width:820px;font-size:14px;line-height:1.45}
h1{font-size:20px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 6px;padding-top:14px;border-top:2px solid #111}h3{font-size:13px;margin:16px 0 4px;text-transform:uppercase;letter-spacing:.04em;color:#444}
p{margin:4px 0}.small{font-size:12px;color:#444}
table{border-collapse:collapse;width:100%;margin:6px 0}th,td{border:1px solid #999;padding:5px 7px;text-align:left;vertical-align:top}th{background:#eee;font-weight:600}
td.num,th.num{text-align:right;white-space:nowrap}
.status{font-weight:700;white-space:nowrap}.ready{color:#046c4e}.action{color:#92400e}.no{color:#b91c1c}
ul{margin:4px 0;padding-left:20px}.wrap{overflow-x:auto}
@media print{body{padding:0;max-width:none;font-size:12px}section{break-inside:avoid}a{color:inherit;text-decoration:none}}
`.trim()

const statusHtml = (status) =>
  status ? `<span class="status ${status.status}">${STATUS_MARK[status.status]} ${escapeHtml(STATUS_LABEL[status.status])}</span>` : '<span class="status">Not checked</span>'

// Builds the files for the ZIP.
//   year       the tax year
//   cards      [{ person, status, yearTransfers, plans }] as the Family tab makes them
//   files      the taxFiles records (headers)
//   fileBytes  decrypted documents by file id: { [id]: { bytes, mime } } or a Map
// Returns [{ name, bytes }], summary.html first.
export function yearPackEntries({ year, cards = [], files = [], fileBytes = {}, rules = rulesFor(year), madeOn = todayInJapan() }) {
  const secrets = secretsOf(cards)
  const scrub = makeScrub(secrets)
  const encoder = new TextEncoder()
  const headers = new Map(files.map((f) => [f.id, f]))
  const bytesOf = (id) => (fileBytes instanceof Map ? fileBytes.get(id) : fileBytes?.[id]) || null

  const entries = []
  const folders = new Set()
  const sections = []
  const overview = []

  for (const card of cards) {
    const { person, status } = card
    const name = scrub(person.nickname, { keepHolder: true }) || RELATION_LABEL[person.relation] || 'Person'
    let folder = safeFileName(name)
    for (let n = 2; folders.has(folder.toLowerCase()); n++) folder = `${safeFileName(name)}-${n}`
    folders.add(folder.toLowerCase())

    const counted = countedOf(card, year)
    const total = counted.reduce((s, c) => s + c.count.amount, 0)
    const rule = status?.rule || null
    const age = rule?.age ?? ageOnDec31(person.birth, year)
    const relation = RELATION_LABEL[person.relation] || 'Relative'

    // Documents: each file goes in once, however many places link to it.
    const placed = new Map()
    const numbers = {}
    const docRows = docsFor(card, year).map((d) => {
      if (!d.fileId) return { ...d, path: null }
      if (placed.has(d.fileId)) return { ...d, path: placed.get(d.fileId) }
      const file = bytesOf(d.fileId)
      if (!headers.has(d.fileId) || !ArrayBuffer.isView(file?.bytes)) return { ...d, path: null, state: 'Attached, but the file could not be found' }
      numbers[d.role] = (numbers[d.role] || 0) + 1
      const path = `${folder}/${d.role}-${numbers[d.role]}.${extensionOf(file)}`
      placed.set(d.fileId, path)
      entries.push({ name: path, bytes: file.bytes })
      return { ...d, path }
    })

    const facts = [
      ['Relation', relation],
      ['Age on December 31', age === null || age === undefined ? 'Not known' : String(age)],
      ['Lives', person.livesAbroad === false ? 'In Japan' : 'Abroad'],
      ['Rule', status && rules ? [kindLabel(rule.kind, rules), ruleSentence(rule, year, rules)].filter(Boolean).join('. ') : `No checked tax rules for ${year}.`],
      ['Amount sent that counts', yen(total)],
      ['Transfers counted', String(counted.length)],
      ...(rule?.target ? [['Minimum for the year', yen(rule.target)]] : []),
    ]

    const transferRows = counted
      .map(({ transfer: t, count }) => {
        const route = ROUTES[t.route]?.label || 'Not set'
        const confirmed = t.taxOfficeConfirmed?.on ? ` (tax office confirmed ${escapeHtml(t.taxOfficeConfirmed.on)})` : ''
        return `<tr><td>${escapeHtml(sentDay(t))}</td><td class="num">${escapeHtml(yen(count.amount))}</td><td>${escapeHtml(scrub(t.method) || '-')}</td><td>${escapeHtml(route)}${confirmed}</td><td>${t.receiptFileId ? 'Yes' : 'No'}</td></tr>`
      })
      .join('')

    const missing = status?.missing || []
    sections.push(
      `<section><h2>${escapeHtml(name)}</h2>` +
        `<p>${statusHtml(status)}</p>` +
        (status?.note ? `<p>${escapeHtml(status.note)}</p>` : '') +
        `<div class="wrap"><table>${facts.map(([k, v]) => `<tr><th scope="row">${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('')}</table></div>` +
        `<h3>Transfers that count in ${year}</h3>` +
        (counted.length
          ? `<div class="wrap"><table><tr><th>Date sent</th><th class="num">Amount</th><th>Service</th><th>Route</th><th>Receipt</th></tr>${transferRows}` +
            `<tr><th scope="row">Total</th><td class="num"><strong>${escapeHtml(yen(total))}</strong></td><td colspan="3"></td></tr></table></div>`
          : '<p>None.</p>') +
        '<h3>What is missing</h3>' +
        (missing.length ? `<ul>${missing.map((m) => `<li>${escapeHtml(scrub(m, { keepHolder: true }))}</li>`).join('')}</ul>` : `<p>${status ? 'Nothing.' : 'Not checked.'}</p>`) +
        '<h3>Documents</h3>' +
        `<ul>${docRows
          .map((d) => `<li>${escapeHtml(d.label)}: ${d.path ? `<a href="${escapeHtml(d.path.split('/').map(encodeURIComponent).join('/'))}">${escapeHtml(d.path)}</a>` : escapeHtml(d.state)}</li>`)
          .join('')}</ul></section>`
    )
    overview.push(
      `<tr><td>${escapeHtml(name)}</td><td>${escapeHtml(relation)}</td><td class="num">${age === null || age === undefined ? '-' : age}</td><td>${statusHtml(status)}</td><td class="num">${escapeHtml(yen(total))}</td><td class="num">${counted.length}</td><td class="num">${placed.size}</td></tr>`
    )
  }

  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>Family support: year-end pack ${escapeHtml(year)}</title><style>${CSS}</style></head><body>` +
    `<h1>Family support: year-end pack for ${escapeHtml(year)}</h1>` +
    `<p class="small">Made on ${escapeHtml(madeOn)}. Amounts are in yen. Ages are on December 31, ${escapeHtml(year)}. Bank details are not included.</p>` +
    (cards.length
      ? `<div class="wrap"><table><tr><th>Person</th><th>Relation</th><th class="num">Age</th><th>Status</th><th class="num">Counted</th><th class="num">Transfers</th><th class="num">Files</th></tr>${overview.join('')}</table></div>`
      : '<p>No family members for this year.</p>') +
    sections.join('') +
    `<p class="small">Estimates only. Confirm important decisions with the tax office or a licensed tax accountant.</p></body></html>`

  // Last check before anything leaves: no account number or IFSC, anywhere.
  const names = entries.map((e) => e.name).join('\n')
  if (secrets.hard.some((s) => html.includes(s) || names.includes(s))) throw new Error('The pack was stopped: it would have shown bank details.')

  return [{ name: 'summary.html', bytes: encoder.encode(html) }, ...entries]
}
