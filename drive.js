// PulseBench longitudinal vehicle model. Internal units are m, s, N and RPM.
(() => {
  "use strict";
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const smooth = (a,b,seconds,dt) => a + (b-a) * (1 - Math.exp(-dt/seconds));
  const modes = Object.freeze({
    comfort: {low:.29, high:.78, down:.18, response:1.45, shift:.34, brake:.58, gas:1.38},
    sport:   {low:.39, high:.93, down:.24, response:1, shift:.21, brake:.93, gas:1},
    track:   {low:.55, high:.976, down:.31, response:.77, shift:.125, brake:1.28, gas:.80}
  });
  const ratios = Object.freeze({
    4:[3.24,1.95,1.32,.93],
    5:[3.35,2.1,1.46,1.12,.87],
    6:[3.6,2.28,1.65,1.30,1.04,.84],
    7:[3.75,2.45,1.82,1.44,1.18,.98,.81],
    8:[4.08,2.75,2.06,1.64,1.34,1.12,.94,.79]
  });
  for (const item of [...Object.values(modes), ...Object.values(ratios)]) Object.freeze(item);
  // Concept cars. Each entry gives mass, average peak torque, final drive
  // and frontal drag area. They do not represent factory data.
  const designs = {
    four:[1200,214,4.28,.60],turbo4:[1370,365,3.96,.64],
    inline5:[1530,450,3.89,.66],turbo5:[1570,492,3.71,.67],inline6:[1560,401,3.83,.62],
    rotary:[1180,251,4.65,.59],rotaryT:[1240,361,4.52,.60],
    flat4:[1400,320,3.98,.66],flat4T:[1450,391,4.07,.68],
    flat6:[1415,460,4.42,.56],six:[1480,390,3.91,.61],
    ten:[1520,601,4.28,.64],twelve:[1720,720,3.87,.64],
    eight:[1620,560,3.56,.69],flatplane8:[1450,530,4.33,.62],
    big8:[1800,760,3.23,.77],super8:[1850,810,3.72,.72],
    race10:[715,362,7.48,1.08]
  };
  const trims = [
    // variant, mass, torque, gearing, CdA, gears, power source
    ['标准',1,1,1,1,6,'petrol'], ['轻量',.88,.94,1.08,.93,5,'petrol'],
    ['长途',1.09,1.06,.93,.97,8,'petrol'], ['山道',.97,1.1,1.11,1.03,6,'petrol'],
    ['赛用',.82,1.19,1.05,1.15,7,'petrol'], ['混动',1.15,1.15,.98,1.02,8,'hybrid'],
    ['电驱模拟',1.23,1.24,.95,.89,7,'electric']
  ];
  // Wet mass, peak N·m, final drive, CdA, loaded rear tyre radius, primary
  // reduction, individual gear ratios, torque at 0/20/40/60/80/100% RPM,
  // closed-throttle deceleration (m/s²) and clutch engagement speed (RPM fraction).
  const motorcycles={
    moto125:    [129, 11,3.07,.53,.297,3.35,[3.07,1.94,1.38,1.09,.92],     [.45,.63,.79,.96,1,.77],2.5,.35],
    moto2T:     [110, 43,3.57,.54,.328,2.86,[2.15,1.69,1.33,1.09,.92,.81], [.22,.34,.45,.65,1,.67],.83,.5],
    moto450:    [114, 51,3.73,.6,.333,2.61,[1.93,1.54,1.27,1.09,.94],      [.42,.59,.84,1,.95,.72],3.9,.32],
    moto180:    [169, 39,3.04,.4,.303,2.22,[2.92,2.06,1.63,1.33,1.15,1.02],[.33,.48,.67,.86,1,.77],2.3,.37],
    moto270:    [186, 69,2.69,.48,.307,1.93,[2.85,2.12,1.63,1.3,1.09,.97], [.43,.61,.86,1,.94,.73],3.1,.31],
    motoV2:     [325,153,2.14,.68,.319,1.49,[3.34,2.31,1.72,1.39,1.17,1],  [.59,.77,.95,1,.88,.64],3.3,.27],
    motoBoxer:  [249,140,2.89,.54,.318,1.64,[2.45,1.71,1.32,1.06,.94,.82], [.5,.66,.88,.99,.97,.77],3.4,.29],
    motoTriple: [191, 94,2.81,.45,.311,1.68,[2.57,1.95,1.59,1.38,1.22,1.1],[.37,.58,.78,.95,1,.81],2.8,.34],
    motoI4:     [185, 67,2.81,.32,.312,2.05,[2.67,2,1.67,1.44,1.29,1.16],  [.26,.38,.54,.75,1,.82],2.1,.42],
    motoCross:  [202,115,2.56,.34,.316,1.65,[2.6,2.18,1.86,1.65,1.5,1.36], [.32,.51,.72,.92,1,.8],2.85,.33],
    motoV4:     [200,122,2.62,.33,.318,1.77,[2.53,2.06,1.78,1.57,1.4,1.26], [.34,.55,.74,.91,1,.84],2.76,.34],
    motoSix:    [338,174,2.79,.63,.321,1.62,[2.24,1.65,1.32,1.11,.95,.84], [.54,.72,.92,1,.97,.77],2.36,.27]
  };
  const motoTrims=[
    ['标准',1,1,1,1],['山道',.96,1.03,1.08,1],['长途',1.09,1,.94,1.06]
  ];
  const riderMass=75;
  const baseBounds={mass:[450,5000],torque:[50,2000],radius:[.2,.55],
    area:[.25,2.5],finalDrive:[1.5,12],top:[0,500]};
  function bounds(model) {
    return Object.hasOwn(motorcycles,model)?
      {...baseBounds,mass:[50,650],torque:[3,400],rider:[30,200]}:baseBounds;
  }
  // For custom gear counts interpolate between the stock first and last
  // ratio on a log scale so adjacent ratios remain strictly decreasing.
  function motoRatios(stock,count) {
    if(count===stock.length)return stock.slice();
    return Array.from({length:count},(_,i)=>{
      const x=i*(stock.length-1)/(count-1),j=Math.floor(x);
      return j===stock.length-1?stock[j]:stock[j]*(stock[j+1]/stock[j])**(x-j);
    });
  }
  const presets = [];
  for (const [model, base] of Object.entries(designs)) {
    trims.forEach(([variant,kg,nm,diff,drag,gears,fuel],index)=>{
      const [mass,torque,finalDrive,area]=base;
      presets.push(Object.freeze({id:model+'-'+index,model,variant,
        mass:Math.round(mass*kg),torque:Math.round(torque*nm),
        finalDrive:+(finalDrive*diff).toFixed(2),area:+(area*drag).toFixed(2),
        radius:model==='race10'?.34:.325,gears,fuel,top:0}));
    });
  }
  for(const [model,[mass,torque,finalDrive,area,radius,,gears]] of Object.entries(motorcycles)) {
    motoTrims.forEach(([variant,kg,nm,diff,drag],index)=>{
      presets.push(Object.freeze({id:model+'-'+index,model,variant,fuel:'petrol',top:0,
        mass:Math.round(mass*kg),rider:riderMass,torque:Math.round(torque*nm),
        finalDrive:+(finalDrive*diff).toFixed(2),area:+(area*drag).toFixed(2),
        gears:gears.length,radius}));
    });
  }
  const defaults = Object.fromEntries(presets.filter(p=>p.id.endsWith('-0')).map(p=>[p.model,p]));
  function validate(car) {
    if (!car || typeof car.model!=='string' || !Object.hasOwn(defaults,car.model) || !Object.hasOwn(ratios,car.gears)
        || !Number.isInteger(car.gears) || !['petrol','hybrid','electric'].includes(car.fuel)) return false;
    return Object.entries(bounds(car.model)).every(([key,[min,max]])=>{
      const value=car[key];
      return Number.isFinite(value) && value>=min && value<=max;
    });
  }

  class DriveSim {
    static modes = modes;
    static presets = Object.freeze(presets);
    static defaults = Object.freeze(defaults);
    static validate = validate;
    static bounds = model=>Object.fromEntries(Object.entries(bounds(model)).map(([k,v])=>[k,[...v]]));
    constructor(model='six') {
      this.mode='sport';
      this.box='auto';
      this.failureEnabled=false;
      this.speedCap=0;
      this.blip=true;
      this.events=[];
      this.setCar(defaults[model]);
      this.reset();
    }
    setCar(car) {
      if (!car || !validate(car)) throw new TypeError('Invalid vehicle');
      this.car={...car};
      this.spec=globalThis.PulseBench.models[car.model];
      const bike=motorcycles[car.model];
      this.bike=!!bike;
      this.mass=car.mass+(bike?car.rider:0);
      this.primary=bike?bike[5]:1;
      this.ratios=bike?Object.freeze(motoRatios(bike[6],car.gears)):ratios[car.gears];
      this.curve=bike?bike[7].slice():null;
      this.dragBrake=bike?bike[8]:1.95;
      this.launchRpm=bike?bike[9]*this.spec.limit:0;
      this.externalGear=null;
      this.revving=false;
      this.omega=60*car.finalDrive*this.primary/(Math.PI*2*car.radius);
      if (this.rpm!==undefined) {
        this.gear=clamp(this.gear,1,this.ratios.length);
        while (this.gear<this.ratios.length && this.coupled(this.gear)>this.spec.limit*.99) this.gear++;
        this.shiftState=null;
        this.rpm=clamp(this.rpm,this.spec.idle,this.spec.limit);
        this.hot=0;
      }
    }
    reset() {
      this.gear=1;
      this.v=0;
      this.rpm=this.spec.idle;
      this.time=this.km=this.peak=this.cooldown=this.pedal=this.load=this.boost=this.hot=0;
      this.sprint=this.sprint60=this.sprintStart=this.shiftState=null;
      this.lastSpeedSample=null;
      this.externalGear=null;
      this.revving=false;
      this.cut=this.blipping=this.failed=this.limiter=false;
      this.count=0;
      this.events.length=0;
    }
    get kmh() { return this.v*3.6; }
    get demoSpeed() {
      // Reach second gear on long first gears, even in track mode.
      if(!this.bike)return 126;
      if(this.spec.cc<=125)return 70;
      const first=this.spec.limit*modes[this.mode].high*3.6/(this.omega*this.ratios[0]);
      return Math.max(126,Math.min(185,Math.ceil(first+17)));
    }
    get engaged() { return this.revving ? 0 : this.externalGear ?? (this.box==='neutral'?0:this.gear); }
    get gearText() { return this.engaged ? (this.externalGear===null && this.box==='auto'?'D':'M')+this.engaged : 'N'; }
    coupled(g) {return this.v*this.omega*this.ratios[g-1];}
    emit(type) {
      this.events.push({type,gear:this.gear,rpm:this.rpm,kmh:this.kmh,time:this.time});
      if (this.events.length>64) this.events.shift();
    }
    drain() {return this.events.splice(0);}
    transmission(box) {
      if (!['manual','auto','neutral'].includes(box)) throw new TypeError('Invalid gearbox');
      if (this.box===box) return;
      if (this.box==='neutral' && box!=='neutral') {
        this.gear=1;
        while (this.gear<this.ratios.length && this.coupled(this.gear)>this.spec.limit*.75) this.gear++;
      }
      this.box=box;
      this.shiftState=null;
      this.cooldown=.16;
      this.hot=0;
    }
    shift(dir,automatic=false) {
      if (this.failed || this.shiftState || ![-1,1].includes(dir)) return false;
      if (!automatic && this.box==='neutral') {
        this.transmission('manual');
        this.emit('engage');
        return true;
      }
      const next=this.gear+dir;
      if (next<1 || next>this.ratios.length) { this.emit(next<1?'first':'last');return false; }
      if (dir<0 && this.coupled(next)>this.spec.limit*.985) {this.emit('overrev');return false;}
      if (!automatic) this.box='manual';
      this.beginShift(next);
      return true;
    }
    beginShift(next) {
      const dir=Math.sign(next-this.gear);
      const duration=this.bike?
        this.spec.shiftTime*(this.mode==='track'?.8:this.mode==='comfort'?1.43:1)*(dir<0?1.35:1):
        modes[this.mode].shift*(dir<0?1.22:1);
      this.shiftState={dir,from:this.rpm,duration,elapsed:0};
      this.gear=next;
      this.count++;
      this.cooldown=duration+(this.bike?.24:.46);
      this.hot=0;
      this.emit(dir>0?'up':'down');
    }
    autoShift(throttle,brake) {
      if (this.cooldown>0 || this.shiftState || this.box!=='auto') return;
      const m=modes[this.mode], {idle,limit}=this.spec;
      const n=this.coupled(this.gear)/limit;
      const min=Math.max(idle*1.14/limit,m.down+brake*.08);
      const up=m.low+(m.high-m.low)*Math.pow(throttle,1.55);
      const lower=this.gear>1?this.coupled(this.gear-1)/limit:2;
      const kick=throttle>.76 && n<m.high*.54 && lower<m.high*.88;
      if (lower<.965 && (n<min || kick) && (lower<up*.97 || brake>.12 || kick || n<idle/limit)) {
        this.shift(-1,true);
      } else if (this.gear<this.ratios.length && n>=up && brake<.05 &&
        (throttle>.035 || n>.985) && this.coupled(this.gear+1)>limit*min*1.03) this.shift(1,true);
    }
    interruptMeasurement() {
      this.sprintStart=null;
      this.externalGear=null;
      this.lastSpeedSample=null;
    }
    syncSpeed(kmh) {
      this.interruptMeasurement();
      this.v=clamp(kmh,0,600)/3.6;
      this.gear=1;
      const cruise=modes[this.mode].low*this.spec.limit;
      while(this.gear<this.ratios.length && this.coupled(this.gear)>cruise &&
        this.coupled(this.gear+1)>this.spec.idle*1.2)this.gear++;
      this.rpm=clamp(this.coupled(this.gear),this.spec.idle,this.spec.limit);
      this.shiftState=null;
    }
    step(dt,input={}) {
      if (!(dt>0) || !Number.isFinite(dt) || this.failed) return;
      const count=Math.ceil(Math.min(dt,.5)*120);
      for (let i=0;i<count && !this.failed;i++) this.integrate(Math.min(dt,.5)/count,input);
    }
    integrate(dt,{throttle=0,brake=0,rev=false,kmh=null,gear=null}) {
      const m=modes[this.mode], c=this.car, {idle,limit}=this.spec;
      const follow=Number.isFinite(kmh);
      const fixed=Number.isInteger(gear);
      const selected=fixed ? clamp(gear,0,c.gears) : null;
      if(selected!==this.externalGear) {
        // Initial telemetry can start in any gear. Only subsequent shifts are audible.
        if(this.externalGear>0 && selected>0 && selected!==this.gear)this.beginShift(selected);
        else if(fixed) {
          this.shiftState=null;
          if(selected)this.gear=selected;
        }
        this.externalGear=selected;
      }
      this.revving=!!rev;
      const free=!this.engaged;
      const prev=this.v;
      const gas=Math.pow(clamp(throttle,0,1),m.gas);
      const b=clamp(brake,0,1);
      this.time+=dt;
      this.cooldown=Math.max(0,this.cooldown-dt);
      if (follow) {
        this.v=clamp(kmh,0,600)/3.6;
        if (!this.lastSpeedSample || this.lastSpeedSample.value!==kmh) {
          const sample=this.lastSpeedSample;
          // A step in the source (seek, reconnection) is not acceleration.
          if(sample && kmh-sample.value>Math.max(18,(this.time-sample.time)*65))
            this.sprintStart=null;
          this.lastSpeedSample={value:kmh,time:this.time};
        }
      } else this.lastSpeedSample=null;
      if (!free && !fixed) this.autoShift(gas,b);
      const wheel=this.coupled(this.gear);
      const n=this.rpm/limit;
      const shift=this.shiftState;
      if (shift) shift.elapsed+=dt;
      const t=shift?Math.min(1,shift.elapsed/shift.duration):0;
      this.cut=!!(shift && t<.73 && !free);
      this.blipping=this.cut && shift.dir<0 && this.blip && t>.1;
      this.pedal=rev?1:clamp(throttle,0,1)*(1-b);
      const targetLoad=free?(rev?1:gas):this.cut?(this.blipping?.93:0):gas*(1-b);
      this.load=smooth(this.load,targetLoad,this.cut?.019:.06*m.response,dt);
      this.boost=smooth(this.boost,this.spec.boost?this.load*n:0,this.spec.boost==='turbo'?(this.spec.spool??.27):.055,dt);
      const rolling=this.mass*9.81*.013;
      const air=.612*c.area*this.v*this.v;
      let combustion;
      if(this.curve) {
        const x=clamp(n,0,1)*5,i=Math.min(4,Math.floor(x));
        combustion=this.curve[i]+(this.curve[i+1]-this.curve[i])*(x-i);
      } else combustion=.66+.34*Math.sin(Math.PI*Math.pow(n,1.35));
      const motor=Math.min(1,.56/Math.max(.15,n));
      const torqueCurve=c.fuel==='electric'?motor:c.fuel==='hybrid'?.66*combustion+.34*motor:combustion;
      const traction=c.torque*torqueCurve*this.load*(1+this.boost*.22)*this.ratios[this.gear-1]*c.finalDrive*this.primary*.91/c.radius;
      const cap=this.speedCap||c.top||600;
      const drive=free||shift||wheel>=limit||cap>0&&this.kmh>=cap?0:Math.min(traction,this.mass*(this.bike?9.75:9.2));
      const braking=free||shift?0:m.brake*(1-this.load)*Math.max(0,n-idle/limit)*this.dragBrake;
      if (!follow) {
        const a=(drive-rolling-air)/this.mass - braking - b*10.2;
        this.v=Math.max(0,this.v+a*dt);
        if (!free && !shift && wheel<=limit) this.v=Math.min(this.v,limit/(this.omega*this.ratios[this.gear-1]));
        if (cap>0 && prev*3.6<=cap) this.v=Math.min(this.v,cap/3.6);
      }
      const coupled=this.coupled(this.gear);
      const launch=this.bike?idle+this.load*(this.launchRpm-idle)/Math.sqrt(this.gear):idle+this.load*limit*.19;
      const target=free?idle+(limit-idle)*this.load:Math.max(launch,coupled);
      const changing=shift && !free;
      if (changing) {
        const blend=t*t*(3-2*t);
        const extra=shift.dir<0 && this.blip ? Math.sin(t*Math.PI)*limit*.068:0;
        this.rpm=shift.from*(1-blend)+Math.max(idle,coupled)*blend+extra;
      } else this.rpm=smooth(this.rpm,target,free?(target>this.rpm?this.spec.response*.54:this.spec.coast*.52):this.bike?.032:.048,dt);
      if (shift && t>=1) this.shiftState=null;
      this.rpm=clamp(this.rpm,idle,limit);
      const limiting=this.rpm>=limit*.989 && this.load>.88 && !shift;
      if (limiting && !this.limiter) this.emit('limiter');
      this.limiter=limiting;
      if (this.failureEnabled && limiting && !free && this.box==='manual' && this.gear<=2 && !follow) {
        this.hot+=dt;
        if (this.hot>=5) {this.failed=true;this.emit('failure');}
      } else this.hot=0;
      this.km+=(prev+this.v)*.0005*dt;
      this.peak=Math.max(this.peak,this.kmh);
      if (this.sprintStart===null && prev<=.15 && this.v>.15 && (!follow||this.kmh<18))
        this.sprintStart=this.time-dt;
      if (this.sprintStart!==null && this.v<=.15) this.sprintStart=null;
      if (this.sprintStart!==null && prev*3.6<96.56064 && this.kmh>=96.56064) {
        this.sprint60=Math.min(this.sprint60??Infinity,this.time-this.sprintStart);
        this.emit('sprint60');
      }
      if (this.sprintStart!==null && prev*3.6<100 && this.kmh>=100) {
        this.sprint=Math.min(this.sprint??Infinity,this.time-this.sprintStart);
        this.sprintStart=null;
        this.emit('sprint');
      }
    }
    frame() {
      return {rpm:this.failed?0:this.rpm,throttle:this.load,pedal:this.pedal,cut:this.cut&&!this.blipping,
        limiter:this.limiter,gear:this.engaged,speed:this.kmh,
        boost:this.boost,model:this.car.model,mode:this.mode};
    }
  }
  globalThis.DriveSim=DriveSim;
})();
