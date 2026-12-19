/**
 * Google Apps Script — รับ RSVP จากเว็บการ์ดแต่งงาน แล้วบันทึกลง Google Sheet
 * และส่งคำอวยพรกลับไปแสดงบน "สมุดอวยพร" หน้าเว็บ / หน้าสไลด์โชว์ (wishes.html)
 * วิธีติดตั้งและการจัดการดูใน README.md
 *
 * หลังวางโค้ดเวอร์ชันนี้: เลือกฟังก์ชัน setup แล้วกด ▶ เรียกใช้ 1 ครั้ง (อนุญาตสิทธิ์อีเมล)
 * แล้ว ทำให้ใช้งานได้ → จัดการ → แก้ไข → เวอร์ชันใหม่
 */
const VERSION          = 14;               // เปิด URL /exec แล้วเห็นเลขนี้ = deploy เวอร์ชันล่าสุดแล้ว
const SHEET_NAME       = 'RSVP';
const SUMMARY_NAME     = 'สรุป';
const LOG_NAME         = 'บันทึก';         // แท็บบันทึกการใช้งาน (แต่งตัวเสร็จ / กลับมาเปิด / ตอบรับ) — แยกจากตาราง RSVP
const LOG_EVENTS       = ['แต่งตัวเสร็จ', 'แต่งตัวใหม่', 'กลับมาเปิด'];
const SAVE_AVATAR      = true;             // true = เก็บรูปตัวละครของแขกลง Google Drive และโชว์ในชีต
const FOLDER_NAME      = 'Wedding Guest Avatars';
const CLOSE_FROM       = new Date('2026-12-20T00:00:00+07:00');   // หลังงาน: ไม่รับตอบรับ / แต่งตัวแทน (บันทึกการใช้งาน จัดโต๊ะ เช็กอิน อ่านคำอวยพร ยังใช้ได้)
const PHOTO_CLOSE      = new Date('2026-12-21T23:59:59+07:00');   // Guest Cam ปิดรับรูป
const SEAT_NAME        = 'ผังโต๊ะ';         // หน้าจัดโต๊ะ (seating.html) — ใครนั่งโต๊ะไหน
const EXTRA_NAME       = 'แขกเพิ่มเติม';     // แขกที่ไม่ได้ลงในเว็บ — พิมพ์เองในชีต หรือกด "+ เพิ่มแขก" ในหน้าจัดโต๊ะ
const DRESS_NAME       = 'แต่งตัวแทน';      // แท็บจากหน้าแต่งตัวอย่างเดียว (dress.html) — แยกจาก RSVP / ไม่นับในสรุป
const DRESS_FOLDER     = 'Wedding Avatars (แต่งตัวแทน)';
const PHOTO_NAME       = 'รูปแขก';         // แท็บรูปจาก Guest Cam (photos.html)
const PHOTO_FOLDER     = 'Wedding Guest Cam';
const WALL_LIMIT       = 300;              // จำนวนคำอวยพรล่าสุดที่ส่งไปหน้าเว็บ

// 1) โหมดอนุมัติ: true = คำอวยพรใหม่เป็น "รออนุมัติ" จนกว่าแอดมินเปลี่ยนเป็น "แสดง"
//    (ต้องตั้ง WISH_APPROVAL ใน index.html ให้ตรงกัน)
const REQUIRE_APPROVAL = true;
// 3) แจ้งเตือนทางอีเมล: 'me' = อีเมลเจ้าของสคริปต์ | '' = ปิด | หรือใส่อีเมล (หลายคนคั่นด้วย ,)
const NOTIFY_EMAIL     = 'me';
// 4) รหัสทีมงาน: ใช้เปิดหน้าเช็กอิน / พิมพ์บัตรแขก (checkin.html) — ตั้งเป็นตัวเลข/คำที่เดายาก
//    '' = ปิดหน้าเช็กอิน (ไม่มีใครดูรายชื่อแขกได้)
const STAFF_KEY        = '';

const S_SHOW = 'แสดง', S_HIDE = 'ไม่แสดง', S_PENDING = 'รออนุมัติ';
const HEADERS = ['เวลา', 'ชื่อ', 'รูปแบบ', 'มาร่วมงาน', 'จำนวนคน', 'อาหาร', 'แพ้อาหาร/หมายเหตุ',
                 'คำอวยพร', 'แสดงบนเว็บ', 'สีการ์ด', 'ตัวละคร', 'ลิงก์รูป', 'ค่าตัวละคร (JSON)', 'mode', 'ปักหมุด',
                 'rsvpId', 'แก้ไขล่าสุด', 'ผู้ติดตามของ', 'เช็กอิน', 'ฝั่ง'];
const PAPERS  = ['blush', 'cream', 'sky', 'sage', 'lilac'];
const MODES   = ['attend', 'gift', 'wish', 'companion'];   // companion = ผู้ติดตามที่ทำบัตรเองจากลิงก์ของแขก
const FOODS   = ['ทานได้ทุกอย่าง', 'มังสวิรัติ/เจ', 'ฮาลาล'];
const SIDES   = ['เจ้าสาว', 'เจ้าบ่าว', 'ทั้งสองฝั่ง'];   // แขกฝั่งไหน (ไม่บังคับ — เฉพาะมาร่วมงาน)

