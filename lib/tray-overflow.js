// Windows 11: đặt IsPromoted=0 để icon NuitVibe nằm trong khay ẩn. Chỉ làm một lần cho mỗi mục,
// nên nếu người dùng kéo icon ra lại thì lựa chọn đó được giữ.
const { execFile } = require('child_process');
const path = require('path');
const KEY = 'HKCU\\Control Panel\\NotifyIconSettings';
const reg = args => new Promise((ok, no) => execFile('reg.exe', args, { windowsHide: true, maxBuffer: 4e6 }, (e, out) => (e ? no(e) : ok(out))));
function pending(out, exe) {
  return out.split(/\r?\n\r?\n/).filter(b => !/NuitVibeHidden/.test(b)
    && (/ExecutablePath\s+REG_SZ\s+(.+)/.exec(b)?.[1] || '').trim().toLowerCase().endsWith('\\' + exe.toLowerCase()))
    .map(b => /^HKEY_[^\r\n]*NotifyIconSettings\\\d+/m.exec(b)?.[0]).filter(Boolean);
}
async function hide() {
  if (process.platform !== 'win32') return 0;
  const keys = pending(await reg(['query', KEY, '/s']), path.basename(process.execPath));
  for (const k of keys) for (const [name, value] of [['IsPromoted', '0'], ['NuitVibeHidden', '1']])
    await reg(['add', k, '/v', name, '/t', 'REG_DWORD', '/d', value, '/f']);
  return keys.length;
}
module.exports = { hide, pending };
