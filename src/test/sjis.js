// Shift-JIS (CP932) bytes for a test fixture. TextEncoder only writes UTF-8, so
// the table is built by decoding every possible byte pair once.
let table = null

function build() {
  const decoder = new TextDecoder('shift_jis')
  const map = new Map()
  for (let b = 0xa1; b <= 0xdf; b++) map.set(decoder.decode(Uint8Array.of(b)), [b])
  const leads = [...Array(0x9f - 0x81 + 1).keys()].map((i) => i + 0x81).concat([...Array(0xfc - 0xe0 + 1).keys()].map((i) => i + 0xe0))
  for (const lead of leads) {
    for (let trail = 0x40; trail <= 0xfc; trail++) {
      if (trail === 0x7f) continue
      const ch = decoder.decode(Uint8Array.of(lead, trail))
      if (ch.length === 1 && ch !== '\ufffd' && !map.has(ch)) map.set(ch, [lead, trail])
    }
  }
  return map
}

export function sjisBytes(text) {
  table ||= build()
  const out = []
  for (const ch of text) {
    if (ch.charCodeAt(0) < 0x80) out.push(ch.charCodeAt(0))
    else if (table.has(ch)) out.push(...table.get(ch))
    else throw new Error(`No Shift-JIS byte for ${ch}`)
  }
  return Uint8Array.from(out)
}
