import { describe, expect, it } from 'vitest'
import zlib from 'node:zlib'
import { crc32, zipBlob, zipBytes } from './zip'

// A second, separate reader: it starts from the END record, walks the central
// directory, then checks every local header against it. CRCs are checked with
// Node's own zlib, not with the writer's table.
function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let end = bytes.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('no end record')
  const count = view.getUint16(end + 10, true)
  const directorySize = view.getUint32(end + 12, true)
  const directoryAt = view.getUint32(end + 16, true)
  expect(view.getUint16(end + 8, true)).toBe(count)
  expect(directoryAt + directorySize).toBe(end)
  expect(end + 22 + view.getUint16(end + 20, true)).toBe(bytes.length)

  const files = []
  let at = directoryAt
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50)
    const flags = view.getUint16(at + 8, true)
    const method = view.getUint16(at + 10, true)
    const crc = view.getUint32(at + 16, true)
    const packed = view.getUint32(at + 20, true)
    const size = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true)
    const extra = view.getUint16(at + 30, true)
    const comment = view.getUint16(at + 32, true)
    const offset = view.getUint32(at + 42, true)
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
    at += 46 + nameLength + extra + comment

    // The local header must say the same.
    expect(view.getUint32(offset, true)).toBe(0x04034b50)
    expect(view.getUint16(offset + 6, true)).toBe(flags)
    expect(view.getUint16(offset + 8, true)).toBe(method)
    expect(view.getUint32(offset + 14, true)).toBe(crc)
    expect(view.getUint32(offset + 18, true)).toBe(packed)
    expect(view.getUint32(offset + 22, true)).toBe(size)
    const localName = view.getUint16(offset + 26, true)
    const localExtra = view.getUint16(offset + 28, true)
    expect(decoder.decode(bytes.subarray(offset + 30, offset + 30 + localName))).toBe(name)
    const start = offset + 30 + localName + localExtra
    const data = bytes.subarray(start, start + packed)
    files.push({ name, flags, method, crc, packed, size, data })
  }
  expect(at).toBe(end)
  return files
}

const text = (s) => new TextEncoder().encode(s)

describe('zip writer', () => {
  it('matches the standard CRC-32', () => {
    expect(crc32(text('123456789'))).toBe(0xcbf43926)
    expect(crc32(new Uint8Array(0))).toBe(0)
    const random = globalThis.crypto.getRandomValues(new Uint8Array(5000))
    expect(crc32(random)).toBe(zlib.crc32(random))
  })

  it('writes files a separate reader gets back whole', () => {
    const big = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 31 + (i >> 8)) & 0xff)
    const entries = [
      { name: 'summary.html', bytes: text('<p>hello</p>') },
      { name: 'Appa/receipt-1.pdf', bytes: big },
      { name: 'அம்மா/写真-1.jpg', bytes: new Uint8Array([1, 2, 3]) },
      { name: 'empty.txt', bytes: new Uint8Array(0) },
    ]
    const bytes = zipBytes(entries, { date: new Date(2026, 11, 26, 10, 30, 40) })
    const files = readZip(bytes)
    expect(files.map((f) => f.name)).toEqual(entries.map((e) => e.name))
    files.forEach((f, i) => {
      expect(f.method).toBe(0)
      expect(f.flags & 0x0800).toBe(0x0800)
      expect(f.size).toBe(entries[i].bytes.length)
      expect(f.packed).toBe(f.size)
      expect(f.crc).toBe(zlib.crc32(f.data))
      expect([...f.data.subarray(0, 50)]).toEqual([...entries[i].bytes.subarray(0, 50)])
      expect(Buffer.from(f.data).equals(Buffer.from(entries[i].bytes))).toBe(true)
    })
    // Date 2026-12-26, time 10:30:40.
    const view = new DataView(bytes.buffer)
    expect(view.getUint16(12, true)).toBe(((2026 - 1980) << 9) | (12 << 5) | 26)
    expect(view.getUint16(10, true)).toBe((10 << 11) | (30 << 5) | 20)
  })

  it('writes a valid empty archive', () => {
    const bytes = zipBytes([])
    expect(bytes.length).toBe(22)
    expect(readZip(bytes)).toEqual([])
  })

  it('refuses unsafe or repeated names and missing bytes', () => {
    const b = new Uint8Array(1)
    for (const name of ['', '/abs.txt', '../up.txt', 'a/../b.txt', 'a\\b.txt', 'C:/x.txt', 'a//b.txt']) {
      expect(() => zipBytes([{ name, bytes: b }])).toThrow(/bad file name/i)
    }
    expect(() => zipBytes([{ name: 'a.txt', bytes: b }, { name: 'a.txt', bytes: b }])).toThrow(/same name/i)
    expect(() => zipBytes([{ name: 'a.txt', bytes: 'text' }])).toThrow(/no bytes/i)
  })

  it('gives a Blob marked as a ZIP', async () => {
    const blob = zipBlob([{ name: 'a.txt', bytes: text('a') }])
    expect(blob.type).toBe('application/zip')
    const files = readZip(new Uint8Array(await blob.arrayBuffer()))
    expect(files[0].name).toBe('a.txt')
  })
})
