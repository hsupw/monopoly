/* Exercise the app's storage and animation handlers with isolated browser APIs. */
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');
const app = fs.readFileSync(path.join(__dirname,'../js/app.js'),'utf8');
const section = (start,end) => {
  const from=app.indexOf(start), to=app.indexOf(end,from);
  assert.ok(from >= 0 && to > from,'app section exists');
  return app.slice(from,to);
};
const settle = async () => { for(let i=0;i<6;i++) await Promise.resolve(); };

function storageProbe(windowStorage) {
  const status={hidden:true,textContent:''}, values=new Map();
  let blocked=false;
  const ensureWritable=()=>{ if(blocked) throw new Error('QuotaExceededError'); };
  const c={window:windowStorage ? {storage:windowStorage} : {}, $:()=>status,
    localStorage:{
      getItem:k=>values.get(k) ?? null,
      setItem(k,v){ensureWritable();values.set(k,v);},
      removeItem(k){ensureWritable();values.delete(k);}
    }};
  vm.createContext(c);
  vm.runInContext(section('const Store = {','/* ================= 音效')+';globalThis.store=Store;',c);
  return {c,status,values,store:c.store,block:value=>{blocked=value;}};
}

function diceProbe() {
  const timers=new Map(), draws=[], sounds=[], classes=new Set();
  let timerId=0, renders=0, removals=0;
  const die={classList:{add:name=>classes.add(name),remove:name=>{classes.delete(name);removals++;}}};
  const c={Math,ui:{rolling:false},$:()=>die,
    renderPanel(){renders++;},drawDie:(el,value)=>draws.push(value),Sound:{play:name=>sounds.push(name)},
    setTimeout(fn){const id=++timerId;timers.set(id,fn);return id;},
    clearTimeout:id=>timers.delete(id)};
  vm.createContext(c);
  vm.runInContext(section('const Pace = {','/* ================= 圖示')+
    ';globalThis.probe={Pace,handlers:{'+section('  async dice({dice:','  // 走遠路不該等更久')+'}};',c);
  return {c,draws,sounds,timers,classes,Pace:c.probe.Pace,dice:c.probe.handlers.dice,
    get renders(){return renders;},get removals(){return removals;},
    async tick(){const pending=[...timers.values()];timers.clear();pending.forEach(fn=>fn());await settle();}};
}

function dragProbe() {
  const handlers=new Map(), windowEvents=new Map(), captured=new Set(), properties=new Map(), classes=new Set();
  const base={left:350,top:315,width:320,height:175}, area={left:200,top:60,right:820,bottom:790};
  const box={classList:{contains:name=>name==='show' && box.visible},visible:true,
    style:{setProperty:(name,value)=>properties.set(name,value)},
    getBoundingClientRect(){
      const left=base.left+(parseFloat(properties.get('--turn-x'))||0), top=base.top+(parseFloat(properties.get('--turn-y'))||0);
      return {left,top,width:base.width,height:base.height,right:left+base.width,bottom:top+base.height};
    }};
  const card={
    classList:{add:name=>classes.add(name),remove:name=>classes.delete(name)},
    addEventListener:(name,fn)=>handlers.set(name,fn),
    setPointerCapture:id=>captured.add(id),hasPointerCapture:id=>captured.has(id),
    releasePointerCapture(id){captured.delete(id);handlers.get('lostpointercapture')?.({pointerId:id});}
  };
  const c={box,card,boundary:{getBoundingClientRect:()=>area},
    document:{documentElement:{clientWidth:1020}},innerHeight:871,
    window:{addEventListener:(name,fn)=>windowEvents.set(name,fn)}};
  vm.createContext(c);
  vm.runInContext(section('function createTurnDrag','const TurnDrag =')+';globalThis.controller=createTurnDrag(box,card,boundary);',c);
  return {c,box,base,area,classes,captured,properties,windowEvents,controller:c.controller,
    fire(name,options={}) {
      const event={pointerId:1,button:0,buttons:1,isPrimary:true,pointerType:'mouse',clientX:400,clientY:350,
        target:{closest:()=>null},defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},...options};
      handlers.get(name)(event);return event;
    }};
}

