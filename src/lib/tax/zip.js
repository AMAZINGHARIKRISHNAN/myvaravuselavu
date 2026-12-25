// A very small ZIP writer, for the year-end pack. No compression ("store"):
// the pack is PDFs and photos, which are compressed already.
//
// Each file gets a local header followed by its bytes; then a central
// directory lists every file, and an end record points at the directory.
// Names are UTF-8 (flag bit 11). No ZIP64: the pack is far under 4 GB.

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const UTF8_FLAG = 0x0800
const MAX_32 = 0xffffffff
const MAX_16 = 0xffff

const TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(bytes) {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// MS-DOS date and time, in local time: what ZIP headers carry.
function dosStamp(date) {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()))
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    day: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

// A name that is safe inside an archive: forward slashes, no drive, no "..".
function checkName(name) {
  if (typeof name !== 'string' || !name || name.startsWith('/') || name.includes('\\') || name.includes('\0') || /^[A-Za-z]:/.test(name)) {
    throw new Error('Bad file name for the ZIP.')
  }
  if (name.split('/').some((part) => part === '' || part === '.' || part === '..')) throw new Error('Bad file name for the ZIP.')
  return name
}

// entries: [{ name, bytes: Uint8Array }]. Returns the whole archive.
export function zipBytes(entries, { date = new Date() } = {}) {
  if (!Array.isArray(entries)) throw new Error('Nothing to put in the ZIP.')
  if (entries.length > MAX_16) throw new Error('Too many files for one ZIP.')
  const encoder = new TextEncoder()
  const { time, day } = dosStamp(date)
  const seen = new Set()
  const files = entries.map((e) => {
    const name = checkName(e?.name)
    if (seen.has(name)) throw new Error('Two files in the ZIP have the same name.')
    seen.add(name)
    if (!ArrayBuffer.isView(e.bytes)) throw new Error('A file for the ZIP has no bytes.')
    const bytes = new Uint8Array(e.bytes.buffer, e.bytes.byteOffset, e.bytes.byteLength)
    const nameBytes = encoder.encode(name)
    if (nameBytes.length > MAX_16) throw new Error('A file name is too long for the ZIP.')
    return { nameBytes, bytes, crc: crc32(bytes) }
  })

  const bodySize = files.reduce((s, f) => s + 30 + f.nameBytes.length + f.bytes.length, 0)
  const directorySize = files.reduce((s, f) => s + 46 + f.nameBytes.length, 0)
  const total = bodySize + directorySize + 22
  if (total > MAX_32) throw new Error('The ZIP would be too large.')

  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  let at = 0
  const u16 = (v) => {
    view.setUint16(at, v, true)
    at += 2
  }
  const u32 = (v) => {
    view.setUint32(at, v >>> 0, true)
    at += 4
  }
  const put = (bytes) => {
    out.set(bytes, at)
    at += bytes.length
  }

  for (const f of files) {
    f.offset = at
    u32(LOCAL)
    u16(20) // version needed
    u16(UTF8_FLAG)
    u16(0) // stored
    u16(time)
    u16(day)
    u32(f.crc)
    u32(f.bytes.length)
    u32(f.bytes.length)
    u16(f.nameBytes.length)
    u16(0) // extra
    put(f.nameBytes)
    put(f.bytes)
  }

  const directoryAt = at
  for (const f of files) {
    u32(CENTRAL)
    u16(20) // made by
    u16(20) // version needed
    u16(UTF8_FLAG)
    u16(0)
    u16(time)
    u16(day)
    u32(f.crc)
    u32(f.bytes.length)
    u32(f.bytes.length)
    u16(f.nameBytes.length)
    u16(0) // extra
    u16(0) // comment
    u16(0) // disk
    u16(0) // internal attributes
    u32(0) // external attributes
    u32(f.offset)
    put(f.nameBytes)
  }

  u32(END)
  u16(0)
  u16(0)
  u16(files.length)
  u16(files.length)
  u32(directorySize)
  u32(directoryAt)
  u16(0) // comment
  return out
}

export const zipBlob = (entries, options) => new Blob([zipBytes(entries, options)], { type: 'application/zip' })
