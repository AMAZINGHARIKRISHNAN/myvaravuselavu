// Japanese words → English, for anything already saved in Japanese.
//
// The app is read in English. Shop names, notes and payslip lines that were
// saved in Japanese (typed, or imported before the readers wrote English) are
// found here, sent to Gemini as words only — no amounts, no dates, nothing
// else from the record — and changed only after you have seen the list.
import { ask, MODEL_LITE } from './ai'
import { englishFor } from './payslipTerms'

// Hiragana, katakana (full and half width) and kanji.
const JAPANESE = /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/

export const hasJapanese = (text) => typeof text === 'string' && JAPANESE.test(text)

export const ENGLISH_PROMPT = [
  'Translate each Japanese text below into short, natural English.',
  '- Shops and brands use their usual English name: セブン-イレブン is 7-Eleven, ローソン is Lawson, 西友 is Seiyu.',
  '- A station or place keeps its name in English letters: 博多駅 is Hakata Station.',
  '- Payslip items use the usual payroll term: 基本給 is Base pay, 健康保険料 is Health insurance.',
  '- Food and items are plain English: おにぎり 鮭 is Rice ball (salmon).',
  '- Keep any numbers and English already in the text.',
  'Return JSON only: an object with every original text as a key and its English as the value.',
].join('\n')

const MAX_PER_ASK = 60

// Many texts in as few calls as possible. Returns a Map of original → English
// for the ones that came back clean: a reply that is empty or still Japanese
// is left out, so that text simply stays as it was.
export async function toEnglish(texts = [], { model = MODEL_LITE } = {}) {
  const todo = [...new Set(texts.filter(hasJapanese).map((t) => t.trim()))]
  const out = new Map()
  // Payslip words this app already knows need no call.
  for (const t of todo) {
    const known = englishFor(t)
    if (known) out.set(t, known)
  }
  const rest = todo.filter((t) => !out.has(t))
  for (let i = 0; i < rest.length; i += MAX_PER_ASK) {
    const batch = rest.slice(i, i + MAX_PER_ASK)
    const reply = await ask(`${ENGLISH_PROMPT}\n\n${JSON.stringify(batch)}`, {
      json: true,
      model,
      feature: 'entry',
    })
    for (const t of batch) {
      const en = typeof reply?.[t] === 'string' ? reply[t].trim() : ''
      if (en && !hasJapanese(en) && en.length <= 120) out.set(t, en)
    }
  }
  return out
}

// ---- What is still in Japanese ---------------------------------------------

const FIELDS = {
  expenses: ['store', 'note', 'fromPlace', 'toPlace'],
  income: ['note', 'source'],
  recurring: ['name', 'store', 'note'],
  transfers: ['note'],
  windfalls: ['label', 'note'],
}

const NAMES = { expenses: 'Expense', income: 'Income', recurring: 'Monthly payment', transfers: 'Transfer', windfalls: 'Gain' }

// Every saved text with Japanese in it, plus payslip lines with no English.
//   [{ name, id, field, text, line? }]
export function findJapanese(collections = {}) {
  const found = []
  for (const [name, fields] of Object.entries(FIELDS)) {
    for (const record of collections[name] || []) {
      if (!record?.id) continue
      for (const field of fields) {
        if (hasJapanese(record[field])) found.push({ name, id: record.id, field, text: record[field].trim() })
      }
    }
  }
  for (const record of collections.income || []) {
    const slip = record?.payslip
    if (!record?.id || !slip) continue
    for (const side of ['payments', 'deductions', 'attendance']) {
      ;(Array.isArray(slip[side]) ? slip[side] : []).forEach((line, i) => {
        if (hasJapanese(line?.ja) && (!line.en || hasJapanese(line.en)) && !englishFor(line.ja)) {
          found.push({ name: 'income', id: record.id, field: 'payslip', side, index: i, text: line.ja.trim() })
        }
      })
    }
  }
  return found
}

export const label = (item) => (item.field === 'payslip' ? 'Payslip item' : NAMES[item.name] || 'Record')

// The writes that put the English in, and the writes that undo them. One
// update per record, however many of its fields change.
export function englishOps(found = [], english = new Map(), collections = {}) {
  const byRecord = new Map()
  for (const item of found) {
    const en = english.get(item.text)
    if (!en) continue
    const key = `${item.name}/${item.id}`
    const entry = byRecord.get(key) || { name: item.name, id: item.id, data: {}, undo: {} }
    if (item.field === 'payslip') {
      const record = (collections.income || []).find((r) => r.id === item.id)
      if (!record?.payslip) continue
      if (!entry.data.payslip) {
        entry.undo.payslip = record.payslip
        entry.data.payslip = structuredClone(record.payslip)
      }
      entry.data.payslip[item.side][item.index].en = en
    } else {
      const record = (collections[item.name] || []).find((r) => r.id === item.id)
      entry.undo[item.field] = record?.[item.field] ?? item.text
      entry.data[item.field] = en
    }
    byRecord.set(key, entry)
  }
  const entries = [...byRecord.values()]
  return {
    ops: entries.map((e) => ({ op: 'update', name: e.name, id: e.id, data: e.data })),
    undo: entries.map((e) => ({ op: 'update', name: e.name, id: e.id, data: e.undo })),
    count: entries.length,
  }
}
