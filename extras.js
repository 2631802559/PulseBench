'use strict';
(()=>{
  const dark=window.matchMedia('(prefers-color-scheme:dark)');
  const themes=['light','dark','auto'];
  function theme(key) {
    if(!themes.includes(key))key='auto';
    const appearance=key==='auto'?(dark.matches?'dark':'light'):key;
    document.documentElement.dataset.theme=appearance;
    document.querySelector('meta[name=theme-color]').content=appearance==='dark'?'#101212':'#efefeb';
    pressed('theme',key);
    save('theme',key);
  }
  group('theme',theme);
  theme(read('theme','auto'));
  dark.addEventListener?.('change',()=>theme(read('theme','auto')));
  $('maxSpeed').value=read('speedCap',0);
  $('maxSpeed').onchange=()=>{
    sim.speedCap=Math.round(Math.min(500,Math.max(0,+$('maxSpeed').value||0)));
    $('maxSpeed').value=sim.speedCap;
    save('speedCap',sim.speedCap);
  };
  $('maxSpeed').onchange();
  $('dim').onclick=()=>{$('settings').close();$('dimScreen').hidden=false;$('undim').focus();};
  $('undim').onclick=()=>$('dimScreen').hidden=true;
  let lock=null;
  async function refreshLock() {
    if(!$('keepAwake').checked||document.hidden){await lock?.release();lock=null;return;}
    try{
      lock=await navigator.wakeLock.request('screen');
      lock.addEventListener('release',()=>{lock=null;});
    }catch{
      $('keepAwake').checked=false;
      toast('设备不支持常亮或权限不足');
    }
  }
  $('keepAwake').onchange=refreshLock;
  document.addEventListener('visibilitychange',refreshLock);
  $('debugOn').checked=query.has('debug');
  $('debugOn').onchange=()=>$('debug').hidden=!$('debugOn').checked;
  $('debugOn').onchange();
  events.addEventListener('debug',()=>{
    autoText('debug',[source,sim.mode,sim.box,
      'v '+sim.kmh.toFixed(1)+' km/h',Math.round(dialRpm)+' rpm','gas '+Math.round(sim.load*100)+'%',
      'shifts '+sim.count,'heat '+Math.round(sim.hot*20)+'%','audio '+synth.backend+' '+(synth.ctx?.state||'off')].join('  /  '));
  });
  let prompt=null;
  function hint(){
    const installed=matchMedia('(display-mode:standalone)').matches||navigator.standalone;
    $('install').disabled=!!installed;
    $('installHint').textContent=translation(installed?'已独立安装':!served?'用 start.bat 启动后可安装到桌面。':
      prompt?'可将驾驶模拟台安装到桌面。':'如浏览器支持安装，请在菜单里选择安装应用或添加到主屏幕。');
  }
  if(served && isSecureContext){
    const manifest=document.createElement('link');
    manifest.rel='manifest';
    manifest.href='app.webmanifest';
    document.head.append(manifest);
    if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
  }
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();prompt=e;hint();});
  window.addEventListener('appinstalled',()=>{prompt=null;hint();});
  $('install').onclick=async()=>{
    if(prompt){
      const e=prompt;
      prompt=null;
      await e.prompt();
      await e.userChoice;
    }
    hint();
    if(!$('install').disabled)$('installHint').scrollIntoView({block:'nearest'});
  };
  events.addEventListener('show:settings',hint);
  function backup(full) {
    const data={version:2,car:sim.car,mode:sim.mode,unit,mix:read('mix',{}),speedCap:sim.speedCap};
    if(full)Object.assign(data,{customs:read('customs',[]),theme:read('theme','auto')});
    return new File([JSON.stringify(data,null,2)],full?'PulseBench-garage.json':'PulseBench-car.json',{type:'application/json'});
  }
  $('sendSetting').onclick=async()=>{
    const file=backup(false);
    try{
      if(navigator.canShare?.({files:[file]}))await navigator.share({files:[file],title:'PulseBench'});
      else download(file,file.name);
    }catch(e){if(e.name!=='AbortError')download(file,file.name);}
  };
  $('backup').onclick=()=>{const file=backup(true);download(file,file.name);};
  $('restore').onclick=()=>$('pickFile').click();
  $('pickFile').onchange=async()=>{
    const file=$('pickFile').files[0];
    $('pickFile').value='';
    if(!file)return;
    try{
      if(file.size>2e6)throw Error();
      const data=JSON.parse(await file.text());
      const valid=c=>DriveSim.validate(c)&&typeof c.id==='string'&&c.id.length<=64&&typeof c.variant==='string'&&
        (!Object.hasOwn(c,'name')||typeof c.name==='string'&&c.name.length<=26);
      if(data.version!==2||!valid(data.car)||!Object.hasOwn(DriveSim.modes,data.mode)||
        !['km','mi'].includes(data.unit)||!Number.isFinite(data.speedCap)||data.speedCap<0||data.speedCap>500||
        !data.mix||!['open','stock','sport'].includes(data.mix.exhaust)||
        !controls.every(k=>Number.isFinite(data.mix[k])&&data.mix[k]>=0&&data.mix[k]<=1)||
        (data.customs&&(!Array.isArray(data.customs)||!data.customs.every(valid))))throw Error();
      if(!confirm('载入「'+carTitle(data.car)+'」的驾驶和声音设置，并合并自建车型？'))return;
      const cars=new Map(read('customs',[]).map(c=>[c.id,c]));
      for(const c of [...(data.customs||[]),data.car])if(c.id.startsWith('user-'))cars.set(c.id,c);
      if(!save('customs',[...cars.values()]))throw Error();
      if(active)stopEngine();
      for(const key of ['car','mix','unit','mode','speedCap'])save(key,data[key]);
      if(themes.includes(data.theme))save('theme',data.theme);
      const next=new URL(location.href);
      next.search='';
      next.hash='';
      location.replace(next.href);
    }catch{toast('无法导入，请检查配置文件与存储空间');}
  };
})();
