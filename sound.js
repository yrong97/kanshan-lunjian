/* 看山论剑 · 声音模块。默认静音；用户点「开声音」后才加载音频（满足手机浏览器要求，也不拖慢首屏）。
   12-03 改：音效改用 <audio> 播放——原来用 fetch 读 wav，页面双击本地打开（file://）时会被浏览器拦下，音效全哑。 */
(function(){
  const D="素材/声音/", FX={stamp:"sfx_stamp.wav",clash:"sfx_clash.wav",paper:"sfx_paper.wav",ding:"sfx_ding.wav"};
  const VOL={stamp:.8,clash:.8,paper:.5,ding:.8};
  let on=false, bgm=null, fx=null;
  function load(){
    if(fx) return; fx={};
    Object.keys(FX).forEach(k=>{ const a=new Audio(D+FX[k]); a.preload="auto"; a.volume=VOL[k]; fx[k]=a; });
    bgm=new Audio(D+"bgm_guqin_xiao.m4a"); bgm.loop=true; bgm.volume=0.28;
  }
  function set(v){
    on=v; const b=document.getElementById("snd");
    if(v){ load(); bgm.play().catch(()=>{}); } else if(bgm) bgm.pause();
    if(b){ const sp=b.querySelector("span"); if(sp) sp.textContent=v?"声音：开":"开声音"; else b.textContent=v?"🔊 声音：开":"🔇 开声音";
      b.classList.toggle("on",v); b.setAttribute("aria-pressed",v); }
    try{ localStorage.setItem("ksjl_snd",v?"1":"0"); }catch(e){}
  }
  window.SND={
    toggle(){ set(!on); return on; },
    play(n){ if(!on||!fx||!fx[n]) return; const a=fx[n].cloneNode(); a.volume=VOL[n]; a.play().catch(()=>{}); }
  };
})();
