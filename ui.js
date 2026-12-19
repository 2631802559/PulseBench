"use strict";
const $ = id=>document.getElementById(id);
const all = selector=>[...document.querySelectorAll(selector)];
const synth=new PulseBench();
const models=PulseBench.models;
const sim=new DriveSim();
const served=['http:','https:'].includes(location.protocol);
const base=served?location.origin:'http://127.0.0.1:8956';
const query=new URLSearchParams(location.search);
const isModel=k=>typeof k==='string' && Object.hasOwn(models,k);
const autoText=(id,value)=>{const el=$(id);if(el.textContent!==String(value))el.textContent=value;};
const read=(key,fallback)=>{try{return JSON.parse(localStorage.getItem('pulse2.'+key))??fallback;}catch{return fallback;}};
const save=(key,value)=>{try{localStorage.setItem('pulse2.'+key,JSON.stringify(value));return true;}catch{return false;}};
const buttons=new Map(),gas=$('gas'),shortTest=$('test');
let maxScale=9000, messageUntil=0, toastTimer, active=false, previewAt=null, temporaryPower=false;
let manualGas=0, latestInput=null, source='sim', inputReady=true, currentTab='run';
let roadTest=null,prevCommand=0,lastLift=-1;
let dialRpm=0, unit=read('unit','km');
const input={throttle:0,brake:0,rev:false,kmh:null};
const held=new Set();
const events=new EventTarget();
let translation=s=>s;
const translatedSources=new WeakMap();
function localText(id,sourceLabel) {
  const el=typeof id==='string'?$(id):id;
  const translated=translation(sourceLabel);
  if(el.textContent!==translated)el.textContent=translated;
  if(el.firstChild)translatedSources.set(el.firstChild,sourceLabel);
}
function toast(text) {
  clearTimeout(toastTimer);
  const el=$('toast');
  const host=document.querySelector('dialog[open]')||document.body;
  if(el.parentElement!==host)host.append(el);
  localText(el,text);
  el.hidden=false;
  toastTimer=setTimeout(()=>{el.hidden=true;},2300);
}
function message(text,ms=900) {
  messageUntil=performance.now()+ms;
  localText('motion',text);
}
function paint(el) {
  el.style.setProperty('--pos',100*(el.valueAsNumber-Number(el.min))/(Number(el.max||100)-Number(el.min))+'%');
  if(el.nextElementSibling?.tagName==='OUTPUT') autoOutput(el);
}
function autoOutput(el) {
  const s=el.value+'%';
  if(el.nextElementSibling.textContent!==s)el.nextElementSibling.textContent=s;
}
function pressed(id,key) {
  for (const b of $(id).querySelectorAll('[data-v]')) b.setAttribute('aria-pressed',String(b.dataset.v===key));
}
function group(id,callback) {
  for (const b of $(id).querySelectorAll('[data-v]')) b.onclick=()=>callback(b.dataset.v);
}
function download(blob,name) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),15000);
}
function openSheet(id) {
  clearHeld();
  $(id).showModal();
  events.dispatchEvent(new Event('show:'+id));
}
all('[data-open]').forEach(b=>b.onclick=()=>openSheet(b.dataset.open));
function tab(name) {
  currentTab=name;
  for (const button of all('[data-tab]')) {
    const key=button.dataset.tab;
    button.setAttribute('aria-pressed',key===name);
    $(key==='sound'?'soundPanel':key).hidden=key!==name;
  }
}
all('[data-tab],[data-go]').forEach(b=>b.onclick=()=>tab(b.dataset.tab||b.dataset.go));
$('choose').onclick=$('label').onclick=()=>tab(currentTab==='bank'?'run':'bank');
function selectUnit(name) {
  unit=name==='mi'?'mi':'km';
  pressed('units',unit);
  save('unit',unit);
  $('distanceUnit').textContent=unit;
  $('sprintUnit').textContent=unit==='mi'?'0–60 mph':'0–100 km/h';
  $('unit').textContent=$('peakUnit').textContent=unit==='km'?'km/h':'mph';
}
function converted(km){return unit==='mi'?km/1.609344:km;}
$('unit').onclick=()=>selectUnit(unit==='km'?'mi':'km');
group('units',selectUnit);
selectUnit(unit);

