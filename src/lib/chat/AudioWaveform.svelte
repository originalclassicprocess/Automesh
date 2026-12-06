<script lang="ts">
  let {samples=[],progress=0}:{samples?:number[];progress?:number}=$props();
  const bars=$derived(Array.from({length:48},(_,i)=>{
    if(!samples.length)return 0;const at=i*(samples.length-1)/47,low=Math.floor(at),high=Math.ceil(at);
    return samples[low]+(samples[high]-samples[low])*(at-low);
  }));
</script>
<svg viewBox="0 0 240 36" preserveAspectRatio="none" aria-hidden="true" class="waveform">
  {#each bars as amplitude,index}<rect x={index*240/bars.length} y={18-Math.max(2,amplitude*.16)} width={Math.max(1,240/bars.length-2)} height={Math.max(4,amplitude*.32)} rx="1" class:played={progress>index/bars.length}/>{/each}
</svg>
<style>.waveform{display:block;width:100%;height:36px;min-width:0}rect{fill:var(--muted,#78909c);opacity:.55}rect.played{fill:var(--accent,#43bbae);opacity:1}</style>
