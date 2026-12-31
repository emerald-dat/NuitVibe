const fs = require('fs'), path = require('path');

module.exports = function createLogger(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'app.log');
  const write = (level, msg, extra) => {
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 1_000_000) fs.renameSync(file, file + '.1');
      const x = extra instanceof Error ? { message: extra.message, code: extra.code, stack: extra.stack } : extra;
      fs.appendFileSync(file, `${new Date().toISOString()} ${level} ${msg}${x ? ' ' + JSON.stringify(x) : ''}\n`);
    } catch { /* log không bao giờ được làm app sập */ }
  };
  return { file, info: (m, e) => write('INFO', m, e), warn: (m, e) => write('WARN', m, e), error: (m, e) => write('ERROR', m, e) };
};