const controls=['body','edge','volume','intake','airValve','pops','match','changes','cam','turbo','space','startSound','damage'];
const prefs=read('mix',{});
let exhaust=['stock','sport','open'].includes(prefs.exhaust)?prefs.exhaust:'sport';
function mix(reset=false) {
  const next={};
  if(reset) exhaust='sport';
  for(const id of controls) {
    const el=$(id);
    if(el.type==='checkbox'){
      if(reset && id!=='damage') el.checked=el.defaultChecked;
      next[id]=+el.checked;
    }else{
      if(reset && id!=='volume') el.value=el.defaultValue;
      next[id]=el.valueAsNumber/100;
      paint(el);
    }
  }
  synth.mix(next);
  const {intake,airValve:valve,pops,space,cam,match,changes,turbo,startSound:start}=next;
  synth.configure({intake,valve,pops,space,cam,match,changes,turbo,start,exhaust});
  sim.failureEnabled=!!next.damage;
  sim.blip=!!match;
  pressed('exhaust',exhaust);
  save('mix',{...next,exhaust});
}
for (const id of controls) {
  const el=$(id);
  if(Number.isFinite(prefs[id])) {
    if(el.type==='checkbox')el.checked=!!prefs[id];
    else el.value=Math.round(prefs[id]*100);
  }
  el.oninput=()=>mix();
}
$('reset').onclick=()=>mix(true);
group('exhaust',v=>{exhaust=v;mix();});
mix();
function drivingStyle(mode){
  if(!Object.hasOwn(DriveSim.modes,mode))mode='sport';
  sim.mode=mode;
  pressed('styles',mode);
  save('mode',mode);
}
group('styles',drivingStyle);
drivingStyle(query.get('mode')||read('mode','sport'));
const showBox=()=>pressed('shifter',sim.box);
function selectBox(box) {
  if (source==='remote' && (latestInput?.rpm!==undefined||latestInput?.gear!==undefined)) {toast('外部程序正在控制挡位或转速');return;}
  endPreview();
  finishRoadTest();
  sim.transmission(box);
  showBox();
  message(box==='neutral'?'空挡 · 自由轰油':box==='manual'?'手动换挡':'自动换挡');
}
group('shifter',selectBox);
showBox();

function carTitle(car) {
  return car.name || models[car.model].name+(car.variant==='标准'?'':' · '+car.variant);
}
const categoryKeys=category=>Object.keys(models).filter(key=>models[key].category===category);
const lastVehicle={car:DriveSim.defaults.turbo5,moto:DriveSim.defaults.motoI4};
function showModelGroup(model) {
  const category=model.category;
  pressed('categories',category);
  $('models').dataset.category=category;
  for(const [id,button] of buttons) {
    button.hidden=models[id].category!==category;
    button.setAttribute('aria-pressed',id===synth.key);
  }
  $('ignition').hidden=category!=='moto';
  if(model.intervals) {
    // The strip is one complete cycle. Mark every ignition at its true
    // angular position, with the last span wrapping to the next cycle.
    $('angles').textContent=model.intervals.join('° / ')+'°';
    $('firingStrip').replaceChildren(...model.intervals.map(angle=>{
      const segment=document.createElement('i');
      segment.style.flexGrow=String(angle);
      return segment;
    }));
  }
}
group('categories',category=>{
  if(sim.spec.category!==category) {
    const car=lastVehicle[category];
    pick(car.model,car);
  }
});
function pick(key,car=DriveSim.defaults[key],persist=true) {
  const model=models[key];
  if(!model || !DriveSim.validate(car))return;
  finishRoadTest();
  if(active && sim.car.id!==car.id && sim.time>0){
    events.dispatchEvent(new Event('trip'));
    const speed=sim.kmh;
    sim.setCar(car);
    sim.reset();
    if(speed>0)sim.syncSpeed(speed);
  }else sim.setCar(car);
  if(key!==synth.key){
    prevCommand=0;
    lastLift=-1;
  }
  synth.select(key);
  if(persist)lastVehicle[model.category]=car;
  showModelGroup(model);
  $('label').textContent=model.code+'  /  '+carTitle(car);
  $('code').textContent=model.code;
  $('carName').textContent=carTitle(car);
  $('limit').textContent=car.gears+' 速  ·  '+model.limit+' RPM';
  $('sound').textContent=model.sound;
  $('spec').textContent=(model.cc?model.cc+' cc · ':'')+car.mass+' kg · '+car.torque+' N·m';
  $('endpoint').textContent='POST '+base+'/v1/frame\nContent-Type: application/json\n\n'+JSON.stringify({speed:86,throttle:.6,gear:3,model:key})+
    '\n\nPOST '+base+'/v1/control\nContent-Type: application/json\n\n'+JSON.stringify({throttle:.72,brake:0,model:key});
  $('jsSample').textContent="const synth = new PulseBench('"+key+"')\nawait synth.start()\nsynth.update({rpm:3200, throttle:0.6, gear:3})";
  if(persist)save('car',car);
  if(previewAt!==null){previewAt=performance.now();dialRpm=model.idle;}
  gauge();
}
for (const [key,model] of Object.entries(models)) {
  const b=document.createElement('button');
  b.dataset.model=key;
  b.title=model.sound+' · '+model.limit+' RPM';
  const code=document.createElement('b');
  code.textContent=model.code;
  const name=document.createElement('small');
  name.textContent=model.name;
  b.append(code,name);
  if(model.cc) {
    const info=document.createElement('span');
    info.textContent=model.cc+' cc';
    b.append(info);
  }
  b.onclick=()=>pick(key);
  buttons.set(key,b);
  $('models').append(b);
}
function cycle(delta) {
  const keys=categoryKeys(sim.spec.category);
  pick(keys[(keys.indexOf(synth.key)+delta+keys.length)%keys.length]);
}
$('prev').onclick=()=>cycle(-1);
$('next').onclick=()=>cycle(1);
$('total').textContent=buttons.size;
for(const category of Object.keys(lastVehicle))$(category+'Count').textContent=categoryKeys(category).length;

