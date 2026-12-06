<script lang="ts">
  import {tr as i18n} from '$lib/i18n/language';
  import ChatIcon from './ChatIcon.svelte';
  let {name,playing=false,active=false,onToggle}:{name:string;playing?:boolean;active?:boolean;onToggle:()=>void}=$props();
</script>
<button type="button" class="audio-track-button" class:active onclick={onToggle} aria-label={(playing?$i18n.text('Приостановить аудио'):$i18n.text('Воспроизвести аудио'))+' · '+name} aria-pressed={playing}><ChatIcon name={playing?'pause':'play'}/><span>{name}</span></button>
<style>.audio-track-button{display:flex;align-items:center;gap:8px;max-width:100%;min-width:0;min-height:44px;text-align:start;padding:8px 10px;border:1px solid var(--line);border-radius:12px;background:var(--surface);color:inherit}.audio-track-button :global(svg){flex-shrink:0;color:var(--accent)}span{min-width:0;overflow-wrap:anywhere}.active{border-color:var(--accent)}</style>
