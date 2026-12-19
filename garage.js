'use strict';
(()=>{
  const list=key=>{const items=read(key,[]);return Array.isArray(items)?items:[];};
  let customs=list('customs').filter(DriveSim.validate),trips=list('trips'),editing=null;
  const fuels={petrol:'燃油',hybrid:'混动',electric:'电驱模拟'};
  const fields=['gears','mass','torque','finalDrive','radius','area','top'];
  let category='all';
  const types={car:'汽车',moto:'摩托车'};
  for(const [id,m] of Object.entries(models)){
    const desc=m.code+' · '+m.name+(m.cc?' · '+m.cc+' cc':'');
    $('customModel').add(new Option(desc,id));
  }
  function specs(car){
    const bounds=DriveSim.bounds(car.model);
    const bike=!!bounds.rider;
    $('riderField').hidden=$('rider').disabled=!bike;
    for(const [key,[min,max]] of Object.entries(bounds)){
      $(key).min=min;
      $(key).max=max;
      $(key).value=car[key];
    }
    $('gears').value=car.gears;
    $('customFuel').value=car.fuel;
  }
  $('customModel').onchange=()=>{
    const next=DriveSim.defaults[$('customModel').value];
    const wasBike=!$('rider').disabled;
    // Preserve edits when switching automotive sounds. Bike gear ratios
    // and mass vary by engine, but the rider stays with the new bike.
    if(!wasBike && !models[next.model].cc)return;
    const rider=$('rider').value;
    specs(next);
    if(wasBike && !$('rider').disabled)$('rider').value=rider;
  };
  function section(name) {
    for(const key of ['own','fleet','history'])$(key).hidden=key!==name;
    pressed('garageTabs',name);
    if(name==='fleet')fleet();
    if(name==='history')history();
  }
  function form(car,edit=false) {
    editing=edit?car.id:null;
    $('customName').value=edit?car.name:'';
    $('customModel').value=car.model;
    specs(car);
  }
  function element(type,content,cls='') {
    const el=document.createElement(type);
    el.textContent=content;
    el.className=cls;
    return el;
  }
  function fleet() {
    const keyword=$('search').value.toLowerCase().trim().replace(/\s+/g,''),fuel=$('fuel').value;
    const displacement=/^(\d+)(?:cc|毫升)$/.exec(keyword);
    pressed('fleetTypes',category);
    const cars=[...customs,...DriveSim.presets].filter(c=>{
      const m=models[c.model];
      if(category!=='all'&&category!==m.category)return false;
      const match=[carTitle(c),translation(carTitle(c)),c.model,m.name,m.code,types[m.category],
        translation(types[m.category]),m.cc?m.cc+'cc':'',m.strokes===2?'二冲程 2T':m.cc?'四冲程 4T':'',
        c.gears+'速',c.gears+'挡',fuels[c.fuel]].join('|');
      const found=displacement?m.cc===Number(displacement[1]):match.toLowerCase().replace(/\s+/g,'').includes(keyword);
      return found && (!fuel || (fuel==='saved'?customs.includes(c):fuel===c.fuel));
    });
    const ownCount=cars.filter(c=>customs.includes(c)).length;
    $('fleetInfo').textContent=cars.length+' 款 · '+(cars.length-ownCount)+' 套概念配置 · '+ownCount+' 款自建';
    const root=$('cars');
    root.replaceChildren();
    if(!cars.length)root.append(element('p','没有匹配的车型，请调整筛选条件。'));
    cars.forEach(car=>{
      const row=element('div','','row'+(car.id===sim.car.id?' selected':''));
      const choose=element('button',models[car.model].code+'  /  '+carTitle(car),'lead');
      const cc=models[car.model].cc;
      choose.append(element('small',[cc?cc+' cc':'',fuels[car.fuel],car.gears+' 速',car.mass+' kg',car.torque+' N·m'].filter(Boolean).join(' · ')));
      choose.onclick=()=>{
        endPreview(true);
        if(active)stopEngine();
        pick(car.model,car);
        sim.transmission('auto');
        showBox();
        tab('run');
        $('garage').close();
        message('已载入车型');
      };
      row.append(choose);
      const custom=customs.includes(car);
      const edit=element('button',custom?'编辑':'改装');
      edit.onclick=()=>{form(car,custom);section('own');};
      row.append(edit);
      if(custom) {
        const del=element('button','删除');
        del.onclick=()=>{
          if(!confirm(translation('删除')+'「'+car.name+'」？'))return;
          const next=customs.filter(item=>item.id!==car.id);
          if(!save('customs',next)){toast('本地保存失败');return;}
          customs=next;
          const kind=models[car.model].category;
          if(lastVehicle[kind].id===car.id)lastVehicle[kind]=DriveSim.defaults[car.model];
          if(sim.car.id===car.id)pick(car.model);
          fleet();
        };
        row.append(del);
      }
      root.append(row);
    });
  }
  group('fleetTypes',key=>{category=key;fleet();});
  $('search').oninput=$('fuel').onchange=fleet;
  $('own').onsubmit=e=>{
    e.preventDefault();
    const name=$('customName').value.trim();
    const car={name,id:editing||'user-'+Date.now(),model:$('customModel').value,fuel:$('customFuel').value,variant:'自建'};
    for(const k of fields)car[k]=Number($(k).value);
    if(!$('rider').disabled)car.rider=Number($('rider').value);
    if(!name||!DriveSim.validate(car)){toast('请核对车辆名称和参数');return;}
    const next=[car,...customs.filter(item=>item.id!==car.id)];
    if(!save('customs',next)){toast('本地保存失败');return;}
    customs=next;
    for(const kind in lastVehicle) {
      if(lastVehicle[kind].id===car.id)lastVehicle[kind]=DriveSim.defaults[lastVehicle[kind].model];
    }
    endPreview(true);
    if(active)stopEngine();
    pick(car.model,car);
    sim.transmission('auto');
    showBox();
    $('garage').close();
    tab('run');
    message('已保存车型');
  };
  function history() {
    const root=$('trips');
    root.replaceChildren();
    if(!trips.length) root.append(element('p','还没有行程，启动引擎试试。'));
    $('wipeTrips').disabled=$('exportTrips').disabled=!trips.length;
    for(const trip of trips) {
      const row=element('div','','row'), note=element('div',trip.name+' · '+new Date(trip.at).toLocaleString(),'lead');
      const sprint=unit==='mi'?trip.sprint60:trip.sprint;
      note.append(element('small',[converted(trip.km).toFixed(2)+' '+unit,
        '最高 '+Math.round(converted(trip.peak))+' '+$('peakUnit').textContent,
        trip.time+' s',sprint?$('sprintUnit').textContent+' '+sprint.toFixed(2)+' s':''].filter(Boolean).join(' · ')));
      row.append(note);
      root.append(row);
    }
  }
  events.addEventListener('trip',()=>{
    if(sim.time<.5)return;
    trips.unshift({name:carTitle(sim.car),model:sim.car.model,at:new Date().toISOString(),mode:sim.mode,source,
      time:+sim.time.toFixed(1),km:+sim.km.toFixed(4),peak:+sim.peak.toFixed(2),sprint:sim.sprint,sprint60:sim.sprint60,shifts:sim.count});
    trips=trips.slice(0,160);
    if(!save('trips',trips))toast('行程仅保留在当前页面');
  });
  $('exportTrips').onclick=()=>download(new Blob([JSON.stringify(trips,null,2)],{type:'application/json'}),'PulseBench-trips.json');
  $('wipeTrips').onclick=()=>{
    if(!confirm(translation('清空本机行程记录？')))return;
    if(!save('trips',[]))return toast('清空失败');
    trips=[];
    history();
  };
  events.addEventListener('show:garage',()=>{
    category=sim.bike?'moto':'all';
    $('search').value=$('fuel').value='';
    form(sim.car);
    section('fleet');
  });
  group('garageTabs',name=>{
    if(name==='own' && $('own').hidden)form(sim.car);
    section(name);
  });
})();