function gauge() {
  const {limit} = models[synth.key];
  const majorStep = limit > 10500 ? 2000 : 1000;
  maxScale = Math.ceil((limit + 200) / majorStep) * majorStep;
  const divisions = maxScale / majorStep * 10;
  let html = '';
  for (let j=0; j<=divisions; j++) {
    const a = -127 + j*254/divisions;
    const red = j*majorStep/10 >= limit*.93;
    const major = j%10 === 0;
    const tick = red ? '#ff6126' : major ? '#eee' : '#8b9291';
    html += '<g transform="rotate('+a+' 230 218)">' +
      '<path d="M230 15v14" stroke="'+(red?'#d94716':'#4e5556')+'" stroke-width="7"/>' +
      '<path d="M230 37v'+(major?14:6)+'" stroke="'+tick+'" stroke-width="'+(major?2:1)+'"/>';
    if (major) html += '<text x="230" y="73" fill="'+tick+'" font-family="Arial" font-size="18" font-weight="bold" text-anchor="middle" dominant-baseline="middle" transform="rotate('+(-a)+' 230 73)">'+j*majorStep/10000+'</text>';
    html += '</g>';
  }
  $('scale').innerHTML = html +
    '<circle id="arc" cx="230" cy="218" r="196" fill="none" stroke="#ff6426" stroke-width="14" transform="rotate(143 230 218)" pathLength="360"/>' +
    '<path id="needle" d="M226 7h8l-3 52h-2z" fill="#ffe1c4"/>' +
    '<text x="230" y="106" text-anchor="middle" fill="#aeb4b3" font-size="12" font-family="Consolas">RPM × 1000</text>';
  showDial();
}
function showDial() {
  const sweep = Math.min(dialRpm/maxScale,1)*254;
  $('arc').setAttribute('stroke-dasharray',sweep+' 360');
  $('needle').setAttribute('transform','rotate('+(sweep-127)+' 230 218)');
  autoText('rpm',Math.round(dialRpm));
}

const savedCar=read('car',null);
if(isModel(query.get('model'))) pick(query.get('model'));
else if(savedCar && DriveSim.validate(savedCar)) pick(savedCar.model,savedCar);
else pick('turbo5');
if(query.get('tab')==='bank')tab('bank');

