// Standalone Web Audio synthesizer. No audio files or dependencies.
(function pulseLibrary() {
  "use strict";

  // Each hit is the relative pulse strength heard at the collector during
  // a complete working cycle. The renderer uses 0.8 ms per offset unit.
  function profile(code, name, sound, idle, limit, hits, formant, options = {}) {
    const m = {
      code, name, sound, idle, limit, hits, formant, category:'car',
      offsets: [], sharpness: 7, focus: 5, intake: 1, rumble: 0,
      response: .50, coast: .65, trim: 1, boost: null, ...options
    };
    Object.freeze(m.offsets);
    Object.freeze(m.hits);
    return Object.freeze(m);
  }

  // Angular distance from each ignition to the next, including the wrap
  // back to cylinder one. One revolution per cycle on a two-stroke.
  function motorcycle(code,name,sound,cc,idle,limit,intervals,hits,options) {
    const cycle=intervals.reduce((a,b)=>a+b,0);
    if(hits.length!==intervals.length || ![360,720].includes(cycle) || intervals.some(d=>d<=0))
      throw new RangeError('Invalid firing order');
    return profile(code,name,sound,idle,limit,hits,limit/12,{
      ...options,category:'moto',cc,strokes:cycle/180,cycle,intervals:Object.freeze(intervals),
      shiftTime:limit>13500?.071:limit<=9000||cc<=150?.175:cc===890?.088:.117
    });
  }

  // Concept geometry for the cars below. Displacement in litres, primary
  // tube in mm. Compute once at library load, outside the audio callback.
  const carTuning=new WeakMap();
  const crossBank=[0,1,1,0,1,0,0,1];
  function car(code,name,sound,idle,limit,count,litres,primary,options={}) {
    const turbo=options.boost==='turbo';
    const cross=code.startsWith('V8')&&code!=='V8 F', unequal=code.startsWith('H4');
    const split=code[0]==='H'||code[0]==='V';
    const runner=primary/1000, charge=litres/count;
    const revRange=Math.min(1,Math.max(0,(limit-5500)/5500));
    const fireHz=limit*count/120, size=Math.cbrt(charge/.5);
    // Quarter-wave exhaust paths at 500 m/s and the third mode of an
    // intake trumpet at 343 m/s. Effective lengths include the collector.
    const tail=runner+.42*size+(split?.09:.04)+.045*litres;
    const can=500/(4*tail), throat=500/(4*runner);
    const horn=3*343/(4*(.55*runner+.052));
    const extra=unequal?.48:cross?.26*size:split?.11:count%2?.065:.024;
    const skew=unequal?.20:cross?.14:split?.032:.008;
    const uneven=extra/(extra+runner);
    const offsets=[], hits=[];
    for(let i=0;i<count;i++) {
      const bank=cross?crossBank[i]:i%2;
      const bend=Math.sin(Math.PI*i/count)**2;
      offsets.push(bend*runner*.10/(500*.0008));
      hits.push(1-bank*uneven-.09*bend);
    }
    const breath=(turbo?.81:1)*(.8+revRange*.5);
    const spec=profile(code,name,sound,idle,limit,hits,horn,{
      ...options,offsets,intake:breath,sharpness:horn/135,rumble:uneven*.3,
      ...(turbo?{whistle:343/(.11*size),releaseTime:.035*litres+.04}:{}),
    });
    const outlet=breath*(throat+fireHz*.85), grit=.55+.32*size+.45*uneven;
    const head=[can,throat,horn,outlet,1000*extra/500,skew,1,grit,.14+.25*uneven+(split?.07:0)];
    const voice=[throat*.78+can,fireHz+throat*.7,.88-.38*revRange,
      .075+.025*size,.75+.64*uneven,.68+.22*breath,.96-.065*revRange];
    const airMax=(horn*4+throat*6+fireHz*2)*breath;
    carTuning.set(spec,{head,voice,tail,litres,revRange,size,uneven,cross,airMax,travel:runner/500});
    return spec;
  }

  const models = Object.freeze({
    four: car('L4', '直列四缸', '清脆短促', 930, 8200,4,2.0,315,{response:.40}),
    turbo4: car('L4 T', '涡轮直四', '增压气流与收油泄压', 850, 7200,4,2.0,370,{boost:'turbo'}),
    inline5: profile('L5', '直列五缸', '五拍交错', 890, 7800,
      [1, .58, 1, .61, .75], 415, {offsets:[0, .07, 0, .06, .02], sharpness: 8, rumble: .06}),
    turbo5: car('L5 T', '涡轮直五', '五拍低吼与长尾泄压', 860, 7450,5,2.5,325,{boost:'turbo',spool:.34,response:.47}),
    inline6: car('L6', '直列六缸', '均匀绵密', 780, 7400,6,3.0,350,{response:.56}),
    rotary: profile('2R', '双转子', '连续高频与怠速颤音', 1120, 9600,
      [1, .99, 1, .99], 1150, {sharpness: 13, intake: 1.45, focus: 8, response: .31, coast: .43, trim: 1.15}),
    rotaryT: car('2R T', '涡轮双转子', '高频颤音与尖锐涡轮啸声', 1150, 9300,4,1.3,210,{response:.32,coast:.45,boost:'turbo',spool:.40}),
    flat4: profile('H4', '水平对置四缸', '不等长排气脉冲', 840, 7300,
      [1, .69, .96, .62], 185, {offsets: [0, .30, .04, .34], sharpness: 6, rumble: .12, focus: 7}),
    flat4T: car('H4 T', '涡轮水平四缸', '错落排气与短促泄压', 810, 7550,4,2.4,425,{response:.39,boost:'turbo',spool:.21}),
    flat6: car('H6', '水平对置六缸', '双侧排气与金属高音', 900, 8900,6,3.8,270,{response:.35}),
    six: profile('V6', 'V 型六缸', '中频饱满', 820, 7600,
      [1, .71, .88, .94, .75, .86], 340, {offsets:[0, 0, .06, 0, .03, .05], rumble: .05}),
    ten: car('V10', 'V 型十缸', '明亮高亢', 980, 9100,10,5.2,255,{response:.38,coast:.51}),
    twelve: car('V12', 'V 型十二缸', '平顺和声', 740, 8400,12,6.0,305,{response:.55,coast:.79}),
    eight: car('V8', '十字曲轴', '深沉错拍', 720, 6800,8,5.0,440),
    flatplane8: car('V8 F', '平面曲轴', '高转锐利', 1020, 9200,8,4.5,245,{response:.34,coast:.46}),
    big8: car('V8 XL', '大排量', '低转重拍', 620, 5700,8,7.2,540,{response:.76,coast:.95}),
    super8: car('V8 S', '机械增压', '低吼叠加齿轮啸音', 800, 7100,8,6.2,395,{response:.43,boost:'blower'}),
    race10: car('V10 R', '方程式赛车', '极高转速与密集谐波', 2850, 18500,10,3.0,165,{response:.25,coast:.32}),
    moto125: motorcycle('1C 4T', '通勤单缸', '轻快细密的排气拍点', 125, 1450, 9900,
      [720], [1], {response:0.29, coast:0.41, intake:1.1}),
    moto2T: motorcycle('1C 2T', '二冲程单缸', '膨胀室共鸣与高转尖鸣', 250, 1650, 11300,
      [360], [1], {response:0.15, coast:0.3, intake:1.55}),
    moto450: motorcycle('1C MX', '越野单缸', '大单缸低沉重拍', 450, 1850, 11600,
      [720], [1], {response:0.19, coast:0.27, intake:1.28}),
    moto180: motorcycle('P2 180°', '并列双缸 180°', '短长交替的双拍', 400, 1380, 12500,
      [180, 540], [1, 0.86], {response:0.21, coast:0.35, intake:1.1}),
    moto270: motorcycle('P2 270°', '并列双缸 270°', '错拍低吼与进气脉动', 700, 1250, 10500,
      [270, 450], [1, 0.79], {response:0.22, coast:0.34, intake:1.34}),
    motoV2: motorcycle('V2 45°', '巡航 V 双缸', '低转长短拍与双管共鸣', 1800, 845, 5800,
      [315, 405], [1, 0.71], {response:0.49, coast:0.58, intake:0.87}),
    motoBoxer: motorcycle('H2', '水平对置双缸', '左右交替的浑厚低音', 1250, 1120, 9150,
      [360, 360], [1, 0.84], {response:0.32, coast:0.42, intake:1.01}),
    motoTriple: motorcycle('L3', '街跑直三', '均匀三拍与进气啸声', 890, 1280, 11700,
      [240, 240, 240], [1, 0.9, 0.83], {response:0.195, coast:0.31, intake:1.49}),
    motoI4: motorcycle('L4 RR', '高转直四', '密集等距点火与高转尖啸', 600, 1450, 16500,
      [180, 180, 180, 180], [1, 0.96, 0.98, 0.93], {response:0.165, coast:0.29, intake:1.61}),
    motoCross: motorcycle('L4 CP', '十字曲轴直四', '不等距四拍与低沉咆哮', 1000, 1290, 14300,
      [270, 180, 90, 180], [1, 0.77, 0.92, 0.86], {response:0.178, coast:0.32, intake:1.33}),
    motoV4: motorcycle('V4', '运动 V4', '成对爆发的排气脉冲', 1100, 1500, 15100,
      [90, 200, 90, 340], [1, 0.91, 0.84, 0.96], {response:0.161, coast:0.295, intake:1.48}),
    motoSix: motorcycle('L6 GT', '巡航直六', '平顺绵长的六缸和声', 1600, 990, 8700,
      [120, 120, 120, 120, 120, 120], [1, 0.96, 0.98, 0.99, 0.96, 0.97], {response:0.35, coast:0.54, intake:0.8})
  });

  function range(value, max = 1) {
    if (!Number.isFinite(value)) throw new TypeError('Expected a finite number');
    return Math.min(max, Math.max(0, value));
  }
  function profileFor(key) {
    if (typeof key !== 'string' || !Object.hasOwn(models, key)) throw new RangeError('Unknown model');
    return models[key];
  }

  // Acoustic design for each layout. Frequencies in Hz. The other bank
  // has a fixed extra runner length (expressed as travel time), plus a
  // separate crank-angle offset. Pressure and intake travel independently.
  //         can   throat horn   outlet   ms    phase   spread   grain  width
  const heads = {
    inline5:  [158,  575, 1290,    580,   .07,   .010,    .50,    .85,  .18],
    rotary:   [162,  733, 1950,   1020,   .21,   .052,    .28,    .86,  .20],
    flat4:    [118,  417,  620,    473,  1.12,   .244,    .72,   1.18,  .22],
    six:      [152,  455,  762,    565,   .42,   .043,    .59,    .95,  .25],
    moto125:     [196, 715, 1860, 1150, 0, 0, 1, 1.1, 0.15],
    moto2T:      [224, 918, 2600, 1910, 0, 0, 1, 1.15, 0.19],
    moto450:     [112, 386, 1220, 780, 0, 0, 1, 1.31, 0.22],
    moto180:     [184, 678, 1690, 1310, 0.17, 0, 0.81, 0.87, 0.18],
    moto270:     [126, 463, 1040, 876, 0.24, 0, 0.78, 1.06, 0.24],
    motoV2:      [84, 284, 640, 376, 0.91, 0, 0.89, 1.37, 0.45],
    motoBoxer:   [111, 409, 862, 630, 0.68, 0, 0.85, 0.9, 0.47],
    motoTriple:  [184, 651, 1480, 1090, 0.11, 0, 0.83, 0.88, 0.21],
    motoI4:      [261, 919, 2440, 1780, 0.042, 0, 0.4, 0.67, 0.19],
    motoCross:   [153, 536, 1420, 1090, 0.25, 0, 0.78, 1.02, 0.31],
    motoV4:      [182, 694, 1930, 1450, 0.42, 0, 0.76, 0.92, 0.39],
    motoSix:     [192, 537, 1274, 836, 0.18, 0, 0.46, 0.55, 0.28]
  };
  // Low-load cutoff (Hz), speed sweep (Hz), inlet opening below cam
  // crossover, idle level, coast gain, turbulence and output trim.
  const voicing={
    inline5:   [486, 590,.78,.088,1.22,.87,.94],
    rotary:    [661, 404,.46,.083,.72,1,.96],
    flat4:     [566, 312,.82,.086,1.24,.85,.96],
    six:       [248, 548,.78,.087,1.04,.93,.96],
    moto125:     [485, 890, 0.7, 0.15, 1.25, 0.86, 0.93],
    moto2T:      [748, 1460, 0.56, 0.155, 0.98, 0.92, 0.85],
    moto450:     [375, 892, 0.8, 0.16, 1.54, 0.83, 0.96],
    moto180:     [552, 975, 0.59, 0.128, 1.07, 0.83, 0.9],
    moto270:     [358, 715, 0.83, 0.143, 1.39, 0.92, 0.94],
    motoV2:      [221, 531, 0.9, 0.173, 1.59, 0.71, 1.01],
    motoBoxer:   [348, 638, 0.72, 0.143, 1.4, 0.81, 0.97],
    motoTriple:  [421, 1050, 0.5, 0.118, 1.22, 0.91, 0.92],
    motoI4:      [460, 1530, 0.4, 0.11, 0.96, 0.76, 0.86],
    motoCross:   [317, 964, 0.74, 0.12, 1.26, 0.83, 0.9],
    motoV4:      [412, 1270, 0.66, 0.126, 1.18, 0.78, 0.87],
    motoSix:     [301, 739, 0.63, 0.11, 1.14, 0.67, 0.9]
  };
  const tau = Math.PI * 2;
  const clamp = (x,lo=0,hi=1) => x<lo?lo:x>hi?hi:x;
  const pole = (hz,sr) => 1-Math.exp(-tau*hz/sr);
  const approach = (seconds,sr) => 1-Math.exp(-1/(seconds*sr));

  // Constant-peak second order sections. Bandwidth and delay are tied to
  // seconds instead of sample counts, including at 44.1 and 96 kHz.
  class Resonator {
    constructor(sr,hz,q,highpass=false) {
      this.sr=sr;
      this.tune(hz,q,highpass);
      this.x=this.xx=this.y=this.yy=0;
    }
    tune(hz,q,highpass=false) {
      const w=tau*Math.min(hz/this.sr,.435);
      const a=Math.sin(w)/(2*q), b=Math.cos(w);
      this.c=2*b/(1+a);
      this.d=(a-1)/(1+a);
      this.g=highpass?(1+b)*.5/(1+a):a/(1+a);
      this.highpass=highpass;
    }
    tick(x) {
      const v=this.highpass ? x-2*this.x+this.xx : x-this.xx;
      const y=this.g*v + this.c*this.y + this.d*this.yy;
      this.xx=this.x;
      this.x=x;
      this.yy=this.y;
      this.y=y;
      return y;
    }
  }

  // A junction can receive several pulses in the same sample. Split
  // arrivals across neighbours to preserve timing between sampled frames.
  class Junction {
    constructor(sr) {
      let n=128;
      while (n < sr*.065) n*=2;
      this.a=new Float32Array(n);
      this.mask=n-1;
      this.pos=0;
    }
    send(delay,x) {
      const q=Math.floor(delay), k=delay-q;
      this.a[(this.pos+q)&this.mask]+=x*(1-k);
      this.a[(this.pos+q+1)&this.mask]+=x*k;
    }
    read() {
      const y=this.a[this.pos];
      this.a[this.pos]=0;
      this.pos=(this.pos+1)&this.mask;
      return y;
    }
  }

  class Pipe {
    constructor(sr,travel) {
      this.line=new Float32Array(Math.round(sr*travel));
      this.i=0;
      this.lp=0;
      this.damping=pole(3400,sr);
    }
    tick(x,g) {
      const value=this.line[this.i];
      this.lp+=this.damping*(value-this.lp);
      this.line[this.i]=x+g*this.lp;
      if(++this.i===this.line.length)this.i=0;
      return this.lp;
    }
  }

  class Motor {
    constructor(sr,key,seed) {
      this.sr=sr;
      this.key=key;
      this.spec=models[key];
      this.seed=(seed|0)||307;
      const tuning=this.tuning=carTuning.get(this.spec);
      const [can,throat,horn,outlet,delay,phase,spread,grain,width]=tuning?.head??heads[key];
      this.outlet=outlet;
      this.delta=delay*.001;
      this.phase=phase;
      this.spread=spread;
      this.grain=grain;
      this.width=width;
      this.bike=this.spec.category==='moto';
      this.twoStroke=this.spec.strokes===2;
      this.single=this.bike&&this.spec.hits.length===1;
      this.cruiser=key==='motoV2';
      this.highRev=this.bike&&this.spec.limit>13500;
      this.rotary=key.startsWith('rotary');
      this.cross=!!tuning?.cross;
      this.boxer=key==='flat4'||key==='flat4T';
      this.travel=tuning?.travel??(this.boxer?.00093:.00052);
      this.cam=(this.bike&&!this.twoStroke&&this.spec.limit>10500)||['four','inline6','flatplane8','flat6','six','ten','race10'].includes(key);
      this.scream=this.highRev||this.twoStroke||['flatplane8','race10','twelve'].includes(key);
      this.fast=this.spec.limit>18000;
      this.blower=this.spec.boost==='blower';
      this.fitted=this.spec.boost==='turbo';
      [this.bottom,this.sweep,this.closed,this.idleGain,this.quiet,this.texture,this.trim]=tuning?.voice??voicing[key];
      this.airMax=tuning?.airMax??11700;
      this.count=this.spec.hits.length;
      this.cycleSeconds=this.twoStroke?60:120;
      // Integrate in mean firing periods, preserving fractional overshoot.
      this.periods=this.spec.intervals?.map(angle=>angle*this.count/this.spec.cycle);
      this.period=1;
      this.scavenge=1;
      this.banks=Array.from(this.spec.hits,(_,i)=>this.cross?crossBank[i]:i%2);
      this.balancer=this.boxer||['flat6','ten','twelve'].includes(key)?new Junction(sr):null;
      this.balance=0;
      this.kBalance=pole(tuning?throat*.72:this.boxer?130:294,sr);
      this.overrun=this.balancer ? (tuning ? .45+tuning.uneven : 1.77) : 0;
      this.twin=key==='flat6';
      this.balanceGain=this.boxer?3.98:0;
      this.canWeight=this.boxer?1.05:.77;
      this.topGain=this.rotary?1.08:.62;
      this.drive=this.boxer?.62:.29;
      this.lowNoise=this.boxer?2.2:.97;
      this.idleOpening=.43;
      if(tuning) {
        const {size,revRange,uneven}=tuning;
        this.balanceGain=(this.balancer?1.4:.25)+uneven*2;
        this.canWeight=size*(1.05+uneven-.35*revRange);
        this.topGain=(.46+1.09*revRange)*(this.fitted?.8:1);
        this.drive=.16+.25*size+.2*uneven-.18*revRange;
        this.lowNoise=size*(.7+3*uneven);
        this.idleOpening=.4+uneven*.4+(this.fitted?.28:0);
      }
      if(this.bike) {
        this.canWeight=this.cruiser?1.84:this.single&&!this.twoStroke?1.33:this.highRev?.54:1;
        this.topGain=this.twoStroke?2.08:key==='motoI4'?2.2:this.highRev?1.55:key==='motoTriple'?1.23:.69;
        this.drive=this.cruiser?.65:this.single?.53:this.highRev?.17:.32;
        this.lowNoise=this.cruiser?2.7:this.highRev?.48:1.12;
        this.idleOpening=this.single?.85:.62;
        if(key==='motoV4')this.banks=[0,1,1,0];
        if(key==='motoCross')this.banks=[0,1,0,1];
        // Time of the return wave from each cone of the expansion pipe.
        if(this.twoStroke) {
          this.diffuser=new Pipe(sr,.00194);
          this.cone=new Pipe(sr,.00362);
        }
      }
      this.left=new Junction(sr);
      this.right=new Junction(sr);
      this.port=new Junction(sr);
      this.runnerL=new Pipe(sr,.50/throat);
      this.runnerR=new Pipe(sr,.48/throat+this.delta*.4);
      this.crossover=new Pipe(sr,.52/can);
      this.plenum=new Pipe(sr,.87/horn);
      this.wallL=new Pipe(sr,.0111);
      this.wallR=new Pipe(sr,.0168);
      this.roomL=new Pipe(sr,.0487);
      this.roomR=new Pipe(sr,.0703);
      this.back=new Pipe(sr,.1089);
      this.can=new Resonator(sr,can,1.65);
      this.bell=new Resonator(sr,tuning?Math.sqrt(can*throat):this.boxer?109:179,1.04);
      this.floor=new Resonator(sr,tuning?can*.75:this.boxer?91:73,.81);
      this.throat=new Resonator(sr,throat,2.45);
      this.horn=new Resonator(sr,horn,this.scream?3.05:2.15);
      this.neck=new Resonator(sr,1.55*horn,2.1);
      this.clean=new Resonator(sr,this.fast?98:this.scream?51:29,.68,true);
      this.mechanism=new Resonator(sr,this.bike?horn*1.72:2110,1.7);
      this.rush=new Resonator(sr,1010,.91);
      this.hiss=new Resonator(sr,2900,.88);
      this.bov=new Resonator(sr,1750,1.46);
      this.growl=new Resonator(sr,68,1.6);
      this.bang=new Resonator(sr,112,1.35);
      this.crack=new Resonator(sr,674,1.5);
      this.clack=new Resonator(sr,314,1.06);
      this.wind=new Resonator(sr,333,.54);
      this.gears=new Resonator(sr,1140,4.8);
      this.rpm=this.load=this.spool=this.gate=0;
      this.rev=this.index=this.fuel=this.fluct=this.lurch=0;
      this.a=this.b=this.manifold=this.body=this.heat=this.shell=0;
      this.outA=this.outB=this.path=this.muffling=this.top=this.diff=0;
      this.roomMix=0;
      this.noise=this.turbine=this.shake=this.warp=this.tickAmp=0;
      this.cutTime=this.blip=this.limiter=this.lastCut=0;
      this.dump=this.flutter=0;
      this.pops=this.untilPop=this.popStrength=this.sparks=this.snap=0;
      this.burst=this.shiftPop=this.shiftStrength=0;
      this.kick=this.impact=this.spin=this.starter=this.knock=0;
      this.rattle=this.failed=0;
      this.sideLP=this.road=this.level=this.gain=0;
      this.countdown=0;
      this.first=true;
      this.kRpm=approach(this.highRev?.008:.016,sr);
      this.kLoad=approach(this.bike?.007:.011,sr);
      this.kSpool=approach(this.spec.spool??.25,sr);
      this.kGate=approach(.005,sr);
      this.kSlow=approach(.058,sr);
      this.noiseScale=Math.sqrt(sr/48000);
      this.kAir=pole(8200,sr);
      this.kPort=pole(5000,sr);
      this.kBass=pole(189,sr);
      this.decayDump=1-approach(this.bike?.057:this.spec.releaseTime??.112,sr);
      this.decayPop=1-approach(this.bike&&!this.cruiser?.032:.063,sr);
      this.decayTick=1-approach(this.single?.0037:.00185,sr);
      this.decayClick=1-approach(.013,sr);
      this.decayImpact=1-approach(.036,sr);
      this.decayFuel=1-approach(.66,sr);
      this.decayWobble=1-approach(.008,sr);
    }
    random() {
      let x=this.seed;
      x^=x<<13;
      x^=x>>>17;
      x^=x<<5;
      this.seed=x;
      return x/2147483648;
    }
    pop(power) {
      this.sparks+=power*(.87+.12*this.random());
      this.snap=power;
      this.kick+=power*(1+.18*this.random());
    }
    vent(amount) {
      this.dump=Math.max(amount,this.dump);
      this.flutter=0;
    }
    event(kind,force,f) {
      const {fx}=f;
      const hot=fx.exhaust==='stock'?.32:fx.exhaust==='open'?1.26:1;
      const boosted=this.fitted||fx.turbo;
      const power=force*(.64+.36*this.load);
      if(kind==='start') {
        this.failed=this.pops=this.shiftPop=this.cutTime=this.blip=this.dump=0;
        this.fuel=this.spool=this.sparks=this.snap=this.kick=this.knock=this.rattle=0;
        this.starter=fx.start?.61:0;
        this.impact=fx.start*.31;
      }
      if(kind==='failure') {
        this.impact=1.4;
        this.failed=1;
        this.pop(.82);
      }
      if(kind==='valve')this.vent(force*fx.valve);
      if(kind==='pop')this.pop(force*hot);
      if(kind==='lift') {
        this.vent(fx.valve*(boosted?Math.max(this.spool,power*.5):power*(this.bike?.23:.5)));
        if(this.tuning) {
          const {tail,litres}=this.tuning;
          // A parcel of exhaust must reach the outlet. Allow a few
          // four-stroke cycles for fresh air to mix into the hot charge.
          const rpm=Math.max(this.spec.idle,this.rpm);
          const fill=tail/(8+18*rpm/this.spec.limit);
          const cycle=120/rpm;
          const charge=this.fuel*force;
          const intensity=fx.pops*hot*(f.mode==='track'?1.3:f.mode==='comfort'?.5:1);
          const energy=charge*intensity;
          this.pops=Math.min(12,Math.round(energy*(4+litres)));
          if(this.pops) {
            this.popStrength=Math.sqrt(energy)*(.8+.12*litres);
            this.untilPop=fill+cycle*(2+litres*charge)*(1+.12*this.random());
          }
        }else{
          const fuel=clamp(this.fuel*1.16);
          if(force>.24 && fuel>.11 && fx.pops>0) {
            const amount=fuel*fx.pops*hot*(f.mode==='comfort'?.48:f.mode==='track'?1.29:1);
            const length=this.twoStroke?1:this.bike?4:this.rotary?9:7;
            this.popStrength=(this.bike?.62:1)*Math.sqrt(amount)*(.6+force*.61)*1.18;
            this.pops=Math.min(18,Math.floor(length*amount*(1.12+.22*this.random())+.68));
            this.untilPop=.139+.054*this.random();
            this.burst=0;
          }
        }
      }
      if(kind==='up'||kind==='down') {
        this.impact=fx.changes*(.37+force*.55)*(this.bike?.68:1);
        this.knock=this.impact;
        if(kind==='up') {
          this.cutTime=this.bike?this.spec.shiftTime*(f.mode==='track'?.58:f.mode==='comfort'?1.04:.73):
            f.mode==='track'?.057:f.mode==='comfort'?.129:.084;
          this.vent(fx.valve*(boosted?.85*Math.max(this.spool,power*.3):(this.bike?.09:.28)*power));
          if(force>.45&&this.load>.42&&fx.pops) {
            this.shiftPop=this.cutTime*.83;
            this.shiftStrength=fx.pops*hot*power*(this.bike?.45:.86);
          }
        }else if(fx.match) {
          this.blip=this.bike?this.spec.shiftTime*(f.mode==='track'?.92:f.mode==='comfort'?1.64:1.21):
            f.mode==='track'?.127:f.mode==='comfort'?.267:.189;
          this.blipTime=this.blip;
          this.blipDepth=fx.match*clamp(.18+1.32*force);
        }
      }
    }

    // One ignition, indexed in firing order. The exhaust valve opens before
    // the pressure wave returns from the collector, while the induction
    // pulse sees a different pipe length. Both can overlap the next firing.
    ignite(over,cut,cranking) {
      const i=this.index,sr=this.sr,m=this.spec;
      const bank=this.banks[i], q=bank?this.right:this.left;
      this.index=(i+1)%this.count;
      if(this.periods)this.period=this.periods[i];
      const freq=Math.max(8,this.rpm*this.count/this.cycleSeconds);
      const n=clamp(this.rpm/m.limit);
      const idle=clamp(1.85-this.rpm/m.idle);
      const jitter=this.random()*this.grain;
      const wobble=.012*idle*(this.rotary?2.1:this.cruiser?1.9:this.single?1.45:1);
      this.fluct=.82*this.fluct+.18*jitter;
      this.lurch=(this.fluct*2+jitter*.41)*wobble;
      this.shake=(.002+wobble)*jitter;
      const variation=1+jitter*(.045+idle*.175+(1-this.load)*n*.114);
      const pos=(m.offsets[i]||0)*.0008;
      const runner=this.travel+pos+bank*(this.delta+this.phase/freq);
      const dither=jitter*(.000016+idle*.00022+(1-this.load)*.000042);
      const time=Math.max(0,(runner*(1-.13*this.load)+dither)*sr-over);
      const strength=1+(m.hits[i]-1)*this.spread;
      const torque=cut?.105:cranking?.39:1;
      const area=sr*.00083*Math.sqrt(235/freq);
      // Sporadic scavenging at small throttle weakens alternate cycles.
      // This clears as the two-stroke enters its tuned power band.
      if(this.twoStroke)this.scavenge=-this.scavenge;
      const burn=this.twoStroke&&this.scavenge<0?
        1-clamp(1-n*1.72)*(1-this.load)*(.62+.17*jitter):1;
      const amp=area*strength*variation*torque*burn;
      q.send(time,amp);
      this.balancer?.send(Math.max(0,.00084*sr-over),area*variation*torque*(bank?1:-1));
      // Rarefaction as the exhaust valve closes. Finite width in shaft
      // angle and transit time keep the harmonics moving under load.
      const gap=sr*(.00032+(this.single?.075:.135)/freq)*(1+.063*jitter);
      q.send(time+gap,-amp*(.27+this.load*.19));
      const inlet=(.00067+.035/freq+.00008*(i%3)+jitter*.000026)*sr;
      this.port.send(inlet,area*(.91+.09*this.random())*(cut?.4:1));
      if(this.bike) {
        // A second, quieter port transient is phase locked to crank speed.
        const valveDelay=Math.min(.052,(this.twoStroke?9:23)/Math.max(250,this.rpm));
        this.port.send(inlet+sr*valveDelay,-area*(this.single?.26:.13)*torque);
      }
      this.tickAmp+=(this.single?.45:.21)*(1+.36*this.random());
      if(cranking)this.rattle=.7+.2*jitter;
      if(this.lastCut&&!cut&&n>.61)this.snap=Math.max(this.snap,.25*this.load);
      this.lastCut=cut;
    }
    controls(f) {
      const sr=this.sr, n=clamp(this.rpm/this.spec.limit);
      const fx=f.fx, load=this.load;
      const mode=f.mode==='comfort'?-1:f.mode==='track'?1:0;
      const style=fx.exhaust==='open'?1:fx.exhaust==='stock'?-1:0;
      const valve=this.cam?fx.cam*clamp((n-.60)*12):0;
      const tone=.45+f.edge*1.31+style*.19+mode*.095+valve*.12;
      // Intake resonance climbs as the high-lift valve opens.
      const camRange=clamp((n-.53)/.2), lift=camRange*camRange*(3-2*camRange);
      this.crossoverGain=.31+.69*lift;
      if(this.twoStroke)this.bandGain=.27+.73*lift;
      const band=1-(1-this.closed)*load*(1-lift);
      const opening=.45+.97*load+.34*n;
      const hz=this.outlet*opening*tone*(band+this.idleOpening*clamp(1-n/.34));
      this.kPipe=pole(hz,sr);
      this.kExit=pole(hz*1.9,sr);
      this.kIntake=pole(hz*(1.5+.93*load),sr);
      this.kMuffler=pole((440+360*n+3030*load*band)*tone,sr);
      const airHz=this.bottom+this.sweep*n*n+load*load*this.airMax*Math.pow(band,2.6);
      this.kCabinet=pole(airHz*tone,sr);
      this.kTail=pole(airHz*2.1*tone,sr);
      this.low=(f.body-.6)*1.65+style*.125;
      this.hardness=1+.17*style+.095*mode;
      this.filling=fx.intake*this.spec.intake*(1+valve*.38);
      this.camGain=valve;
      this.fan=this.fitted||!!fx.turbo;
      this.style=mode;
      this.rush.tune((510+n*1260+load*280)*tone,.83);
      this.bov.tune((this.fan?1210:519)+this.dump*1650,1.18);
      this.gears.tune(360+this.rpm*.248,4.2);
      this.road=clamp(f.speed/210);
      // Equalise the pressure paths over several cycles, before the
      // throttle envelope. Do not pump up the gaps during fuel cuts.
      const base=.62/Math.sqrt(.012+this.level);
      this.makeup=clamp(Math.pow(base,.86),.13,5.5);
    }
    sample(f) {
      const sr=this.sr, dt=1/sr;
      const m=this.spec, fx=f.fx;
      if(this.first) {
        this.first=false;
        this.rpm=Math.min(m.limit,Math.max(110,f.rpm));
        this.load=f.throttle;
        this.rev=.996;
      }
      if(this.countdown--<=0) {
        this.controls(f);
        this.countdown=63;
      }
      const noise=this.random()*this.noiseScale, air=this.random()*this.noiseScale;
      let target=Math.min(m.limit,f.rpm), gas=f.throttle;
      const cranking=this.starter>.401&&target<m.idle*1.3&&gas<.32;
      if(this.starter>0) {
        this.starter=Math.max(0,this.starter-dt);
        if(cranking) {
          target=Math.min(target,245+this.fluct*58);
          gas=.04;
        } else if(target>=m.idle*.88&&target<m.idle*1.7) {
          const catchFire=Math.min(1,this.starter*3);
          target+=m.idle*.72*catchFire*catchFire;
          gas=Math.max(gas,.32*catchFire);
        }
      }
      if(this.blip>0) {
        this.blip=Math.max(0,this.blip-dt);
        const v=Math.sin(Math.PI*this.blip/this.blipTime);
        gas=Math.max(gas,this.blipDepth*v);
      }
      if(this.cutTime>0)this.cutTime=Math.max(0,this.cutTime-dt);
      if(f.limiter) {
        this.limiter+=((this.highRev?21:12.5)+this.fluct*4+this.style)*dt;
        if(this.limiter>1)this.limiter-=1;
        if(this.limiter<.43)target*=.966;
      } else this.limiter=0;
      const cut=f.cut||this.cutTime>0||!!this.failed||(f.limiter&&this.limiter<.43);
      if(cut)gas=0;
      this.gate+=this.kGate*((cut?.15:1)-this.gate);
      if(this.failed)target*=.44;
      this.load+=this.kLoad*(gas-this.load);
      this.rpm+=this.kRpm*(Math.max(80,target)-this.rpm);
      const n=this.rpm/m.limit, load=this.load;
      const idle=clamp(1.8-this.rpm/m.idle);
      this.spool+=(this.fan?this.kSpool:this.kLoad)*(Math.max(f.boost,n*load)-this.spool);
      this.fuel=Math.max(this.fuel*this.decayFuel,n*load);
      if(this.shiftPop>0) {
        this.shiftPop-=dt;
        if(this.shiftPop<=0 && fx.pops && !this.failed)this.pop(this.shiftStrength);
      }
      if(this.pops>0) {
        this.untilPop-=dt;
        if(n<.215 || !fx.pops || this.failed || (load>.4 && this.untilPop<.025))this.pops=0;
        else if(this.untilPop<=0) {
          this.pop(this.popStrength*(.84+.46*this.random()));
          this.pops--;
          if(this.tuning) {
            this.popStrength*=.79;
            const cycles=2+Math.floor(2.5*(1+this.random()));
            this.untilPop=cycles*120/this.rpm;
          }else{
            this.popStrength*=.97+.08*this.random();
            const gap=this.random()+1;
            const pause=++this.burst>2 && this.random()>.23;
            if(pause)this.burst=0;
            this.untilPop=pause?.32+.40*gap:.052+gap*gap*.057;
          }
        }
      }
      // Shaft acceleration ripples and weak cylinders disturb both the
      // spacing and energy of successive combustion events.
      this.shake*=this.decayWobble;
      const step=this.rpm*(1+this.lurch+this.shake)*this.count/(this.cycleSeconds*sr);
      this.rev+=step;
      if(this.rev>=this.period) {
        this.rev-=this.period;
        this.ignite(this.rev/step,cut,cranking);
      }
      // Model area under each valve lift with damped lowpasses and
      // independent runner reflections. The two side paths combine here.
      const l=this.left.read(), r=this.right.read(), inlet=this.port.read();
      this.a+=this.kPipe*(l-this.a);
      this.b+=this.kPipe*(r-this.b);
      this.outA+=this.kExit*(this.a-this.outA);
      this.outB+=this.kExit*(this.b-this.outB);
      this.manifold+=this.kIntake*(inlet-this.manifold);
      this.path+=this.kExit*(this.manifold-this.path);
      const a=this.outA-.47*this.runnerL.tick(this.outA,-.34);
      const b=this.outB-.47*this.runnerR.tick(this.outB,-.34);
      const raw=a+b;
      let x=raw+.31*this.crossover.tick(raw,.26);
      if(this.twoStroke) {
        const vacuum=this.diffuser.tick(raw,-.23);
        const compression=this.cone.tick(raw-.51*vacuum,.39);
        x+=this.bandGain*(.84*compression-.64*vacuum);
      }
      const charge=this.path+.44*this.plenum.tick(this.path,.21);
      const can=this.can.tick(x);
      const collector=this.throat.tick(x);
      const horn=this.horn.tick(.65*x+.35*charge);
      const airbox=this.neck.tick(charge);
      const flow=.077+load*.92;
      const induction=this.filling*flow*(charge*.29+airbox*.63);
      const differential=this.balancer?.read()||0;
      this.balance+=this.kBalance*(differential-this.balance);
      const breathing=this.bell.tick(this.balancer?this.balance:raw);
      const coupling=this.balanceGain*load*(this.twin?this.crossoverGain:1)+this.overrun*(1-load)*clamp((n-.22)*3.6);
      const backPressure=this.floor.tick(noise)*this.lowNoise*load*n;
      const depth=1+(1-load)*(.64+idle*.38)+.35*load*(1-n);
      const exhaust=.56*x+this.canWeight*depth*can+breathing*coupling+backPressure+.9*collector+horn*this.topGain*(.4+1.05*load)+induction;
      this.muffling+=this.kMuffler*(exhaust-this.muffling);
      this.body+=this.kBass*(this.muffling-this.body);
      this.shell+=this.kCabinet*(this.muffling+this.low*this.body-this.shell);
      this.heat+=this.kTail*(this.shell-this.heat);
      const pressure=this.clean.tick(this.heat);
      if(!cut) this.level+=this.kSlow*(pressure*pressure-this.level);
      this.gain+=this.kSlow*.54*(this.makeup-this.gain);
      const signal=pressure*this.gain;
      const drive=this.drive;
      const normalized=signal*(1+drive*.42)/Math.sqrt(1+drive*signal*signal);
      this.tickAmp*=this.decayTick;
      this.rattle*=this.decayImpact;
      this.noise+=this.kAir*(air-this.noise);
      const clatter=this.mechanism.tick(noise*(.018+this.tickAmp+.19*this.rattle));
      const rush=this.rush.tick(air);
      const hiss=this.hiss.tick(this.noise);
      const modulation=.48+Math.min(1.1,Math.abs(normalized));
      const turbulent=(rush*.16+hiss*.32)*flow*(.4+n*.75)*modulation*this.filling;
      const rasp=hiss*modulation*(.055+load*.29)*(1+this.camGain*.24);
      const rotor=this.rotary?1+idle*this.fluct*.52:1;
      const detail=this.grain*(clatter*.29+rasp)+turbulent;
      this.top+=this.kCabinet*(detail-this.top);
      const excitation=normalized*rotor+this.top*this.texture;
      const idleGain=this.idleGain+this.quiet*(n*.17);
      const loudness=(idleGain+load*(.35+.585*n))*(1+this.camGain*.065)*this.hardness;
      const dry=excitation*loudness*this.gate;
      this.diff+=this.kCabinet*(a-b-this.diff);
      let side=(this.diff*this.gain*.43+induction*this.gain*.1+clatter*.42)*loudness*this.gate;
      // Turbine inertia, compressor flutter and gear mesh are coupled to
      // shaft and manifold state. The hiss loses pitch as pressure falls.
      this.dump*=this.decayDump;
      this.flutter+=(10+this.dump*18)*dt;
      if(this.flutter>1)this.flutter-=1;
      const hissEnv=this.fan? .86+.14*Math.cos(tau*this.flutter):.76;
      const vent=this.bov.tick(air)*this.dump*hissEnv*(this.fan?1.34:.87);
      let boost=0;
      if(this.fan||this.blower||cranking) {
        const hz=cranking?328+this.rpm*.72:this.blower?this.rpm*.237:543+(m.whistle??3020)*this.spool;
        this.warp+=this.kSlow*(air-this.warp);
        this.turbine+=dt*Math.min(sr*.22,hz)*(1+this.warp*.18+this.shake);
        if(this.turbine>1)this.turbine-=1;
        const whirr=Math.sin(tau*this.turbine)+.21*Math.sin(2*tau*this.turbine+this.warp);
        boost=cranking?.023*(whirr+clatter)+.087*rush:this.blower?
          ((.005+.758*n*n+.32*load))*(whirr+.27*Math.sin(2*tau*this.turbine)+this.gears.tick(air)*1.55+.18*hiss):
          this.spool*(whirr*.062+hiss*.19)*(.12+.84*load+.61*this.dump);
      }
      // Afterburn drives the low shell modes and a much shorter broadband
      // crack. A shift sends a separate impulse through the driveline.
      this.sparks*=this.decayPop;
      this.snap*=this.decayClick;
      this.kick*=this.decayImpact;
      this.knock*=this.decayClick;
      this.impact*=this.decayImpact;
      const boom=this.growl.tick(noise*this.kick)*18+this.bang.tick(air*this.sparks)*13.5;
      const bark=this.crack.tick(noise*this.snap)*3.25;
      const shift=this.clack.tick(air*(this.impact+this.rattle*.33))*2.5+this.knock*clatter*.62;
      const motion=this.wind.tick(noise)*this.road*(this.bike?.088:.047);
      const fxSignal=boost+vent+boom+bark+shift+motion;
      const direct=dry+fxSignal;
      const closeL=this.wallL.tick(direct+side*.3,.23);
      const closeR=this.wallR.tick(direct-side*.3,.18);
      const late=this.back.tick((closeR+closeL)*.5,.47);
      const farL=this.roomL.tick(closeL+late*.6,.51);
      const farR=this.roomR.tick(closeR+late*.5,.54);
      this.roomMix+=this.kLoad*(fx.space-this.roomMix);
      const wet=this.roomMix;
      const mix=direct+(closeL+closeR)*(.113+wet*.11)+(farL+farR+late)*(.036+wet*.245);
      side=(side+(closeL-closeR)*.68)*this.width+(farL-farR)*(.066+wet*.22);
      // Keep long wavelengths centred for small speakers and mono capture.
      this.sideLP+=this.kBass*(side-this.sideLP);
      this.mid=mix*this.trim/(1+wet*.24);
      this.stereo=(side-this.sideLP*.82)*this.trim;
    }
  }

  const defaults=()=>({volume:.36,body:.6,edge:.42,mode:'sport',model:'six',rpm:0,
    throttle:0,cut:false,limiter:false,boost:0,speed:0,
    fx:{exhaust:'sport',intake:.62,valve:.85,space:0,pops:.55,cam:1,match:1,changes:1,turbo:0,start:1}});
  class Renderer {
    constructor(sr,seed=1001) {
      if(!Number.isFinite(sr)||sr<8000||sr>384000)throw new RangeError('Invalid sample rate');
      this.sr=sr;
      this.seed=seed;
      this.mix=0;
      this.fade=1;
      this.live=null;
      this.old=null;
      this.control=defaults();
      this.smooth=approach(.009,sr);
      this.crossfade=1/(sr*.042);
    }
    set(frame) {
      if(!this.live || frame.model!==this.live.key ||
          (frame.rpm && !this.control.rpm && !this.mix && !this.live.first)) {
        this.old=this.mix>.0001?this.live:null;
        this.oldFrame=this.control;
        this.fade=this.old?0:1;
        this.live=new Motor(this.sr,frame.model,++this.seed);
      }
      // A new press clears queued afterfire, including during the long
      // gaps between bursts. A transmission blip leaves the pedal at rest.
      if(frame.pedal>.46 && this.control.pedal<=.46)this.live.pops=0;
      this.control=frame;
    }
    event(kind,force) {
      if(kind==='start' && this.live && !this.live.first) {
        if(this.mix>.0001) {
          this.old=this.live;
          this.oldFrame=this.control;
          this.fade=0;
        }
        this.live=new Motor(this.sr,this.control.model,++this.seed);
      }
      this.live?.event(kind,force,this.control);
    }
    output(left,right) {
      const f=this.control;
      const goal=f.rpm>0?f.volume:0;
      for(let i=0;i<left.length;i++) {
        this.mix+=(goal-this.mix)*this.smooth;
        if(this.mix<.000001 && !goal)this.mix=0;
        if(!this.mix && !f.rpm) {
          this.old=null;
          left.fill(0,i);
          right.fill(0,i);
          return;
        }
        this.live.sample(f);
        let mid=this.live.mid,side=this.live.stereo;
        if(this.old) {
          this.old.sample(this.oldFrame);
          mid=this.old.mid+(mid-this.old.mid)*this.fade;
          side=this.old.stereo+(side-this.old.stereo)*this.fade;
          this.fade+=this.crossfade;
          if(this.fade>=1)this.old=null;
        }
        const gain=this.mix*.292;
        const a=(mid+side)*gain,b=(mid-side)*gain;
        // Smooth symmetric peak protection, near-linear at playback levels.
        left[i]=a/Math.sqrt(1+1.14*a*a);
        right[i]=b/Math.sqrt(1+1.14*b*b);
      }
    }
  }

  // The same file works as an ordinary script, an AudioWorklet module
  // and a standalone offline renderer. No network resources are loaded.
  if(typeof AudioWorkletProcessor!=='undefined' && typeof registerProcessor==='function') {
    class PulseMotor extends AudioWorkletProcessor {
      constructor() {
        super();
        this.renderer=new Renderer(sampleRate,Math.random()*2147483647|0);
        this.closed=false;
        this.port.onmessage=({data})=>{
          if(data.frame)this.renderer.set(data.frame);
          if(data.kind)this.renderer.event(data.kind,data.force);
          if(data.close)this.closed=true;
        };
      }
      process(_,outputs) {
        if(this.closed)return false;
        this.renderer.output(outputs[0][0],outputs[0][1]);
        return true;
      }
    }
    registerProcessor('pulse-motor-v3',PulseMotor);
    return;
  }
  const moduleURL=typeof document!=='undefined'?document.currentScript?.src:null;
  const worklets=new WeakMap();
  async function install(ctx) {
    if(!ctx.audioWorklet || typeof AudioWorkletNode==='undefined')return false;
    if(!worklets.has(ctx)) {
      const job=(async()=>{
        if(moduleURL && /^https?:/.test(moduleURL)) {
          try {await ctx.audioWorklet.addModule(moduleURL);return true;} catch {}
        }
        const code='('+pulseLibrary.toString()+')()';
        // Chrome treats a file page's blob: URL as an opaque origin.
        if(globalThis.location?.protocol==='file:') {
          try {
            await ctx.audioWorklet.addModule('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
            return true;
          } catch {}
        }
        const url=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
        try {await ctx.audioWorklet.addModule(url);return true;}
        finally {URL.revokeObjectURL(url);}
      })().catch(()=>false);
      worklets.set(ctx,job);
    }
    return worklets.get(ctx);
  }
  class PulseBench {
    static models=models;
    static offline(model='six',sampleRate=48000,seed=307) {
      const synth=new PulseBench(model);
      synth.dsp=new Renderer(sampleRate,seed);
      synth.backend='offline';
      synth.running=true;
      synth.render();
      return synth;
    }
    constructor(model='six') {
      const d=defaults();
      this.settings={volume:d.volume,body:d.body,edge:d.edge};
      this.fx=d.fx;
      this.mode=d.mode;
      this.frame={rpm:0,throttle:0,pedal:0};
      this.running=false;
      this.backend='idle';
      this.position=this.pedalPeak=this.peakTime=0;
      this.liftAt=-2;
      this.select(model);
    }
    async start() {
      if(!this.ctx && this.backend!=='offline')this.build(new AudioContext({latencyHint:'interactive'}));
      const ctx=this.ctx;
      this.running=true;
      try {
        if(ctx)await Promise.all([ctx.resume(),this.ready]);
      }catch(error) {
        if(this.ctx===ctx)this.running=false;
        throw error;
      }
      if(this.ctx===ctx && this.running) {
        this.render();
        this.trigger('start');
      }
    }
    stop() {
      this.running=false;
      this.pedalPeak=0;
      this.render();
      this.liftAt=-2;
    }
    async dispose() {
      this.stop();
      const old=this.ctx;
      this.node?.disconnect();
      if(this.node?.port) {
        this.node.port.postMessage({close:true});
        this.node.port.close();
      }else if(this.node)this.node.onaudioprocess=null;
      this.analyser?.disconnect();
      this.ctx=this.node=this.analyser=this.dsp=this.ready=null;
      this.backend='idle';
      if(old && old.state!=='closed')await old.close();
    }
    select(key) {
      profileFor(key);
      if(key===this.key)return;
      this.key=key;
      this.pedalPeak=0;
      this.liftAt=-2;
      this.render();
    }
    mix(changes) {
      const next={...this.settings};
      for(const key of Object.keys(next)) {
        if(changes[key]!==undefined)next[key]=range(changes[key]);
      }
      this.settings=next;
      this.render();
    }
    configure(changes={}) {
      const next={...this.fx};
      for(const k of Object.keys(next))if(changes[k]!==undefined)next[k]=changes[k];
      if(!['stock','sport','open'].includes(next.exhaust))throw new RangeError('Invalid exhaust');
      for(const k of ['intake','valve','space','pops','cam','match','changes','turbo','start'])next[k]=range(next[k]);
      this.fx=next;
      this.render();
    }
    get time() {
      return this.ctx?.currentTime??this.position;
    }
    trigger(kind,force=1) {
      if(!this.running || !['lift','up','down','pop','valve','failure','start'].includes(kind))return;
      force=range(force);
      if(kind==='lift'||kind==='valve')this.liftAt=this.time;
      if(this.dsp)this.dsp.event(kind,force);
      else this.node?.port.postMessage({kind,force});
    }
    update({rpm,throttle=0,pedal=throttle,model=this.key,cut=false,limiter=false,gear,speed=0,boost=0,event,mode=this.mode}) {
      const m=profileFor(model);
      if(!['sport','comfort','track'].includes(mode))throw new RangeError('Invalid driving mode');
      const previous=this.frame;
      // select() may already have changed this.key before the first
      // control frame for this vehicle arrives.
      const same=model===this.key && previous.model===model;
      this.frame={model,rpm:range(rpm,30000),throttle:range(throttle),pedal:range(pedal),cut:!!cut,
        limiter:!!limiter,gear,speed:range(speed,600),boost:range(boost)};
      if(!same)this.liftAt=-2;
      this.key=model;
      this.mode=mode;
      this.render();
      const now=this.time;
      const shift=same && previous.rpm>0 && gear>0 && previous.gear>0 && gear!==previous.gear;
      if(!rpm || !previous.rpm || !same || !this.running || cut || previous.cut || shift) {
        this.pedalPeak=this.frame.pedal;
        this.peakTime=now;
      }
      if(!rpm || !this.running)return;
      const fraction=clamp((same?previous.rpm:rpm)/m.limit);
      if(event && (event!=='lift'||now-this.liftAt>.25))this.trigger(event,Math.max(.5,fraction));
      if(shift && event!=='up' && event!=='down') {
        this.trigger(gear>previous.gear?'up':'down',Math.max(.38,fraction));
      }
      // Auto-blipping changes load independently of the driver's pedal.
      // Input devices can ramp down over many frames. Remember a short
      // peak so a 120 Hz pedal and a 20 Hz data stream get the same lift.
      if(this.frame.pedal>=this.pedalPeak) {
        this.pedalPeak=this.frame.pedal;
        this.peakTime=now;
      }
      const drop=this.pedalPeak-this.frame.pedal;
      if(!event && same && previous.rpm>0 && !shift && !cut && !previous.cut && fraction>.25 && now-this.liftAt>.3 &&
          ((drop>.27 && this.frame.pedal<.47) || previous.pedal-this.frame.pedal>.36)) {
        this.trigger('lift',fraction);
      }
      if(now-this.peakTime>.23 || now-this.liftAt<.25) {
        this.pedalPeak=this.frame.pedal;
        this.peakTime=now;
      }
    }
    build(ctx) {
      this.ctx=ctx;
      this.analyser=ctx.createAnalyser();
      this.analyser.fftSize=2048;
      this.analyser.connect(ctx.destination);
      this.ready=install(ctx).then(installed=>{
        if(this.ctx!==ctx)return;
        if(installed) {
          this.backend='worklet';
          this.node=new AudioWorkletNode(ctx,'pulse-motor-v3',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});
        }else{
          this.backend='script';
          this.dsp=new Renderer(ctx.sampleRate,Math.random()*2147483647|0);
          this.node=ctx.createScriptProcessor(1024,0,2);
          this.node.onaudioprocess=({outputBuffer})=>this.dsp.output(outputBuffer.getChannelData(0),outputBuffer.getChannelData(1));
        }
        this.node.connect(this.analyser);
        this.render();
      });
    }
    render() {
      if(!this.node&&!this.dsp)return;
      const frame={...this.frame,...this.settings,fx:this.fx,model:this.key,mode:this.mode,
        rpm:this.running?this.frame.rpm:0};
      if(this.dsp)this.dsp.set(frame);
      else this.node.port.postMessage({frame});
    }
    read(left,right) {
      if(this.backend!=='offline')throw new Error('Use PulseBench.offline() for direct rendering');
      if(!(left instanceof Float32Array)||!(right instanceof Float32Array)||left.length!==right.length||left===right)
        throw new TypeError('Expected two matching audio buffers');
      this.dsp.output(left,right);
      this.position+=left.length/this.dsp.sr;
    }
  }
  globalThis.PulseBench=PulseBench;
})();
