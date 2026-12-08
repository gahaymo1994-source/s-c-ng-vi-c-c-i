/* Tạo hợp đồng Word cho từng lịch chụp, tải về hoặc chia sẻ, và tự lưu vào Google Drive (qua Apps Script của bạn). */
(function (root) {
  "use strict";

  /* ---------- Đọc số thành chữ ---------- */
  var D = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
  function three(n, full) {
    var h = Math.floor(n / 100), t = Math.floor(n % 100 / 10), u = n % 10, s = [];
    if (h > 0 || full) s.push(D[h] + " trăm");
    if (t > 1) s.push(D[t] + " mươi"); else if (t === 1) s.push("mười"); else if (u > 0 && (h > 0 || full)) s.push("lẻ");
    if (u > 0) {
      if (t > 1 && u === 1) s.push("mốt"); else if (t > 0 && u === 5) s.push("lăm"); else if (t > 1 && u === 4) s.push("tư"); else s.push(D[u]);
    }
    return s.join(" ");
  }
  function numToWords(n) {
    n = Math.round(Number(n) || 0);
    if (n <= 0) return "Không đồng";
    var groups = [], units = ["", "ngàn", "triệu", "tỷ"], parts = [], started = false, i;
    while (n > 0) { groups.push(n % 1000); n = Math.floor(n / 1000); }
    if (groups.length > 4) return "";
    for (i = groups.length - 1; i >= 0; i--) {
      if (groups[i] === 0) continue;
      parts.push((three(groups[i], started) + " " + units[i]).trim()); started = true;
    }
    var s = parts.join(" ");
    return s.charAt(0).toUpperCase() + s.slice(1) + " đồng";
  }
  function grouped(n) { n = Math.round(Number(n) || 0); return n ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".") : "0"; }
  function digits(s) { return parseInt(String(s || "").replace(/\D/g, ""), 10) || 0; }
  function pad(n) { return String(n).padStart(2, "0"); }
  function xmlEsc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

  /* ---------- Giá trị điền vào mẫu ---------- */
  var DOTS = "..............................";
  function lines(x) { return String(x == null ? "" : x).split(/\r?\n/).map(function (l) { return l.replace(/\s+/g, " ").trim(); }).filter(Boolean); }
  function lastWord(n) { n = String(n || "").trim(); return /[&+]|\bvà\b/i.test(n) ? "" : n.split(/\s+/).pop(); }
  function tokens(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v.date || ""), total = digits(v.total);
    function t(x) { x = String(x == null ? "" : x).replace(/\s+/g, " ").trim(); return x || DOTS; }
    function o(x) { x = String(x == null ? "" : x).replace(/\s+/g, " ").trim(); return x; }
    function money(n) { n = digits(n); return n ? grouped(n) : ""; }
    return {
      SO: t(v.no), NGAY: m ? m[3] : "...", THANG: m ? m[2] : "...", NAM: m ? m[1] : "....",
      TEN: t(v.name), CCCD: t(v.cccd), DIACHI: t(v.addr), SDT: t(v.phone),
      NAP: o(v.nap), CUOI: o(v.cuoi), ADDR_GAI: o(v.addrGai), ADDR_TRAI: o(v.addrTrai),
      NHANSU: t(v.staff), VID: t(v.vid), GIAO_ANH: t(v.giaoAnh), GIAO_VIDEO: t(v.giaoVideo),
      TONG: grouped(total), TONG_CHU: numToWords(total), CP_GOI: money(v.cpGoi), CP_DICHUYEN: money(v.cpDiChuyen),
      L1: grouped(digits(v.l1)), L2: grouped(digits(v.l2)), BANK: t(v.bank),
      TEN_NGAN: o(lastWord(v.name)), TEN_DAYDU: o(v.name),
      LICHTRINH: lines(v.lichTrinh), UUDAI: lines(v.uuDai), HAUKY: lines(v.hauKy)
    };
  }
  /* Đoạn chứa vị trí idx trong XML: từ "<w:p " hoặc "<w:p>" gần nhất đến "</w:p>" kế tiếp. */
  function paraAt(xml, idx) {
    var s = Math.max(xml.lastIndexOf("<w:p ", idx), xml.lastIndexOf("<w:p>", idx)), e = xml.indexOf("</w:p>", idx) + 6;
    return [s, e];
  }
  function fillXml(xml, v) {
    var tk = tokens(v), i, b, para, re;
    /* {{@KEY}}: lặp đoạn này cho từng dòng người dùng nhập (không có dòng nào thì bỏ đoạn) */
    while ((i = xml.indexOf("{{@")) >= 0) {
      b = paraAt(xml, i); para = xml.slice(b[0], b[1]);
      var key = /\{\{@(\w+)\}\}/.exec(para)[1], list = tk[key] || [];
      xml = xml.slice(0, b[0]) + list.map(function (l) { return para.replace("{{@" + key + "}}", xmlEsc(l)); }).join("") + xml.slice(b[1]);
    }
    /* {{?KEY}}: giữ đoạn nếu có giá trị, bỏ cả đoạn nếu để trống */
    while ((i = xml.indexOf("{{?")) >= 0) {
      b = paraAt(xml, i); para = xml.slice(b[0], b[1]);
      var k2 = /\{\{\?(\w+)\}\}/.exec(para)[1], val = tk[k2], has = Array.isArray(val) ? val.length : !!val;
      xml = xml.slice(0, b[0]) + (has ? para.replace("{{?" + k2 + "}}", "") : "") + xml.slice(b[1]);
    }
    return xml.replace(/\{\{(\w+)\}\}/g, function (all, k) { return typeof tk[k] === "string" ? xmlEsc(tk[k]) : all; });
  }
  function buildDocx(shell, xml, v) {
    var data = new TextEncoder().encode(fillXml(xml, v));
    return root.SoZip.rebuild(shell, [{ name: "word/document.xml", data: data }]);
  }
  function fileName(v, job) {
    var d = (job && /^(\d{4})-(\d{2})-(\d{2})/.exec(job.ngayCuoi || job.napTai || "")) || /^(\d{4})-(\d{2})-(\d{2})/.exec(v.date || "");
    var when = d ? d[3] + "-" + d[2] + "-" + d[1] : "";
    var plain = String(v.name || "Khach hang").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
    var s = ("HD - " + plain + (when ? " - " + when : "")).replace(/[\\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
    return s.slice(0, 110) + ".docx";
  }
  function ddmmyyyy(s) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ""); return m ? m[3] + "/" + m[2] + "/" + m[1] : ""; }
  function todayIso() { var d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }

  /* Giá trị mặc định lấy từ lịch chụp; nếu đã tạo hợp đồng trước đó thì dùng lại số liệu đã lưu. */
  function defaults(job, all) {
    var maxNo = 0;
    (all || []).forEach(function (j) { if (j.hd && j.hd.no) { var n = parseInt(j.hd.no, 10); if (n > maxNo) maxNo = n; } });
    var d = {
      no: pad(maxNo + 1) + "/HĐ-PSC", date: todayIso(), name: job.name || "", cccd: "", addr: job.addrBride || job.addrGroom || "",
      phone: job.phoneBride || job.phoneGroom || "", nap: ddmmyyyy(job.napTai), cuoi: ddmmyyyy(job.ngayCuoi),
      addrGai: job.addrBride || "", addrTrai: job.addrGroom || "", lichTrinh: "", staff: "1 thợ chụp ảnh và 1 thợ quay phim", uuDai: "",
      vid: "5 - 15", hauKy: "Chỉnh màu cơ bản, cân sáng, crop, chỉnh da, kéo chân.\nKhông bao gồm ghép ảnh, chỉnh sửa phức tạp (trừ khi có thỏa thuận riêng).",
      giaoAnh: "3 - 10", giaoVideo: "10", total: job.price || 0, cpGoi: 0, cpDiChuyen: 0, l1: job.deposit || 0,
      l2: Math.max(0, (job.price || 0) - (job.deposit || 0)),
      bank: "Ngân hàng Vietcombank - Số tài khoản: 9327642030 - Chủ tài khoản: BUI THI ANH LINH"
    };
    if (job.hd) Object.keys(d).forEach(function (k) { if (job.hd[k] !== undefined && job.hd[k] !== null) d[k] = job.hd[k]; });
    return d;
  }

  var api = { numToWords: numToWords, grouped: grouped, tokens: tokens, fillXml: fillXml, buildDocx: buildDocx, fileName: fileName, defaults: defaults };
  root.SoContract = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  /* ---------- Giao diện ---------- */
  if (typeof document === "undefined" || !document.querySelector("#hscrim")) return;
  var $ = function (s) { return document.querySelector(s); };
  var CFG_KEY = "sovieccuoi.hd.cfg", cur = null, last = null, assets = null, l2Touched = false, busy = false;
  var IDS = { no: "#hNo", date: "#hDate", name: "#hName", cccd: "#hCccd", addr: "#hAddr", phone: "#hPhone", nap: "#hNap", cuoi: "#hCuoi",
    addrGai: "#hGai", addrTrai: "#hTrai", lichTrinh: "#hLich", staff: "#hStaff", uuDai: "#hUuDai", vid: "#hVid", hauKy: "#hHauKy",
    giaoAnh: "#hGiaoAnh", giaoVideo: "#hGiaoVideo", total: "#hTotal", cpGoi: "#hCpGoi", cpDiChuyen: "#hCpDc", l1: "#hL1", l2: "#hL2", bank: "#hBank" };
  var MONEY = { total: 1, cpGoi: 1, cpDiChuyen: 1, l1: 1, l2: 1 };

  function cfg() {
    var c = {}; try { c = JSON.parse(localStorage.getItem(CFG_KEY) || "{}") || {}; } catch (e) {}
    var d = root.HD_CONFIG || {};
    return { url: c.url || d.url || "", key: c.key || d.key || "" };
  }
  function saveCfg() { try { localStorage.setItem(CFG_KEY, JSON.stringify({ url: $("#hUrl").value.trim(), key: $("#hKey").value.trim() })); } catch (e) {} }
  function status(t, bad) { var e = $("#hStatus"); e.textContent = t || ""; e.style.color = bad ? "var(--danger)" : ""; }
  function readForm() {
    var v = {};
    Object.keys(IDS).forEach(function (k) { var x = $(IDS[k]).value; v[k] = MONEY[k] ? digits(x) : x.trim(); });
    return v;
  }
  function words() { $("#hWords").textContent = "Bằng chữ: " + numToWords(digits($("#hTotal").value)); }
  function setMoney(id, n) { $(id).value = n ? grouped(n) : ""; }

  function open(id) {
    var job = (root.So.jobs() || []).filter(function (j) { return j.id === id; })[0]; if (!job) return;
    cur = job; last = null; l2Touched = !!(job.hd && job.hd.l2 !== undefined);
    var d = defaults(job, root.So.jobs());
    Object.keys(IDS).forEach(function (k) { if (MONEY[k]) setMoney(IDS[k], d[k]); else $(IDS[k]).value = d[k] == null ? "" : d[k]; });
    var c = cfg(); $("#hUrl").value = c.url; $("#hKey").value = c.key;
    $("#hTitle").textContent = "Hợp đồng · " + (job.name || "Khách");
    $("#hOut").hidden = true; $("#hLink").hidden = true; status(job.hd && job.hd.drive ? "Hợp đồng này đã tạo trước đó. Bấm Tạo hợp đồng để làm lại bản mới." : "");
    words(); $("#hscrim").hidden = false;
  }
  function close() { $("#hscrim").hidden = true; }

  function loadAssets() {
    if (assets) return Promise.resolve(assets);
    return Promise.all([
      fetch("hd-shell.docx").then(function (r) { if (!r.ok) throw new Error("tpl"); return r.arrayBuffer(); }),
      fetch("hd-document.xml").then(function (r) { if (!r.ok) throw new Error("tpl"); return r.text(); })
    ]).then(function (a) { assets = { shell: new Uint8Array(a[0]), xml: a[1] }; return assets; });
  }
  function toBase64(u8) {
    var s = "", step = 0x8000;
    for (var i = 0; i < u8.length; i += step) s += String.fromCharCode.apply(null, u8.subarray(i, i + step));
    return btoa(s);
  }
  function upload(bytes, name) {
    var c = cfg();
    if (!c.url || !c.key) return Promise.resolve({ skipped: true });
    var body = JSON.stringify({ key: c.key, filename: name, base64: toBase64(bytes) });
    var opt = { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: body };
    return fetch(c.url, opt).then(function (r) { return r.json(); }).then(function (j) { return j; }, function () {
      /* Trình duyệt có thể chặn đọc phản hồi dù Google đã nhận. Gửi lại được vì script ghi đè file cùng tên. */
      return fetch(c.url, Object.assign({ mode: "no-cors" }, opt)).then(function () { return { unconfirmed: true }; });
    });
  }

  function make() {
    if (busy || !cur) return;
    var v = readForm();
    if (!v.name) { status("Nhập tên khách hàng (Bên B) trước.", true); return; }
    busy = true; $("#hMake").disabled = true; status("Đang tạo hợp đồng…");
    var job = cur, name = fileName(v, job), bytes;
    loadAssets().then(function (a) {
      bytes = buildDocx(a.shell, a.xml, v);
      last = { bytes: bytes, name: name };
      $("#hOut").hidden = false;
      status("Đã tạo " + name + ". Đang lưu vào Google Drive…");
      return upload(bytes, name);
    }).then(function (res) {
      var hd = Object.assign({}, v);
      if (res && res.ok) {
        hd.drive = { url: res.url, name: name, at: Date.now() };
        var a = $("#hLink"); a.href = res.url; a.hidden = false;
        status("Đã tạo và lưu vào Google Drive: " + name + ".");
      } else if (res && res.skipped) {
        status("Đã tạo " + name + ". Chưa cài Google Drive nên chưa tự lưu. Dùng nút bên dưới để lưu file, hoặc mở “Cài đặt lưu Google Drive”.");
      } else if (res && res.unconfirmed) {
        status("Đã gửi lên Google Drive nhưng chưa nhận được xác nhận. Hãy mở thư mục trên Drive để kiểm tra.");
      } else {
        var why = res && res.error === "key" ? "Mã bí mật không khớp với script." : "Script báo lỗi" + (res && res.error ? ": " + res.error : ".");
        status("Đã tạo file nhưng chưa lưu được lên Drive. " + why + " File Word vẫn tải về được bên dưới.", true);
      }
      root.So.patch(job.id, { hd: hd });
    }).catch(function (e) {
      if (last) status("Đã tạo file nhưng chưa gửi được lên Google Drive (mất mạng?). File Word vẫn tải về được bên dưới.", true);
      else status(e && e.message === "tpl" ? "Không tải được file mẫu hợp đồng. Kiểm tra mạng rồi thử lại." : "Không tạo được hợp đồng: " + (e && e.message || e), true);
    }).then(function () { busy = false; $("#hMake").disabled = false; });
  }

  function share() {
    if (!last) return;
    var blob = new Blob([last.bytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    var file; try { file = new File([blob], last.name, { type: blob.type }); } catch (e) { file = null; }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: last.name }).catch(function () {});
      return;
    }
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = last.name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  Object.keys(MONEY).forEach(function (k) {
    $(IDS[k]).addEventListener("input", function (e) {
      var n = digits(e.target.value); e.target.value = n ? grouped(n) : "";
      if (k === "l2") l2Touched = true;
      if (!l2Touched) setMoney("#hL2", Math.max(0, digits($("#hTotal").value) - digits($("#hL1").value)));
      words();
    });
  });
  $("#hMake").addEventListener("click", make);
  $("#hShare").addEventListener("click", share);
  $("#hClose").addEventListener("click", close);
  $("#hscrim").addEventListener("click", function (e) { if (e.target === $("#hscrim")) close(); });
  $("#hUrl").addEventListener("change", saveCfg); $("#hKey").addEventListener("change", saveCfg);
  $("#hf").addEventListener("submit", function (e) { e.preventDefault(); make(); });

  root.SoHD = { open: open };
  /* app.js đã vẽ danh sách trước khi file này nạp xong: vẽ lại để hiện nút Hợp đồng */
  if (root.So && root.So.render) root.So.render();
})(typeof window !== "undefined" ? window : globalThis);