function updateGas(v){
  const value=Math.round(v*100);
  if(gas.valueAsNumber!==value)gas.value=value;
  paint(gas);
}
function finishRoadTest(completed=false) {
  if(!roadTest)return;
  roadTest=null;
  $('roadTest').setAttribute('aria-pressed','false');
  localText($('roadTest').querySelector('span'),'自动试驾');
  updateGas(manualGas);
  if(completed)message('试驾结束 · 已刹停',2200);
}
$('roadTest').onclick=async()=>{
  if(roadTest){finishRoadTest();return;}
  if(source!=='sim')return;
  endPreview();
  clearHeld();
  if(!await startEngine() || source!=='sim')return;
  manualGas=0;
  sim.transmission('auto');
  showBox();
  roadTest={start:sim.time,lift:null};
  $('roadTest').setAttribute('aria-pressed','true');
  localText($('roadTest').querySelector('span'),'结束试驾');
  message('试驾开始 · 自动挡');
};
function testPedals() {
  const elapsed=sim.time-roadTest.start;
  const goal=Math.min(sim.demoSpeed,sim.speedCap||sim.car.top||600);
  if (roadTest.lift===null && ((elapsed>1.25 && sim.kmh>=goal-.15) || elapsed>8))roadTest.lift=sim.time;
  input.throttle=roadTest.lift===null?Math.min(1,elapsed*2.5):0;
  input.brake=roadTest.lift===null?0:Math.max(0,Math.min(.7,(sim.time-roadTest.lift-1.35)*1.65));
  if(input.brake && sim.v===0 && sim.gear===1)finishRoadTest(true);
  else updateGas(input.throttle);
}
gas.oninput=()=>{manualGas=gas.valueAsNumber/100;finishRoadTest();endPreview();paint(gas);};
paint(gas);
function clearHeld() {
  held.clear();
  for(const id of ['pedal','brake','rev'])$(id).classList.remove('active');
  if(source==='sim')updateGas(manualGas);
}
function endPreview(restore=false) {
  if(previewAt===null)return;
  previewAt=null;
  shortTest.setAttribute('aria-pressed','false');
  shortTest.querySelector('span').textContent=translation('试听 3 秒');
  updateGas(manualGas);
  const finish=temporaryPower && restore;
  temporaryPower=false;
  if(finish && active)stopEngine(false);
}
function stopEngine(log=true) {
  if(!active)return;
  finishRoadTest();
  endPreview();
  active=false;
  waiting=false;
  prevCommand=0;
  lastSimInput=null;
  if(log)events.dispatchEvent(new Event('trip'));
  events.dispatchEvent(new Event('stopping'));
  synth.stop();
  synth.update({rpm:0});
  sim.reset();
  dialRpm=0;
  manualGas=0;
  clearHeld();
  document.querySelector('.display').classList.remove('on');
  $('power').querySelector('span').textContent=translation('启动引擎');
  $('state').textContent=translation('待启动');
  message('已熄火');
}
let starting=null;
async function startEngine() {
  if(active)return true;
  if(starting)return starting;
  $('power').disabled=true;
  starting=(async()=>{
    try {
      await synth.start();
      sim.reset();
      active=true;
      document.querySelector('.display').classList.add('on');
      $('power').querySelector('span').textContent=translation('停止引擎');
      $('state').textContent=translation('运行中');
      events.dispatchEvent(new Event('starting'));
      message('点火启动');
      return true;
    } catch(error) {
      toast('无法启动音频，请检查浏览器权限');
      console.error(error);
      return false;
    } finally { $('power').disabled=false;starting=null; }
  })();
  return starting;
}
$('power').onclick=()=>active?stopEngine():startEngine();
shortTest.onclick=async()=>{
  if(previewAt!==null){endPreview(true);return;}
  if(source!=='sim')return;
  finishRoadTest();
  clearHeld();
  temporaryPower=!active;
  if(!await startEngine())return;
  previewAt=performance.now();
  shortTest.setAttribute('aria-pressed','true');
  shortTest.querySelector('span').textContent=translation('结束试听');
  message('试听 · 原地轰油',3000);
};
function shift(dir) {
  if(source==='remote' && (latestInput?.rpm!==undefined||latestInput?.gear!==undefined)){toast('外部程序正在控制挡位或转速');return;}
  endPreview();
  if(!active){toast('请先启动引擎');return;}
  finishRoadTest();
  sim.shift(dir);
  showBox();
}
$('up').onclick=()=>shift(1);
$('down').onclick=()=>shift(-1);
async function manualEffect(kind) {
  endPreview();
  if(!await startEngine())return;
  synth.trigger(kind);
  message(kind==='pop'?'排气回火':'换气泄压');
}
$('valve').onclick=()=>manualEffect('valve');
$('pop').onclick=()=>manualEffect('pop');
function hold(action,down) {
  if(down) {
    if(source!=='sim')return;
    finishRoadTest();
    endPreview();
    if(!active) startEngine();
    held.add(action);
  } else held.delete(action);
  if(!held.size && source==='sim')updateGas(manualGas);
  $(action).classList.toggle('active',down);
}
const keyMap={Space:'pedal',KeyW:'pedal',ArrowUp:'pedal',KeyS:'brake',ArrowDown:'brake',KeyR:'rev'};
for(const action of ['pedal','brake','rev']){
  const b=$(action);
  b.onpointerdown=e=>{
    if(e.button!==0)return;
    b.setPointerCapture(e.pointerId);
    hold(action,true);
  };
  b.onlostpointercapture=b.onpointerup=b.onpointercancel=()=>hold(action,false);
  b.oncontextmenu=e=>e.preventDefault();
}
window.addEventListener('blur',clearHeld);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){clearHeld();finishRoadTest();endPreview(true);}
});
window.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]')||e.altKey||e.metaKey||e.ctrlKey)return;
  if(e.code==='Escape'){$('dimScreen').hidden=true;return;}
  if(e.target.matches('input') && e.code.startsWith('Arrow'))return;
  const click={KeyQ:'down',KeyE:'up',KeyF:'valve',KeyP:'pop'};
  if(!keyMap[e.code]&&!click[e.code])return;
  e.preventDefault();
  if(e.repeat)return;
  if(keyMap[e.code])hold(keyMap[e.code],true);
  else $(click[e.code]).click();
});
window.addEventListener('keyup',e=>{if(keyMap[e.code])hold(keyMap[e.code],false);});
const names={up:'升挡断油',down:'降挡补油',first:'已在一挡',last:'已在最高挡',overrev:'转速过高，无法降挡',limiter:'限转断油',engage:'已挂挡',failure:'过热停机',sprint:'完成零百加速',sprint60:'完成 0–60 mph 加速'};
function notices() {
  for(const evt of sim.drain()){
    if ((evt.type==='sprint60' && unit!=='mi') || (evt.type==='sprint' && unit!=='km'))continue;
    if (evt.type==='up'||evt.type==='down')showBox();
    if (evt.type==='failure') {
      synth.trigger('failure');
      setTimeout(()=>{if(sim.failed){stopEngine();$('failure').showModal();}},260);
    }
    message(evt.type==='down'&&!sim.blip?'降挡':names[evt.type]||evt.type);
  }
}
$('repair').onclick=()=>{$('failure').close();selectBox('auto');startEngine();};
// Keep speed visible on short screens after the large digits have scrolled out of view.
let belowDial=false;
const compact=$('compactDash');
if('IntersectionObserver' in window){
  new IntersectionObserver(([entry])=>{
    belowDial=entry.boundingClientRect.top<0 && entry.intersectionRatio<.57;
    compact.hidden=!belowDial||!active;
  },{threshold:[0,.57,1]}).observe($('speed'));
}
function display(kmh,gear,boost) {
  const known=Number.isFinite(kmh);
  autoText('speed',known?Math.round(converted(kmh)):'—');
  autoText('gear',gear);
  compact.hidden=!belowDial||!active;
  if(!compact.hidden){
    autoText('miniSpeed',$('speed').textContent);
    autoText('miniUnit',$('unit').textContent);
    autoText('miniGear',gear);
    autoText('miniRpm',Math.round(dialRpm));
  }
  autoText('distance',converted(sim.km).toFixed(2));
  autoText('peak',Math.round(converted(sim.peak)));
  const sprint=unit==='mi'?sim.sprint60:sim.sprint;
  autoText('sprint',sprint?sprint.toFixed(2):'—');
  autoText('boost',Number(boost||0).toFixed(2));
  showDial();
}


