/* Pemutar live realtime (MP4 dari relay go2rtc) untuk web CCTV. Semua kamera di CCTV_CHANNELS punya jalur ini;
   HLS dari pembaca QR hanya ada untuk kamera yang dibacanya. Versi MKR: lib/cctv/realtimePlayer.ts. */
window.CctvRealtime=(()=>{
 const Source=window.ManagedMediaSource||window.MediaSource;
 // iPhone hanya punya ManagedMediaSource, dan H.265 dari DVR tampil rusak di sana.
 const hevc=Boolean(window.MediaSource?.isTypeSupported('video/mp4; codecs="hvc1.1.6.L153.B0"'));
 const join=(a,b)=>{const out=new Uint8Array(a.length+b.length);out.set(a);out.set(b,a.length);return out;};
 /** Mulai memutar. Janji selesai saat gambar pertama siap; ended() dipanggil kalau siaran putus sesudahnya. */
 function play(video,id,ended){
  const control=new AbortController();let stopped=false,url=null;
  const stop=()=>{if(stopped)return;stopped=true;control.abort();if(url){video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}};
  const lost=()=>{if(!stopped){stop();ended();}};
  const ready=(async()=>{
   const timer=setTimeout(()=>control.abort(),12000);
   try{
    const reply=await fetch(`/cameras/${id}/realtime${hevc?'':'?codec=h264'}`,{signal:control.signal,cache:'no-store'});
    const type=reply.headers.get('content-type')||'',codec=/codecs="([^"]+)"/.exec(type)?.[1];
    if(!reply.ok||!codec||!Source?.isTypeSupported(`video/mp4; codecs="${codec}"`))throw Error('Siaran belum tersedia');
    const reader=reply.body.getReader(),source=new Source();
    if(Source===window.ManagedMediaSource)video.disableRemotePlayback=true;
    url=URL.createObjectURL(source);video.src=url;
    await new Promise(done=>source.addEventListener('sourceopen',done,{once:true}));
    const buffer=source.addSourceBuffer(`video/mp4; codecs="${codec}"`);let queue=new Uint8Array(0),first;
    const shown=new Promise(done=>first=done);
    const pump=()=>{
     if(stopped||buffer.updating||source.readyState!=='open')return;
     const seen=buffer.buffered;
     if(seen.length){
      first();const end=seen.end(seen.length-1);
      if(end-video.currentTime>1.5||video.currentTime<seen.start(0))video.currentTime=Math.max(seen.start(seen.length-1),end-0.4);
      if(video.currentTime-seen.start(0)>12){buffer.remove(0,video.currentTime-6);return;}
     }
     if(queue.length){const next=queue;queue=new Uint8Array(0);try{buffer.appendBuffer(next);}catch{lost();}}
    };
    buffer.addEventListener('updateend',pump);
    (async()=>{try{for(;;){const {value,done}=await reader.read();if(done)break;queue=join(queue,value);pump();}}catch{/* putus */}lost();})();
    await Promise.race([shown,new Promise((_,no)=>control.signal.addEventListener('abort',()=>no(Error('Siaran berhenti'))))]);
    await video.play().catch(()=>{});
   }catch(error){stop();throw error;}finally{clearTimeout(timer);}
  })();
  return {ready,stop};
 }
 // Tanpa H.265, server mengubah video tiap kamera, jadi yang diputar bersamaan lebih sedikit.
 return {play,supported:Boolean(Source),limit:hevc?6:3};
})();
