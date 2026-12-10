/* Headless runner for the browser's existing unit and balance suites. */
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const tests = [];
const a = {
  ok:assert.ok, eq:assert.strictEqual,
  deep:(actual,expected,message) => assert.equal(JSON.stringify(actual),JSON.stringify(expected),message),
  range:(v,lo,hi,m) => assert.ok(v >= lo && v <= hi,m || `${v} outside ${lo}..${hi}`),
  rejects:async (fn,Type,m) => assert.rejects(fn,Type,m)
};
const Theme = require('../js/theme.js');
const context = {console, MonopolyTheme:Theme, T:{test:(name,fn,opts={}) => tests.push({name,fn,group:opts.group || 'unit'})}};
context.window = context; vm.createContext(context);
for (const file of ['js/engine.js','js/ai.js','tests/sim.js','tests/engine.test.js','tests/balance.test.js']) {
  vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
}
tests.push({name:'原版抽離前後：40 個固定種子的完整對局完全一致',group:'theme',fn:async()=>{
  const fixture=require('./default-theme-baseline.json');
  const results=[];
  for(let seed=1;seed<=fixture.seeds;seed++) results.push(await context.Sim.simulate({seed,rounds:fixture.rounds}));
  assert.equal(crypto.createHash('sha256').update(JSON.stringify(results)).digest('hex'),fixture.sha256);
}});
tests.push({name:'主題只能覆寫呈現欄位；缺漏內容沿用原版',group:'theme',fn:()=>{
  const t=Theme.normalize(Theme.base,{schemaVersion:1,name:'測試',cells:{L4:{name:'新地名',price:1,next:'CJ'}},rules:{goSalary:99999},wheels:{chance:{segments:Theme.base.wheels.chance.segments.map(s=>({...s,w:999,fx:'go'}))}}},'fixture',null);
  assert.equal(t.cells.L4.name,'新地名'); assert.equal(t.cells.L4.price,undefined); assert.equal(t.rules,undefined);
  assert.equal(t.wheels.chance.segments[0].w,undefined);
  assert.equal(t.characters[0].image,'themes/default/characters/monkey.svg');
  assert.equal(t.text['message.enterJail'],Theme.base.text['message.enterJail']);
}});
tests.push({name:'拒絕路徑穿越、主動內容及錯誤動態文案參數',group:'theme',fn:()=>{
  for(const image of ['../secret.svg','/secret.svg','https://example.com/a.svg','a/../../x.svg'])
    assert.throws(()=>Theme.normalize(Theme.base,{schemaVersion:1,name:'測試',characters:[{image}]},'fixture',null));
  assert.throws(()=>Theme.normalize(Theme.base,{schemaVersion:1,name:'<img onerror=alert(1)>'},'fixture',null));
  assert.throws(()=>Theme.normalize(Theme.base,{schemaVersion:1,name:'測試',text:{'message.enterJail':'沒有玩家參數'}},'fixture',null));
}});
tests.push({name:'原版所有外部圖片存在且位於主題資料夾',group:'theme',fn:()=>{
  for(const file of [...Theme.data.characters.map(c=>c.image),...Object.values(Theme.data.icons)]) {
    assert.ok(fs.existsSync(path.join(root,file)),file);
    const svg=fs.readFileSync(path.join(root,file),'utf8'); assert.match(svg,/xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  }
}});
tests.push({name:'新舊存檔皆可讀取，錯誤存檔不進入遊戲',group:'theme',fn:()=>{
  const E=context.MonopolyEngine;
  const state=E.createState({players:[{name:'甲',ai:false},{name:'乙',ai:true}],cash:20000,rounds:20,seed:17});
  const old=Theme.readSave(state,E.validateState);
  assert.equal(old.state,state); assert.equal(old.themeId,'default');
  const modern=Theme.readSave({state,themeId:'example'},E.validateState);
  assert.equal(modern.state,state); assert.equal(modern.themeId,'example');
  assert.equal(Theme.readSave({state,themeId:'../bad'},E.validateState).themeId,'default');
  assert.equal(Theme.readSave({state:{},themeId:'default'},E.validateState).state,null);
  assert.equal(Theme.readSave(null,E.validateState).state,null);
}});
tests.push({name:'切換呈現資料後，同種子的遊戲結果與存檔規則仍一致',group:'theme',fn:async()=>{
  const E=context.MonopolyEngine, original=Theme.data;
  const before=await context.Sim.simulate({seed:888,rounds:30});
  const rules=JSON.stringify(E.RULES), previousEngine=global.MonopolyEngine;
  const next=Theme.normalize(Theme.base,{
    schemaVersion:1,name:'純記憶體測試',cells:{L4:{name:'不同的地名',price:1}},
    groups:{orange:{name:'不同的街區',color:'#ffffff'}},
    levels:['土地','一級','二級','三級','四級']
  },'fixture',null);
  try {
    global.MonopolyEngine=E; Theme.data=next; Theme.apply();
    assert.equal(E.CELL.L4.name,'不同的地名'); assert.equal(E.CELL.L4.price,4000);
    assert.equal(E.GROUPS.orange.name,'不同的街區');
    assert.equal(JSON.stringify(E.RULES),rules);
    const after=await context.Sim.simulate({seed:888,rounds:30});
    assert.equal(JSON.stringify(after.s),JSON.stringify(before.s));
    assert.equal(JSON.stringify(after.stats),JSON.stringify(before.stats));
  } finally {
    Theme.data=original; Theme.apply();
    if(previousEngine === undefined) delete global.MonopolyEngine; else global.MonopolyEngine=previousEngine;
  }
}});
tests.push({name:'主題 Logo 在頁首與開局同步切換，原版與文字標題可還原',group:'theme',fn:()=>{
  const logos=Array.from({length:2},()=>{
    const image={}, title={};
    return {image,title,querySelector:selector=>selector === '.logo-image' ? image : title};
  });
  const c={URL,document:{getElementById:()=>null,documentElement:{style:{setProperty(){}}},querySelectorAll:selector=>selector === '.logo, .setup-logo' ? logos : []}};
  c.window=c; vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(root,'js/theme.js'),'utf8'),c);
  const t=c.MonopolyTheme;
  for(const id of ['halloween','default','plain']) {
    const patch=id === 'halloween' ? JSON.parse(fs.readFileSync(path.join(root,'themes/halloween/theme.json'),'utf8')) : {schemaVersion:1,name:'測試'};
    t.data=t.normalize(Theme.base,patch,id,null); t.apply();
    for(const logo of logos) {
      assert.equal(logo.image.hidden,id === 'plain'); assert.equal(logo.title.hidden,id !== 'plain');
      if(id !== 'plain') { assert.equal(logo.image.src,`themes/${id}/logo.png`); assert.equal(logo.image.alt,t.data.title); }
    }
  }
  assert.throws(()=>t.normalize(Theme.base,{schemaVersion:1,name:'測試',logo:'../logo.png'},'fixture',null));
}});
tests.push({name:'手動主題清單：ID 唯一、設定有效且圖片與 CSS 存在',group:'theme',fn:()=>{
  const listing=JSON.parse(fs.readFileSync(path.join(root,'themes/catalog.json'),'utf8'));
  assert.ok(Array.isArray(listing.themes));
  assert.equal(listing.themes[0].id,'default');
  const seen=new Set();
  for(const entry of listing.themes) {
    assert.ok(Theme.validId(entry.id),entry.id);
    assert.ok(!seen.has(entry.id),'重複主題：'+entry.id); seen.add(entry.id);
    const raw=JSON.parse(fs.readFileSync(path.join(root,'themes',entry.id,'theme.json'),'utf8'));
    assert.equal(entry.name,raw.name,entry.id+' 選單名稱');
    assert.equal(entry.description,raw.description || '',entry.id+' 選單說明');
    const data=Theme.normalize(Theme.base,raw,entry.id,null);
    for(const asset of [data.logo,data.stylesheet,...data.characters.map(c=>c.image),...Object.values(data.icons)].filter(Boolean)) {
      assert.ok(fs.existsSync(path.join(root,asset)),'缺少主題檔案：'+asset);
    }
  }
}});

