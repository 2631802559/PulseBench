'use strict';
(()=>{
  const labels={sim:'模拟驾驶',gps:'GPS 时速',motion:'手机感应',remote:'外部数据'};
  const status=txt=>localText('inputStatus',txt);
  const link=txt=>localText('connection',txt);
  const clamp=(v,lo=0,hi=1)=>Math.max(lo,Math.min(hi,v));
  let stream,watch,expiry,version=0,previous=null,priorAt=0,priorSpeed=0,cal=[],motionZero=read('zero',null),motionAt=0;
  let pairing=null,pairTimer=null,quiet=0,gpsOffset=read('gpsOffset',0);
  let calibrating=false, remoteMode=null;
  const sensitivity=()=>Number($('sensitivity').value)/50, lead=()=>Number($('lead').value)/100;
  for(const id of ['sensitivity','lead']) {
    const el=$(id);
    el.value=read(id,el.defaultValue);
    el.oninput=()=>{save(id,el.value);paint(el);};
    paint(el);
  }
  function mute(msg) {
    clearTimeout(expiry);
    latestInput=lastSimInput=null;
    sim.interruptMeasurement();
    inputReady=false;
    if(active && source!=='sim')synth.update({rpm:0});
    status(msg);
    link(msg);
  }
  let reporting=false,reportAt=0;
  async function reportDashboard() {
    if(reporting || !active || source!=='remote' || !latestInput?.controller || performance.now()<reportAt)return;
    reporting=true;
    reportAt=performance.now()+95;
    const snapshot={speed:sim.kmh,rpm:dialRpm,gear:latestInput.rev?0:sim.frame().gear,unit,auto:sim.box==='auto',local:!!latestInput.local};
    try{
      await fetch('/v1/dashboard',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(snapshot),signal:AbortSignal.timeout(1000)});
    }catch{reportAt=performance.now()+600;}
    finally{reporting=false;}
  }
  function receive(data,txt,ms) {
    clearTimeout(expiry);
    if(source==='remote' && data.speed!==undefined && data.rpm===undefined && data.throttle===undefined){
      const now=performance.now();
      const speed=data.speed/3.6;
      const dt=clamp((now-priorAt)/1000,.016,2);
      const accel=priorAt?clamp((speed-priorSpeed)/dt,-10,10):0;
      const load=speed?clamp(.14+speed*.003+accel*.16):0;
      data.throttle=priorAt?load+(latestInput?.throttle-load||0)*Math.exp(-dt/.1):load;
      data.brake=data.brake??clamp(-accel/8);
      priorSpeed=speed;
      priorAt=now;
    } else if(source==='remote')priorAt=0;
    // Remember the driving source across a pause. A speed feed must never
    // set the initial velocity of a later pedal-driven session.
    if(source==='remote'){
      const next=data.local?'program':data.controller?'phone':'telemetry';
      if(active && remoteMode && remoteMode!==next) {
        events.dispatchEvent(new Event('trip'));
        sim.reset();
        prevCommand=0;
        lastSimInput=null;
      }
      remoteMode=next;
    }
    if(data.model && isModel(data.model) && synth.key!==data.model)pick(data.model,undefined,false);
    latestInput=data;
    inputReady=true;
    if(data.action && active) {
      const k=data.action;
      if(k==='up'||k==='down')shift(k==='up'?1:-1);
      else if(k==='neutral'||k==='auto'||k==='manual')selectBox(k);
      else if(k==='valve'||k==='pop')manualEffect(k);
    }
    if(data.controller)requestAnimationFrame(reportDashboard);
    if(data.rpm===0 && active)synth.update({rpm:0});
    if(active && data.event) {
      synth.trigger(data.event);
      if(data.event==='lift')lastLift=performance.now();
      message(data.event==='pop'?'排气回火':'换气泄压');
    }
    link(txt);
    expiry=setTimeout(()=>{
      mute('数据已中断 · 已静音');
      previous=null;
      priorAt=0;
    },ms);
  }
  function position(pos) {
    if(source!=='gps')return;
    const {coords:c,timestamp:t}=pos;
    let ms=c.speed;
    if(ms===null||!Number.isFinite(ms)||ms<0) {
      ms=0;
      if(previous && t>previous.timestamp) {
        const last=previous.coords,rad=Math.PI/180;
        const a=Math.sin((c.latitude-last.latitude)*rad/2)**2+
          Math.cos(last.latitude*rad)*Math.cos(c.latitude*rad)*Math.sin((c.longitude-last.longitude)*rad/2)**2;
        const dist=12742000*Math.asin(Math.sqrt(clamp(a)));
        const dt=(t-previous.timestamp)/1000;
        if(dist>=Math.max(1,Math.min(c.accuracy,last.accuracy)*.6) && dt>=.2 && dt<=8)ms=dist/dt;
      }
    }
    previous=pos;
    if(calibrating){
      cal.push(ms);
      status('静止校准 '+cal.length+' / 4');
      if(cal.length>=4){
        gpsOffset=Math.min(.8,cal.reduce((a,b)=>a+b,0)/cal.length);
        save('gpsOffset',gpsOffset);
        calibrating=false;
        status('GPS 校准完成');
      }
    }
    ms=clamp(ms-gpsOffset,0,600/3.6);
    if(ms<.36)ms=0;
    const dt=clamp((t-priorAt)/1000,.15,4);
    const accel=priorAt?clamp((ms-priorSpeed)/dt,-10,10):0;
    priorAt=t;
    priorSpeed=ms;
    const throttle=ms?clamp(.16+ms*.003+accel*sensitivity()*.19*(1+lead())):0;
    receive({speed:ms*3.6,throttle,brake:clamp(-accel/6)},'GPS 时速',6500);
    if(!calibrating)status('GPS · '+converted(ms*3.6).toFixed(1)+' '+$('unit').textContent+' · ±'+Math.round(c.accuracy)+' m');
  }
  function onMotion(e) {
    if(source!=='motion')return;
    const axis=(screen.orientation?.angle??window.orientation??0);
    const horizontal=Math.abs(axis)%180===90;
    const raw=e.accelerationIncludingGravity||e.acceleration;
    const v=horizontal?raw?.x:raw?.y;
    if(!Number.isFinite(v))return;
    const direction=axis===90||axis===180?-1:1;
    const sample=v*direction;
    if(!motionZero||motionZero.axis!==axis)calibrating=true;
    if(calibrating) {
      cal.push(sample);
      status('保持手机静止 · '+Math.floor(cal.length/36*100)+'%');
      if(cal.length>=36){
        motionZero={axis,v:cal.reduce((a,b)=>a+b,0)/cal.length};
        save('zero',motionZero);
        calibrating=false;
        cal=[];
        quiet=0;
      }
      return;
    }
    const now=performance.now(),dt=clamp((now-motionAt)/1000,0,.1);
    motionAt=now;
    const desire=clamp((sample-motionZero.v)*sensitivity()/3.8,-1,1);
    quiet+=(desire-quiet)*(1-Math.exp(-dt/(.2-.16*lead())));
    const signal=Math.sign(quiet)*clamp((Math.abs(quiet)-.045)/.955);
    receive({throttle:Math.max(0,signal),brake:Math.max(0,-signal)},'手机感应',1200);
    status('手机纵向倾斜控制油门与刹车 · '+Math.round(signal*100)+'%');
  }
  function clearInput() {
    clearTimeout(expiry);
    if(watch!==undefined)navigator.geolocation?.clearWatch(watch);
    window.removeEventListener('devicemotion',onMotion);
    stream?.close();
    stream=watch=undefined;
    latestInput=previous=lastSimInput=remoteMode=null;
    priorAt=priorSpeed=motionAt=quiet=0;
    cal=[];
    calibrating=false;
  }
  async function chooseSource(key) {
    const token=++version;
    clearHeld();
    finishRoadTest();
    endPreview(true);
    clearInput();
    manualGas=0;
    updateGas(0);
    if(key==='remote'&&!served){
      key='sim';
      toast('请用 start.bat 启动本机服务');
    }
    if(active){
      events.dispatchEvent(new Event('trip'));
      sim.reset();
      prevCommand=0;
    }
    source=key;
    inputReady=key==='sim';
    for(const id of ['gas','pedal','brake','rev','test','roadTest'])$(id).disabled=!inputReady;
    pressed('source',source);
    link(labels[key]);
    $('sensors').hidden=!['motion','gps'].includes(source);
    if(source==='sim'){
      status('使用油门、刹车和换挡拨片模拟驾驶。');
      return;
    }
    mute('等待输入');
    if(source==='remote') {
      stream=new EventSource('/v1/events');
      stream.onopen=()=>{if(version===token)status('等待本机程序或手机发送数据');};
      stream.onmessage=e=>{
        if(version!==token)return;
        const data=JSON.parse(e.data);
        const msg=data.local?'本机程序控制中':data.controller?'手机控制器已连接':'正在接收外部数据';
        status(msg);
        receive(data,msg,data.controller?550:1000);
      };
      stream.onerror=()=>{if(token===version)mute('连接中断 · 正在重试');};
    }
    if(source==='gps') {
      if(!isSecureContext||!navigator.geolocation)return mute('GPS 需要支持定位的设备和安全页面');
      status('请允许定位，等待 GPS 信号');
      watch=navigator.geolocation.watchPosition(p=>{if(token===version)position(p);},
        e=>{if(token===version)mute(e.code===1?'定位权限被拒绝':'GPS 信号丢失');},
        {enableHighAccuracy:true,maximumAge:0,timeout:10000});
    }
    if(source==='motion'){
      if(!isSecureContext || !window.DeviceMotionEvent)return mute('此设备无法使用动作传感器');
      try{
        if(typeof DeviceMotionEvent.requestPermission==='function'&&await DeviceMotionEvent.requestPermission()!=='granted')throw Error();
      }catch{if(token===version)mute('传感器权限被拒绝');return;}
      if(token!==version)return;
      status('请握稳手机，等待传感器');
      window.addEventListener('devicemotion',onMotion);
      expiry=setTimeout(()=>{if(!inputReady)mute('未收到传感器数据，请检查设备与权限');},5000);
    }
  }
  group('source',chooseSource);
  $('cal').onclick=()=>{
    calibrating=true;
    cal=[];
    mute('校准中，请保持静止');
  };
  $('clearCal').onclick=()=>{
    if(source==='motion'){motionZero=null;save('zero',null);}
    else {gpsOffset=0;save('gpsOffset',0);}
    cal=[];
    calibrating=false;
    status('已清除校准');
  };
  const pairHint='手机控制器默认关闭。在电脑上用 python serve.py --phone 本机局域网IPv4地址 启动，再用同一可信 Wi-Fi 下的手机扫码。';
  async function pair(action) {
    clearTimeout(pairTimer);
    $('pairActions').hidden=true;
    if(!served){$('pairInfo').textContent=pairHint;return;}
    try{
      const response=await fetch('/v1/'+(action||'pair'),action?{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}:{});
      if(!response.ok)throw Error();
      const data=await response.json();
      const code=data.url;
      $('pairActions').hidden=!data.enabled;
      $('unpair').disabled=!code;
      $('pairInfo').textContent= !data.enabled?pairHint:!code?'生成临时二维码后，手机可控制油门、刹车和拨片。':
        (data.connected?'手机已连接':'使用手机扫码或打开下方网址')+' · '+Math.ceil(data.seconds/60)+' 分钟后到期';
      if(code!==pairing) {
        pairing=code;
        $('qr').hidden=true;
        $('pairHref').textContent=code;
        $('pairHref').removeAttribute('href');
        if(code) {
          $('pairHref').href=code;
          $('pairHref').target='_blank';
          $('pairHref').rel='noopener noreferrer';
          $('qr').onload=()=>{$('qr').hidden=false;};
          $('qr').onerror=()=>{$('qr').hidden=true;};
          $('qr').src='/v1/qr?t='+Date.now();
        }
      }
      if(action==='pair')chooseSource('remote');
      if(action==='unpair')chooseSource('sim');
      if(code && $('inputs').open)pairTimer=setTimeout(()=>pair(),2300);
    }catch{$('pairInfo').textContent=pairHint;}
  }
  $('pair').onclick=()=>pair('pair');
  $('unpair').onclick=()=>pair('unpair');
  events.addEventListener('show:inputs',()=>pair());
  $('inputs').addEventListener('close',()=>clearTimeout(pairTimer));
  events.addEventListener('stopping',()=>{
    if(source==='gps'||source==='motion')chooseSource('sim');
  });
  window.addEventListener('pagehide',()=>{clearInput();if(active)stopEngine();});
  window.addEventListener('pageshow',e=>{if(e.persisted)chooseSource('sim');});
  chooseSource('sim');
})();
