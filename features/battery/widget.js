// Vẽ tiện ích pin; dùng chung cho thanh trên taskbar và khung xem trước.
(() => {
  const base = document.currentScript.src;
  const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text ?? '' });
  window.renderBattery = (root, list, { size = 'medium', style = 'both' } = {}, loaded) => {
    root.classList.add('bw'); root.dataset.size = size;
    const items = list.slice(0, 5).map(d => {
      const item = el('div', 'bw-item'); item.title = d.label;
      if (style !== 'percent') { const img = el('img'); img.src = new URL(`icons/${d.kind}.png`, base); img.alt = d.kind; if (loaded) img.onload = loaded; item.append(img); }
      if (style !== 'icon') {
        const [r, g, b] = [1, 3, 5].map(i => parseInt(d.color.slice(i, i + 2), 16));
        const num = el('span', '', String(d.capacity)); num.append(el('small', '', '%'));
        num.style.color = d.color; num.style.textShadow = 0.3 * r + 0.6 * g + 0.1 * b < 90 ? '0 0 3px #fff' : '0 0 3px #000';
        item.append(num);
      }
      if (d.charging) item.append(el('span', 'bolt', '⚡\uFE0E'));
      return item;
    });
    if (list.length > 5) { const more = el('div', 'bw-item', `+${list.length - 5}`); more.title = list.slice(5).map(d => d.label).join('\n'); items.push(more); }
    root.replaceChildren(...items);
  };
})();