/* ============================ รับคำตอบจากเว็บ ============================ */
function doPost(e) {
  const act = e && e.parameter && e.parameter.action, closed = new Date() >= CLOSE_FROM;
  if (act === 'photo') return new Date() >= PHOTO_CLOSE ? json_({ ok: false, error: 'closed' }) : photo_(e.parameter);
  if (closed && (act === 'dress' || !act)) return json_({ ok: false, error: 'closed' });   // ตอบรับ (ไม่มี action) / แต่งตัวแทน · บันทึกการใช้งาน (log) ยังรับต่อ
  if (act === 'log') return log_(e.parameter);
  if (act === 'dress') return dress_(e.parameter);
  if (e && e.parameter && (e.parameter.action === 'seat' || e.parameter.action === 'addguest')) return seatPost_(e.parameter);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let p, status, mode, updated = false;
  try {
    p = (e && e.parameter) || {};
    const sh = getSheet_(), c = cols_(sh);

    // แขกคนเดิม (เบราว์เซอร์เดิม) ส่งซ้ำ/แก้คำตอบ → อัปเดตแถวเดิม ไม่เพิ่มแถวใหม่
    const rid = String(p.rsvpId || '').replace(/[^\w-]/g, '').slice(0, 40);
    let r = 0, old = null;
    if (rid && sh.getLastRow() > 1) {
      const ids = sh.getRange(2, c['rsvpId'], sh.getLastRow() - 1, 1).getValues();
      for (let k = ids.length - 1; k >= 0; k--) if (ids[k][0] === rid) { r = k + 2; break; }
      if (r) old = sh.getRange(r, 1, 1, sh.getLastColumn()).getValues()[0];
    }
    const prev = k => (old && c[k] ? old[c[k] - 1] : '');
    updated = !!r;

    let imgFormula = prev('ตัวละคร'), link = prev('ลิงก์รูป');
    if (SAVE_AVATAR && p.avatarPng) {
      try {
        const blob = Utilities.newBlob(Utilities.base64Decode(p.avatarPng), 'image/png',
                                       clean_(p.name || 'guest').slice(0, 40) + '_' + Date.now() + '.png');
        const file = getFolder_().createFile(blob);
        try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) {}
        const oldId = (String(link).match(/\/d\/([\w-]+)/) || [])[1];
        if (oldId) try { DriveApp.getFileById(oldId).setTrashed(true); } catch (err) {}
        link = file.getUrl();
        imgFormula = '=IMAGE("' + thumbUrl_(file.getId()) + '")';
      } catch (err) { link = 'save error: ' + err; }
    }

    mode = MODES.indexOf(p.mode) >= 0 ? p.mode : 'attend';
    const comp = mode === 'companion';
    const message = comp ? '' : clean_(p.message);
    const wantShow = p.showOnWall === S_SHOW && String(p.message || '').trim();
    status = !wantShow ? S_HIDE
           : (!REQUIRE_APPROVAL || (updated && prev('แสดงบนเว็บ') === S_SHOW && String(prev('คำอวยพร')) === message)) ? S_SHOW  // ข้อความเดิมที่อนุมัติแล้ว ไม่ต้องอนุมัติซ้ำ
           : S_PENDING;
    const v = {
      'เวลา': updated ? prev('เวลา') : new Date(), 'ชื่อ': clean_(p.name), 'รูปแบบ': clean_(p.modeLabel), 'มาร่วมงาน': clean_(p.attending),
      'จำนวนคน': comp ? 0 : (Number(p.guests) || 0),   // ผู้ติดตามนับรวมในจำนวนคนของแขกหลักแล้ว
      'ผู้ติดตามของ': comp ? String(p.parentId || '').replace(/[^\w-]/g, '').slice(0, 40) : '', 'อาหาร': clean_(p.food), 'ฝั่ง': mode === 'attend' && SIDES.indexOf(p.side) >= 0 ? p.side : '', 'แพ้อาหาร/หมายเหตุ': clean_(p.allergy),
      'คำอวยพร': message, 'แสดงบนเว็บ': status, 'สีการ์ด': PAPERS.indexOf(p.paper) >= 0 ? p.paper : 'blush',
      'ตัวละคร': imgFormula, 'ลิงก์รูป': link, 'ค่าตัวละคร (JSON)': clean_(p.avatarConfig) || prev('ค่าตัวละคร (JSON)'), 'mode': mode,
      'ปักหมุด': updated ? prev('ปักหมุด') === true : false, 'rsvpId': rid, 'แก้ไขล่าสุด': updated ? new Date() : ''
    };
    const row = old ? old.slice() : new Array(sh.getLastColumn()).fill('');
    while (row.length < sh.getLastColumn()) row.push('');
    Object.keys(v).forEach(k => { if (c[k]) row[c[k] - 1] = v[k]; });
    if (updated) sh.getRange(r, 1, 1, row.length).setValues([row]);
    else { sh.appendRow(row); r = sh.getLastRow(); }
    sh.getRange(r, c['ปักหมุด']).insertCheckboxes().setValue(v['ปักหมุด']);
    sh.getRange(r, c['แสดงบนเว็บ']).setDataValidation(statusRule_());
    if (imgFormula) sh.setRowHeight(r, 110);
    clearCache_();
    // ยังไม่มีชีตสรุป (ไม่ได้รัน setup) → สร้างให้เองครั้งแรก
    try { if (!sh.getParent().getSheetByName(SUMMARY_NAME)) buildSummary_(sh, c); } catch (err) { console.warn('summary: ' + err); }
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
  notify_(p, mode, status, updated);
  addLog_(p.name, (updated ? 'แก้คำตอบ: ' : 'ตอบรับ: ') + (p.modeLabel || mode), p.rsvpId, '');
  return json_({ ok: true, status: status, updated: updated });
}