module.exports = tests => {
  const test=(name,fn)=>tests.push({name,group:'app',fn});

  test('存檔空間不足：回報失敗並持續顯示提示，設定寫入成功不會誤清提示',async()=>{
    const p=storageProbe(); p.block(true);
    assert.equal(await p.store.set('monopoly-save','new progress'),false);
    assert.equal(p.values.has('monopoly-save'),false);
    assert.equal(p.status.hidden,false); assert.match(p.status.textContent,/無法儲存遊戲進度/);
    p.block(false);
    assert.equal(await p.store.set('monopoly-sound','1'),true);
    assert.equal(p.status.hidden,false);
    assert.equal(await p.store.get('monopoly-save'),null);
    assert.equal(p.status.hidden,false);
    assert.equal(await p.store.set('monopoly-save','new progress'),true);
    assert.equal(await p.store.get('monopoly-save'),'new progress');
    assert.equal(p.status.hidden,true); assert.equal(p.status.textContent,'');
  });

  test('設定與存檔的失敗分別保留，成功刪除存檔後仍顯示未儲存的設定',async()=>{
    const p=storageProbe(); p.block(true);
    assert.equal(await p.store.set('monopoly-cfg','settings'),false);
    assert.match(p.status.textContent,/無法儲存遊戲設定/);
    assert.equal(await p.store.set('monopoly-save','progress'),false);
    assert.match(p.status.textContent,/無法儲存遊戲進度/);
    assert.equal(await p.store.del('monopoly-save'),false);
    assert.equal(p.status.hidden,false);
    p.block(false);
    assert.equal(await p.store.del('monopoly-save'),true);
    assert.equal(p.status.hidden,false); assert.match(p.status.textContent,/無法儲存遊戲設定/);
    await p.store.set('monopoly-cfg','settings');
    assert.equal(p.status.hidden,true);
  });

  test('非同步儲存失敗同樣提示；恢復後保留原有儲存介面',async()=>{
    let blocked=true;const values=new Map(), calls=[];
    const backend={
      async get(k,shared){calls.push(['get',shared]);return values.has(k)?{value:values.get(k)}:null;},
      async set(k,v,shared){calls.push(['set',shared]);if(blocked)throw new Error('storage unavailable');values.set(k,v);},
      async delete(k,shared){calls.push(['delete',shared]);if(blocked)throw new Error('storage unavailable');values.delete(k);}
    };
    const p=storageProbe(backend);
    assert.equal(await p.store.set('monopoly-save','progress'),false);
    assert.equal(p.status.hidden,false); assert.equal(p.values.size,0);
    blocked=false;
    assert.equal(await p.store.set('monopoly-save','progress'),true);
    assert.equal(await p.store.get('monopoly-save'),'progress');
    assert.equal(await p.store.del('monopoly-save'),true);
    assert.equal(await p.store.get('monopoly-save'),null);
    assert.equal(p.status.hidden,true); assert.ok(calls.every(call=>call[1]===false));
  });

  test('儲存失敗不會中斷遊戲；恢復後仍使用相容的主題與狀態存檔格式',async()=>{
    const p=storageProbe();
    p.c.game={busy:false,s:{phase:'roll',round:1,players:[{name:'甲'},{name:'乙'}]}};
    p.c.Theme={data:{id:'christmas'}};
    vm.runInContext(section('let savedGame = null','function renderResume')+
      ';globalThis.saveGameProbe=saveGame;globalThis.snapshot=()=>savedGame;',p.c);
    p.block(true); p.c.saveGameProbe(p.c.game); await settle();
    assert.equal(p.c.game.s.phase,'roll'); assert.equal(p.status.hidden,false);
    assert.equal(p.c.snapshot().round,1);
    p.block(false); p.c.game.s.round=2; p.c.saveGameProbe(p.c.game); await settle();
    const stored=JSON.parse(p.values.get('monopoly-save'));
    assert.equal(stored.themeId,'christmas'); assert.equal(stored.state.round,2);
    assert.equal(p.status.hidden,true);
  });

  test('重新開始：舊骰子動畫不再繪製或發聲，也不會建立新的等待',async()=>{
    for(const aborted of [true,false]) {
      const p=diceProbe(), g={aborted:false};
      const running=p.dice({dice:[1,2]},g);
      const draws=p.draws.length, sounds=p.sounds.length, renders=p.renders, removals=p.removals;
      g.aborted=aborted; p.c.ui.rolling=true; p.Pace.cancelAll();
      await running;
      assert.equal(p.draws.length,draws); assert.equal(p.sounds.length,sounds);
      assert.equal(p.renders,renders); assert.equal(p.removals,removals);
      assert.equal(p.Pace.pending.size,0); assert.equal(p.timers.size,0);
      assert.equal(p.c.ui.rolling,true); assert.ok(p.classes.has('rolling'));
    }
  });

  test('骰子點數顯示期間重新開始，不會清掉新局的擲骰狀態',async()=>{
    const p=diceProbe(), g={aborted:false}, running=p.dice({dice:[1,2]},g);
    for(let i=0;i<9;i++) await p.tick();
    assert.deepEqual(p.draws.slice(-2),[1,2]); assert.equal(p.timers.size,1);
    const renders=p.renders; g.aborted=true; p.c.ui.rolling=true; p.Pace.cancelAll();
    await running;
    assert.equal(p.c.ui.rolling,true); assert.equal(p.renders,renders);
    assert.equal(p.Pace.pending.size,0); assert.equal(p.timers.size,0);
  });

  test('正常擲骰仍顯示引擎決定的點數並結束動畫',async()=>{
    const p=diceProbe(), running=p.dice({dice:[3,5]},{aborted:false});
    for(let i=0;i<10;i++) await p.tick();
    await running;
    assert.equal(p.draws.length,20); assert.deepEqual(p.draws.slice(-2),[3,5]);
    assert.equal(p.c.ui.rolling,false); assert.equal(p.renders,2);
    assert.equal(p.classes.has('rolling'),false); assert.equal(p.Pace.pending.size,0);
  });

  test('滑鼠與觸控都能拖曳操作區，放開後停止跟隨',()=>{
    for(const pointerType of ['mouse','touch']) {
      const p=dragProbe();
      p.fire('pointerdown',{pointerType});assert.ok(p.captured.has(1));
      const move=p.fire('pointermove',{pointerType,clientX:480,clientY:395});
      assert.equal(move.defaultPrevented,true);assert.ok(p.classes.has('dragging'));
      assert.equal(p.box.getBoundingClientRect().left,430);assert.equal(p.box.getBoundingClientRect().top,360);
      p.fire('pointerup',{pointerType});assert.equal(p.captured.size,0);assert.equal(p.classes.has('dragging'),false);
      p.fire('pointermove',{pointerType,clientX:600,clientY:450});
      assert.equal(p.box.getBoundingClientRect().left,430);
    }
  });

  test('按鈕與其子元素不會啟動拖曳，擲骰、保釋與出獄許可仍能點擊一次',()=>{
    for(const pointerType of ['mouse','touch']) for(const action of ['roll','bail','card']) {
      const p=dragProbe(), choices=[];
      p.c.ui={action:value=>choices.push(value)};
      vm.runInContext(section('function act(v)','/* ================= 浮動面板')+';globalThis.performAction=act;',p.c);
      const target={closest:selectors=>selectors.split(',').map(s=>s.trim()).includes('button') ? {} : null};
      const down=p.fire('pointerdown',{pointerType,target});
      p.fire('pointermove',{pointerType,target,clientX:480,clientY:395});p.fire('pointerup',{pointerType,target});
      assert.equal(down.defaultPrevented,false);assert.equal(p.captured.size,0);assert.equal(p.properties.size,0);
      // A native click can reach the existing action handler without cancellation/capture.
      p.c.performAction(action);p.c.performAction(action);
      assert.deepEqual(choices,[action]);
    }
    const p=dragProbe(), target={closest:selectors=>selectors.includes('.actions') ? {} : null};
    p.fire('pointerdown',{target});p.fire('pointermove',{clientX:600});
    assert.equal(p.captured.size,0);assert.equal(p.properties.size,0);
  });

  test('輕觸、小幅晃動、右鍵與第二根手指不會造成誤拖曳',()=>{
    const p=dragProbe();
    p.fire('pointerdown',{button:2});p.fire('pointermove',{clientX:500});assert.equal(p.captured.size,0);
    p.fire('pointerdown',{pointerType:'touch',isPrimary:false,pointerId:2});assert.equal(p.captured.size,0);
    p.fire('pointerdown');
    const small=p.fire('pointermove',{clientX:402,clientY:352});assert.equal(small.defaultPrevented,false);
    assert.equal(p.properties.size,0);assert.equal(p.classes.has('dragging'),false);
    p.fire('pointermove',{pointerId:2,clientX:500});assert.equal(p.properties.size,0);
    p.fire('pointerup');assert.equal(p.captured.size,0);
  });

  test('觸控取消、失去指標捕捉或視窗失焦都能結束拖曳並重新開始',()=>{
    for(const reason of ['pointercancel','lostpointercapture','blur']) {
      const p=dragProbe();p.fire('pointerdown');p.fire('pointermove',{clientX:440});
      if(reason==='blur')p.windowEvents.get('blur')();else p.fire(reason);
      const left=p.box.getBoundingClientRect().left;
      p.fire('pointermove',{clientX:480});assert.equal(p.box.getBoundingClientRect().left,left);
      assert.equal(p.captured.size,0);assert.equal(p.classes.has('dragging'),false);
      p.fire('pointerdown');p.fire('pointermove',{clientX:410});assert.equal(p.box.getBoundingClientRect().left,left+10);
      p.controller.cancel();
    }
  });

  test('操作區不會被拖出棋盤或畫面，縮小及橫向短螢幕後仍可操作',()=>{
    const p=dragProbe();p.fire('pointerdown');p.fire('pointermove',{clientX:5000,clientY:5000});
    let r=p.box.getBoundingClientRect();assert.equal(r.right,812);assert.equal(r.bottom,782);
    p.fire('pointermove',{clientX:-5000,clientY:-5000});r=p.box.getBoundingClientRect();
    assert.equal(r.left,208);assert.equal(r.top,68);p.fire('pointerup');
    p.c.document.documentElement.clientWidth=400;p.c.innerHeight=500;
    Object.assign(p.area,{left:10,top:56,right:390,bottom:650});Object.assign(p.base,{left:40,top:210,height:230});
    p.controller.fit();r=p.box.getBoundingClientRect();
    assert.ok(r.left>=8 && r.right<=392 && r.top>=8 && r.bottom<=492);
    p.c.innerHeight=210;p.base.height=175;p.controller.fit();r=p.box.getBoundingClientRect();
    assert.ok(r.top>=8 && r.bottom<=202);
  });

  test('操作區高於畫面時，可用滑鼠或觸控拖入底部按鈕，再拖回標題',()=>{
    for(const pointerType of ['mouse','touch']) {
      const p=dragProbe();p.c.innerHeight=210;p.base.height=250;
      p.controller.fit();assert.equal(p.box.getBoundingClientRect().top,8);
      p.fire('pointerdown',{pointerType,clientY:100});p.fire('pointermove',{pointerType,clientY:-1000});
      assert.equal(p.box.getBoundingClientRect().bottom,202);
      p.fire('pointermove',{pointerType,clientY:1000});assert.equal(p.box.getBoundingClientRect().top,8);
      p.fire('pointerup',{pointerType});
    }
  });

  test('操作區比畫面寬時兩側皆可拖入，恢復較大畫面後整張卡片可見',()=>{
    const p=dragProbe();p.c.document.documentElement.clientWidth=400;p.c.innerHeight=210;
    p.base.width=500;p.base.height=250;p.controller.fit();
    p.fire('pointerdown');p.fire('pointermove',{clientX:-5000,clientY:-5000});
    let r=p.box.getBoundingClientRect();assert.equal(r.right,392);assert.equal(r.bottom,202);
    p.fire('pointermove',{clientX:5000,clientY:5000});r=p.box.getBoundingClientRect();
    assert.equal(r.left,8);assert.equal(r.top,8);p.fire('pointerup');
    p.c.document.documentElement.clientWidth=1020;p.c.innerHeight=871;p.controller.fit();
    r=p.box.getBoundingClientRect();assert.ok(r.left>=8 && r.right<=1012 && r.top>=8 && r.bottom<=863);
  });

  test('240 組畫面與卡片尺寸：正常卡片完整可見，過大卡片兩端皆可抵達',()=>{
    for(const width of [160,320,800,1020]) for(const height of [100,160,210,500,871])
      for(const panelWidth of [120,320,500]) for(const panelHeight of [80,175,250,600]) {
        const p=dragProbe();p.c.document.documentElement.clientWidth=width;p.c.innerHeight=height;
        p.base.width=panelWidth;p.base.height=panelHeight;p.controller.fit();
        p.fire('pointerdown');
        for(const end of [-10000,10000]) {
          p.fire('pointermove',{clientX:end,clientY:end});const r=p.box.getBoundingClientRect();
          if(panelWidth<=width-16) assert.ok(r.left>=8 && r.right<=width-8);
          else assert.equal(end<0 ? r.right : r.left,end<0 ? width-8 : 8);
          if(panelHeight<=height-16) assert.ok(r.top>=8 && r.bottom<=height-8);
          else assert.equal(end<0 ? r.bottom : r.top,end<0 ? height-8 : 8);
        }
        p.fire('pointerup');
      }
  });

  test('隱藏或重新顯示操作區時保留位置，取消後不會殘留拖曳',()=>{
    const p=dragProbe();p.fire('pointerdown');p.fire('pointermove',{clientX:450,clientY:380});
    p.controller.cancel();const before=p.box.getBoundingClientRect();
    p.box.visible=false;p.controller.fit();p.fire('pointerdown');assert.equal(p.captured.size,0);
    p.box.visible=true;p.controller.fit();const after=p.box.getBoundingClientRect();
    assert.deepEqual(after,before);
  });
};
