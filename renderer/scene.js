// Dùng chung cho nền thật và khung xem trước. hooks: { onReady, onError }.
window.Scene = {
  mount(root, hooks = {}) {
    root.classList.add('scene');
    root.innerHTML = '<div class="media"></div><div class="clock"><div class="t"></div><div class="d"></div></div><div class="scene-taskbar"></div>';
    const media = root.querySelector('.media'), clock = root.querySelector('.clock'), bar=root.querySelector('.scene-taskbar');
    const t = clock.querySelector('.t'), d = clock.querySelector('.d');
    const ready = () => hooks.onReady && hooks.onReady();
    const fail = m => hooks.onError && hooks.onError(m);
    let cfg = null, key = '';
    const tick = () => {
      if (!cfg) return;
      const c = cfg.clock, now = new Date(), loc = I18N.getLang() === 'en' ? 'en-US' : 'vi-VN';
      t.textContent = now.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', second: c.seconds ? '2-digit' : undefined, hour12: !c.h24 });
      d.textContent = c.date ? now.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' }) : '';
    };
    setInterval(tick, 500);
    let paused = false, release = false, freeTimer = null, frozen = null;
    // Sau 5 giây tạm dừng: chụp khung hình hiện tại vào canvas rồi nhả bộ giải mã để trả RAM.
    const freeze = v => {
      if (!paused || frozen || !v.isConnected || v.readyState < 2 || !v.videoWidth) return;
      const c = document.createElement('canvas');
      c.width = Math.min(v.videoWidth, Math.ceil(innerWidth * devicePixelRatio)); c.height = Math.round(c.width * v.videoHeight / v.videoWidth);
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      c.style.objectFit = v.style.objectFit;
      media.append(c);
      frozen = { time: v.currentTime, src: v.getAttribute('src'), canvas: c };
      v.removeAttribute('src'); v.load();
    };
    const thaw = v => {
      const f = frozen; frozen = null;
      v.addEventListener('loadeddata', () => { v.currentTime = f.time; }, { once: true });
      v.addEventListener('playing', () => f.canvas.remove(), { once: true });
      v.src = f.src;
      v.play().catch(() => {});
    };
    const later = v => { clearTimeout(freeTimer); if (paused && release) freeTimer = setTimeout(() => freeze(v), 5000); };
    return {
      pause(p, free) {
        paused = !!p; release = !!free; clearTimeout(freeTimer);
        const v = media.querySelector('video');
        if (!v) return;
        if (paused) { v.pause(); later(v); } else if (frozen) thaw(v); else v.play().catch(() => {});
      },
      update(next) {
        cfg = next; I18N.setLang(next.app && next.app.language);
        const w = next.wallpaper, k = next.mediaUrl + w.type;
        if (k !== key) {
          key = k; clearTimeout(freeTimer); frozen = null;
          for (const old of [...media.children]) { old.remove(); if (old.tagName === 'VIDEO') { old.pause(); old.removeAttribute('src'); old.load(); } }
          if (next.mediaUrl) {
            const video = w.type === 'video', el = document.createElement(video ? 'video' : 'img');
            if (video) {
              Object.assign(el, { autoplay: true, loop: true, muted: true, playsInline: true, preload: 'auto' }); // preload: video bị tạm dừng từ đầu vẫn phải nạp khung hình đầu để báo ready
              el.onloadeddata = ready;
              // Lỗi giải mã đôi khi chỉ là tạm thời (GPU/bộ giải mã bận): nạp lại tối đa 2 lần rồi mới báo lỗi.
              let tries = 0, last = 0;
              el.onerror = () => {
                if (!el.isConnected) return;
                const now = Date.now();
                if (now - last > 60000) tries = 0;
                last = now;
                if (tries < 2) {
                  setTimeout(() => { if (!el.isConnected) return; el.load(); if (!paused) el.play().catch(() => {}); }, 700 * ++tries);
                  return;
                }
                fail(I18N.t('e.videoFail', { d: el.error && el.error.message ? ` (${el.error.message})` : '' }));
              };
            } else {
              el.onload = ready;
              el.onerror = () => fail(I18N.t('e.imageFail'));
            }
            el.src = next.mediaUrl;
            media.append(el);
            if (video) el.addEventListener('loadeddata', () => { if (paused) later(el); });
            if (video && paused) el.pause();
          }
        }
        if (media.firstChild) media.firstChild.style.objectFit = w.fit;
        const vid = media.querySelector('video');
        if (vid) vid.defaultPlaybackRate = vid.playbackRate = w.speed || 1;
        const c = next.clock;
        clock.hidden = !c.enabled; clock.dataset.pos = c.pos;
        clock.style.setProperty('--size', c.size); clock.style.color = c.color;
        const tb=next.taskbar||{};bar.hidden=!tb.enabled;bar.textContent=tb.label||I18N.t('tb.labelPh');bar.dataset.pos=tb.pos||'top';
        tick();
      },
    };
  },
};
