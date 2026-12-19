'use strict';
// Audible behavior checks. Run with Node, without a browser or audio device.
const assert=require('node:assert/strict');
require('../engine.js');
require('../drive.js');
const make=(model='eight',rate=48000,seed=91031)=>PulseBench.offline(model,rate,seed);
function block(synth,seconds,rate=48000) {
  const left=new Float32Array(Math.round(rate*seconds)),right=new Float32Array(left.length);
  synth.read(left,right);
  let sum=0,side=0,bias=0,peak=0;
  for(let i=0;i<left.length;i++){
    const mid=(left[i]+right[i])*.5;
    sum+=mid*mid;
    bias+=mid;
    side+=(left[i]-right[i])**2;
    peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]));
  }
  assert(Number.isFinite(peak)&&peak<1,synth.key+' invalid peak '+peak);
  return {left,right,rms:Math.sqrt(sum/left.length),side:Math.sqrt(side/left.length),
          bias:bias/left.length,peak};
}
function difference(a,b){
  let energy=0;
  for(let i=0;i<a.length;i++)energy+=(a[i]-b[i])**2;
  return Math.sqrt(energy/a.length);
}
const rates=[44100,48000,96000];
const entries=Object.entries(PulseBench.models);
const moments=[];
for(const [key,model] of entries){
  const levels=[];
  for(const rate of rates){
    const synth=make(key,rate);
    synth.mix({volume:.86});
    assert.equal(block(synth,.03,rate).peak,0);
    synth.update({rpm:model.idle});
    block(synth,.42,rate);
    const idle=block(synth,.32,rate);
    assert(idle.rms>.001,key+' silent idle');
    synth.update({rpm:model.limit*.82,throttle:1,gear:2,speed:92});
    block(synth,.38,rate);
    const pull=block(synth,.36,rate);
    assert(pull.rms>idle.rms*3,key+' low dynamic range');
    assert(pull.side>.003,key+' missing stereo');
    assert(Math.abs(pull.bias)<pull.rms*.12,key+' DC offset');
    const half=pull.left.length>>1;
    assert(difference(pull.left.subarray(0,half),pull.left.subarray(half))>.005,key+' repeating waveform');
    levels.push(pull.rms);
    synth.mix({body:1,edge:1,volume:1});
    synth.configure({space:1,intake:1,exhaust:'open',pops:1,turbo:1});
    synth.update({rpm:model.limit,throttle:1,gear:2,speed:260,limiter:true,mode:'track'});
    synth.trigger('pop');
    synth.trigger('valve');
    assert(block(synth,.25,rate).rms>.008);
    synth.stop();
    block(synth,.2,rate);
    assert.equal(block(synth,.02,rate).peak,0,key+' stuck after stop');
  }
  assert(Math.max(...levels)/Math.min(...levels)<1.45,key+' level depends on sample rate');
  moments.push(levels);
}
console.log(moments.length+' engines at '+rates.join(', ')+' Hz passed');
// Observe actual firing times while rendering at a constant 4800 RPM.
// One revolution takes 600 samples at 48 kHz. Include wraparound to
// cylinder one and allow a few samples of crankshaft irregularity.
const intervals={
  moto125:[720],moto2T:[360],moto450:[720],moto180:[180,540],moto270:[270,450],
  motoV2:[315,405],motoBoxer:[360,360],motoTriple:[240,240,240],
  motoI4:[180,180,180,180],motoCross:[270,180,90,180],motoV4:[90,200,90,340],
  motoSix:[120,120,120,120,120,120]
};
for(const [key,angles] of Object.entries(intervals)){
  const synth=make(key);
  synth.update({rpm:4800,throttle:.7});
  const motor=synth.dsp.live,times=[];
  const sample=motor.sample.bind(motor),ignite=motor.ignite.bind(motor);
  let clock=0;
  motor.sample=f=>{clock++;sample(f);};
  motor.ignite=(...args)=>{times.push(clock);ignite(...args);};
  block(synth,.25);
  assert(times.length>8*angles.length,key+' missing combustion cycles');
  for(let i=1;i<times.length;i++){
    const measured=times[i]-times[i-1],target=600*angles[(i-1)%angles.length]/360;
    assert(Math.abs(measured-target)<=3,key+' interval '+i+' got '+measured+' expected '+target);
  }
}
console.log('12 motorcycle firing patterns passed');
// A new engine can enter at another gear and pedal position. Only
// subsequent changes within that engine should produce shift effects.
for(const select of [false,true]){
  const synth=make('eight'),events=[];
  synth.update({rpm:6000,gear:3,throttle:1});
  block(synth,.1);
  synth.trigger=kind=>events.push(kind);
  if(select)synth.select('motoI4');
  synth.update({model:'motoI4',rpm:7600,gear:2,throttle:0});
  assert.deepEqual(events,[],'spurious event on model change');
  synth.update({rpm:6200,gear:3,throttle:.8});
  assert.deepEqual(events,['up']);
}
const fired=[];
const sim=new DriveSim('turbo5'),motor=make('turbo5');
const trigger=motor.trigger.bind(motor);
motor.trigger=(kind,force)=>{fired.push(kind);trigger(kind,force);};
for(let frame=0;frame<870;frame++){
  const time=frame/60;
  sim.step(1/60,{throttle:time<5.6?1:0,brake:time>7.2?.9:0});
  motor.update(sim.frame());
  block(motor,1/60);
}
assert(fired.includes('up')&&fired.includes('down'),fired.join(','));
assert.equal(fired.filter(kind=>kind==='lift').length,1,'ghost lift after automatic blip');
assert.equal(sim.v,0);
for(const fps of [20,60,120]){
  const synth=make('turbo4'),events=[];
  const fire=synth.trigger.bind(synth);
  synth.trigger=(kind,force)=>{events.push(kind);fire(kind,force);};
  for(let frame=0;frame<fps;frame++){
    synth.update({rpm:5100,gear:3,throttle:Math.max(0,Math.min(1,(.62-frame/fps)*4.5))});
    block(synth,1/fps);
  }
  assert.deepEqual(events,['lift'],'smooth lift at '+fps+' Hz');
}
function effect(kind,options={}) {
  const synth=make('turbo5');
  synth.configure(options);
  synth.update({rpm:5100,throttle:kind==='down'?0:.94,gear:3});
  block(synth,.43);
  if(kind==='lift')synth.update({rpm:4850,throttle:0,gear:3});
  else synth.trigger(kind);
  return block(synth,.45);
}
for(const [kind,control] of [['valve','valve'],['lift','pops'],['up','changes'],['down','match']]){
  const on=effect(kind,{[control]:1}),off=effect(kind,{[control]:0});
  assert(difference(on.left,off.left)>.0007,kind+' does not respond to '+control);
  if(kind==='down')assert(on.rms>off.rms*1.3,'inaudible blip');
}
// Separate the release from afterfire. Measure actual ignition events,
// removing random jitter only when comparing different sample clocks.
function overrun(rpm,rate=48000,{pops=.55,press=false,steady=false,valve=.85}={}) {
  const synth=make('eight',rate);
  synth.configure({valve});
  synth.update({rpm,throttle:1,gear:3});
  block(synth,.45,rate);
  const motor=synth.dsp.live,times=[];
  const sample=motor.sample.bind(motor),pop=motor.pop.bind(motor);
  if(steady)motor.random=()=>0;
  let clock=0;
  motor.sample=f=>{clock++;sample(f);};
  motor.pop=power=>{times.push(clock/rate);pop(power);};
  synth.update({rpm,throttle:0,gear:3});
  // Apply the switch after lift so both takes use the same noise stream
  // and the muted take must cancel an already queued event.
  synth.configure({pops});
  const release=block(synth,120/rpm,rate);
  if(press)synth.update({rpm,throttle:.82,gear:3});
  const tail=block(synth,.85,rate);
  return {release,tail,times};
}
const rpm=5600;
const live=overrun(rpm),quiet=overrun(rpm,48000,{pops:0});
assert(live.times.length>=2 && live.times[0]>120/rpm,'no separate release and afterfire');
assert.deepEqual(quiet.times,[],'afterfire disabled');
assert.deepEqual(overrun(rpm,48000,{press:true}).times,[],'afterfire on renewed throttle');
assert.deepEqual(overrun(1200).times,[],'afterfire near idle');
assert(difference(live.release.left,quiet.release.left)<.00001,'afterfire masks the release');
assert(difference(live.release.left,overrun(rpm,48000,{valve:0}).release.left)>.0007,'missing vent');
assert(difference(live.tail.left,quiet.tail.left)>.01,'inaudible afterfire');
const bursts=rates.map(rate=>overrun(rpm,rate,{steady:true}).times);
for(const times of bursts){
  assert(times.length>=2 && times.length===bursts[0].length,'inconsistent burst size');
  times.forEach((t,i)=>assert(Math.abs(t-bursts[0][i])<.001,'afterfire depends on sample rate'));
}
const slow=overrun(2800,48000,{steady:true}).times;
assert(slow.length && slow[0]>bursts[0][0] && slow.length<bursts[0].length,'afterfire ignores RPM');
const cut=make();
cut.update({rpm:5200,throttle:.94});
block(cut,.4);
const before=block(cut,.25);
cut.update({rpm:5200,throttle:.94,cut:true});
block(cut,.21);
assert(block(cut,.23).rms<before.rms*.3,'fuel cut');
cut.select('flat4T');
cut.update({rpm:4200,throttle:.88});
block(cut,.24);
cut.trigger('failure');
block(cut,.26);
const failed=block(cut,.25);
cut.configure({start:0});
cut.trigger('start');
block(cut,.36);
assert(block(cut,.26).rms>failed.rms*3,'restart with ignition sound disabled');
cut.mix({volume:0});
cut.trigger('pop');
block(cut,.5);
assert.equal(block(cut,.15).peak,0);
cut.update({rpm:0});
cut.mix({volume:.7});
assert.equal(block(cut,.12).peak,0);
assert.throws(()=>cut.update({rpm:NaN}));
assert.throws(()=>cut.select('missing'));
assert.throws(()=>make('eight',0));
assert.throws(()=>cut.read(new Float32Array(4),new Float32Array(5)));
console.log('Shifts, lift, events, fuel cut, mute, engine switch and restart passed');
