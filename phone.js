'use strict';
(()=>{
  const key=location.hash.slice(1), el=id=>document.getElementById(id);
  const controls={key,throttle:0,brake:0,rev:false},queue=[];
  let busy=false;
  function display(d){
    const miles=d?.unit==='mi';
    el('speed').textContent=d?Math.round(d.speed/(miles?1.609344:1)):'—';
    el('unit').textContent=miles?'mph':'km/h';
    el('gear').textContent=!d?'—':d.gear?(d.auto?'D':'M')+d.gear:'N';
    el('rpm').textContent=d?Math.round(d.rpm):'—';
  }
  function release(){
    Object.assign(controls,{throttle:0,brake:0,rev:false});
    for(const b of document.querySelectorAll('button'))b.classList.remove('active');
    queue.length=0;
  }
  async function send(){
    if(busy||!key)return;
    busy=true;
    try{
      const r=await fetch('/control',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...controls,action:queue.shift()}),signal:AbortSignal.timeout(1000)});
      const data=r.ok?await r.json():null;
      display(data?.dashboard);
      el('status').textContent=!r.ok?'配对已失效，请重新扫码':data.dashboard?'已连接 · 模拟驾驶':'已连接 · 等待电脑启动模拟';
      if(!r.ok)release();
    } catch {
      release();
      display(null);
      el('status').textContent='连接已中断';
    } finally{busy=false;}
  }
  for(const [id,prop] of [['gas','throttle'],['brake','brake'],['rev','rev']]){
    const b=el(id);
    b.onpointerdown=e=>{
      b.setPointerCapture(e.pointerId);
      b.classList.add('active');
      controls[prop]=prop==='rev'?true:1;
      send();
    };
    b.onlostpointercapture=b.onpointerup=b.onpointercancel=()=>{
      b.classList.remove('active');
      controls[prop]=prop==='rev'?false:0;
      send();
    };
    b.oncontextmenu=e=>e.preventDefault();
  }
  for(const action of ['valve','pop','up','down','auto','neutral']){
    el(action).onclick=()=>{if(queue.length<3)queue.push(action);send();};
  }
  el('dim').onclick=()=>{release();el('show').hidden=false;};
  el('show').onclick=()=>el('show').hidden=true;
  window.addEventListener('blur',release);
  document.addEventListener('visibilitychange',()=>{release();send();});
  if(key){send();setInterval(send,65);}
  else el('status').textContent='请扫描电脑上的配对码';
})();
