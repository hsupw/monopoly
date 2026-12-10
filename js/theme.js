/* Presentation only. Theme files are data, never executable JavaScript. */
(function (root) {
'use strict';
const copy = value => JSON.parse(JSON.stringify(value));
const own = (o, key) => o && Object.prototype.hasOwnProperty.call(o, key);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id);
const color = value => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
function label(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[<>]/.test(value);
}
function assetPath(path) {
  return typeof path === 'string' && /^[a-zA-Z0-9_./-]+\.(svg|png|webp|jpg|jpeg|gif)$/i.test(path) &&
    !path.startsWith('/') && path.split('/').every(p => p && p !== '.' && p !== '..');
}
function check(ok, message) { if (!ok) throw new Error(message); }
function textValid(value) {
  // The rules help permits only its original, inert formatting tags.
  return typeof value === 'string' && value.length <= 20000 &&
    !/[<>]/.test(value.replace(/<\/?(?:ol|li|b)>|<ol class="rules">|<p class="muted">|<\/p>/g, ''));
}
function normalize(base, patch, id, rootUrl) {
  check(validId(id) && object(patch) && patch.schemaVersion === 1 && label(patch.name), '主題設定格式不正確');
  const result = copy(base);
  const resolve = (owner, path) => {
    check(assetPath(path), '主題圖片路徑不正確');
    return rootUrl ? new URL(owner + '/' + path, rootUrl).href : 'themes/' + owner + '/' + path;
  };
  result.id = id;
  result.logo = own(patch,'logo') ? resolve(id,patch.logo) : (id === 'default' ? resolve('default','logo.png') : null);
  result.stylesheet = null;
  if (own(patch,'stylesheet')) {
    check(typeof patch.stylesheet === 'string' && /^[a-zA-Z0-9_-]+\.css$/.test(patch.stylesheet), '主題樣式路徑不正確');
    result.stylesheet = rootUrl ? new URL(id + '/' + patch.stylesheet,rootUrl).href : 'themes/' + id + '/' + patch.stylesheet;
  }
  for (const key of ['name','description','title']) {
    if (own(patch,key)) { check(label(patch[key]), '主題文字不正確：' + key); result[key] = patch[key]; }
  }
  result.characters = base.characters.map((c,i) => {
    const p = patch.characters && patch.characters[i];
    if (p !== undefined) check(object(p), '角色設定不正確');
    const name = p && own(p,'name') ? p.name : c.name;
    check(label(name), '角色名稱不正確');
    return {name, image:resolve(p && own(p,'image') ? id : 'default', p && own(p,'image') ? p.image : c.image)};
  });
  if (own(patch,'characters')) check(Array.isArray(patch.characters) && patch.characters.length <= 4, '最多四個角色');
  result.icons = {};
  for (const key of Object.keys(base.icons)) {
    result.icons[key] = resolve(own(patch.icons,key) ? id : 'default', own(patch.icons,key) ? patch.icons[key] : base.icons[key]);
  }
  for (const [key,c] of Object.entries(result.cells)) {
    const p = patch.cells && patch.cells[key];
    if (p !== undefined) {
      check(object(p), '格子設定不正確');
      if (own(p,'name')) { check(label(p.name), '格子名稱不正確'); c.name = p.name; }
      if (own(p,'icon')) { check(own(result.icons,p.icon), '未知的格子圖示'); c.icon = p.icon; }
    }
  }
  for (const [key,g] of Object.entries(result.groups)) {
    const p = patch.groups && patch.groups[key];
    if (p !== undefined) {
      check(object(p), '街區設定不正確');
      if (own(p,'name')) { check(label(p.name), '街區名稱不正確'); g.name = p.name; }
      if (own(p,'color')) { check(color(p.color), '街區顏色不正確'); g.color = p.color; }
    }
  }
  if (own(patch,'levels')) {
    check(Array.isArray(patch.levels) && patch.levels.length === 5 && patch.levels.every(label), '建築名稱必須有五級');
    result.levels = patch.levels.slice();
  }
  for (const [key,w] of Object.entries(result.wheels)) {
    const p = patch.wheels && patch.wheels[key];
    if (p !== undefined) {
      check(object(p), '輪盤設定不正確');
      for (const field of ['title','mark']) if (own(p,field)) { check(label(p[field]), '輪盤文字不正確'); w[field] = p[field]; }
      if (own(p,'segments')) {
        check(Array.isArray(p.segments) && p.segments.length === w.segments.length, '輪盤項目數量不可改變');
        p.segments.forEach((s,i) => {
          check(object(s), '輪盤項目不正確');
          if (own(s,'text')) { check(label(s.text), '輪盤文字不正確'); w.segments[i].text = s.text; }
          if (own(s,'color')) { check(color(s.color), '輪盤顏色不正確'); w.segments[i].color = s.color; }
        });
      }
    }
  }
  for (const key of Object.keys(base.palette)) if (own(patch.palette,key)) {
    check(color(patch.palette[key]), '配色不正確'); result.palette[key] = patch.palette[key];
  }
  for (const key of Object.keys(base.text)) if (own(patch.text,key)) {
    const value = patch.text[key]; check(textValid(value), '主題文案不正確：' + key);
    // Keep the same dynamic data slots, so amounts and thresholds cannot disappear.
    const slots = s => [...new Set(s.match(/\{\d+\}/g) || [])].sort().join(',');
    check(slots(value) === slots(base.text[key]), '主題文案參數不一致：' + key);
    result.text[key] = value;
  }
  return result;
}
const Theme = {
  data:null, base:null, catalog:[], notice:'', rootUrl:null,
  normalize, validId, assetPath,
  readSave(stored, validate) {
    const wrapped = object(stored) && own(stored,'state');
    const state = wrapped ? stored.state : stored;
    return {
      state:validate(state) ? state : null,
      themeId:wrapped && validId(stored.themeId) ? stored.themeId : 'default'
    };
  },
  parts(key, values = []) {
    const value = this.data.text[key];
    if (typeof value !== 'string') throw new Error('缺少主題文案：' + key);
    return value.split(/(\{\d+\})/g).filter(Boolean).map(p => /^\{\d+\}$/.test(p) ? (values[+p.slice(1,-1)] ?? '') : p);
  },
  text(key, values) { return this.parts(key,values).join(''); },
  image(path) { return path ? `<img class="theme-image" src="${escape(path)}" alt="" draggable="false">` : ''; },
  async json(url) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, {cache:'no-store', signal:controller.signal});
      if (!response.ok) throw new Error('無法讀取主題');
      return await response.json();
    } finally { clearTimeout(timer); }
  },
  async init(rootUrl) {
    this.rootUrl = rootUrl;
    const [base, listing] = await Promise.all([
      this.json(new URL('default/theme.json',rootUrl)),
      this.json(new URL('catalog.json',rootUrl)).catch(() => null)
    ]);
    this.base = base;
    this.data = normalize(base,base,'default',rootUrl);
    this.catalog = [{id:'default',name:base.name,description:base.description}];
    if (listing && Array.isArray(listing.themes)) {
      const seen = new Set(['default']);
      for (const t of listing.themes) if (object(t) && validId(t.id) && label(t.name) && !seen.has(t.id)) {
        seen.add(t.id); this.catalog.push({id:t.id,name:t.name,description:label(t.description) ? t.description : ''});
      }
    } else this.notice = '目前使用經典原版；主題清單暫時無法讀取。';
    this.apply();
  },
  async select(id) {
    check(this.catalog.some(t => t.id === id), '找不到這個主題');
    const raw = id === 'default' ? this.base : await this.json(new URL(id + '/theme.json',this.rootUrl));
    const next = normalize(this.base,raw,id,this.rootUrl);
    const fallback = normalize(this.base,this.base,'default',this.rootUrl);
    let missing = false;
    const load = src => new Promise(resolve => {
      const img = new Image();
      const timer = setTimeout(() => { img.onload = img.onerror = null; resolve(false); }, 8000);
      img.onload = () => { clearTimeout(timer); resolve(true); };
      img.onerror = () => { clearTimeout(timer); resolve(false); };
      img.src = src;
    });
    await Promise.all([
      ...(next.logo ? [load(next.logo).then(ok => { if (!ok) { next.logo = fallback.logo; missing = true; } })] : []),
      ...next.characters.map(async (c,i) => { if (!await load(c.image)) { c.image = fallback.characters[i].image; missing = true; } }),
      ...Object.keys(next.icons).map(async key => { if (!await load(next.icons[key])) { next.icons[key] = fallback.icons[key]; missing = true; } })
    ]);
    // The default skin remains underneath partial themes. New CSS is loaded
    // without displaying it, then committed together with the images and text.
    let skin = null;
    if (id !== 'default' && next.stylesheet) {
      skin = document.createElement('link'); skin.rel = 'stylesheet'; skin.media = 'not all';
      const loaded = await new Promise(resolve => {
        const timer = setTimeout(() => { skin.onload = skin.onerror = null; resolve(false); },8000);
        skin.onload = () => { clearTimeout(timer); resolve(true); };
        skin.onerror = () => { clearTimeout(timer); resolve(false); };
        skin.href = next.stylesheet; document.head.appendChild(skin);
      });
      if (!loaded) { skin.remove(); skin = null; missing = true; }
    }
    document.getElementById('themeSkin')?.remove();
    if (skin) { skin.id = 'themeSkin'; skin.media = 'all'; }
    this.data = next; this.apply();
    return missing ? '部分美術資源無法載入，已使用原版內容。' : '';
  },
  apply() {
    const d = this.data, E = root.MonopolyEngine;
    if (E) {
      E.CELLS.forEach(c => {
        c.name = d.cells[c.id].name; c.icon = d.cells[c.id].icon;
        if (c.group) c.color = d.groups[c.group].color;
      });
      Object.keys(E.GROUPS).forEach(key => Object.assign(E.GROUPS[key],d.groups[key]));
      E.LV_NAME.splice(0,E.LV_NAME.length,...d.levels);
      Object.entries(E.WHEELS).forEach(([key,w]) => {
        w.title = d.wheels[key].title; w.mark = d.wheels[key].mark;
        w.segs.forEach((s,i) => { s.t = d.wheels[key].segments[i].text; s.col = d.wheels[key].segments[i].color; });
      });
    }
    if (typeof document !== 'undefined') {
      if (d.id === 'default') document.getElementById('themeSkin')?.remove();
      Object.entries(d.palette).forEach(([key,value]) => document.documentElement.style.setProperty('--'+key,value));
      document.title = d.id === 'default' ? '猴雞狗豬大富翁｜免費網頁桌遊・2～4 人與 AI 對戰' : '猴雞狗豬大富翁｜' + d.title;
      document.querySelectorAll('[data-theme-title]').forEach(el => { el.textContent = d.title; });
      document.querySelectorAll('.logo, .setup-logo').forEach(logo => {
        const image = logo.querySelector('.logo-image');
        const title = logo.querySelector('[data-theme-title]');
        if (image && title) {
          const useImage = Boolean(d.logo);
          if (useImage) { image.src = d.logo; image.alt = d.title; }
          image.hidden = !useImage;
          title.hidden = useImage;
        }
      });
    }
  }
};
if (typeof module !== 'undefined' && module.exports) {
  Theme.base = require('../themes/default/theme.json');
  Theme.data = normalize(Theme.base,Theme.base,'default',null);
  module.exports = Theme;
}
root.MonopolyTheme = Theme;
})(typeof window !== 'undefined' ? window : globalThis);