tests.push({name:'靜態清單載入所有登記主題；手動新增項目可進入選單',group:'theme',fn:async()=>{
  const listing=JSON.parse(fs.readFileSync(path.join(root,'themes/catalog.json'),'utf8'));
  const c={URL,AbortController,setTimeout,clearTimeout,console}; c.window=c;
  vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(root,'js/theme.js'),'utf8'),c);
  const urls=[];
  c.MonopolyTheme.json=async url=>{
    urls.push(String(url));
    if(String(url).endsWith('default/theme.json')) return JSON.parse(JSON.stringify(Theme.base));
    assert.ok(String(url).endsWith('catalog.json'));
    return {themes:[...listing.themes,{id:'new-theme',name:'新主題',description:'手動新增'},
      {id:'../invalid',name:'無效'}, {id:'new-theme',name:'重複'}]};
  };
  await c.MonopolyTheme.init(new URL('https://example.invalid/monopoly/themes/'));
  assert.deepEqual(Array.from(c.MonopolyTheme.catalog,t=>t.id),[...listing.themes.map(t=>t.id),'new-theme']);
  assert.equal(c.MonopolyTheme.notice,'');
  assert.equal(urls.length,2);
}});

tests.push({name:'主題清單混有空值或錯誤項目，仍可載入原版與有效主題',group:'theme',fn:async()=>{
  const c={URL,console}; c.window=c;
  vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(root,'js/theme.js'),'utf8'),c);
  c.MonopolyTheme.json=async url=>String(url).endsWith('catalog.json') ? {
    themes:[null,false,0,'bad',[],{}, {id:'../bad',name:'錯誤'},
      {id:'christmas',name:'聖誕嘉年華'}, {id:'christmas',name:'重複'}]
  } : JSON.parse(JSON.stringify(Theme.base));
  await c.MonopolyTheme.init(new URL('https://example.invalid/monopoly/themes/'));
  assert.equal(c.MonopolyTheme.data.id,'default');
  assert.deepEqual(Array.from(c.MonopolyTheme.catalog,t=>t.id),['default','christmas']);
}});
tests.push({name:'主題清單全部是錯誤項目時，原版仍可正常啟動',group:'theme',fn:async()=>{
  const c={URL,console}; c.window=c;
  vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(root,'js/theme.js'),'utf8'),c);
  c.MonopolyTheme.json=async url=>String(url).endsWith('catalog.json') ? {themes:[null,{},false,[]]} : JSON.parse(JSON.stringify(Theme.base));
  await c.MonopolyTheme.init(new URL('https://example.invalid/monopoly/themes/'));
  assert.equal(c.MonopolyTheme.data.id,'default');
  assert.deepEqual(Array.from(c.MonopolyTheme.catalog,t=>t.id),['default']);
}});