/* ================= แต่งตัวแทน (dress.html): ชื่อ + รูปตัวละคร + ค่าชุด → แท็บ "แต่งตัวแทน" ================= */
// บันทึกซ้ำด้วยรหัสเดิม = แก้แถวเดิม (รูปเก่าย้ายลงถังขยะ)
const DRESS_HEADERS = ['เวลา', 'ชื่อ', 'ตัวละคร', 'ลิงก์รูป', 'ค่าชุด (JSON)', 'รหัส', 'แก้ไขล่าสุด'];
function dress_(p) {
  const id = String(p.id || '').replace(/[^\w-]/g, '').slice(0, 40);
  if (!id || !p.png) return json_({ ok: false, error: 'missing' });
  if (String(p.png).length > 12 * 1024 * 1024) return json_({ ok: false, error: 'too large' });
  let cfg = '';
  try { cfg = JSON.stringify(JSON.parse(String(p.cfg || '').slice(0, 3000))); } catch (err) {}
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let s = ss.getSheetByName(DRESS_NAME);
    if (!s) {
      s = ss.insertSheet(DRESS_NAME);
      s.appendRow(DRESS_HEADERS);
      s.getRange(1, 1, 1, DRESS_HEADERS.length).setFontWeight('bold');
      s.setFrozenRows(1); s.setColumnWidth(1, 150); s.setColumnWidth(2, 160); s.setColumnWidth(3, 120);
    }
    let r = 0;
    if (s.getLastRow() > 1) {
      const ids = s.getRange(2, 6, s.getLastRow() - 1, 1).getValues();
      for (let k = ids.length - 1; k >= 0; k--) if (ids[k][0] === id) { r = k + 2; break; }
    }
    const name = clean_(p.name).slice(0, 60);
    const file = getDressFolder_().createFile(Utilities.newBlob(Utilities.base64Decode(p.png), 'image/png',
                   (String(p.name || 'guest').replace(/[\\/:*?"<>|]/g, '').slice(0, 40) || 'guest') + '_' + Date.now() + '.png'));
    try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) {}
    const img = '=IMAGE("' + thumbUrl_(file.getId()) + '")';
    const updated = !!r;
    if (r) {
      const oldId = (String(s.getRange(r, 4).getValue()).match(/\/d\/([\w-]+)/) || [])[1];
      if (oldId) try { DriveApp.getFileById(oldId).setTrashed(true); } catch (err) {}
      s.getRange(r, 2, 1, 4).setValues([[name, img, file.getUrl(), cfg]]);
      s.getRange(r, 7).setValue(new Date());
    } else {
      s.appendRow([new Date(), name, img, file.getUrl(), cfg, id, '']);
      r = s.getLastRow();
    }
    s.setRowHeight(r, 110);
    return json_({ ok: true, updated: updated });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
function getDressFolder_() {
  const it = DriveApp.getFoldersByName(DRESS_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(DRESS_FOLDER);
}

/* ================= Guest Cam: รับรูปจากแขก (แท็บ "รูปแขก" + โฟลเดอร์ใน Drive) ================= */
// แสดงในอัลบั้ม: รออนุมัติ → เปลี่ยนเป็น "แสดง" เฉพาะรูปที่จะให้ขึ้นอัลบั้ม Guest's Cut (หลังงาน)
const PHOTO_HEADERS = ['เวลา', 'ชื่อ', 'รูป', 'ลิงก์รูป', 'แสดงในอัลบั้ม', 'ที่มา', 'ฟิลเตอร์', 'รหัสแขก', 'เครื่อง', 'photoId'];
function photo_(p) {
  const id = String(p.id || '').replace(/[^\w-]/g, '').slice(0, 40);
  const data = String(p.data || '');
  if (!id || !data) return json_({ ok: false, error: 'missing' });
  if (data.length > 12 * 1024 * 1024) return json_({ ok: false, error: 'too large' });
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let s = ss.getSheetByName(PHOTO_NAME);
    if (!s) {
      s = ss.insertSheet(PHOTO_NAME);
      s.appendRow(PHOTO_HEADERS);
      s.getRange(1, 1, 1, PHOTO_HEADERS.length).setFontWeight('bold');
      s.setFrozenRows(1); s.setColumnWidth(1, 150); s.setColumnWidth(2, 140); s.setColumnWidth(3, 130); s.setColumnWidth(4, 120);
    }
    // ส่งซ้ำ (เน็ตหลุดตอนรอคำตอบ) → ไม่บันทึกซ้ำ
    const last = s.getLastRow();
    if (last > 1) {
      const n = Math.min(last - 1, 1500);
      const ids = s.getRange(last - n + 1, PHOTO_HEADERS.length, n, 1).getValues();
      for (let k = 0; k < ids.length; k++) if (ids[k][0] === id) return json_({ ok: true, dup: true });
    }
    const bytes = Utilities.base64Decode(data);
    const png = bytes[0] === -119 && bytes[1] === 80;   // 0x89 'P'
    const ts = Number(p.ts) || Date.now();
    const fname = Utilities.formatDate(new Date(ts), 'Asia/Bangkok', 'yyyyMMdd-HHmmss') + '_' +
                  (String(p.name || 'guest').replace(/[\\/:*?"<>|]/g, '').slice(0, 30) || 'guest') + '_' + id + (png ? '.png' : '.jpg');
    const file = getPhotoFolder_().createFile(Utilities.newBlob(bytes, png ? 'image/png' : 'image/jpeg', fname));
    try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) {}
    s.appendRow([new Date(ts), clean_(p.name).slice(0, 60), '=IMAGE("' + thumbUrl_(file.getId(), 300) + '")', file.getUrl(), S_PENDING,
                 p.src === 'upload' ? 'เลือกจากเครื่อง' : 'ถ่ายในงาน', clean_(p.filter).slice(0, 20),
                 String(p.rsvpId || '').replace(/[^\w-]/g, '').slice(0, 40), String(p.dev || '').replace(/[^\w-]/g, '').slice(0, 20), id]);
    const r = s.getLastRow();
    s.getRange(r, 5).setDataValidation(statusRule_());
    s.setRowHeight(r, 110);
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
function getPhotoFolder_() {
  const it = DriveApp.getFoldersByName(PHOTO_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(PHOTO_FOLDER);
}

/* ================= บันทึกการใช้งาน (แท็บ "บันทึก") ================= */
function log_(p) {
  const ev = LOG_EVENTS.indexOf(p.ev) >= 0 ? p.ev : '';
  // ค่าตัวละคร (เลขชิ้น + สี) — เก็บเฉพาะตอนแต่งตัว เผื่อแขกลืมตอบรับ
  let cfg = '';
  if (ev && /^แต่งตัว/.test(ev) && p.cfg) { try { cfg = JSON.stringify(JSON.parse(String(p.cfg).slice(0, 1500))); } catch (err) {} }
  if (ev) addLog_(p.name, ev, p.rid, p.dev, cfg);
  return json_({ ok: !!ev });
}
const LOG_HEADERS = ['เวลา', 'ชื่อ', 'ทำอะไร', 'รหัสแขก', 'เปิดจาก', 'ค่าตัวละคร (JSON)'];
function addLog_(name, ev, rid, dev, cfg) {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let s = ss.getSheetByName(LOG_NAME);
    if (!s) {
      s = ss.insertSheet(LOG_NAME);
      s.appendRow(LOG_HEADERS);
      s.setFrozenRows(1); s.setColumnWidth(1, 150); s.setColumnWidth(2, 160); s.setColumnWidth(3, 200);
    }
    if (s.getRange(1, LOG_HEADERS.length).getValue() === '') s.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS]);   // แท็บเดิมจากเวอร์ชัน 7 → เติมหัวคอลัมน์ใหม่
    s.getRange(1, 1, 1, LOG_HEADERS.length).setFontWeight('bold');
    s.appendRow([new Date(), clean_(name).slice(0, 60), clean_(ev).slice(0, 60),
                 String(rid || '').replace(/[^\w-]/g, '').slice(0, 40), clean_(dev).slice(0, 20), cfg || '']);
  } catch (err) { console.warn('log: ' + err); }
}

/* ================= ส่งคำอวยพรให้หน้าเว็บ (?action=wishes) ================= */
// แสดงเฉพาะแถวที่ "แสดงบนเว็บ" = แสดง  เรียง: ปักหมุดก่อน แล้วใหม่ → เก่า
// ?action=guests / ?action=checkin = หน้าเช็กอินของทีมงาน (ต้องมี key = STAFF_KEY)
function doGet(e) {
  const action = e && e.parameter && e.parameter.action;
  if (action === 'guests' || action === 'checkin') return staff_(e.parameter);
  if (action === 'seating') return seating_(e.parameter);
  if (action !== 'wishes') return json_({ ok: true, msg: 'RSVP endpoint is running', version: VERSION, approval: REQUIRE_APPROVAL, closed: new Date() >= CLOSE_FROM });

  const cache = CacheService.getScriptCache();
  const hit = cache.get('wishes');
  if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);

  const sh = getSheet_(), c = cols_(sh);
  const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues() : [];
  const get = (r, k) => (c[k] ? r[c[k] - 1] : '');
  const wishes = rows
    .filter(r => String(get(r, 'คำอวยพร')).trim() && get(r, 'แสดงบนเว็บ') === S_SHOW)
    .map((r, i) => {
      const id = (String(get(r, 'ลิงก์รูป')).match(/\/d\/([\w-]+)/) || [])[1];
      const t = get(r, 'เวลา');
      return {
        name:    String(get(r, 'ชื่อ')),
        message: String(get(r, 'คำอวยพร')),
        mode:    get(r, 'mode') || 'wish',
        paper:   get(r, 'สีการ์ด') || 'blush',
        avatar:  id ? thumbUrl_(id) : '',
        pinned:  get(r, 'ปักหมุด') === true,
        ts:      t instanceof Date ? t.getTime() : i
      };
    })
    .sort((a, b) => (b.pinned - a.pinned) || (b.ts - a.ts))
    .slice(0, WALL_LIMIT);
  const out = JSON.stringify({ ok: true, wishes: wishes });
  if (out.length < 90000) cache.put('wishes', out, 60);
  return ContentService.createTextOutput(out).setMimeType(ContentService.MimeType.JSON);
}

/* ================= หน้าเช็กอิน / พิมพ์บัตรแขก (checkin.html) ================= */
function staff_(q) {
  if (!STAFF_KEY || String(q.key || '') !== STAFF_KEY) return json_({ ok: false, error: 'key' });
  const sh = getSheet_(), c = cols_(sh);
  const rows = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues() : [];
  const get = (r, k) => (c[k] ? r[c[k] - 1] : '');
  const names = {};
  rows.forEach(r => { if (get(r, 'rsvpId')) names[get(r, 'rsvpId')] = String(get(r, 'ชื่อ')); });
  const guest = (r, i) => {
    const img = (String(get(r, 'ลิงก์รูป')).match(/\/d\/([\w-]+)/) || [])[1], ci = get(r, 'เช็กอิน'), par = String(get(r, 'ผู้ติดตามของ') || '');
    return {
      row: i + 2, id: String(get(r, 'rsvpId') || ''), name: String(get(r, 'ชื่อ')), mode: get(r, 'mode') || 'attend',
      guests: Number(get(r, 'จำนวนคน')) || 0, food: String(get(r, 'อาหาร')), allergy: String(get(r, 'แพ้อาหาร/หมายเหตุ')),
      parent: par, parentName: par ? (names[par] || '') : '',
      avatar: img ? thumbUrl_(img, 400) : '', checkin: ci instanceof Date ? ci.getTime() : (ci ? String(ci) : '')
    };
  };
  const list = rows.map(guest).filter(g => g.mode === 'attend' || g.mode === 'companion');

  if (q.action === 'guests') return json_({ ok: true, guests: list });

  const id = String(q.id || '').replace(/[^\w-]/g, '').slice(0, 40);
  const g = id && list.filter(x => x.id === id).pop();
  if (!g) return json_({ ok: false, error: 'notfound' });
  let already = !!g.checkin;
  if (q.mark === '1' && !already) {
    const lock = LockService.getScriptLock(); lock.waitLock(20000);
    try { const now = new Date(); sh.getRange(g.row, c['เช็กอิน']).setValue(now); g.checkin = now.getTime(); }
    finally { lock.releaseLock(); }
  }
  if (q.mark === 'undo') { sh.getRange(g.row, c['เช็กอิน']).setValue(''); g.checkin = ''; already = false; }
  return json_({ ok: true, guest: g, already: already,
    companions: list.filter(x => x.parent === g.id),
    host: g.parent ? (list.filter(x => x.id === g.parent).pop() || null) : null });
}

/* ================= จัดโต๊ะ (seating.html) — ใช้รหัสทีมงาน (STAFF_KEY) ================= */
// แขก 3 แหล่ง: RSVP (มาร่วมงาน · ผู้ติดตามนับรวมในแขกหลัก) · แท็บ "แต่งตัวแทน" · แท็บ "แขกเพิ่มเติม"
// รหัสในผัง: r:<rsvpId> · d:<รหัสแต่งตัวแทน> · x:<รหัสแขกเพิ่มเติม>
const SEAT_HEADERS  = ['รหัส', 'ชื่อ', 'โต๊ะ', 'จำนวนคน', 'ที่มา', 'แก้ไขล่าสุด', 'เลขโต๊ะที่แสดง', 'ที่นั่งเริ่ม', 'ที่นั่ง'];   // แถวรหัส T:<n> = ชื่อ/เลขโต๊ะที่แก้
const EXTRA_HEADERS = ['ชื่อ', 'จำนวนคน', 'ฝั่ง', 'หมายเหตุ', 'รหัส'];
function tab_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.appendRow(headers); s.getRange(1, 1, 1, headers.length).setFontWeight('bold'); s.setFrozenRows(1);
  }
  return s;
}
function rows_(s) { return s.getLastRow() > 1 ? s.getRange(2, 1, s.getLastRow() - 1, s.getLastColumn()).getValues() : []; }
function seating_(q) {
  if (!STAFF_KEY || String(q.key || '') !== STAFF_KEY) return json_({ ok: false, error: 'key' });
  const out = [];
  // 1) RSVP
  const sh = getSheet_(), c = cols_(sh), R = rows_(sh), get = (r, k) => (c[k] ? r[c[k] - 1] : '');
  const comps = {};
  R.forEach(r => { if (get(r, 'mode') === 'companion' && get(r, 'ผู้ติดตามของ')) (comps[get(r, 'ผู้ติดตามของ')] = comps[get(r, 'ผู้ติดตามของ')] || []).push(String(get(r, 'ชื่อ'))); });
  R.forEach(r => {
    const rid = String(get(r, 'rsvpId') || ''); if (!rid || (get(r, 'mode') || 'attend') !== 'attend') return;
    const img = (String(get(r, 'ลิงก์รูป')).match(/\/d\/([\w-]+)/) || [])[1];
    out.push({ id: 'r:' + rid, src: 'web', name: String(get(r, 'ชื่อ')), count: Number(get(r, 'จำนวนคน')) || 1, side: String(get(r, 'ฝั่ง') || ''),
               note: [get(r, 'อาหาร') && get(r, 'อาหาร') !== 'ทานได้ทุกอย่าง' ? get(r, 'อาหาร') : '', get(r, 'แพ้อาหาร/หมายเหตุ')].filter(String).join(' · '),
               comps: comps[rid] || [], avatar: img ? thumbUrl_(img, 200) : '' });
  });
  // 2) แต่งตัวแทน
  const ds = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(DRESS_NAME);
  if (ds) rows_(ds).forEach(r => {
    if (!r[5]) return; const img = (String(r[3]).match(/\/d\/([\w-]+)/) || [])[1];
    out.push({ id: 'd:' + r[5], src: 'dress', name: String(r[1]), count: 1, side: '', note: '', comps: [], avatar: img ? thumbUrl_(img, 200) : '' });
  });
  // 3) แขกเพิ่มเติม (แถวที่ยังไม่มีรหัส → ใส่ให้)
  const xs = tab_(EXTRA_NAME, EXTRA_HEADERS), X = rows_(xs);
  X.forEach((r, i) => {
    if (!String(r[0]).trim()) return;
    let id = String(r[4] || '');
    if (!id) { id = 'x' + Date.now().toString(36) + i; xs.getRange(i + 2, 5).setValue(id); }
    out.push({ id: 'x:' + id, src: 'extra', name: String(r[0]), count: Number(r[1]) || 1, side: String(r[2] || ''), note: String(r[3] || ''), comps: [], avatar: '' });
  });
  // ผังโต๊ะที่บันทึกไว้
  const seats = {}, labels = {};
  rows_(tab_(SEAT_NAME, SEAT_HEADERS)).forEach(r => {
    if (!r[0]) return;
    if (/^T:/.test(r[0])) { labels[Number(r[2]) || String(r[0]).slice(2)] = String(r[1]); return; }
    seats[r[0]] = { table: Number(r[2]) || 0, count: Number(r[3]) || 0, seat: r[7] === '' || r[7] == null ? '' : Number(r[7]) };
  });
  out.forEach(g => { const st = seats[g.id]; g.table = st ? st.table : 0; g.seat = st ? st.seat : ''; if (st && st.count) g.count = st.count; });
  return json_({ ok: true, guests: out, labels: labels });
}
function seatPost_(p) {
  if (!STAFF_KEY || String(p.key || '') !== STAFF_KEY) return json_({ ok: false, error: 'key' });
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (p.action === 'addguest') {
      const name = clean_(p.name).slice(0, 60).trim(); if (!name) return json_({ ok: false, error: 'name' });
      const id = 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      tab_(EXTRA_NAME, EXTRA_HEADERS).appendRow([name, Math.max(1, Math.min(30, Number(p.count) || 1)), clean_(p.side).slice(0, 20), clean_(p.note).slice(0, 200), id]);
      return json_({ ok: true, id: 'x:' + id });
    }
    const id = String(p.id || '').replace(/[^\w:-]/g, '').slice(0, 50); if (!id) return json_({ ok: false, error: 'id' });
    const s = tab_(SEAT_NAME, SEAT_HEADERS), ids = s.getLastRow() > 1 ? s.getRange(2, 1, s.getLastRow() - 1, 1).getValues() : [];
    let r = 0; for (let k = 0; k < ids.length; k++) if (ids[k][0] === id) { r = k + 2; break; }
    if (s.getRange(1, SEAT_HEADERS.length).getValue() === '') s.getRange(1, 1, 1, SEAT_HEADERS.length).setValues([SEAT_HEADERS]).setFontWeight('bold');
    const row = [id, clean_(p.name).slice(0, 60), Number(p.table) || '', Number(p.count) || '', clean_(p.src).slice(0, 20), new Date(), clean_(p.label).slice(0, 12),
                 p.seat === '' || p.seat == null ? '' : Number(p.seat), clean_(p.seatLabel).slice(0, 40)];
    if (r) s.getRange(r, 1, 1, row.length).setValues([row]); else s.appendRow(row);
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally { lock.releaseLock(); }
}

/* ============================ เมนูแอดมินในชีต ============================ */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('💌 งานแต่ง')
    .addItem('✅ แสดงแถวที่เลือกบนเว็บ (อนุมัติ)', 'approveSelected')
    .addItem('🚫 ซ่อนแถวที่เลือก', 'hideSelected')
    .addItem('📌 ปักหมุด / เลิกปักหมุด แถวที่เลือก', 'togglePinSelected')
    .addSeparator()
    .addItem('🔧 ตั้งค่าชีต + สร้างชีตสรุปใหม่', 'setup')
    .addItem('✉️ ทดสอบอีเมลแจ้งเตือน', 'testEmail')
    .addToUi();
}
// แก้อะไรในชีต → ล้าง cache ให้หน้าเว็บเห็นทันที
function onEdit() { clearCache_(); }

function approveSelected()   { setSelected_('แสดงบนเว็บ', () => S_SHOW); }
function hideSelected()      { setSelected_('แสดงบนเว็บ', () => S_HIDE); }
function togglePinSelected() { setSelected_('ปักหมุด', v => v !== true); }

function setSelected_(key, fn) {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getActiveSheet();
  if (sh.getName() !== SHEET_NAME) { ss.toast('เลือกแถวในชีต "' + SHEET_NAME + '" ก่อน'); return; }
  const col = cols_(sh)[key];
  let n = 0;
  (sh.getActiveRangeList() ? sh.getActiveRangeList().getRanges() : []).forEach(rg => {
    for (let r = Math.max(2, rg.getRow()); r <= rg.getLastRow(); r++) {
      const cell = sh.getRange(r, col); cell.setValue(fn(cell.getValue())); n++;
    }
  });
  clearCache_();
  ss.toast('อัปเดตแล้ว ' + n + ' แถว');
}

// รันครั้งแรกหลังอัปเดตโค้ด (หรือกดจากเมนู): เพิ่มคอลัมน์ที่ขาด, dropdown, สี, ช่องติ๊ก, ชีตสรุป
function setup() {
  const sh = getSheet_(), c = cols_(sh), n = Math.max(1, sh.getMaxRows() - 1);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold');
  sh.setColumnWidth(c['คำอวยพร'], 280);
  sh.setColumnWidth(c['ตัวละคร'], 120);

  const status = sh.getRange(2, c['แสดงบนเว็บ'], n, 1);
  status.setDataValidation(statusRule_());
  // ช่องติ๊กใส่เฉพาะแถวที่มีข้อมูล (ค่า false นับเป็นข้อมูล — ถ้าใส่ทั้งคอลัมน์ แถวใหม่จะไปต่อท้ายแถว 1000)
  if (sh.getLastRow() > 1) {
    const pin = sh.getRange(2, c['ปักหมุด'], sh.getLastRow() - 1, 1);
    const pinVals = pin.getValues().map(r => [r[0] === true]);
    pin.insertCheckboxes(); pin.setValues(pinVals);
  }

  sh.setConditionalFormatRules(sh.getConditionalFormatRules()
    .filter(r => !r.getRanges().some(g => g.getColumn() === c['แสดงบนเว็บ']))
    .concat([
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(S_PENDING).setBackground('#FFF2CC').setFontColor('#9C6500').setRanges([status]).build(),
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(S_SHOW).setBackground('#E2F0D9').setFontColor('#38761D').setRanges([status]).build(),
      SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(S_HIDE).setFontColor('#999999').setRanges([status]).build()
    ]));

  buildSummary_(sh, c);
  clearCache_();
  // เรียก Session/MailApp เพื่อให้ขออนุญาตสิทธิ์อีเมลตอนกดรันครั้งแรก
  if (NOTIFY_EMAIL) MailApp.getRemainingDailyQuota();
  SpreadsheetApp.getActiveSpreadsheet().toast('ตั้งค่าเรียบร้อย');
}

function testEmail() {
  notify_({ name: 'ทดสอบ', guests: 2, food: 'ทานได้ทุกอย่าง', message: 'นี่คืออีเมลทดสอบการแจ้งเตือน', modeLabel: 'มาร่วมงาน' }, 'attend', S_PENDING);
  SpreadsheetApp.getActiveSpreadsheet().toast('ส่งอีเมลทดสอบไปที่ ' + (recipient_() || '(ปิดอยู่)'));
}

/* ============================ ชีตสรุป (สูตรอัปเดตเอง) ============================ */
function buildSummary_(sh, c) {
  const ss = sh.getParent();
  let s = ss.getSheetByName(SUMMARY_NAME);
  if (s) s.clear(); else s = ss.insertSheet(SUMMARY_NAME, 0);
  const R = k => "'" + SHEET_NAME + "'!" + colA1_(sh, c[k]) + '2:' + colA1_(sh, c[k]);
  const mode = R('mode'), guests = R('จำนวนคน'), food = R('อาหาร'), name = R('ชื่อ'),
        allergy = R('แพ้อาหาร/หมายเหตุ'), status = R('แสดงบนเว็บ');

  const rows = [
    ['สรุปงานแต่ง (อัปเดตอัตโนมัติ)', ''],
    ['', ''],
    ['แขกที่มาร่วมงานทั้งหมด (คน)', '=SUMIFS(' + guests + ',' + mode + ',"attend")'],
    ['จำนวนการตอบรับมาร่วมงาน (ครั้ง)', '=COUNTIF(' + mode + ',"attend")'],
    ['ร่วมอวยพรผ่านของขวัญ (คน)', '=COUNTIF(' + mode + ',"gift")'],
    ['อวยพรออนไลน์ (คน)', '=COUNTIF(' + mode + ',"wish")'],
    ['คำอวยพรรออนุมัติ', '=COUNTIF(' + status + ',"' + S_PENDING + '")'],
    ['คำอวยพรที่แสดงบนเว็บ', '=COUNTIF(' + status + ',"' + S_SHOW + '")'],
    ['ผู้ติดตามที่ทำบัตรเอง (คน)', '=COUNTIF(' + mode + ',"companion")'],
    ['เช็กอินแล้ว (บัตร)', '=COUNTIFS(' + R('เช็กอิน') + ',"<>",' + mode + ',"<>gift",' + mode + ',"<>wish")'],
    ['', ''],
    ['อาหาร (จำนวนคน)', '']
  ].concat(FOODS.map(f => ['   ' + f, '=SUMIFS(' + guests + ',' + mode + ',"attend",' + food + ',"' + f + '")']));
  const side = R('ฝั่ง'), sideHead = rows.length + 2;
  rows.push(['', ''], ['แขกแต่ละฝั่ง (จำนวนคน)', '']);
  SIDES.forEach(x => rows.push(['   ฝั่ง' + x.replace('ทั้งสองฝั่ง', 'ทั้งสอง'), '=SUMIFS(' + guests + ',' + mode + ',"attend",' + side + ',"' + x + '")']));
  rows.push(['   ไม่ระบุ', '=SUMIFS(' + guests + ',' + mode + ',"attend",' + side + ',"")']);
  s.getRange(1, 1, rows.length, 2).setValues(rows);

  s.getRange('D1').setValue('แพ้อาหาร / หมายเหตุ');
  s.getRange('D2:F2').setValues([['ชื่อ', 'จำนวนคน', 'แพ้อาหาร/หมายเหตุ']]);
  s.getRange('D3').setFormula('=IFERROR(FILTER({' + name + ',' + guests + ',' + allergy + '},' + mode + '="attend",' + allergy + '<>""),"— ไม่มี —")');

  s.getRange('H1').setValue('ชื่อที่ตอบมาร่วมงานซ้ำ (อาจนับคนเกิน)');
  s.getRange('H3').setFormula('=IFERROR(UNIQUE(FILTER(' + name + ',' + mode + '="attend",COUNTIFS(' + name + ',' + name + ',' + mode + ',"attend")>1)),"— ไม่มี —")');

  s.getRange('A1').setFontSize(14).setFontWeight('bold');
  s.getRangeList(['A12', 'D1', 'H1', 'D2:F2']).setFontWeight('bold');
  s.getRange('A' + sideHead).setFontWeight('bold');
  s.getRange('B3:B' + rows.length).setFontWeight('bold').setHorizontalAlignment('center');
  s.setColumnWidth(1, 240); s.setColumnWidth(4, 160); s.setColumnWidth(6, 220); s.setColumnWidth(8, 220);
  s.setFrozenRows(2);
}

/* ============================ แจ้งเตือนทางอีเมล ============================ */
function notify_(p, mode, status, updated) {
  const to = recipient_();
  if (!to || !p) return;
  try {
    const name = String(p.name || '').slice(0, 60);
    const subject = {
      attend: '[RSVP] ' + name + ' มาร่วมงาน ' + (Number(p.guests) || 1) + ' คน',
      gift:   '[RSVP] ' + name + ' ร่วมอวยพรผ่านของขวัญ',
      wish:   '[คำอวยพร] ' + name,
      companion: '[ผู้ติดตาม] ' + name + (p.parentName ? ' (มากับ ' + String(p.parentName).slice(0, 60) + ')' : '')
    }[mode] + (status === S_PENDING ? ' • รออนุมัติ' : '');
    const subj = (updated ? '[แก้ไข] ' : '') + subject;
    const lines = ['ชื่อ: ' + name, 'รูปแบบ: ' + (p.modeLabel || mode)];
    if (mode === 'attend') lines.push('จำนวนคน: ' + (p.guests || 1), 'ฝั่ง: ' + (p.side || 'ไม่ระบุ'), 'อาหาร: ' + (p.food || '-'), 'แพ้อาหาร/หมายเหตุ: ' + (p.allergy || '-'));
    if (p.message) lines.push('', 'คำอวยพร:', String(p.message).slice(0, 1000));
    if (status === S_PENDING) lines.push('', 'คำอวยพรนี้ "รออนุมัติ" — เปลี่ยนเป็น "แสดง" ในชีต หรือใช้เมนู 💌 งานแต่ง');
    lines.push('', 'เปิดชีต: ' + SpreadsheetApp.getActiveSpreadsheet().getUrl());
    MailApp.sendEmail({ to: to, subject: subj, body: lines.join('\n'), name: 'Wedding RSVP' });
  } catch (err) { console.warn('notify failed: ' + err); }
}
function recipient_() {
  if (!NOTIFY_EMAIL) return '';
  return NOTIFY_EMAIL === 'me' ? Session.getEffectiveUser().getEmail() : NOTIFY_EMAIL;
}

/* ============================ helpers ============================ */
function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange(2, HEADERS.indexOf('แสดงบนเว็บ') + 1, sh.getMaxRows() - 1, 1).setDataValidation(statusRule_());
  }
  return sh;
}

// ตำแหน่งคอลัมน์ตามหัวตารางจริง (ย้ายคอลัมน์ได้) — เพิ่มหัวที่ยังไม่มีต่อท้าย
function cols_(sh) {
  const head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(String);
  const missing = HEADERS.filter(h => head.indexOf(h) < 0);
  if (missing.length) {
    sh.getRange(1, head.length + 1, 1, missing.length).setValues([missing]);
    head.push.apply(head, missing);
  }
  const map = {};
  head.forEach((h, i) => { if (h) map[h] = i + 1; });
  return map;
}

function statusRule_() {
  return SpreadsheetApp.newDataValidation().requireValueInList([S_SHOW, S_PENDING, S_HIDE], true).build();
}
function colA1_(sh, col) { return sh.getRange(1, col).getA1Notation().replace(/\d+/, ''); }
function clearCache_() { CacheService.getScriptCache().remove('wishes'); }

function getFolder_() {
  const it = DriveApp.getFoldersByName(FOLDER_NAME);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER_NAME);
}

function thumbUrl_(id, w) { return 'https://drive.google.com/thumbnail?id=' + id + '&sz=w' + (w || 200); }

// กันแขกพิมพ์ข้อความที่ขึ้นต้นด้วย = + - @ แล้วชีตตีความเป็นสูตร
function clean_(v) {
  v = String(v == null ? '' : v).slice(0, 2000);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
