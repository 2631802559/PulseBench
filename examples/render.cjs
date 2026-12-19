// Generate a listening demo with the same public API used by the web page.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
require('../engine.js');
require('../drive.js');
const models=process.argv.slice(2);
const motorcycleDemo=models.length===1&&models[0]==='--moto';
const catalog=Object.keys(PulseBench.models);
if(motorcycleDemo)models.splice(0,1,...catalog.filter(key=>PulseBench.models[key].category==='moto'));
const rate=48000, step=rate/60, seconds=models.some(key=>PulseBench.models[key]?.category==='moto')?16:14;
if(!models.length)models.push('eight','turbo5','flat4T','flatplane8');
if(models.some(k=>!Object.hasOwn(PulseBench.models,k))||models.length>catalog.length) {
  throw Error('Choose up to '+catalog.length+' models from '+catalog.join(', '));
}
const frames=seconds*rate*models.length;
const wav=Buffer.alloc(44+frames*4);
wav.write('RIFF',0);
wav.writeUInt32LE(wav.length-8,4);
wav.write('WAVEfmt ',8);
wav.writeUInt32LE(16,16);
wav.writeUInt16LE(1,20);
wav.writeUInt16LE(2,22);
wav.writeUInt32LE(rate,24);
wav.writeUInt32LE(rate*4,28);
wav.writeUInt16LE(4,32);
wav.writeUInt16LE(16,34);
wav.write('data',36);
wav.writeUInt32LE(frames*4,40);
const left=new Float32Array(step),right=new Float32Array(step);
let pos=44,peak=0;
for(const [index,key] of models.entries()){
  const synth=PulseBench.offline(key,rate,1203+index);
  const sim=new DriveSim(key);
  synth.mix({volume:.84});
  synth.trigger('start');
  let release=0;
  const events=[];
  for(let frame=0;frame<60*seconds;frame++){
    const t=frame/60;
    if(!release&&(sim.kmh>=(sim.bike?sim.demoSpeed:120)||t>=(sim.bike?8.4:7.1))){
      release=t;
      events.push('lift@'+t.toFixed(2));
    }
    const throttle=release?0:Math.min(1,Math.max(0,(t-1.1)*2));
    const brake=release&&t>release+1.58?.84:0;
    sim.step(1/60,{throttle,brake});
    const data=sim.frame();
    synth.update(data);
    for(const e of sim.drain()){
      if(e.type==='up'||e.type==='down')events.push(e.type+'@'+e.time.toFixed(2));
    }
    if(frame===(seconds-1)*60)synth.stop();
    synth.read(left,right);
    for(let i=0;i<step;i++){
      peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]));
      wav.writeInt16LE(Math.round(left[i]*32767),pos);
      wav.writeInt16LE(Math.round(right[i]*32767),pos+2);
      pos+=4;
    }
  }
  if(sim.bike)assert(events.some(e=>e.startsWith('up@'))&&events.some(e=>e.startsWith('down@')),key+' no shift');
  assert(sim.v===0&&release>0,key+' did not stop');
  console.log(index*seconds+' s',key,Math.round(sim.peak)+' km/h',events.join(' '));
}
assert(pos===wav.length && peak>.05 && peak<1);
const out=path.join(__dirname,motorcycleDemo?'motorcycles.wav':process.argv.length>2?'custom.wav':'drive.wav');
fs.writeFileSync(out,wav);
console.log(out,frames/rate+' s',rate+' Hz, stereo, peak '+(20*Math.log10(peak)).toFixed(1)+' dBFS');
