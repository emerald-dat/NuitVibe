(() => {
  const ul = document.getElementById('batteryList');
  const make = (tag, props) => Object.assign(document.createElement(tag), props);
  let cfg = null, list = [];
  const setBattery = patch => window.api.setConfig({ taskbar: { battery: patch } });
  const inputs = [...document.querySelectorAll('[data-bat]')];
  for (const el of inputs) el.addEventListener(el.type === 'range' || el.type === 'color' ? 'input' : 'change', () => {
    setBattery({ [el.dataset.bat]: el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value });
  });
  // Mô phỏng thanh tác vụ trong khung xem trước; chỉ dùng số pin đọc được từ thiết bị.
  const preview = document.getElementById('edit-preview');
  const mock = make('div', { className: 'tb-mock' }), apps = make('div', { className: 'tb-apps' });
  const tray = make('div', { className: 'tb-tray', textContent: '^   VIE   ◠ ♪   ▭' }), widget = make('div', {});
  mock.append(apps, widget, tray); preview.append(mock);
  function paintPreview() {
    if (!cfg || !preview.clientWidth) return;
    const t = cfg.taskbar, o = t.battery;
    const zoom = Math.min(1, Math.max(0.55, preview.clientWidth / cfg.screen.w)), width = preview.clientWidth / zoom;
    mock.style.width = `${width}px`; mock.style.transform = `scale(${zoom})`;
    const alpha = Math.round((t.effect === 'opaque' ? 100 : t.opacity) * 2.55).toString(16).padStart(2, '0');
    mock.style.background = t.effect === 'clear' ? 'transparent' : t.effect === 'normal' ? '#1d1f24e6' : t.color + alpha;
    mock.style.backdropFilter = t.effect === 'blur' || t.effect === 'acrylic' ? 'blur(12px)' : 'none';
    const count = width < 800 ? 3 : 7;
    apps.replaceChildren(...Array.from({ length: count }, () => make('i', {})));
    widget.hidden = !o.enabled;
    if (!o.enabled) return;
    if (list.length) window.renderBattery(widget, list, o, move);
    else { widget.className = 'bw'; widget.replaceChildren(cfg.app.language === 'en' ? 'No battery data' : 'Chưa có dữ liệu pin'); }
    move();
  }
  function move() {
    const width = parseFloat(mock.style.width), half = apps.childElementCount * 20;
    widget.style.left = `${window.placeBar(widget.offsetWidth, 0, width - tray.offsetWidth, [[width / 2 - half, width / 2 + half]], cfg.taskbar.battery.pos)}px`;
  }
  new ResizeObserver(paintPreview).observe(preview);
  const set = (name, patch) => {
    const overrides = { ...cfg.taskbar.battery.overrides };
    overrides[name] = { ...overrides[name], ...patch };
    setBattery({ overrides });
  };
  function draw() {
    if (cfg) for (const el of inputs) {
      const v = cfg.taskbar.battery[el.dataset.bat];
      if (el.type === 'checkbox') el.checked = v;
      else if (document.activeElement !== el) el.value = v;
      if (el.type === 'range') el.nextElementSibling.textContent = `${el.value}%`;
    }
    paintPreview();
    if (!cfg || ul.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
    const vi = cfg.app.language !== 'en';
    const types = [['', vi ? 'Tự nhận' : 'Auto'], ['mouse', vi ? 'Chuột' : 'Mouse'], ['keyboard', vi ? 'Bàn phím' : 'Keyboard'], ['headset', vi ? 'Tai nghe' : 'Headset'], ['gamepad', vi ? 'Tay cầm' : 'Gamepad']];
    ul.replaceChildren(...list.map(d => {
      const o = cfg.taskbar.battery.overrides[d.name] || {};
      const li = make('li', {}), select = make('select', {});
      select.append(...types.map(([value, textContent]) => make('option', { value, textContent })));
      select.value = o.type || '';
      select.onchange = () => { select.blur(); set(d.name, { type: select.value }); };
      li.append(make('b', { textContent: `${d.name}: ${d.capacity}%${d.charging ? ' ⚡' : ''} · ${d.bt ? 'Bluetooth' : 'USB/2.4G'}` }), select);
      return li;
    }));
    if (!list.length) ul.append(make('li', { textContent: vi ? 'Chưa đọc được thiết bị nào.' : 'No device read yet.' }));
  }
  // Nút quét: hiện thiết bị Windows thấy và lý do không lấy được pin.
  const button = make('button', { type: 'button', textContent: 'Quét thiết bị', className: 'bat-scan' });
  const report = make('div', { className: 'hint bat-report' });
  ul.before(button, report);
  const line = text => report.append(make('p', { textContent: text }));
  button.onclick = async () => {
    button.disabled = true; report.replaceChildren(); line('Đang quét, có thể mất vài chục giây…');
    try {
      const r = await window.api.scanBattery();
      report.replaceChildren();
      if (r.error === 'off') return line('Hãy bật "Hiện pin trên thanh tác vụ" trước.');
      line(r.paired.length ? `Bluetooth đã ghép đôi (${r.paired.length}), đọc bằng ${r.source}:` : 'Không thấy thiết bị Bluetooth (Bluetooth có thể đang tắt).');
      for (const d of r.paired)
        line(`• ${d.name}: ${d.connected ? 'đang nối' : 'chưa nối'}, ${d.capacity == null ? 'không có số pin' : `pin ${d.capacity}%`}`);
      if (r.problem) line(`Bộ quét .exe có lỗi: ${r.problem}`);
      line(`Thiết bị USB/2.4G có driver: ${r.usb}. Dò nút trên taskbar: ${r.bar.uia || 'chưa có'}.`);
      update(r.shown);
    } catch (e) { line(`Quét lỗi: ${e.message}`); }
    finally { button.disabled = false; }
  };
  const update = l => { list = l || []; draw(); };
  window.api.onBattery(update);
  window.api.onConfig(c => { cfg = c; setTimeout(draw); });
  window.api.getConfig().then(c => { cfg = c; return window.api.listBattery(); }).then(update);
})();
