// Test "đỏ" tái hiện lỗi của NuitVibe 0.4.0. Chạy trong repo: node --test test/nuitvibe-audit.test.js
// APP = thư mục gốc mã nguồn (mặc định: thư mục cha của file test)
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const { EventEmitter } = require('events');
const APP = path.resolve(process.env.APP || path.join(__dirname, '..'));
const req = p => require(path.join(APP, p));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nv-'));

test('T1: Explorer chưa sẵn sàng phải trả E_NOTASKBAR để main.js thử lại', async () => {
  const root = tmp(), res = path.join(root, 'res'), data = path.join(root, 'data');
  fs.mkdirSync(path.join(res, 'taskbar-engine'), { recursive: true }); fs.mkdirSync(data);
  for (const n of ['NuitVibe Taskbar.exe', 'ExplorerTAP.dll']) fs.writeFileSync(path.join(res, 'taskbar-engine', n), 'x');
  const realSpawn = cp.spawn, realRelease = os.release;
  os.release = () => '10.0.26100';
  cp.spawn = (_exe, args) => {
    const p = new EventEmitter(); p.exitCode = null; p.killed = false; p.kill = () => { p.killed = true; };
    setTimeout(() => fs.writeFileSync(args[2], JSON.stringify({ ok: false, applied: 0, detail: 'Không tìm thấy taskbar.' })), 20);
    return p;
  };
  try {
    const tb = req('lib/taskbar.js').create({ platform: 'win32', userData: data, resourcesPath: res, dir: root });
    await assert.rejects(tb.apply({ effect: 'clear', color: '#000000', opacity: 50, blurRadius: 9 }), e => e.code === 'E_NOTASKBAR');
  } finally { cp.spawn = realSpawn; os.release = realRelease; }
});

test('T2: ảnh theme cũ không còn dùng phải được dọn, bg-* phải giữ', () => {
  const dir = tmp();
  for (const n of ['theme-1.png', 'theme-2.png', 'bg-1.png']) fs.writeFileSync(path.join(dir, n), 'x');
  const cfg = { wallpaper: { path: '' }, cursor: { path: '' }, app: { themePath: path.join(dir, 'theme-2.png') } };
  req('lib/media.js').sweepOrphans({ dir, cfg });
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['bg-1.png', 'theme-2.png']);
});

test('T3: giao diện phải hỏi trạng thái khi mở (không chỉ chờ sự kiện)', () => {
  assert.match(fs.readFileSync(path.join(APP, 'renderer/studio.js'), 'utf8'), /getStatus\s*\(/);
});

test('T4: phải có xử lý GPU/renderer sập', () => {
  const src = ['main.js', 'lib/wallpaper.js'].map(f => fs.readFileSync(path.join(APP, f), 'utf8')).join('\n');
  assert.match(src, /child-process-gone/); assert.match(src, /render-process-gone/);
});

test('T5: chương trình đọc pin BLE được tham chiếu phải tồn tại', () => {
  assert.ok(fs.existsSync(path.join(APP, 'features/battery/core/main/ble-batteries.exe')), 'thiếu ble-batteries.exe');
});
