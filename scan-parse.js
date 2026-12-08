/* Phân tích chữ đọc được từ ảnh (tin nhắn, phiếu hẹn, hợp đồng) thành các mục của lịch chụp.
   Chạy hoàn toàn trong máy, không gửi dữ liệu đi đâu. Dùng được cả trong trình duyệt lẫn Node (để kiểm tra). */
(function (root) {
  "use strict";

  /* Bỏ dấu và hạ chữ thường nhưng giữ nguyên độ dài, để vị trí trong bản gấp khớp với bản gốc. */
  function fold(s) {
    var t = String(s || "").normalize("NFC"), out = "";
    for (var i = 0; i < t.length; i++) {
      var c = t.charAt(i);
      if (c === "đ" || c === "Đ") { out += "d"; continue; }
      var d = c.normalize("NFD").charAt(0);
      out += d.toLowerCase();
    }
    return out;
  }
  function pad(n) { return String(n).padStart(2, "0"); }
  function validDate(y, m, d) { var x = new Date(y, m - 1, d); return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d; }
  function mask(s, a, b) { return s.slice(0, a) + new Array(b - a + 1).join(" ") + s.slice(b); }
  function titleCase(s) {
    return s.toLowerCase().replace(/(^|\s)(\S)/g, function (m, a, b) { return a + b.toUpperCase(); });
  }
  function emptyVal(s) { return !s || /^(chua co|khong co|khong|none|n\/a|null|\-+|\.+)$/.test(fold(s).trim()); }

  var PHONE = /(?:\+?84|0)[\s.\-]?[35789](?:[\s.\-]?\d){8}(?!\d)/g;
  function normPhone(raw) {
    var d = raw.replace(/\D/g, "");
    if (d.indexOf("84") === 0 && d.length === 11) d = "0" + d.slice(2);
    if (d.length !== 10) return null;
    return d.slice(0, 4) + " " + d.slice(4, 7) + " " + d.slice(7);
  }

  var TIME = /(?<![\d:])(\d{1,2})\s*(?:h|g|gio|:)\s*(\d{2})?(?!\d)/g;
  var DATE_SLASH = /(?<![\d.,\/])(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?:\s*[\/\-.]\s*(\d{4}|\d{2}))?(?![\d\/]|[.,]\d|\s*(?:tr|trieu|k|m|d|vnd|nghin|ngan)\b)/g;
  var DATE_TEXT = /(?<![\d])(\d{1,2})\s*thang\s*(\d{1,2})(?:\s*(?:nam\s*)?(\d{4}))?(?!\d)/g;
  var LUNAR_MARK = /^\s*[\(\[]?\s*(?:am\s*lich|am|al)\b/;

  var NAP = /nap\s*tai|le\s*nap|\bnap\b|an\s*hoi|le\s*hoi|dam\s*ngo/g;
  var CUOI = /ngay\s*cuoi|le\s*cuoi|thanh\s*hon|vu\s*quy|tan\s*hon|don\s*dau|ruoc\s*dau|tiec\s*cuoi|\bcuoi\b/g;
  var BRIDE = /co\s*dau|nha\s*gai|ben\s*gai|\bdau\b|\bgai\b|\bvo\b/g;
  var GROOM = /chu\s*re|nha\s*trai|ben\s*trai|\bre\b|\btrai\b|\bchong\b/g;
  var ADDR_GROOM = /(?:dia\s*chi\s*|d\/?c\s*|dc\s*)?(?:nha|ben)\s*trai/;
  var ADDR_BRIDE = /(?:dia\s*chi\s*|d\/?c\s*|dc\s*)?(?:nha|ben)\s*gai/;
  var MONEY_KW = [
    ["deposit", /da\s*coc|dat\s*coc|\bcoc\b|da\s*nhan|ung\s*truoc|da\s*chuyen|da\s*thanh\s*toan|da\s*dat/g],
    ["remain", /con\s*lai|con\s*thieu|can\s*thanh\s*toan|\bthieu\b|\bcon\b/g],
    ["price", /tron\s*goi|tong\s*tien|thanh\s*tien|bao\s*gia|chi\s*phi|\bgia\b|\btong\b|\bgoi\b/g]
  ];
  var AMOUNT = /(?<![\d.,])(\d+(?:[.,]\d+)*)\s*(trieu|tr|m(?![a-z])|k|nghin|ngan|dong|vnd|d(?![a-z]))?(?:\s?(\d{1,3})(?![\d]))?/g;

  function matches(re, s) {
    var out = [], m; re.lastIndex = 0;
    while ((m = re.exec(s))) { out.push({ i: m.index, e: m.index + m[0].length, m: m }); if (m[0].length === 0) re.lastIndex++; }
    return out;
  }

  function parseAmount(m) {
    var numTxt = m[1], unit = m[2] || "", tail = m[3];
    var base;
    if (/^\d{1,3}([.,]\d{3})+$/.test(numTxt)) base = parseInt(numTxt.replace(/[.,]/g, ""), 10);
    else if (/^\d+[.,]\d+$/.test(numTxt)) base = parseFloat(numTxt.replace(",", "."));
    else base = parseInt(numTxt, 10);
    if (isNaN(base)) return null;
    var big = /^(trieu|tr|m)$/.test(unit), small = /^(k|nghin|ngan)$/.test(unit);
    var val;
    if (big) {
      val = base;
      if (tail && Math.floor(base) === base) val = base + parseFloat("0." + tail);
      val = Math.round(val * 1e6);
    } else if (small) { val = Math.round(base * 1e3); tail = null; }
    else {
      val = Math.round(base); tail = null;
      /* số trần như "cọc 500" hay "giá 3500" là nghìn; số rất nhỏ ("1 thợ", "2 ngày") không phải tiền */
      if (!unit && val < 10000) val = val >= 100 ? val * 1000 : 0;
    }
    return { value: val, unit: unit, usedTail: big && !!tail };
  }

  /* Ngày âm -> dương: dò các ngày dương quanh hôm nay để tìm ngày âm khớp (không phải tháng nhuận). */
  function lunarToSolar(d, m, y, ref, Lunar) {
    if (!Lunar || !Lunar.fromSolar) return null;
    var start = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 60), best = null;
    for (var i = 0; i < 520; i++) {
      var t = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      var l = Lunar.fromSolar(t.getDate(), t.getMonth() + 1, t.getFullYear());
      if (l.day === d && l.month === m && !l.leap && (!y || l.year === y)) { best = t; break; }
    }
    return best;
  }

  function parse(text, opts) {
    opts = opts || {};
    var ref = opts.today || new Date();
    var Lunar = opts.Lunar || (root && root.Lunar);
    var res = { found: [], warnings: [] };
    var rawLines = String(text || "").replace(/\r/g, "").split("\n");
    var lines = rawLines.map(function (raw) { return { raw: raw, f: fold(raw), kind: "" }; }).filter(function (l) { return l.f.trim(); });
    var used = {};

    /* ---- Địa chỉ nhà trai / nhà gái ---- */
    lines.forEach(function (L, idx) {
      var m;
      [["addrGroom", ADDR_GROOM], ["addrBride", ADDR_BRIDE]].forEach(function (p) {
        if (res[p[0]]) return;
        m = p[1].exec(L.f);
        if (!m) return;
        var after = L.raw.slice(m.index + m[0].length).replace(/^\s*[:\-–—.]+\s*/, "").trim();
        var next = lines[idx + 1];
        if (!after && next && !/[:]/.test(next.raw.slice(0, 18))) { after = next.raw.trim(); next.kind = "addr"; }
        if (after && !emptyVal(after)) { res[p[0]] = after; res.found.push(p[0]); }
        L.kind = "addr";
      });
    });

    /* Các dòng còn lại dùng để tìm số, ngày, tiền. Dòng địa chỉ bị loại để số nhà không bị nhầm thành ngày. */
    function bodyLines() { return lines.filter(function (L) { return L.kind !== "addr"; }); }

    /* ---- Số điện thoại ---- */
    var phones = [];
    bodyLines().forEach(function (L, bi, arr) {
      var f = L.f.replace(/(?<=\d)[o](?=[\d\s.\-])/g, "0").replace(/(?<=[\d\s.\-])[o](?=\d)/g, "0").replace(/(?<=\d)[li](?=\d)/g, "1");
      L.fp = f;
      matches(PHONE, f).forEach(function (pm) {
        var num = normPhone(pm.m[0]); if (!num) return;
        var before = f.slice(0, pm.i), who = null, lb = -1, lg = -1;
        matches(BRIDE, before).forEach(function (x) { lb = x.i; });
        matches(GROOM, before).forEach(function (x) { lg = x.i; });
        if (lb >= 0 || lg >= 0) who = lb > lg ? "bride" : "groom";
        else {
          var prev = arr[bi - 1];
          if (prev && !/\d{6}/.test(prev.f)) {
            var pb = matches(BRIDE, prev.f).length, pg = matches(GROOM, prev.f).length;
            if (pb || pg) who = pb >= pg && pb ? "bride" : "groom";
          }
        }
        phones.push({ num: num, who: who, line: L, i: pm.i, e: pm.e });
        L.fp = mask(L.fp, pm.i, pm.e);
      });
      if (!L.fp) L.fp = f;
    });
    var pb = phones.filter(function (p) { return p.who === "bride"; })[0];
    var pg = phones.filter(function (p) { return p.who === "groom"; })[0];
    var free = phones.filter(function (p) { return !p.who; });
    if (!pb && free.length) pb = free.shift();
    if (!pg && free.length) pg = free.shift();
    if (pb) { res.phoneBride = pb.num; res.found.push("phoneBride"); }
    if (pg) { res.phoneGroom = pg.num; res.found.push("phoneGroom"); }

    /* ---- Tên cô dâu, chú rể ---- */
    var names = {};
    bodyLines().forEach(function (L) {
      var labs = [];
      matches(BRIDE, L.f).forEach(function (x) { labs.push({ who: "bride", i: x.i, e: x.e }); });
      matches(GROOM, L.f).forEach(function (x) { labs.push({ who: "groom", i: x.i, e: x.e }); });
      labs.sort(function (a, b) { return a.i - b.i; });
      labs.forEach(function (lab, k) {
        if (names[lab.who]) return;
        /* "SĐT chồng em: 09..." là nhãn của số điện thoại, không phải của tên */
        if (/\b(sdt|so\s*dt|dt|zalo|so|lh|lien\s*he)\s*[:\-–]?\s*$/.test(L.f.slice(Math.max(0, lab.i - 12), lab.i))) return;
        var end = k + 1 < labs.length ? labs[k + 1].i : L.raw.length;
        var seg = (L.fp || L.f) === L.f ? L.raw.slice(lab.e, end) : L.raw.slice(lab.e, end);
        /* bỏ số điện thoại trong đoạn */
        var segF = (L.fp || L.f).slice(lab.e, end);
        var keep = "";
        for (var q = 0; q < seg.length; q++) keep += segF.charAt(q) === " " && seg.charAt(q) !== " " ? " " : seg.charAt(q);
        var nm = keep.replace(/^[\s:\-–—.]+/, "").replace(/\b(sdt|so dt|dt|zalo|sđt|số|tên)\b\s*[:\-–]?/gi, " ")
          .replace(/[\s:\-–—,.&+]+$/, "").replace(/^[\s:\-–—,.&+]+/, "").replace(/\s{2,}/g, " ").trim();
        var pron = /^(em|anh|chi|la|ten|cua|ten la)\s+/i;
        while (pron.test(nm)) nm = nm.replace(pron, "");
        if (/^(em|anh|chi|a|la|cua)$/i.test(nm)) return;
        if (!nm || emptyVal(nm) || /\d/.test(nm) || nm.length < 2 || nm.length > 40 || !/^[\p{L}\s.'’]+$/u.test(nm)) return;
        names[lab.who] = nm === nm.toUpperCase() ? titleCase(nm) : nm;
      });
    });
    var nm = "";
    if (names.bride && names.groom) nm = names.bride + " & " + names.groom;
    else if (names.bride || names.groom) nm = names.bride || names.groom;
    if (!nm) {
      for (var i = 0; i < lines.length && !nm; i++) {
        var l = lines[i]; var m1 = /^\s*(?:ten\s*(?:khach(?:\s*hang)?)?|khach\s*hang|kh)\s*[:\-–]\s*/.exec(l.f);
        if (m1) { var v = l.raw.slice(m1[0].length).trim(); if (v && !emptyVal(v) && !/\d{5,}/.test(v)) nm = v === v.toUpperCase() ? titleCase(v) : v; }
      }
    }
    if (!nm && lines.length) {
      var c = lines[0].raw.trim();
      if (/^[\p{L}\s.'’]{2,30}\s*(?:&|\+|–|—|-|và|va)\s*[\p{L}\s.'’]{2,30}$/u.test(c) && !/\b(goi|gia|coc|cuoi|nap)\b/.test(lines[0].f)) nm = c;
    }
    if (nm) { res.name = nm; res.found.push("name"); }

    /* ---- Ngày giờ ---- */
    var items = [];
    var body = bodyLines();
    body.forEach(function (L, bi) {
      var f = L.fp || L.f;
      var lunarFlags = [];
      var dm = [];
      matches(DATE_TEXT, f).forEach(function (x) { dm.push({ i: x.i, e: x.e, d: +x.m[1], m: +x.m[2], y: x.m[3] ? +x.m[3] : 0 }); });
      var f2 = f; dm.forEach(function (x) { f2 = mask(f2, x.i, x.e); });
      matches(DATE_SLASH, f2).forEach(function (x) {
        var y = x.m[3] ? (x.m[3].length === 2 ? 2000 + +x.m[3] : +x.m[3]) : 0;
        dm.push({ i: x.i, e: x.e, d: +x.m[1], m: +x.m[2], y: y });
      });
      dm = dm.filter(function (x) { return x.m >= 1 && x.m <= 12 && x.d >= 1 && x.d <= 31; }).sort(function (a, b) { return a.i - b.i; });
      if (!dm.length) { L.dates = []; return; }
      var f3 = f2; dm.forEach(function (x) { f3 = mask(f3, x.i, x.e); });
      var tm = matches(TIME, f3).filter(function (x) { return +x.m[1] <= 24 && (!x.m[2] || +x.m[2] < 60); });
      var napPos = matches(NAP, f), cuoiPos = matches(CUOI, f);
      var prevLabel = null;
      var prev = body[bi - 1];
      if (prev && prev.labelOnly) prevLabel = prev.labelOnly;
      dm.forEach(function (x, k) {
        var segStart = k ? dm[k - 1].e : 0, segEnd = k + 1 < dm.length ? dm[k + 1].i : f.length;
        var lastN = -1, lastC = -1;
        napPos.forEach(function (y) { if (y.i < x.i && y.i >= segStart - 40) lastN = Math.max(lastN, y.i); });
        cuoiPos.forEach(function (y) { if (y.i < x.i && y.i >= segStart - 40) lastC = Math.max(lastC, y.i); });
        var label = lastN < 0 && lastC < 0 ? null : (lastN > lastC ? "nap" : "cuoi");
        if (!label) {
          napPos.forEach(function (y) { if (y.i >= x.e && y.i < segEnd) label = label || "nap"; });
          cuoiPos.forEach(function (y) { if (y.i >= x.e && y.i < segEnd) label = label || "cuoi"; });
        }
        if (!label && prevLabel) label = prevLabel;
        var tt = tm.filter(function (t) { return t.i >= segStart && t.e <= segEnd; });
        tt.sort(function (a, b) { return Math.abs(a.i - x.e) - Math.abs(b.i - x.e); });
        var time = null;
        if (tt.length) {
          var h = +tt[0].m[1], mi = tt[0].m[2] ? +tt[0].m[2] : 0;
          var near = f.slice(tt[0].e, tt[0].e + 12), lead = f.slice(Math.max(0, tt[0].i - 9), tt[0].i);
          if ((/\b(chieu|toi)\b/.test(near) || /\b(chieu|toi)\s*$/.test(lead)) && h < 12) h += 12;
          if (h >= 24) h = 0;
          time = pad(h) + ":" + pad(mi);
        } else {
          var nx = body[bi + 1];
          if (nx && !(nx.dates && nx.dates.length) && /^\s*(?:luc\s*)?\d{1,2}\s*(?:h|g|gio|:)\s*\d{0,2}\s*(?:sang|chieu|toi)?\s*$/.test(nx.f)) {
            var tm2 = matches(TIME, nx.f)[0];
            if (tm2) { var h2 = +tm2.m[1]; if (/chieu|toi/.test(nx.f) && h2 < 12) h2 += 12; time = pad(h2 % 24) + ":" + pad(tm2.m[2] ? +tm2.m[2] : 0); }
          }
        }
        var after = f.slice(x.e, x.e + 16), before = f.slice(Math.max(0, x.i - 14), x.i);
        var isLunar = LUNAR_MARK.test(after) || /am\s*lich\s*[:\-]?\s*$/.test(before);
        items.push({ d: x.d, m: x.m, y: x.y, time: time, label: label, lunar: isLunar, order: items.length });
      });
      L.dates = dm;
      /* dòng chỉ có nhãn ngày (vd "Ngày cưới:") để nhãn này áp cho ngày ở dòng kế tiếp */
      L.labelOnly = null;
    });
    /* nhãn đứng riêng một dòng, ngày ở dòng sau: tìm lại */
    body.forEach(function (L, bi) {
      if (L.dates && L.dates.length) return;
      var f = L.fp || L.f;
      var n = matches(NAP, f).length, c = matches(CUOI, f).length;
      if ((n || c) && !/\d/.test(f.replace(/\s/g, ""))) L.labelOnly = n >= c && n ? "nap" : "cuoi";
    });
    /* chạy lại phần gán nhãn cho ngày thiếu nhãn dựa trên dòng nhãn đứng riêng ngay trước đó */
    var cursor = 0;
    body.forEach(function (L, bi) {
      var cnt = L.dates ? L.dates.length : 0;
      for (var k = 0; k < cnt; k++) {
        var it = items[cursor + k];
        if (it && !it.label && bi > 0 && body[bi - 1].labelOnly) it.label = body[bi - 1].labelOnly;
      }
      cursor += cnt;
    });

    function toIso(it) {
      var y = it.y, d = it.d, m = it.m;
      var day = null;
      if (it.lunar) {
        var s = lunarToSolar(d, m, y || 0, ref, Lunar);
        if (s) { day = s; res.warnings.push("Ngày " + pad(d) + "/" + pad(m) + " âm lịch đã đổi sang " + pad(s.getDate()) + "/" + pad(s.getMonth() + 1) + "/" + s.getFullYear() + " dương lịch."); }
      }
      if (!day) {
        if (!y) {
          y = ref.getFullYear();
          if (validDate(y, m, d) && (new Date(y, m - 1, d) - ref) < -60 * 86400000) y++;
        }
        if (!validDate(y, m, d)) return null;
        day = new Date(y, m - 1, d);
      }
      return day.getFullYear() + "-" + pad(day.getMonth() + 1) + "-" + pad(day.getDate()) + "T" + (it.time || "07:00");
    }
    var nap = items.filter(function (x) { return x.label === "nap"; })[0];
    var cuoi = items.filter(function (x) { return x.label === "cuoi"; })[0];
    var rest = items.filter(function (x) { return !x.label; });
    function key(it) { var iso = toIso(it); return iso || "9"; }
    rest.sort(function (a, b) { return key(a) < key(b) ? -1 : 1; });
    if (!nap && !cuoi) {
      if (rest.length === 1) cuoi = rest[0];
      else if (rest.length >= 2) { nap = rest[0]; cuoi = rest[1]; }
    } else if (!cuoi && rest.length) cuoi = rest[rest.length - 1];
    else if (!nap && rest.length) nap = rest[0];
    if (nap) { var a = toIso(nap); if (a) { res.napTai = a; res.found.push("napTai"); if (!nap.time) res.warnings.push("Nạp Tài chưa thấy giờ, tạm để 07:00."); } }
    if (cuoi) { var b = toIso(cuoi); if (b) { res.ngayCuoi = b; res.found.push("ngayCuoi"); if (!cuoi.time) res.warnings.push("Ngày Cưới chưa thấy giờ, tạm để 07:00."); } }

    /* ---- Tiền ---- */
    var money = { price: 0, deposit: 0, remain: 0 }, looseCurrency = 0;
    body.forEach(function (L, bi) {
      var f = L.fp || L.f;
      var f2 = f;
      (L.dates || []).forEach(function (x) { f2 = mask(f2, x.i, x.e); });
      matches(TIME, f2).forEach(function (x) { f2 = mask(f2, x.i, x.e); });
      var events = [];
      MONEY_KW.forEach(function (p) { matches(p[1], f2).forEach(function (x) { events.push({ t: "kw", k: p[0], i: x.i, e: x.e }); }); });
      matches(AMOUNT, f2).forEach(function (x) {
        var a = parseAmount(x.m); if (!a || !a.value) return;
        events.push({ t: "amt", a: a, i: x.i, e: x.e });
      });
      events.sort(function (p, q) { return p.i - q.i; });
      /* bỏ từ khóa nằm trong cùng đoạn với một từ khóa dài hơn đã khớp (vd "tổng" trong "tổng tiền") */
      var cleaned = [];
      events.forEach(function (ev) {
        var prevEv = cleaned[cleaned.length - 1];
        if (ev.t === "kw" && prevEv && prevEv.t === "kw" && ev.i < prevEv.e) return;
        cleaned.push(ev);
      });
      var cur = null;
      if (!cleaned.some(function (e) { return e.t === "kw"; }) && bi > 0) {
        var pv = body[bi - 1], pf = pv.fp || pv.f;
        var hasAmt = matches(AMOUNT, pf).some(function (x) { return /\d{3}|tr|k/.test(x.m[0]); });
        if (!hasAmt) MONEY_KW.forEach(function (p) { if (matches(p[1], pf).length) cur = p[0]; });
      }
      cleaned.forEach(function (ev) {
        if (ev.t === "kw") { cur = ev.k; return; }
        var a = ev.a;
        /* số quá nhỏ hoặc không có đơn vị khi không có nhãn: bỏ qua (số nhà, số lượng...) */
        if (!cur) { if (a.unit && a.value >= 100000) looseCurrency = looseCurrency || a.value; return; }
        if (a.value < 1000) return;
        if (!money[cur]) money[cur] = a.value;
        cur = null;
      });
    });
    var price = money.price || looseCurrency, deposit = money.deposit, remain = money.remain;
    if (!price && deposit && remain) price = deposit + remain;
    if (price && !deposit && remain && remain <= price) deposit = price - remain;
    if (price) { res.price = price; res.found.push("price"); }
    if (deposit) { res.deposit = deposit; res.found.push("deposit"); }
    if (remain && price && deposit && price - deposit !== remain) res.warnings.push("Số tiền còn lại trong ảnh khác phép tính giá trừ cọc. Hãy kiểm tra lại giá và tiền cọc.");

    /* ---- Gói chụp ---- */
    body.forEach(function (L) {
      if (res.pkg) return;
      var m = /(?:^|[^a-z])(?:goi\s*chup|goi|combo|package)\s*[:\-–]?\s*/.exec(L.f);
      if (!m) return;
      var s = L.raw.slice(m.index + m[0].length), sf = (L.fp || L.f).slice(m.index + m[0].length);
      var t = ""; for (var q = 0; q < s.length; q++) t += sf.charAt(q) === " " && s.charAt(q) !== " " ? " " : s.charAt(q);
      t = t.replace(/(?:gia|tong|coc|con lai)\s*[:\-–]?.*$/i, "")
        .replace(/\d+(?:[.,]\d+)*\s*(?:triệu|trieu|tr|k|nghìn|nghin|đ|vnđ|vnd)\s*\d{0,3}/gi, " ")
        .replace(/\d{1,3}(?:[.,]\d{3})+\s*(?:đ|vnđ|vnd)?/gi, " ")
        .replace(/[\s:\-–—,;|]+$/, "").replace(/^[\s:\-–—,;|]+/, "").replace(/\s{2,}/g, " ").trim();
      if (t && !emptyVal(t) && t.length <= 80) { res.pkg = t; res.found.push("pkg"); }
    });

    /* ---- Chụp tiệc, Take care ---- */
    function flag(re) {
      var hit = false;
      lines.forEach(function (L) {
        matches(re, L.f).forEach(function (x) {
          var before = L.f.slice(Math.max(0, x.i - 16), x.i), after = L.f.slice(x.e, x.e + 14);
          var neg = /(khong|ko|chua|khoi|bo|ngoai|\bk)\s*(?:co\s*)?(?:chup\s*)?$/.test(before) || /^\s*[:\-–]?\s*(khong|ko|no|chua)\b/.test(after) || /\(\s*(khong|ko)\s*\)/.test(after);
          if (!neg) hit = true;
        });
      });
      return hit;
    }
    if (flag(/chup\s*tiec(?!\s*cuoi\s*\d)/g)) { res.chupTiec = true; res.found.push("chupTiec"); }
    if (flag(/take\s*care|takecare/g)) { res.takeCare = true; res.found.push("takeCare"); }

    /* ---- Ekip, yêu cầu riêng ---- */
    var label = /^\s*(?:(ekip|e\s*kip|team)|(yeu\s*cau(?:\s*rieng)?|ghi\s*chu|luu\s*y|note|dia\s*diem|phong\s*cach|concept))\s*[:\-–]\s*/;
    var notes = [];
    lines.forEach(function (L, idx) {
      var m = label.exec(L.f);
      if (!m) return;
      var v = L.raw.slice(m[0].length).trim();
      if (!v || emptyVal(v)) return;
      if (m[1]) { if (!res.ekip) { res.ekip = v; res.found.push("ekip"); } }
      else {
        var tag = /dia\s*diem/.test(m[0]) ? "Địa điểm: " : /phong\s*cach|concept/.test(m[0]) ? "Phong cách: " : "";
        var s = tag + v, k = idx + 1;
        while (lines[k] && !label.test(lines[k].f) && !/[:]\s/.test(lines[k].raw.slice(0, 24)) && lines[k].kind !== "addr" && !/\d{1,2}\s*[\/h:]\s*\d/.test(lines[k].f) && k < idx + 4) { s += " " + lines[k].raw.trim(); k++; }
        notes.push(s);
      }
    });
    if (notes.length) { res.notes = notes.join("\n"); res.found.push("notes"); }
    return res;
  }

  var api = { parse: parse, fold: fold, parseAmount: parseAmount };
  root.SoScanParse = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
