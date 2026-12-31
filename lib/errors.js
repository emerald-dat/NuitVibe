class AppError extends Error {
  constructor(code, message, detail) { super(message); this.name = 'AppError'; this.code = code; this.detail = detail; }
}

// Thành phần native chỉ trả mã lỗi ASCII; thông báo nằm trong renderer/i18n.js (khoá e.<MÃ>) và theo ngôn ngữ đang chọn.
const { t, D } = require('../renderer/i18n.js');
const HELPER_MESSAGES = new Proxy({}, { get: (_, code) => (typeof code === 'string' && D.vi['e.' + code] ? t('e.' + code) : undefined) });

module.exports = { AppError, HELPER_MESSAGES };
