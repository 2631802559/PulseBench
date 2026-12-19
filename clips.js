'use strict';
(()=>{
  let db=null,clip=null,recording=null,busy=false,audition=null,video=null,started=0,timer;
  const report=text=>localText('clipStatus',text);
  const timeText=seconds=>String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  const name=()=>$('clipName').value.trim().replace(/[\\/:*?"<>|]/g,'_')||'PulseBench';
  function openDB(){
    if(!db) db=new Promise((resolve,reject)=>{
      const req=indexedDB.open('PulseBenchClips',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('clips',{keyPath:'id',autoIncrement:true});
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>resolve(req.result);
    });
    return db;
  }
  async function access(fn) {
    const database=await openDB();
    return new Promise((resolve,reject)=>{
      const tx=database.transaction('clips','readwrite');
      const request=fn(tx.objectStore('clips'));
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=tx.onerror=()=>reject(tx.error);
    });
  }
  function setButtons() {
    $('record').disabled=!!(busy||video||audition);
    localText($('record'),recording?'结束录音':'开始录音');
    $('recordLabel').classList.toggle('live',!!recording);
    localText($('recordLabel'),recording?'录制中':'录音');
    $('editClip').hidden=!!recording||!clip;
    localText($('listen'),audition?'停止播放':'试听');
    for(const el of all('#editClip button,#editClip input,#editClip select,#myClips button'))
      el.disabled=!!(busy||recording||video||audition&&el!==$('listen'));
  }
  async function library() {
    const root=$('myClips');
    root.replaceChildren();
    try {
      const keys=await access(store=>store.getAllKeys());
      if(!keys.length)localText(root,'暂无保存的片段');
      for(const id of keys.reverse()) {
        const data=await access(store=>store.get(id));
        if(!data)continue;
        const row=document.createElement('div');
        row.className='row';
        const open=document.createElement('button'),remove=document.createElement('button');
        open.className='lead';
        open.textContent=data.name+' · '+data.duration.toFixed(2)+' s';
        open.onclick=async()=>{
          try{
            const context=await audioContext();
            const buffer=await context.decodeAudioData(await data.blob.arrayBuffer());
            loadClip(buffer,data.name);
            report('已载入片段');
          }catch{report('无法载入片段');}
        };
        localText(remove,'删除');
        remove.onclick=async()=>{
          if(!confirm(translation('删除')+'「'+data.name+'」？'))return;
          try{await access(store=>store.delete(id));row.remove();if(!root.childElementCount)library();}
          catch{report('删除失败');}
        };
        row.append(open,remove);
        root.append(row);
      }
      setButtons();
    }catch{localText(root,'浏览器存储不可用，仍可下载 WAV');}
  }
  async function audioContext() {
    if(!synth.ctx)synth.build(new AudioContext({latencyHint:'interactive'}));
    await synth.ctx.resume();
    return synth.ctx;
  }
  function loadClip(buffer,title) {
    clip=buffer;
    $('clipName').value=title;
    const length=Math.floor(buffer.duration*100)/100;
    for(const id of ['from','to']){
      $(id).max=length;
      $(id).value=id==='from'?0:length;
    }
    $('clock').textContent=timeText(Math.floor(length));
    drawClip();
    setButtons();
  }
  function discardVideo(){
    const a=$('movieLink');
    if(a.hasAttribute('href'))URL.revokeObjectURL(a.href);
    a.removeAttribute('href');
    a.hidden=true;
  }
  function drawClip() {
    discardVideo();
    const c=$('clipWave'),pen=c.getContext('2d'),points=clip.getChannelData(0);
    const other=clip.numberOfChannels>1?clip.getChannelData(1):points;
    const start=+$('from').value/clip.duration*c.width,end=+$('to').value/clip.duration*c.width;
    const step=Math.max(1,Math.floor(points.length/c.width));
    pen.clearRect(0,0,c.width,c.height);
    pen.fillStyle='#ff692d24';
    pen.fillRect(start,0,end-start,c.height);
    for(let i=0;i<c.width;i++) {
      let peak=0;
      for(let j=i*step;j<Math.min((i+1)*step,points.length);j++)peak=Math.max(peak,Math.abs(points[j]),Math.abs(other[j]));
      const h=1+Math.min(c.height-2,peak*210);
      pen.fillStyle=i>=start && i<=end?$('accent').value:'#596363';
      pen.fillRect(i,(c.height-h)/2,1,h);
    }
    for(const id of ['from','to']){
      paint($(id));
      $(id).nextElementSibling.textContent=Number($(id).value).toFixed(2)+' s';
    }
  }
  $('from').oninput=()=>{$('from').value=Math.min(+$('from').value,+$('to').value-.05);drawClip();};
  $('to').oninput=()=>{$('to').value=Math.max(+$('from').value+.05,+$('to').value);drawClip();};
  $('accent').oninput=drawClip;
  $('art').onchange=$('clipName').oninput=discardVideo;
  function selection() {
    const rate=clip.sampleRate;
    const a=Math.round(+$('from').value*rate),b=Math.round(+$('to').value*rate);
    const channels=[];
    for(let ch=0;ch<clip.numberOfChannels;ch++){
      const samples=clip.getChannelData(ch).slice(a,b);
      const fade=Math.min(Math.floor(rate*.004),Math.floor(samples.length/2));
      for(let i=0;i<fade;i++){samples[i]*=i/fade;samples[samples.length-1-i]*=i/fade;}
      channels.push(samples);
    }
    return {rate,channels,length:channels[0].length};
  }
  function waveFile() {
    const {channels,rate,length}=selection();
    const stride=2*channels.length;
    const bytes=new ArrayBuffer(44+length*stride),data=new DataView(bytes);
    const label=(index,str)=>{for(let i=0;i<str.length;i++)data.setUint8(index+i,str.charCodeAt(i));};
    label(0,'RIFF');data.setUint32(4,bytes.byteLength-8,true);label(8,'WAVEfmt ');
    data.setUint32(16,16,true);data.setUint16(20,1,true);data.setUint16(22,channels.length,true);
    data.setUint32(24,rate,true);data.setUint32(28,rate*stride,true);data.setUint16(32,stride,true);data.setUint16(34,16,true);
    label(36,'data');data.setUint32(40,length*stride,true);
    let pos=44;
    for(let i=0;i<length;i++){
      for(let ch=0;ch<channels.length;ch++){
        const sample=Math.max(-1,Math.min(1,channels[ch][i]));
        data.setInt16(pos,Math.round(sample*(sample<0?32768:32767)),true);
        pos+=2;
      }
    }
    return new Blob([bytes],{type:'audio/wav'});
  }
  $('wav').onclick=()=>download(waveFile(),name()+'.wav');
  $('saveClip').onclick=async()=>{
    try {
      await access(store=>store.add({name:name(),blob:waveFile(),duration:+$('to').value- +$('from').value}));
      report('剪辑已保存到本机');
      library();
    }catch{report('空间不足或本地存储不可用，可下载 WAV');}
  };
  $('share').onclick=async()=>{
    const files=[new File([waveFile()],name()+'.wav',{type:'audio/wav'})];
    try {
      if(navigator.canShare?.({files}))await navigator.share({files,title:name()});
      else {download(files[0],files[0].name);report('当前浏览器仅支持下载后分享');}
    }catch(e){if(e.name!=='AbortError')report('分享失败，请先下载 WAV');}
  };
  async function player() {
    const context=await audioContext();
    const {rate,channels,length}=selection();
    const buf=context.createBuffer(channels.length,length,rate);
    channels.forEach((samples,ch)=>buf.copyToChannel(samples,ch));
    const source=context.createBufferSource();
    source.buffer=buf;
    return source;
  }
  function endListening(){
    if(!audition)return;
    audition.onended=null;
    audition.stop();
    audition.disconnect();
    audition=null;
    if(synth.ctx)synth.analyser.connect(synth.ctx.destination);
    setButtons();
  }
  $('listen').onclick=async()=>{
    if(audition)return endListening();
    try{
      audition=await player();
      const context=audition.context;
      synth.analyser.disconnect(context.destination);
      audition.connect(context.destination);
      audition.onended=endListening;
      audition.start();
      setButtons();
    }catch{endListening();report('无法播放片段');}
  };
  const tapCode="class Recorder extends AudioWorkletProcessor{process(ins){if(ins[0]?.length)this.port.postMessage(ins[0]);return true;}} registerProcessor('pulse-recorder',Recorder);";
  let registered=null;
  async function begin() {
    busy=true;
    setButtons();
    try{
      if(!await startEngine())return;
      const context=synth.ctx;
      const blocks=[];
      const append=samples=>{if(recording?.blocks===blocks && samples[0]?.length)blocks.push(samples);};
      let tap;
      if(context.audioWorklet) {
        try {
          if(registered!==context){
            const url=served?'recorder.js':'data:text/javascript;charset=utf-8,'+encodeURIComponent(tapCode);
            await context.audioWorklet.addModule(url);
            registered=context;
          }
          tap=new AudioWorkletNode(context,'pulse-recorder',{channelCount:2,channelCountMode:'explicit'});
          tap.port.onmessage=e=>append(e.data);
        }catch{tap=null;}
      }
      if(!tap) {
        tap=context.createScriptProcessor(2048,2,1);
        tap.onaudioprocess=({inputBuffer})=>append([inputBuffer.getChannelData(0).slice(),inputBuffer.getChannelData(1).slice()]);
      }
      if(!active)return;
      synth.analyser.connect(tap);
      tap.connect(context.destination);
      recording={blocks,tap,title:carTitle(sim.car)};
      started=performance.now();
      $('clock').textContent='00:00';
      timer=setInterval(()=>{
        const time=Math.floor((performance.now()-started)/1000);
        $('clock').textContent=timeText(time);
        if(time>=90)finish();
      },200);
      report('正在录制，可关闭面板继续驾驶。熄火会结束录制。');
    }catch{report('录制失败，请检查浏览器音频功能');}
    finally{busy=false;setButtons();}
  }
  function finish(){
    if(!recording)return;
    const {blocks,tap,title}=recording;
    recording=null;
    clearInterval(timer);
    synth.analyser.disconnect(tap);
    tap.disconnect();
    if(tap.port)tap.port.close();
    else tap.onaudioprocess=null;
    const context=synth.ctx,rate=context.sampleRate;
    const length=Math.min(rate*90,blocks.reduce((n,b)=>n+b[0].length,0));
    if(length<rate*.1){report('录音过短，请重试');setButtons();return;}
    const buffer=context.createBuffer(2,length,rate);
    const left=buffer.getChannelData(0),right=buffer.getChannelData(1);
    let index=0;
    for(const pair of blocks){
      if(index>=length)break;
      left.set(pair[0].subarray(0,length-index),index);
      right.set((pair[1]||pair[0]).subarray(0,length-index),index);
      index+=pair[0].length;
    }
    loadClip(buffer,title+' '+new Date().toTimeString().slice(0,8).replaceAll(':','-'));
    report('录制完成，调整起点和终点后可以试听或保存。');
    if(!$('clips').open)toast('已录制，打开录音面板可剪辑');
  }
  $('record').onclick=()=>recording?finish():begin();
  events.addEventListener('stopping',finish);
  events.addEventListener('show:clips',library);
  $('clips').addEventListener('close',endListening);
  function videoFrame(canvas,analyser,t,duration,title) {
    const pen=canvas.getContext('2d'),color=$('accent').value;
    pen.fillStyle='#151819';pen.fillRect(0,0,960,540);
    pen.fillStyle=color;pen.font='bold 28px Arial';pen.fillText('PulseBench',56,72);
    pen.fillStyle='white';pen.font='bold 42px Arial';pen.fillText(title,56,134,843);
    const line=$('art').value==='line';
    pen.fillStyle=pen.strokeStyle=color;
    if(line){
      const data=new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(data);
      pen.beginPath();
      data.forEach((v,i)=>pen.lineTo(56+i*848/data.length,305-123*Math.tanh(3*v)));
      pen.lineWidth=3;
      pen.stroke();
    }else{
      const data=new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      for(let i=0;i<61;i++){
        const h=4+data[Math.round(Math.pow(i/60,2)*220)]*.94;
        pen.fillRect(56+14*i,426-h,9,h);
      }
    }
    pen.fillStyle='#484d4c';pen.fillRect(56,480,848,4);
    pen.fillStyle=color;pen.fillRect(56,480,848*Math.min(1,t/duration),4);
  }
  $('movie').onclick=async()=>{
    if(video)return;
    if(!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream)return report('此浏览器不支持视频导出');
    discardVideo();
    busy=true;
    setButtons();
    let stream,source;
    try{
      source=await player();
      const canvas=document.createElement('canvas'),ctx=source.context,title=name(),chunks=[];
      canvas.width=960;canvas.height=540;
      const analyser=ctx.createAnalyser(),dest=ctx.createMediaStreamDestination();
      analyser.fftSize=1024;
      source.connect(analyser).connect(dest);
      stream=canvas.captureStream(30);
      stream.addTrack(dest.stream.getAudioTracks()[0]);
      const format=['video/webm;codecs=vp8,opus','video/webm','video/mp4'].find(m=>MediaRecorder.isTypeSupported(m));
      const recorder=new MediaRecorder(stream,format?{mimeType:format}:{});
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      const result=new Promise((resolve,reject)=>{
        recorder.onerror=reject;
        recorder.onstop=resolve;
      });
      const duration=source.buffer.duration;
      video=recorder;
      const begin=ctx.currentTime+.1;
      function render(){
        if(video!==recorder)return;
        const t=Math.max(0,ctx.currentTime-begin);
        videoFrame(canvas,analyser,t,duration,title);
        report('生成视频 '+Math.min(100,Math.round(100*t/duration))+'%');
        requestAnimationFrame(render);
      }
      // Request periodic chunks so even short clips flush encoded frames
      // instead of producing just a container header on stop.
      recorder.start(250);
      render();
      stream.getVideoTracks()[0].requestFrame?.();
      source.onended=()=>setTimeout(()=>{
        if(recorder.state!=='inactive')recorder.stop();
      },150);
      source.start(begin);
      await result;
      const blob=new Blob(chunks,{type:recorder.mimeType});
      if(blob.size<1024)throw Error('Missing recorded frames');
      const link=$('movieLink');
      link.download=title+(blob.type.startsWith('video/mp4')?'.mp4':'.webm');
      link.href=URL.createObjectURL(blob);
      link.hidden=false;
      report('视频已生成');
    }catch{report('视频生成失败，请使用新版 Chrome 或 Edge');}
    finally{
      video=null;
      busy=false;
      source?.disconnect();
      stream?.getTracks().forEach(t=>t.stop());
      setButtons();
    }
  };
})();
