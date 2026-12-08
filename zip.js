/* Ghép lại một tệp .docx (thực chất là tệp zip) trong trình duyệt, không cần thư viện ngoài.
   Giữ nguyên các phần đã nén của gói mẫu, chỉ thêm phần mới (document.xml) ở dạng không nén. */
(function (root) {
  "use strict";
  var TABLE = null;
  function crc32(u8) {
    if (!TABLE) {
      TABLE = new Uint32Array(256);
      for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; TABLE[n] = c >>> 0; }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) crc = TABLE[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function readZip(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), i = u8.length - 22;
    while (i >= 0 && dv.getUint32(i, true) !== 0x06054b50) i--;
    if (i < 0) throw new Error("Tệp mẫu không phải zip");
    var count = dv.getUint16(i + 10, true), off = dv.getUint32(i + 16, true), out = [];
    for (var k = 0; k < count; k++) {
      if (dv.getUint32(off, true) !== 0x02014b50) throw new Error("Danh mục zip hỏng");
      var nl = dv.getUint16(off + 28, true), el = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true), lo = dv.getUint32(off + 42, true);
      var csize = dv.getUint32(off + 20, true);
      var lnl = dv.getUint16(lo + 26, true), lel = dv.getUint16(lo + 28, true), start = lo + 30 + lnl + lel;
      out.push({
        nameBytes: u8.slice(off + 46, off + 46 + nl), method: dv.getUint16(off + 10, true),
        time: dv.getUint16(off + 12, true), date: dv.getUint16(off + 14, true), crc: dv.getUint32(off + 16, true),
        csize: csize, usize: dv.getUint32(off + 24, true), raw: u8.subarray(start, start + csize)
      });
      off += 46 + nl + el + cl;
    }
    return out;
  }

  function build(entries) {
    var size = 22, i, e;
    for (i = 0; i < entries.length; i++) { e = entries[i]; size += 30 + e.nameBytes.length + e.csize + 46 + e.nameBytes.length; }
    var out = new Uint8Array(size), dv = new DataView(out.buffer), p = 0, offsets = [];
    for (i = 0; i < entries.length; i++) {
      e = entries[i]; offsets.push(p);
      dv.setUint32(p, 0x04034b50, true); dv.setUint16(p + 4, 20, true); dv.setUint16(p + 6, 0, true); dv.setUint16(p + 8, e.method, true);
      dv.setUint16(p + 10, e.time, true); dv.setUint16(p + 12, e.date, true); dv.setUint32(p + 14, e.crc, true);
      dv.setUint32(p + 18, e.csize, true); dv.setUint32(p + 22, e.usize, true); dv.setUint16(p + 26, e.nameBytes.length, true); dv.setUint16(p + 28, 0, true);
      p += 30; out.set(e.nameBytes, p); p += e.nameBytes.length; out.set(e.raw, p); p += e.csize;
    }
    var cdStart = p;
    for (i = 0; i < entries.length; i++) {
      e = entries[i];
      dv.setUint32(p, 0x02014b50, true); dv.setUint16(p + 4, 20, true); dv.setUint16(p + 6, 20, true); dv.setUint16(p + 8, 0, true); dv.setUint16(p + 10, e.method, true);
      dv.setUint16(p + 12, e.time, true); dv.setUint16(p + 14, e.date, true); dv.setUint32(p + 16, e.crc, true);
      dv.setUint32(p + 20, e.csize, true); dv.setUint32(p + 24, e.usize, true); dv.setUint16(p + 28, e.nameBytes.length, true);
      dv.setUint16(p + 30, 0, true); dv.setUint16(p + 32, 0, true); dv.setUint16(p + 34, 0, true); dv.setUint16(p + 36, 0, true);
      dv.setUint32(p + 38, 0, true); dv.setUint32(p + 42, offsets[i], true);
      p += 46; out.set(e.nameBytes, p); p += e.nameBytes.length;
    }
    dv.setUint32(p, 0x06054b50, true); dv.setUint16(p + 4, 0, true); dv.setUint16(p + 6, 0, true);
    dv.setUint16(p + 8, entries.length, true); dv.setUint16(p + 10, entries.length, true);
    dv.setUint32(p + 12, p - cdStart, true); dv.setUint32(p + 16, cdStart, true); dv.setUint16(p + 20, 0, true);
    return out;
  }

  /* shell: Uint8Array của gói mẫu (không có document.xml). extras: [{ name, data: Uint8Array }] */
  function rebuild(shell, extras) {
    var entries = readZip(shell), enc = new TextEncoder(), d = new Date();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    extras.forEach(function (x) {
      entries.push({ nameBytes: enc.encode(x.name), method: 0, time: dosTime, date: dosDate, crc: crc32(x.data), csize: x.data.length, usize: x.data.length, raw: x.data });
    });
    return build(entries);
  }

  var api = { rebuild: rebuild, crc32: crc32, readZip: readZip };
  root.SoZip = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
