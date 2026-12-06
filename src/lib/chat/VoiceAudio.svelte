<script lang="ts">
  import {onMount,tick} from 'svelte';
  import {tr as i18n} from '$lib/i18n/language';
  import ChatIcon from './ChatIcon.svelte';
  import AudioWaveform from './AudioWaveform.svelte';
  import {audioClock,type VoiceInfo} from './voice-presentation';
  import {claimAudioFocus,watchAudioFocus} from './audio-focus';
  let {load,src='',info,title='',disabled=false}:{load?:()=>Promise<{bytes:Uint8Array;mime:string}>;src?:string;info?:VoiceInfo;title?:string;disabled?:boolean}=$props();
  let host:HTMLDivElement,audio=$state<HTMLAudioElement>(),url=$state(''),loading=$state(false),failed=$state(false),playing=$state(false),current=$state(0),duration=$state(0);
  const length=$derived(duration||info?.duration||0);
  let alive=true,blobUrl='';
  async function prepare(){
    if(src||url||loading||!load)return;loading=true;failed=false;
    try{const media=await load();if(alive){blobUrl=URL.createObjectURL(new Blob([media.bytes as BlobPart],{type:media.mime}));url=blobUrl;}}
    catch{if(alive)failed=true;}finally{if(alive)loading=false;}
  }
  async function toggle(){if(disabled)return;if(playing){audio?.pause();return;}await prepare();await tick();try{await audio?.play();}catch{failed=true;}}
  function seek(e:MouseEvent){if(disabled||!audio||!length)return;const rect=e.currentTarget instanceof HTMLElement?e.currentTarget.getBoundingClientRect():null;if(rect)audio.currentTime=Math.max(0,Math.min(length,(e.clientX-rect.left)/rect.width*length));}
  onMount(()=>{alive=true;const stop=watchAudioFocus(()=>audio);const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))void prepare();});observer.observe(host);return()=>{alive=false;stop();observer.disconnect();audio?.pause();if(blobUrl)URL.revokeObjectURL(blobUrl);};});
  export function pause(){audio?.pause();}
</script>
<div class="voice-audio" bind:this={host} aria-label={title||$i18n.text('Голосовое сообщение')}>
  <audio bind:this={audio} src={src||url||undefined} preload="metadata" onplay={()=>{playing=true;failed=false;if(audio)claimAudioFocus(audio);}} onpause={()=>playing=false} onended={()=>{playing=false;current=0;}}
    ontimeupdate={e=>current=e.currentTarget.currentTime} ondurationchange={e=>duration=Number.isFinite(e.currentTarget.duration)?e.currentTarget.duration:0} onerror={()=>{if(src||url)failed=true;}}></audio>
  <button type="button" class="voice-play primary" onclick={()=>void toggle()} disabled={disabled||loading} aria-label={playing?$i18n.text('Приостановить аудио'):$i18n.text('Прослушать запись')} aria-pressed={playing}><ChatIcon name={playing?'pause':'play'}/></button>
  <div class="voice-content">
    {#if title}<strong title={title}>{title}</strong>{/if}
    <div class="seek" role="slider" tabindex={disabled?-1:0} aria-label={$i18n.text('Позиция воспроизведения')} aria-valuemin={0} aria-valuemax={length} aria-valuenow={current} aria-valuetext={audioClock(current)+' / '+audioClock(length)}
      onclick={seek} onkeydown={e=>{if(audio&&!disabled&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();audio.currentTime=e.key==='Home'?0:e.key==='End'?length:Math.max(0,Math.min(length,current+(e.key==='ArrowRight'?5:-5)));}}}>
      <AudioWaveform samples={info?.waveform} progress={length?current/length:0}/>
    </div>
    <small>{loading?$i18n.text('Подготавливаем аудио…'):failed?$i18n.text('Нажмите ▶ для воспроизведения.'):audioClock(current||length)}</small>
  </div>
</div>
<style>.voice-audio{display:flex;align-items:center;gap:10px;width:300px;max-width:100%;min-width:0;box-sizing:border-box;padding:8px 10px;border-radius:20px;background:var(--accent-soft,#e4f3ef)}audio{display:none}.voice-play{display:grid;place-items:center;flex-shrink:0;width:44px;height:44px;min-width:44px;padding:8px;border:0;border-radius:50%;background:var(--accent,#176b63);color:var(--on-accent,#fff)}.voice-play:hover:not(:disabled),.voice-play[aria-pressed="true"]{background:var(--accent-hover,var(--accent,#176b63));color:var(--on-accent,#fff)}.voice-content{flex:1;min-width:0}.voice-content strong{display:-webkit-box;-webkit-line-clamp:2;line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;white-space:normal;font-size:11px;color:var(--muted)}small{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}.seek{cursor:pointer;min-height:36px;touch-action:pan-y}.seek:focus-visible{outline:2px solid var(--accent);outline-offset:2px}</style>
