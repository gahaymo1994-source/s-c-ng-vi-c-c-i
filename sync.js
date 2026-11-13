/* Đồng bộ giữa các máy qua Firebase (Firestore + đăng nhập email/mật khẩu), dùng REST nên không cần thư viện ngoài.
   Dữ liệu luôn lưu trong máy trước, đồng bộ khi có mạng. Mỗi lịch chụp là một tài liệu; hai máy sửa cùng một lịch
   thì lần sửa sau cùng thắng. Lịch bị xóa để lại một "dấu xóa" rỗng để máy khác cũng xóa theo. */
(function () {
  "use strict";
  var So = window.So, cfg = window.SYNC_CONFIG || {};
  if (!So) return;

  var $ = function (s) { return document.querySelector(s); };
  var META = "sovieccuoi.sync.v1";
  var configured = !!(cfg.apiKey && cfg.projectId);
  var meta = loadMeta();
  var idToken = null, tokenExp = 0, running = false, again = false, timer = null;
  var status = "off", lastOk = 0, lastError = "", inflight = [];

  function loadMeta() {
    var m = null;
    try { m = JSON.parse(localStorage.getItem(META) || "null"); } catch (e) { m = null; }
    if (!m || typeof m !== "object" || m.pid !== (cfg.projectId || "")) m = { pid: cfg.projectId || "", cursor: null, pushed: {}, auth: null };
    if (!m.pushed || typeof m.pushed !== "object") m.pushed = {};
    return m;
  }
  function saveMeta() { try { localStorage.setItem(META, JSON.stringify(meta)); } catch (e) {} }

  /* ---------- Gọi mạng ---------- */
  function http(url, init) {
    return fetch(url, init).then(null, function () {
      var er = new Error("net"); er.isNet = true; throw er;
    }).then(function (res) {
      return res.text().then(function (t) {
        var j = {}; try { j = t ? JSON.parse(t) : {}; } catch (e) { j = {}; }
        if (!res.ok) {
          var er = j && j.error, err = new Error((er && er.message) || ("HTTP " + res.status));
          err.status = res.status; err.code = (er && er.status) || ""; throw err;
        }
        return j;
      });
    });
  }
  function jsonPost(url, body, token) {
    var h = { "Content-Type": "application/json" };
    if (token) h.Authorization = "Bearer " + token;
    return http(url, { method: "POST", headers: h, body: JSON.stringify(body) });
  }
  function track(p) {
    inflight.push(p);
    var done = function () { var i = inflight.indexOf(p); if (i > -1) inflight.splice(i, 1); };
    p.then(done, done);
    return p;
  }
  function idle() {
    if (!inflight.length) return Promise.resolve();
    return Promise.all(inflight.slice()).then(null, function () {}).then(idle);
  }

  /* ---------- Đăng nhập ---------- */
  function signIn(email, pass) {
    return jsonPost("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + encodeURIComponent(cfg.apiKey),
      { email: email, password: pass, returnSecureToken: true }).then(function (r) {
      idToken = r.idToken; tokenExp = Date.now() + (Number(r.expiresIn) || 3600) * 1000 - 60000;
      meta.auth = { email: r.email || email, refreshToken: r.refreshToken, uid: r.localId };
      saveMeta();
    });
  }
  function getToken() {
    if (!meta.auth) { var e0 = new Error("login"); e0.needLogin = true; return Promise.reject(e0); }
    if (idToken && Date.now() < tokenExp) return Promise.resolve(idToken);
    return http("https://securetoken.googleapis.com/v1/token?key=" + encodeURIComponent(cfg.apiKey), {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=refresh_token&refresh_token=" + encodeURIComponent(meta.auth.refreshToken)
    }).then(function (r) {
      idToken = r.id_token; tokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000 - 60000;
      if (r.refresh_token) { meta.auth.refreshToken = r.refresh_token; saveMeta(); }
      return idToken;
    }, function (e) {
      if (e.status === 400 || e.status === 401) { meta.auth = null; idToken = null; saveMeta(); e.needLogin = true; }
      throw e;
    });
  }

  /* ---------- Firestore ---------- */
  var ROOT = "projects/" + cfg.projectId + "/databases/(default)/documents";
  var BASE = "https://firestore.googleapis.com/v1/" + ROOT;

  function parseDoc(d) {
    var f = d.fields || {}, id = String(d.name || "").split("/").pop();
    var del = !!(f.deleted && f.deleted.booleanValue), data = null;
    if (!del && f.data && f.data.stringValue) { try { data = JSON.parse(f.data.stringValue); } catch (e) { data = null; } }
    return {
      id: id, deleted: del, data: data,
      updatedAt: f.updatedAt ? Number(f.updatedAt.integerValue) || 0 : 0,
      serverTime: f.serverTime ? f.serverTime.timestampValue : null
    };
  }

  /* Chỉ lấy các tài liệu mới đổi kể từ lần trước (tiết kiệm lượt đọc miễn phí). */
  function pull(token) {
    var got = [], start = meta.cursor || "1970-01-01T00:00:00Z";
    function page(cur) {
      return jsonPost(BASE + ":runQuery", { structuredQuery: {
        from: [{ collectionId: "jobs" }],
        where: { fieldFilter: { field: { fieldPath: "serverTime" }, op: "GREATER_THAN_OR_EQUAL", value: { timestampValue: cur } } },
        orderBy: [{ field: { fieldPath: "serverTime" }, direction: "ASCENDING" }],
        limit: 300
      } }, token).then(function (rows) {
        var docs = (rows || []).filter(function (r) { return r && r.document; }).map(function (r) { return parseDoc(r.document); });
        got = got.concat(docs);
        var last = docs.length ? docs[docs.length - 1].serverTime : null;
        if (docs.length >= 300 && last && last !== cur) return page(last);
        return last || cur;
      });
    }
    return page(start).then(function (cursor) { return { docs: got, cursor: cursor }; });
  }

  /* Hợp nhất: bản có dấu thời gian sửa mới hơn thắng. */
  function merge(docs) {
    var st = So.state(), byId = {}, tombs = {}, changed = false;
    st.jobs.forEach(function (j) { byId[j.id] = j; });
    Object.keys(st.tombs).forEach(function (k) { tombs[k] = st.tombs[k]; });
    docs.forEach(function (r) {
      if (!r.id || (!r.deleted && !r.data)) return;
      var local = byId[r.id], localTs = local ? local.updatedAt : (tombs[r.id] || -1);
      if (r.updatedAt > localTs) {
        if (r.deleted) { delete byId[r.id]; tombs[r.id] = r.updatedAt; }
        else { byId[r.id] = So.migrate(Object.assign({}, r.data, { id: r.id, updatedAt: r.updatedAt })); delete tombs[r.id]; }
        meta.pushed[r.id] = r.updatedAt; changed = true;
      } else if (r.updatedAt === localTs) {
        meta.pushed[r.id] = localTs;
      }
    });
    if (changed) So.apply(Object.keys(byId).map(function (k) { return byId[k]; }), tombs);
    return changed;
  }

  function dirty() {
    var st = So.state(), out = [];
    st.jobs.forEach(function (j) { if (meta.pushed[j.id] !== j.updatedAt) out.push({ id: j.id, ts: j.updatedAt, deleted: false, job: j }); });
    Object.keys(st.tombs).forEach(function (id) {
      if (meta.pushed[id] !== st.tombs[id]) out.push({ id: id, ts: st.tombs[id], deleted: true });
    });
    return out;
  }
  function writeOf(d) {
    return {
      update: { name: ROOT + "/jobs/" + d.id, fields: {
        data: { stringValue: d.deleted ? "" : JSON.stringify(d.job) },
        updatedAt: { integerValue: String(d.ts) },
        deleted: { booleanValue: d.deleted }
      } },
      updateTransforms: [{ fieldPath: "serverTime", setToServerValue: "REQUEST_TIME" }]
    };
  }
  function push(token) {
    var items = dirty();
    if (!items.length) return Promise.resolve();
    var chunks = [];
    for (var i = 0; i < items.length; i += 100) chunks.push(items.slice(i, i + 100));
    return chunks.reduce(function (p, ch) {
      return p.then(function () {
        return jsonPost(BASE + ":commit", { writes: ch.map(writeOf) }, token).then(function () {
          ch.forEach(function (d) { meta.pushed[d.id] = d.ts; });
          saveMeta();
        });
      });
    }, Promise.resolve());
  }

  /* ---------- Chạy đồng bộ ---------- */
  function explain(e) {
    var m = String((e && e.message) || "");
    if (e.needLogin) return "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.";
    if (e.isNet) return "Không có mạng. Dữ liệu vẫn lưu trong máy và sẽ tự đồng bộ khi có mạng.";
    if (e.status === 403 || e.code === "PERMISSION_DENIED") return "Tài khoản này chưa được cấp quyền. Kiểm tra lại Rules và mã UID trong Firebase.";
    if (e.status === 404 || e.code === "NOT_FOUND") return "Chưa tạo Firestore Database, hoặc projectId bị sai.";
    if (/API key|API_KEY/i.test(m)) return "apiKey bị sai. Kiểm tra lại file sync-config.js.";
    if (e.status) return "Lỗi đồng bộ (" + e.status + "): " + m;
    return "Lỗi trong ứng dụng: " + m;
  }
  function explainLogin(e) {
    var m = String((e && e.message) || "");
    if (e.isNet) return "Không có mạng. Hãy kết nối mạng rồi đăng nhập lại.";
    if (/EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS/.test(m)) return "Sai email hoặc mật khẩu.";
    if (/TOO_MANY_ATTEMPTS/.test(m)) return "Nhập sai quá nhiều lần. Hãy chờ vài phút rồi thử lại.";
    if (/USER_DISABLED/.test(m)) return "Tài khoản này đã bị vô hiệu hóa trong Firebase.";
    if (/API key|API_KEY/i.test(m)) return "apiKey bị sai. Kiểm tra lại file sync-config.js.";
    if (/OPERATION_NOT_ALLOWED/.test(m)) return "Chưa bật đăng nhập bằng Email/Password trong Firebase Authentication.";
    return "Không đăng nhập được (" + (e.status || "lỗi") + "): " + m;
  }

  function sync() {
    if (!configured || !meta.auth) return Promise.resolve();
    if (running) { again = true; return Promise.resolve(); }
    running = true; status = "syncing"; paint();
    var p = getToken().then(function (token) {
      return pull(token).then(function (res) {
        merge(res.docs); meta.cursor = res.cursor; saveMeta();
        return push(token);
      });
    }).then(function () {
      status = "ok"; lastOk = Date.now(); lastError = "";
    }, function (e) {
      lastError = explain(e); status = e.isNet ? "offline" : "error";
    }).then(function () {
      running = false; paint();
      if (again) { again = false; schedule(300); }
    });
    return track(p);
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(function () { sync(); }, ms == null ? 1500 : ms);
  }

  /* ---------- Giao diện ---------- */
  function two(n) { return String(n).padStart(2, "0"); }
  function hhmm(t) { var d = new Date(t); return two(d.getHours()) + ":" + two(d.getMinutes()); }
  function statusText() {
    if (!configured) return "Chưa cấu hình đồng bộ. Mở file sync-config.js, điền apiKey và projectId của Firebase rồi tải lên lại GitHub.";
    if (!meta.auth) return "Đăng nhập cùng một email trên mọi iPhone để dùng chung sổ.";
    if (status === "syncing") return "Đang đồng bộ...";
    if (status === "error" || status === "offline") return lastError;
    return lastOk ? "Đã đồng bộ lúc " + hhmm(lastOk) + "." : "Sẵn sàng đồng bộ.";
  }
  function paint() {
    var b = $("#syncBtn"); if (!b) return;
    var logged = configured && !!meta.auth, label = "Đồng bộ";
    if (logged) label += status === "syncing" ? " …" : (status === "error" || status === "offline") ? " !" : (lastOk ? " ✓" : "");
    b.textContent = label;
    $("#sInfo").textContent = statusText();
    $("#sLoginForm").hidden = !(configured && !meta.auth);
    $("#sOn").hidden = !logged;
    $("#sUser").textContent = logged ? "Đang dùng tài khoản: " + meta.auth.email : "";
  }
  function on(id, ev, fn) { var e = $("#" + id); if (e) e.addEventListener(ev, fn); }

  on("syncBtn", "click", function () {
    $("#sErr").textContent = ""; paint(); $("#sscrim").hidden = false;
    if (configured && meta.auth) schedule(100);
  });
  on("sClose", "click", function () { $("#sscrim").hidden = true; });
  on("sscrim", "click", function (e) { if (e.target === $("#sscrim")) $("#sscrim").hidden = true; });
  on("sNow", "click", function () {
    $("#sErr").textContent = "";
    sync().then(function () { $("#sErr").textContent = (status === "error" || status === "offline") ? lastError : ""; });
  });
  on("sOut", "click", function () {
    meta.auth = null; idToken = null; status = "off"; saveMeta(); paint();
  });
  on("sLoginForm", "submit", function (ev) {
    ev.preventDefault();
    var email = $("#sEmail").value.trim(), pass = $("#sPass").value;
    if (!email || !pass) { $("#sErr").textContent = "Nhập email và mật khẩu."; return; }
    $("#sErr").textContent = ""; $("#sLogin").disabled = true;
    track(signIn(email, pass).then(function () {
      $("#sPass").value = ""; paint(); return sync();
    }, function (e) {
      $("#sErr").textContent = explainLogin(e);
    }).then(function () { $("#sLogin").disabled = false; }));
  });

  /* ---------- Khi nào tự đồng bộ ---------- */
  So.onChange(function () { if (configured && meta.auth) schedule(1500); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden && configured && meta.auth) schedule(300); });
  if (typeof window.addEventListener === "function") window.addEventListener("online", function () { if (configured && meta.auth) schedule(500); });
  setInterval(function () { if (!document.hidden && configured && meta.auth) sync(); }, 60000);

  window.SoSync = { sync: sync, idle: idle, status: function () { return status; }, error: function () { return lastError; }, meta: function () { return meta; } };
  paint();
  if (configured && meta.auth) schedule(600);
})();
