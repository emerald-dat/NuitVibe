// Đường dẫn media & dọn file mồ côi.
// - Trên đĩa (settings.json) chỉ lưu TÊN FILE trong thư mục media; trong bộ nhớ dùng đường dẫn đầy đủ.
//   Nhờ vậy dời thư mục dữ liệu hoặc bản portable không làm mất nền/con trỏ.
// - Cấu hình cũ (đường dẫn tuyệt đối) được đổi sang tên file khi nạp.
const fs = require('fs'), path = require('path');

const leaf = p => (typeof p === 'string' ? p.split(/[\\/]/).pop() : ''); // tách cả '\' lẫn '/', bất kể hệ điều hành
const safeName = p => { const n = leaf(p).trim(); return n && n !== '.' && n !== '..' ? n : ''; };
const toAbs = (p, dir) => { const n = safeName(p); return n ? path.join(dir, n) : ''; };

function fromStored(cfg, dir) {
  return { ...cfg, wallpaper: { ...cfg.wallpaper, path: toAbs(cfg.wallpaper.path, dir) }, cursor: { ...cfg.cursor, path: toAbs(cfg.cursor.path, dir) }, app: { ...cfg.app, themePath: toAbs(cfg.app.themePath, dir) } };
}
function toStored(cfg, dir) {
  return { ...cfg, wallpaper: { ...cfg.wallpaper, path: safeName(cfg.wallpaper.path) }, cursor: { ...cfg.cursor, path: safeName(cfg.cursor.path) }, app: { ...cfg.app, themePath: safeName(cfg.app.themePath) } };
}

// Chỉ con trỏ cũ (cursor-<số>.<đuôi>) mới là ứng viên bị dọn. Hình nền bg-* là thư viện của người dùng nên được giữ lại;
// file lạ của người dùng cũng không bao giờ bị đụng.
const OURS = /^cursor-\d+\.[a-z0-9]{1,8}$/i;
function findOrphans(names, keep) {
  const k = new Set([...keep].map(s => s.toLowerCase()));
  return names.filter(n => OURS.test(n) && !k.has(n.toLowerCase()));
}

// skip: lý do bỏ qua (chuỗi) nếu cấu hình không đáng tin. Trả về { removed, bytes } hoặc { skipped }.
function sweepOrphans({ dir, cfg, skip, log }) {
  if (skip) return { skipped: skip };
  const keep = [];
  for (const p of [cfg.wallpaper.path, cfg.cursor.path, cfg.app && cfg.app.themePath]) {
    if (!p) continue;
    if (!fs.existsSync(p)) return { skipped: 'file được cấu hình tham chiếu không còn' }; // có gì đó bất thường → không xoá gì cả
    keep.push(path.basename(p));
  }
  let names;
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name); }
  catch (e) { return { skipped: `không đọc được thư mục media: ${e.message}` }; }
  let removed = 0, bytes = 0;
  for (const n of findOrphans(names, keep)) {
    const f = path.join(dir, n);
    try { const { size } = fs.statSync(f); fs.unlinkSync(f); removed++; bytes += size; }
    catch (e) { if (log) log.warn(`không xoá được ${n}: ${e.message}`); }
  }
  return { removed, bytes };
}

// ---------- thư viện hình nền ----------
const MEDIA = /^bg-\d+\.(png|jpe?g|webp|gif|mp4|webm)$/i;
const isMediaName = n => typeof n === 'string' && MEDIA.test(n);
const hashFile = file => new Promise((ok, no) => {
  const h = require('crypto').createHash('sha256');
  fs.createReadStream(file).on('data', d => h.update(d)).on('error', no).on('end', () => ok(h.digest('hex')));
});
// Tìm file trong thư viện có nội dung giống hệt src (so dung lượng trước, chỉ băm khi trùng dung lượng).
async function findDuplicate(dir, src) {
  const { size } = await fs.promises.stat(src);
  let srcHash = null;
  for (const n of (await fs.promises.readdir(dir)).filter(isMediaName).sort()) {
    const f = path.join(dir, n);
    try {
      if ((await fs.promises.stat(f)).size !== size) continue;
      srcHash = srcHash || await hashFile(src);
      if (await hashFile(f) === srcHash) return f;
    } catch { /* file vừa bị xoá hoặc đang khoá: bỏ qua */ }
  }
  return null;
}
// Tên hiển thị lưu riêng, KHÔNG đổi tên file (đường dẫn trong cấu hình không bị ảnh hưởng).
function readTitles(file) {
  try { const o = JSON.parse(fs.readFileSync(file, 'utf8')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; }
}
function setTitle(file, name, title) {
  const all = readTitles(file), t = String(title || '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 120);
  if (t) all[name] = t; else delete all[name];
  fs.writeFileSync(file + '.tmp', JSON.stringify(all, null, 2));
  fs.renameSync(file + '.tmp', file);
  return t;
}

module.exports = { fromStored, toStored, findOrphans, sweepOrphans, safeName, isMediaName, findDuplicate, readTitles, setTitle };
