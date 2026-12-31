const $=s=>document.querySelector(s);let cfg=null,items=[],view='library';
const scene=Scene.mount($('#edit-scene'),{});scene.pause(true);
function toast(level,text){const e=document.createElement('div');e.className=`toast ${level}`;const s=document.createElement('span');s.textContent=text;const b=document.createElement('button');b.textContent='×';b.onclick=()=>e.remove();e.append(s,b);$('#toasts').append(e);setTimeout(()=>e.remove(),6500)}
function theme(){document.body.classList.remove('theme-light','theme-custom','theme-system');const mode=cfg&&cfg.app.theme||'dark';if(mode==='light')document.body.classList.add('theme-light');if(mode==='system')document.body.classList.add('theme-system');if(mode==='custom'&&cfg.app.themeUrl){document.body.classList.add('theme-custom');document.body.style.backgroundImage=`linear-gradient(#101318bc,#101318bc),url("${cfg.app.themeUrl}")`}else document.body.style.backgroundImage=''}
function settings(c){const fx=c.taskbar&&c.taskbar.effect;$('#tbTint').hidden=!(fx==='blur'||fx==='acrylic'||fx==='opaque');$('#tbOpacity').hidden=!(fx==='blur'||fx==='acrylic');$('#tbBlur').hidden=fx!=='blur';document.querySelectorAll('[data-k]').forEach(el=>{const [a,b]=el.dataset.k.split('.');if(!c[a]||c[a][b]===undefined)return;if(document.activeElement===el&&el.type!=='checkbox')return;if(el.type==='checkbox')el.checked=!!c[a][b];else el.value=c[a][b]})}
function language(){const lang=cfg&&cfg.app&&cfg.app.language==='en'?'en':'vi';I18N.setLang(lang);I18N.apply(document);windowLabels()}
let maxed=false;function windowLabels(){const set=(id,k)=>{const b=$(id),s=I18N.t(k);b.title=s;b.setAttribute('aria-label',s)};set('#window-minimize','win.min');set('#window-maximize',maxed?'win.restore':'win.max');set('#window-close','win.close')}
function setMaxed(v){maxed=!!v;document.body.classList.toggle('is-max',maxed);windowLabels()}
function render(c){cfg=c;language();settings(c);theme();scene.update(c);$('#edit-preview').style.aspectRatio=`${c.screen.w}/${c.screen.h}`;$('#screenInfo').textContent=`${c.screen.w} × ${c.screen.h}`;$('#edit-title').textContent=c.wallpaper.path?items.find(i=>i.path===c.wallpaper.path)?.title||c.wallpaper.path.split(/[\\/]/).pop():I18N.t('ed.noWallpaper');$('#formatHint').textContent=I18N.t(c.wallpaper.type==='video'?'wp.video':'wp.still');$('#wallpaperToggle').textContent=I18N.t(c.wallpaper.enabled?'ed.off':'ed.apply');$('#wallpaperToggle').classList.toggle('active',c.wallpaper.enabled);document.querySelector('.ver').textContent=`v${c.version}`;$('#aboutVersion').textContent=I18N.t('set.version',{v:c.version});paintStatus()}
let drawn='',renaming=null,menu=null;
const titleOf=i=>i.title||i.name;
function editTitle(){if(cfg&&cfg.wallpaper.path){const i=items.find(x=>x.path===cfg.wallpaper.path);if(i)$('#edit-title').textContent=titleOf(i)}}
function releaseThumbs(){for(const v of document.querySelectorAll('#library video')){v.pause();v.removeAttribute('src');v.load()}$('#library').replaceChildren();drawn=''}
function closeMenu(){if(menu){menu.remove();menu=null}}
function openMenu(item,card,x,y){
  closeMenu();menu=document.createElement('div');menu.className='ctx-menu';menu.setAttribute('role','menu');
  const add=(key,fn,cls)=>{const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitem');b.textContent=I18N.t(key);if(cls)b.className=cls;b.onclick=()=>{closeMenu();Promise.resolve(fn()).catch(e=>toast('error',e.message))};menu.append(b)};
  add('lib.apply',async()=>{await api.selectMedia(item.name);await reload()});
  add('lib.edit',async()=>{await api.selectMedia(item.name);show('wallpaper')});
  add('lib.rename',()=>startRename(item,card));
  add('lib.reveal',()=>api.revealMedia(item.name));
  add('lib.delete',()=>removeItem(item),'danger');
  document.body.append(menu);
  const r=menu.getBoundingClientRect();
  menu.style.left=Math.max(4,Math.min(x,innerWidth-r.width-4))+'px';menu.style.top=Math.max(4,Math.min(y,innerHeight-r.height-4))+'px';
  menu.querySelector('button').focus();
}
function startRename(item,card){
  const label=card.querySelector('.wall-meta strong'),input=document.createElement('input');
  renaming=item.name;input.className='rename';input.maxLength=80;input.value=titleOf(item);label.replaceWith(input);input.focus();input.select();
  let done=false;
  const finish=async save=>{if(done)return;done=true;renaming=null;try{if(save){const v=input.value.trim();await api.renameMedia(item.name,v===item.name?'':v)}}finally{drawn='';await reload()}};
  input.onclick=e=>e.stopPropagation();
  input.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter')finish(true);else if(e.key==='Escape')finish(false)};
  input.onblur=()=>finish(true);
}
async function removeItem(item){
  if(!await api.confirmDeleteMedia(item.name))return;
  releaseThumbs(); // nhả file trước khi xoá
  try{await api.deleteMedia(item.name)}finally{await reload()}
}
function drawLibrary(){
  if(renaming)return;
  const sig=JSON.stringify([items,cfg.wallpaper.path,cfg.app.language]);
  if(sig===drawn)return; // không dựng lại video khi chỉ đổi thiết lập khác
  closeMenu();releaseThumbs();drawn=sig;
  const grid=$('#library');$('#media-count').textContent=items.length;$('#empty-library').classList.toggle('show',!items.length);
  for(const item of items){
    const used=cfg.wallpaper.path===item.path;
    const card=document.createElement('article');card.className='wall-card'+(used?' selected':'');card.tabIndex=0;card.setAttribute('role','button');card.dataset.name=item.name;
    const thumb=document.createElement('div');thumb.className='wall-thumb';
    const video=item.type==='video',m=document.createElement(video?'video':'img');
    if(video){m.muted=true;m.loop=true;m.playsInline=true;m.preload='metadata';m.src=item.url+'#t=1';
      card.onmouseenter=()=>m.play().catch(()=>{});card.onmouseleave=()=>m.pause()}else m.src=item.url;
    thumb.append(m);
    const kind=document.createElement('span');kind.className='wall-kind';kind.textContent=I18N.t(video?'lib.kindVideo':'lib.kindImage');thumb.append(kind);
    const meta=document.createElement('div');meta.className='wall-meta';
    const name=document.createElement('strong');name.textContent=titleOf(item);name.title=titleOf(item);
    const info=document.createElement('small');info.textContent=I18N.t(used?'lib.inUse':'lib.openEdit');
    meta.append(name,info);card.append(thumb,meta);
    const open=async()=>{if(renaming)return;await api.selectMedia(item.name);show('wallpaper')};
    card.onclick=open;card.onkeydown=e=>{if(e.target===card&&(e.key==='Enter'||e.key===' ')){e.preventDefault();open()}};
    card.oncontextmenu=e=>{e.preventDefault();if(renaming)return;const r=card.getBoundingClientRect();openMenu(item,card,e.clientX||r.left+20,e.clientY||r.top+20)};
    grid.append(card);
  }
}
addEventListener('pointerdown',e=>{if(menu&&!menu.contains(e.target))closeMenu()},true);
addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu()});
addEventListener('resize',closeMenu);addEventListener('blur',closeMenu);addEventListener('scroll',closeMenu,true);
function show(which){view=which;const wallpaper=which==='wallpaper'||which==='editor';$('#library-view').hidden=which!=='library';$('#editor-view').hidden=!wallpaper;$('#settings-view').hidden=which!=='settings';document.querySelector('[data-view="settings"]').classList.toggle('active',which==='settings');closeMenu();scene.pause(!wallpaper);if(which==='library')drawLibrary();else releaseThumbs()}
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>show(b.dataset.view)); document.querySelector('#window-minimize').onclick=()=>api.windowControl('minimize');document.querySelector('#window-maximize').onclick=()=>api.windowControl('maximize');document.querySelector('#window-close').onclick=()=>api.windowControl('close');$('#backLibrary').onclick=()=>show('library');$('#pickMedia').onclick=async()=>{await api.pickMedia();await reload()};$('#emptyAdd').onclick=()=>$('#pickMedia').click();$('#pickCursor').onclick=async()=>{await api.pickCursor();cfg=await api.getConfig();render(cfg)};$('#settingsLog').onclick=()=>api.openLog();$('#pickTheme').onclick=async()=>{await api.pickTheme();cfg=await api.getConfig();render(cfg)};$('#wallpaperToggle').onclick=()=>api.setConfig({wallpaper:{enabled:!cfg.wallpaper.enabled}});
document.addEventListener('change',e=>{const el=e.target,key=el.dataset.k;if(!key||!cfg)return;const [a,b]=key.split('.');const val=el.type==='checkbox'?el.checked:typeof cfg[a][b]==='number'?Number(el.value):el.value;api.setConfig({[a]:{[b]:val}})});document.addEventListener('input',e=>{if(e.target.type==='range')e.target.dispatchEvent(new Event('change',{bubbles:true}))});
document.querySelectorAll('[data-settings]').forEach(b=>b.onclick=()=>{const key=b.dataset.settings;document.querySelectorAll('.settings-link').forEach(x=>x.classList.toggle('active',x===b));document.querySelectorAll('[data-settings-panel]').forEach(p=>p.hidden=p.dataset.settingsPanel!==key)});
async function reload(){cfg=await api.getConfig();items=await api.listMedia();render(cfg);drawLibrary()}const statusText=(id,state,text)=>{const e=$(id);if(!e)return;e.className=`st ${state}`;e.textContent=text};api.onConfig(async c=>{render(c);items=await api.listMedia();editTitle();if(view==='library')drawLibrary()});let lastStatus=null;function paintStatus(){const s=lastStatus;if(!s)return;const w=s.wallpaper,c=s.cursor,T=I18N.t;$('#batteryNote').textContent=s.power&&s.power.hold?T('st.battery'):'';statusText('#st-wp',w.state==='running'?'ok':w.state==='error'?'bad':'busy',T('st.wallpaper',{s:T(w.state==='running'?'st.running':w.state==='error'?'st.error':'st.off')}));statusText('#st-cur',c.state==='applied'?'ok':c.state==='error'?'bad':'',T('st.cursor',{s:T(c.state==='applied'?'st.applied':c.state==='error'?'st.error':'st.default')}))}api.onStatus(s=>{lastStatus=s;paintStatus()});api.onToast(t=>toast(t.level,t.text));api.windowState().then(setMaxed).catch(()=>{});api.onWindowState(setMaxed);reload().catch(e=>toast('error',e.message));
