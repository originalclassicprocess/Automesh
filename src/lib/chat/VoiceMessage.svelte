<script lang="ts">
  import { tr as i18n } from '$lib/i18n/language';
  import { onMount, untrack, type Snippet } from 'svelte';
  import VoiceAudio from './VoiceAudio.svelte';
  import AudioWaveform from './AudioWaveform.svelte';
  import {voiceTitle,type VoiceInfo} from './voice-presentation';
  import type {MessageDetails} from './message-details';
  import {safeFileName} from './file-transfer';
  import { VoiceRecorder, type VoiceState } from './voice-recorder';
  import { createVoiceMeter } from './voice-meter';
  import ChatIcon from './ChatIcon.svelte';
  import NotificationToast from '$lib/application/NotificationToast.svelte';
  import type { AppNotice } from '$lib/application/notices';
  let { disabled = false, onFile, onBusy, onNotice, idle, sender='' }: {
    disabled?: boolean; sender?:string; onFile(file:File,details?:MessageDetails):Promise<boolean>; onBusy(busy:boolean):void;
    onNotice?(notice:AppNotice|null):void; idle?:Snippet<[Snippet]>;
  } = $props();
  let voiceState = $state<VoiceState>({phase:'idle',seconds:0,level:0,notice:null,blob:null});
  let recorder = $state<VoiceRecorder>();
  let url = $state(''), audio = $state<{pause():void}>();
  let info=$state<VoiceInfo>(),levels=$state<number[]>([]);
  let previewBlob = $derived(voiceState.blob);
  $effect(() => {
    if (!previewBlob) { url = ''; return; }
    const next = URL.createObjectURL(previewBlob); url = next;
    return () => { audio?.pause(); URL.revokeObjectURL(next); };
  });
  onMount(() => {
    let previousNotice: AppNotice|null = null;
    recorder = new VoiceRecorder({
      getStream: () => navigator.mediaDevices.getUserMedia({audio:true,video:false}),
      supported: mime => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime),
      recorder: (stream,mimeType) => new MediaRecorder(stream,{mimeType,audioBitsPerSecond:64_000}),
      meter: createVoiceMeter,
    }, value => {
      voiceState = value;if(value.phase==='recording')levels=[...levels,value.level].slice(-48);else if(value.phase==='idle')levels=[];if(value.phase==='review')info=recorder?.previewInfo(); onBusy(value.phase !== 'idle');
      if (value.notice !== previousNotice) { previousNotice = value.notice; onNotice?.(value.notice); }
    }, async (blob,extension,voice) => {
      if (!extension || disabled) return false;
      audio?.pause();
      return onFile(new File([blob], `${safeFileName(voiceTitle(sender||$i18n.text('Вы'),$i18n.text)).slice(0,80)}-${new Date().toISOString().replace(/[:.]/g,'-')}.${extension}`,{type:blob.type.split(';')[0]}),{voice});
    });
    const hidden = () => { if (document.hidden) { audio?.pause(); recorder?.interrupt(); } };
    document.addEventListener('visibilitychange',hidden);
    return () => { recorder?.dispose(); audio?.pause(); onBusy(false); onNotice?.(null); document.removeEventListener('visibilitychange',hidden); };
  });
  // The parent's attachment flag becomes busy during our own confirmed send.
  $effect(() => {
    if (disabled && voiceState.phase !== 'idle' && voiceState.phase !== 'sending') untrack(() => recorder?.cancel());
  });
  function dismissNotice() { recorder?.clearNotice(); }
</script>
{#snippet microphone()}
  <button class="mic" type="button" onclick={() => void recorder?.start()} {disabled} aria-label={$i18n.text("Записать голосовое сообщение")} title={$i18n.text("Голосовое сообщение · до 5 минут")}><ChatIcon name="microphone" /></button>
{/snippet}
{#if voiceState.phase === 'idle'}
  {#if idle}{@render idle(microphone)}{:else}{@render microphone()}{/if}
{:else}
  <div class="voice-strip" aria-label={voiceState.phase === 'review' || voiceState.phase === 'sending' ? $i18n.text("Прослушивание голосового сообщения") : $i18n.text("Запись голосового сообщения")}>
    <button type="button" onclick={() => recorder?.cancel()} disabled={voiceState.phase === 'sending'} aria-label={$i18n.text("Удалить запись")} title={$i18n.text("Удалить запись")}><ChatIcon name="trash" /></button>
    {#if voiceState.phase === 'review' || voiceState.phase === 'sending'}
      <div class="review">
        {#if url}<VoiceAudio bind:this={audio} src={url} {info} disabled={voiceState.phase==='sending'} />{/if}
      </div>
      <button class="primary" type="button" onclick={() => void recorder?.sendPreview()} disabled={disabled || voiceState.phase === 'sending'} aria-label={$i18n.text("Отправить голосовое сообщение")} title={$i18n.text("Отправить запись")} aria-busy={voiceState.phase === 'sending'}><ChatIcon name="send" /></button>
    {:else}
      <div class="recording">
        <span class="time" role="status">{#if voiceState.phase === 'requesting'}{$i18n.text("Микрофон…")}{:else}<i aria-hidden="true"></i>{Math.floor(voiceState.seconds/60)}:{String(voiceState.seconds%60).padStart(2,'0')}{/if}</span>
        {#if voiceState.phase === 'recording'}<span class="live-wave" aria-label={$i18n.text("Уровень звука микрофона")}><AudioWaveform samples={levels.map(v=>Math.round(v*100))}/></span>
        {:else if voiceState.phase === 'stopping'}<small>{$i18n.text("Готовим запись…")}</small>{/if}
      </div>
      {#if voiceState.phase === 'recording'}<button type="button" onclick={() => recorder?.stopForReview()} {disabled} aria-label={$i18n.text("Остановить запись и прослушать")} title={$i18n.text("Остановить и прослушать")}><ChatIcon name="stop" /></button>{/if}
    {/if}
  </div>
{/if}
{#if voiceState.notice && !onNotice}<div class="voice-toast"><NotificationToast notice={voiceState.notice} onClose={dismissNotice} /></div>{/if}
<style>
  .mic, .voice-strip > button { min-width:44px; width:44px; height:44px; min-height:44px; padding:6px; display:grid; place-items:center; flex-shrink:0; }
  .voice-strip { display:flex; align-items:center; gap:8px; margin-top:6px; width:100%; min-width:0; min-height:52px; box-sizing:border-box; padding:4px; border:1px solid var(--line); border-radius:12px; background:var(--surface); flex-shrink:0; }
  .recording, .review { flex:1; min-width:0; } .recording { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
  .time { display:flex; align-items:center; gap:8px; font-size:14px; font-variant-numeric:tabular-nums; white-space:nowrap; }
  i { width:8px; height:8px; border-radius:50%; background:var(--danger); } .live-wave{flex:1;min-width:40px;max-width:240px} small { font-size:12px; color:var(--muted); }
  .review { overflow:hidden; } .review :global(.voice-audio){width:100%;padding:4px 0;background:transparent}
  .voice-toast { position:fixed; top:max(12px,env(safe-area-inset-top)); left:12px; right:12px; max-width:520px; margin:auto; z-index:100; }
</style>
