/* Quét ảnh để điền form thêm lịch. Ảnh chỉ được xử lý ngay trong điện thoại.
   Thư viện đọc chữ (Tesseract.js) và dữ liệu tiếng Việt tải về một lần khi bấm quét lần đầu, cần có mạng. */
(function () {
  "use strict";
  var $ = function (s) { return document.querySelector(s); };
  if (!$("#scanFile") || !window.SoScanParse) return;

  var LIB = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  var FIELDS = {
    name: "#fName", phoneBride: "#fPhoneBride", phoneGroom: "#fPhoneGroom", napTai: "#fNap", ngayCuoi: "#fCuoi",
    pkg: "#fPkg", price: "#fPrice", deposit: "#fDeposit", addrGroom: "#fAddrGroom", addrBride: "#fAddrBride",
    ekip: "#fEkip", notes: "#fNotes", chupTiec: "#fTiec", takeCare: "#fCare"
  };
  var LABELS = {
    name: "tên khách", phoneBride: "số cô dâu", phoneGroom: "số chú rể", napTai: "Nạp Tài", ngayCuoi: "Ngày Cưới", pkg: "gói chụp",
    price: "giá gói", deposit: "tiền cọc", addrGroom: "địa chỉ nhà trai", addrBride: "địa chỉ nhà gái", ekip: "ekip",
    notes: "yêu cầu riêng", chupTiec: "chụp tiệc", takeCare: "take care"
  };
  var busy = false;

  function status(t, bad) { var e = $("#scanStatus"); e.textContent = t || ""; e.style.color = bad ? "var(--danger)" : ""; }
  function grouped(n) { return new Intl.NumberFormat("vi-VN").format(n); }

  /* Chỉ ghi vào ô còn trống, hoặc ô do lần quét trước điền mà người dùng chưa sửa. */
  function put(key, val) {
    var el = $(FIELDS[key]); if (!el) return false;
    if (el.type === "checkbox") {
      if (el.checked && el.getAttribute("data-scan") !== "1") return false;
      el.checked = !!val; el.setAttribute("data-scan", "1"); return true;
    }
    if (el.value && el.getAttribute("data-scan") !== "1") return false;
    el.value = (key === "price" || key === "deposit") ? grouped(val) : val;
    el.setAttribute("data-scan", "1");
    return true;
  }

  function fillFrom(text) {
    var r = window.SoScanParse.parse(text, { Lunar: window.Lunar });
    var done = [], skipped = [];
    Object.keys(FIELDS).forEach(function (k) {
      if (r[k] === undefined || r[k] === "") return;
      (put(k, r[k]) ? done : skipped).push(LABELS[k]);
    });
    if (window.So && window.So.remain) window.So.remain();
    var msg;
    if (!done.length && !skipped.length) msg = "Không tìm thấy thông tin nào trong ảnh. Kiểm tra chữ đọc được bên dưới, sửa lại rồi bấm “Điền lại từ chữ này”, hoặc nhập tay.";
    else {
      msg = "Đã điền: " + done.join(", ") + ".";
      if (skipped.length) msg += " Giữ nguyên ô bạn đã nhập: " + skipped.join(", ") + ".";
      msg += " Hãy kiểm tra lại trước khi bấm Lưu.";
      if (r.warnings.length) msg += " " + r.warnings.join(" ");
    }
    status(msg, !done.length && !skipped.length);
  }

  /* ---------- Đọc chữ trong ảnh ---------- */
  function loadLib() {
    return new Promise(function (res, rej) {
      if (window.Tesseract) return res(window.Tesseract);
      var s = document.createElement("script");
      s.src = LIB;
      s.onload = function () { window.Tesseract ? res(window.Tesseract) : rej(new Error("lib")); };
      s.onerror = function () { rej(new Error("net")); };
      document.head.appendChild(s);
    });
  }

  function toBitmap(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: "from-image" }).catch(function () { return createImageBitmap(file); });
    }
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); res(img); };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error("img")); };
      img.src = url;
    });
  }

  /* Thu/phóng về cỡ vừa, chuyển xám, kéo giãn độ tương phản, đảo màu nếu nền tối (chế độ tối của Zalo, Messenger). */
  function prepare(file) {
    return toBitmap(file).then(function (bmp) {
      var w = bmp.width, h = bmp.height, long = Math.max(w, h), scale = 1;
      if (long > 2200) scale = 2200 / long; else if (w < 1000) scale = Math.min(2, 1400 / w);
      var cw = Math.round(w * scale), ch = Math.round(h * scale);
      var c = document.createElement("canvas"); c.width = cw; c.height = ch;
      var ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, cw, ch);
      if (bmp.close) bmp.close();
      var img = ctx.getImageData(0, 0, cw, ch), d = img.data, n = cw * ch, hist = new Array(256).fill(0), sum = 0, i, g;
      for (i = 0; i < n; i++) {
        g = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000 | 0;
        d[i * 4] = g; hist[g]++; sum += g;
      }
      var invert = sum / n < 110, lo = 0, hi = 255, acc = 0;
      for (i = 0; i < 256; i++) { acc += hist[i]; if (acc > n * 0.01) { lo = i; break; } }
      acc = 0;
      for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc > n * 0.01) { hi = i; break; } }
      var span = Math.max(30, hi - lo);
      for (i = 0; i < n; i++) {
        g = Math.max(0, Math.min(255, ((d[i * 4] - lo) * 255 / span) | 0));
        if (invert) g = 255 - g;
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g; d[i * 4 + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      return c;
    });
  }

  function scan(files) {
    if (busy || !files.length) return;
    busy = true; $("#scanBtn").disabled = true;
    var texts = [], worker = null, total = files.length;
    status("Đang tải bộ đọc chữ (lần đầu cần mạng, vài MB)…");
    loadLib().then(function (T) {
      var idx = 0;
      return T.createWorker("vie", 1, {
        logger: function (m) {
          if (m && m.status === "recognizing text") status("Đang đọc ảnh " + (idx + 1) + "/" + total + "… " + Math.round((m.progress || 0) * 100) + "%");
          else if (m && /loading|initializ/.test(m.status || "")) status("Đang chuẩn bị bộ đọc chữ tiếng Việt…");
        }
      }).then(function (w) {
        worker = w;
        var chain = Promise.resolve();
        files.forEach(function (f, k) {
          chain = chain.then(function () { idx = k; return prepare(f); })
            .then(function (canvas) { return worker.recognize(canvas); })
            .then(function (out) { texts.push((out && out.data && out.data.text) || ""); });
        });
        return chain;
      });
    }).then(function () {
      var all = texts.join("\n");
      $("#scanText").value = all;
      $("#scanDet").open = true;
      fillFrom(all);
    }).catch(function (e) {
      $("#scanDet").open = true;
      var offline = e && (e.message === "net" || e.message === "lib" || /fetch|network|load/i.test(String(e.message || e)));
      status(offline
        ? "Không tải được bộ đọc chữ. Kiểm tra mạng rồi thử lại. Hoặc mở ảnh, giữ vào chữ để sao chép (Live Text), dán vào ô “Chữ đọc được” rồi bấm “Điền lại từ chữ này”."
        : "Không đọc được ảnh này. Thử ảnh khác, rõ nét hơn.", true);
    }).then(function () {
      busy = false; $("#scanBtn").disabled = false; $("#scanFile").value = "";
      if (worker) { try { worker.terminate(); } catch (e) {} }
    });
  }

  $("#scanBtn").addEventListener("click", function () { $("#scanFile").click(); });
  $("#scanFile").addEventListener("change", function (e) { scan(Array.prototype.slice.call(e.target.files || [])); });
  $("#scanApply").addEventListener("click", function () {
    var t = $("#scanText").value;
    if (!t.trim()) { status("Ô chữ đang trống. Quét ảnh hoặc dán chữ vào đây.", true); return; }
    fillFrom(t);
  });
  /* Người dùng gõ vào ô nào thì ô đó không bị quét đè nữa. */
  $("#f").addEventListener("input", function (e) { if (e.target && e.target.setAttribute && e.target.id.indexOf("scan") !== 0) e.target.removeAttribute("data-scan"); });
  $("#f").addEventListener("change", function (e) { if (e.target && e.target.removeAttribute && e.target.id.indexOf("scan") !== 0) e.target.removeAttribute("data-scan"); });

  window.SoScan = {
    fillFrom: fillFrom,
    reset: function () {
      Object.keys(FIELDS).forEach(function (k) { var el = $(FIELDS[k]); if (el) el.removeAttribute("data-scan"); });
      $("#scanText").value = ""; $("#scanDet").open = false; status("");
    }
  };
})();