tests.push({name:'靜態清單失效仍可載入原版；失效圖片回退原版',group:'theme',fn:async()=>{
  // Isolated browser-like runtime: no live directories or user storage are touched.
  const c={URL,AbortController,setTimeout,clearTimeout,console}; c.window=c;
  vm.createContext(c); vm.runInContext(fs.readFileSync(path.join(root,'js/theme.js'),'utf8'),c);
  const t=c.MonopolyTheme;
  t.json=async url=>{
    if(String(url).endsWith('catalog.json')) throw new Error('offline');
    return JSON.parse(JSON.stringify(Theme.base));
  };
  await t.init(new URL('https://example.invalid/monopoly/themes/'));
  assert.equal(t.catalog.length,1); assert.equal(t.data.id,'default'); assert.ok(t.notice);
  c.document={getElementById:()=>null,documentElement:{style:{setProperty(){}}},querySelectorAll:()=>[],querySelector:()=>null};
  c.Image=class {set src(url) {queueMicrotask(()=>url.includes('/fixture/') ? this.onerror() : this.onload());}};
  t.catalog.push({id:'fixture',name:'測試'});
  t.json=async()=>({schemaVersion:1,name:'測試',logo:'missing.png',characters:[{name:'替代角色',image:'missing.svg'}]});
  const notice=await t.select('fixture');
  assert.ok(notice); assert.equal(t.data.characters[0].name,'替代角色');
  assert.ok(t.data.characters[0].image.endsWith('/default/characters/monkey.svg'));
  assert.ok(t.data.logo.endsWith('/default/logo.png'));
  const current=t.data;
  t.json=async()=>({schemaVersion:999,name:'壞掉的設定'});
  await assert.rejects(()=>t.select('fixture')); assert.equal(t.data,current);
}});
require('./app.test.cjs')(tests);
(async()=>{
  let failed=0;
  const filter=process.argv[2];
  for(const t of tests) {
    if(filter && !filter.split(',').includes(t.group)) continue;
    try { await t.fn(a,()=>{}); console.log('PASS '+t.name); }
    catch(error) { failed++; console.error('FAIL '+t.name+'\n'+error.stack); }
  }
  console.log(`Failures: ${failed}`); process.exitCode=failed ? 1 : 0;
})();