const canvas = $('wave'), ctx = canvas.getContext('2d');
const samples = new Float32Array(2048);
function draw() {
  const width = Math.round(canvas.clientWidth * devicePixelRatio);
  if (canvas.width !== width) canvas.width = width;
  ctx.clearRect(0,0,width,96);
  if (synth.analyser) synth.analyser.getFloatTimeDomainData(samples);
  let peak = 0;
  ctx.beginPath();
  for (let i=0;i<samples.length;i++) {
    peak = Math.max(peak, Math.abs(samples[i]));
    ctx.lineTo(width*i/(samples.length-1),48-46*Math.tanh(4*samples[i]));
  }
  ctx.strokeStyle = '#ff692e';
  ctx.lineWidth = 2;
  ctx.stroke();
  $('level').textContent = (peak < .0001 ? '−∞' : (20*Math.log10(peak)).toFixed(1))+' dBFS';
}

let last=performance.now(),lastDraw=-100;
let lastSimInput=null, waiting=false;
function drive(dt,now) {
  let data=source==='sim'?null:latestInput;
  if(source!=='sim' && (!data || !inputReady)) {
    if(!waiting){
      synth.update({rpm:0});
      updateGas(0);
      waiting=true;
    }
    dialRpm=0;
    prevCommand=0;
    display(null,'—',0);
    return '等待输入';
  }
  waiting=false;
  if(source==='sim') {
    input.brake=held.has('brake')?1:0;
    input.rev=held.has('rev');
    input.throttle=input.brake?0:held.has('pedal')||input.rev?1:manualGas;
    input.kmh=null;
    input.gear=null;
    if(roadTest)testPedals();
  } else {
    input.brake=data.brake||0;
    input.rev=!!data.rev;
    input.throttle=data.throttle??0;
    input.kmh=data.speed??null;
    input.gear=data.gear??null;
  }
  if(previewAt!==null) {
    const t=(now-previewAt)/1000;
    const {limit,idle,coast,response}=sim.spec;
    const throttle=t<.28||t>=1.9?0:Math.min(.94,(t-.28)*.95);
    const target=idle+(limit-idle)*throttle;
    dialRpm+=(target-dialRpm)*(1-Math.exp(-dt/(target>dialRpm?response*.6:coast*.55)));
    updateGas(throttle);
    synth.update({rpm:dialRpm,throttle,gear:0,mode:sim.mode});
    display(sim.kmh,'N',0);
    return '试听 · 原地轰油';
  }
  const direct=data?.rpm!==undefined;
  const rawGear=input.gear!==null?(direct?input.gear:Math.min(input.gear,sim.car.gears)):undefined;
  const known=!direct || Number.isFinite(input.kmh);
  if(direct && !known) {
    sim.interruptMeasurement();
    sim.time+=dt;
  } else {
    if (input.kmh!==null && !Number.isFinite(lastSimInput?.speed) && input.gear===null && sim.box==='auto')
      sim.syncSpeed(input.kmh);
    sim.step(dt,input);
  }
  lastSimInput=data;
  const frame=sim.frame();
  if (direct) {
    frame.rpm=Math.min(sim.spec.limit,data.rpm);
    frame.throttle=frame.pedal=input.throttle;
    frame.limiter=!!data.limiter;
    frame.cut=!!data.cut;
    frame.gear=rawGear??(known?frame.gear:undefined);
    frame.speed=input.kmh??0;
    frame.boost=data.boost??(sim.spec.boost?frame.throttle*frame.rpm/sim.spec.limit:0);
    sim.rpm=frame.rpm;
    sim.load=frame.throttle;
  }
  if(!direct && data){
    frame.cut=frame.cut||!!data.cut;
    frame.limiter=frame.limiter||!!data.limiter;
    if(data.boost!==undefined)frame.boost=data.boost;
  }
  const gear=input.rev?'N':rawGear!==undefined?(rawGear===0?'N':'M'+rawGear):!known?'—':sim.gearText;
  dialRpm=frame.rpm;
  if (prevCommand-input.throttle>.16 && dialRpm>sim.spec.limit*.25 && now-lastLift>200) {
    frame.event='lift';
    lastLift=now;
    message('收油换气',540);
  }
  prevCommand=input.throttle;
  if(rawGear!==undefined)frame.gear=rawGear;
  if(input.rev)frame.gear=0;
  if(source!=='sim'||held.size)updateGas(input.throttle);
  if (!sim.failed) synth.update(frame);
  notices();
  display(known?sim.kmh:null,gear,frame.boost);
  return sim.failed?'过热停机':sim.hot>.2?'高温警告':frame.limiter?'限转断油':input.brake?'制动中':
    input.rev?'轰油门':gear==='N'?'空挡':input.throttle>.02?'加速中':sim.kmh>.5?'滑行中':'怠速';
}
function tick(now) {
  const dt=Math.max(0,Math.min((now-last)/1000,.24));
  last=now;
  if(previewAt!==null && now-previewAt>=3000)endPreview(true);
  let status='准备就绪';
  if(active)status=drive(dt,now);
  else if(now-lastDraw>65)display(0,sim.gearText,0);
  if(now>messageUntil)localText('motion',status);
  if(now-lastDraw>=(active?30:100)) {
    draw();
    if(!$('debug').hidden)events.dispatchEvent(new Event('debug'));
    lastDraw=now;
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
