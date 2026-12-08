/* DÁN TOÀN BỘ ĐOẠN NÀY vào script.google.com (xem HUONG-DAN-HOP-DONG.txt).
   Script chạy trong tài khoản Google của bạn và lưu file hợp đồng vào thư mục trên Google Drive. */

var SECRET = "DOI-MA-NAY-THANH-CHUOI-BAT-KY-CUA-BAN";   // phải trùng với "Mã bí mật" nhập trong ứng dụng
var FOLDER = "Hợp đồng chụp ảnh";                        // tên thư mục trên Drive (tự tạo nếu chưa có)

function doPost(e) {
  try {
    var d = JSON.parse(e.postData.contents);
    if (d.key !== SECRET) return out_({ ok: false, error: "key" });
    var name = String(d.filename || "hop-dong.docx").replace(/[\\\/:*?"<>|]/g, " ").slice(0, 120);
    var folder = folder_();
    var old = folder.getFilesByName(name);
    while (old.hasNext()) old.next().setTrashed(true);      // gửi lại cùng hợp đồng thì thay bản cũ, không bị trùng
    var blob = Utilities.newBlob(Utilities.base64Decode(d.base64),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document", name);
    var f = folder.createFile(blob);
    return out_({ ok: true, url: f.getUrl(), id: f.getId(), name: name });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}

function doGet() { return out_({ ok: true, msg: "Script lưu hợp đồng đang chạy." }); }

function folder_() {
  var it = DriveApp.getFoldersByName(FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER);
}
function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
