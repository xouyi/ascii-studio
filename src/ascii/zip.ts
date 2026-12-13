// A minimal ZIP writer and reader, store-only (no compression: the contents are already compressed media).
// shortcut: no zip64, files and archives stay under 4 GB; upgrade if projects can exceed that

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const ZIP64_LOCATOR = 0x07064b50
const UTF8_FLAG = 0x0800
const DOS_DATE = (1 << 5) | 1 // 1980-01-01; the time of a file is not needed

const TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32Update(crc: number, bytes: Uint8Array): number {
  let c = ~crc
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return ~c >>> 0
}

/** CRC-32 of a blob, read in chunks. */
async function crcOf(blob: Blob): Promise<number> {
  const reader = blob.stream().getReader()
  let crc = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return crc
    crc = crc32Update(crc, value)
  }
}

export async function zipBlob(entries: { name: string; data: Blob }[]): Promise<Blob> {
  const enc = new TextEncoder()
  const parts: BlobPart[] = []
  const central: BlobPart[] = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBytes = enc.encode(name)
    if (data.size >= 0xffffffff || nameBytes.length > 0xffff) throw new Error(`"${name}" is too large for a zip file.`)
    const crc = await crcOf(data)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, LOCAL, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, UTF8_FLAG, true)
    local.setUint16(10, 0, true)
    local.setUint16(12, DOS_DATE, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, data.size, true)
    local.setUint32(22, data.size, true)
    local.setUint16(26, nameBytes.length, true)
    const head = new DataView(new ArrayBuffer(46))
    head.setUint32(0, CENTRAL, true)
    head.setUint16(4, 20, true)
    head.setUint16(6, 20, true)
    head.setUint16(8, UTF8_FLAG, true)
    head.setUint16(14, DOS_DATE, true)
    head.setUint32(16, crc, true)
    head.setUint32(20, data.size, true)
    head.setUint32(24, data.size, true)
    head.setUint16(28, nameBytes.length, true)
    head.setUint32(42, offset, true)
    parts.push(local.buffer, nameBytes, data)
    central.push(head.buffer, nameBytes)
    offset += 30 + nameBytes.length + data.size
    if (offset >= 0xffffffff) throw new Error('The project is too large for a zip file.')
  }
  const cdSize = central.reduce((n, p) => n + (p instanceof Blob ? p.size : (p as ArrayBuffer | Uint8Array).byteLength), 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, END, true)
  end.setUint16(8, entries.length, true)
  end.setUint16(10, entries.length, true)
  end.setUint32(12, cdSize, true)
  end.setUint32(16, offset, true)
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' })
}

const bad = () => new Error('This is not a valid zip file.')

/** Every entry of a stored (uncompressed) zip, by name, as slices of the file. The CRC is not checked. */
export async function readZip(file: Blob): Promise<Map<string, Blob>> {
  const tailStart = Math.max(0, file.size - 22 - 0xffff)
  const tail = new DataView(await file.slice(tailStart).arrayBuffer())
  let at = -1
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === END) {
      at = i
      break
    }
  }
  if (at < 0) throw bad()
  if (at >= 20 && tail.getUint32(at - 20, true) === ZIP64_LOCATOR) throw new Error('Zip64 files are not supported.')
  const count = tail.getUint16(at + 10, true)
  const cdSize = tail.getUint32(at + 12, true)
  const cdOffset = tail.getUint32(at + 16, true)
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error('Zip64 files are not supported.')
  if (cdOffset + cdSize > file.size) throw bad()
  const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer())
  const dec = new TextDecoder('utf-8', { fatal: true })
  const out = new Map<string, Blob>()
  let p = 0
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== CENTRAL) throw bad()
    const flags = cd.getUint16(p + 8, true)
    const method = cd.getUint16(p + 10, true)
    const size = cd.getUint32(p + 24, true)
    const nameLen = cd.getUint16(p + 28, true)
    const extraLen = cd.getUint16(p + 30, true)
    const commentLen = cd.getUint16(p + 32, true)
    const local = cd.getUint32(p + 42, true)
    if (flags & 1) throw new Error('Encrypted zip files are not supported.')
    if (method !== 0) throw new Error('Compressed zip entries are not supported.')
    if (cd.getUint32(p + 20, true) !== size || size === 0xffffffff || local === 0xffffffff) throw new Error('Zip64 or compressed entries are not supported.')
    if (p + 46 + nameLen > cd.byteLength) throw bad()
    let name: string
    try {
      name = dec.decode(new Uint8Array(cd.buffer, p + 46, nameLen))
    } catch {
      throw bad()
    }
    if (out.has(name)) throw bad()
    const lh = new DataView(await file.slice(local, local + 30).arrayBuffer())
    if (lh.byteLength < 30 || lh.getUint32(0, true) !== LOCAL) throw bad()
    const start = local + 30 + lh.getUint16(26, true) + lh.getUint16(28, true)
    if (start + size > cdOffset) throw bad()
    out.set(name, file.slice(start, start + size))
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}
