// Reads a .zip file in the browser (no upload): the list of files, and any
// file's contents. Handles stored and deflated files, which is what zip
// tools make. Uses the browser's own decompression.
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

export async function openZip(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  // The end-of-archive record: the last 22+ bytes, before an optional comment.
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { end = i; break; }
  }
  if (end < 0) throw new Error('That isn’t a .zip file');
  const count = u16(buf, end + 10);
  let p = u32(buf, end + 16);
  const entries = [];
  const utf8 = new TextDecoder('utf-8');
  for (let n = 0; n < count; n++) {
    if (u32(buf, p) !== 0x02014b50) throw new Error('That .zip file looks broken');
    const method = u16(buf, p + 10);
    const compressed = u32(buf, p + 20);
    const size = u32(buf, p + 24);
    const nameLen = u16(buf, p + 28);
    const extraLen = u16(buf, p + 30);
    const commentLen = u16(buf, p + 32);
    const offset = u32(buf, p + 42);
    const name = utf8.decode(buf.subarray(p + 46, p + 46 + nameLen));
    if (!name.endsWith('/')) entries.push({ name, method, size, compressed, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  async function read(entry) {
    const o = entry.offset;
    if (u32(buf, o) !== 0x04034b50) throw new Error('That .zip file looks broken');
    const start = o + 30 + u16(buf, o + 26) + u16(buf, o + 28);
    const raw = buf.subarray(start, start + entry.compressed);
    if (entry.method === 0) return raw;
    if (entry.method !== 8) throw new Error('This .zip uses a kind of compression the browser can’t open');
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return { entries, read };
}
