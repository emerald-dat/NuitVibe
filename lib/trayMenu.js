const { t: T } = require('../renderer/i18n.js');
// Dựng mẫu menu khay từ trạng thái hiện tại. Hàm thuần (không đụng Electron) nên kiểm thử được bằng node:test.
const RUNNING = ['starting', 'running'];

// s: { wallpaperState, mediaType, hasMedia, userPaused, batteryHold }   a: { openStudio, toggleWallpaper, togglePause, openLog, quit }
function buildTemplate(s, a) {
  const on = RUNNING.includes(s.wallpaperState);
  const canPause = s.wallpaperState === 'running' && s.mediaType === 'video'; // ảnh tĩnh thì không có gì để tạm dừng
  return [
    { label: T('tray.open'), click: a.openStudio, ...(a.menuIcon ? { icon: a.menuIcon } : {}) },
    { type: 'separator' },
    { label: T(on ? 'tray.wpOff' : 'tray.wpOn'), type: 'checkbox', checked: on, enabled: on || s.hasMedia, click: a.toggleWallpaper },
    { label: T(s.batteryHold ? 'tray.pauseBattery' : 'tray.pause'), type: 'checkbox', checked: canPause && !!s.userPaused, enabled: canPause, click: a.togglePause },
    { type: 'separator' },
    { label: T('tray.log'), click: a.openLog },
    { label: T('tray.quit'), click: a.quit },
  ];
}

function tooltip(s) {
  const key = { off: 'tip.off', starting: 'tip.starting', running: s.userPaused ? 'tip.paused' : s.batteryHold ? 'tip.pausedBattery' : 'tip.running', error: 'tip.error' }[s.wallpaperState] || 'tip.off';
  return T('tip.text', { s: T(key) });
}

module.exports = { buildTemplate, tooltip, RUNNING };
