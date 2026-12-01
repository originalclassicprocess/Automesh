<script lang="ts">
  let { percent = 0, complete = false, pending = true }: { percent?: number; complete?: boolean; pending?: boolean } = $props();
  const arc = $derived(complete ? 100 : Math.max(12, Math.min(100, Number.isFinite(percent) ? percent : 0)));
</script>
<span class="transfer-ring" class:complete class:pending={pending && !complete} aria-hidden="true">
  <svg viewBox="0 0 24 24"><circle class="track" cx="12" cy="12" r="9"/><circle class="arc" cx="12" cy="12" r="9" pathLength="100" stroke-dasharray={`${arc} 100`}/></svg>
  {#if complete}<span class="check">✓</span>{/if}
</span>
<style>
  .transfer-ring{display:inline-grid;place-items:center;position:relative;width:20px;height:20px;flex-shrink:0;vertical-align:middle;color:inherit}
  svg{width:100%;height:100%;transform:rotate(-90deg);fill:none;stroke:currentColor;stroke-width:2.5}
  .track{opacity:.18}.arc{stroke-linecap:round;transition:stroke-dasharray .2s linear}
  .pending svg{animation:transfer-spin 1.2s linear infinite}.check{position:absolute;font-size:12px;line-height:1}
  @keyframes transfer-spin{to{transform:rotate(270deg)}}
  @media(prefers-reduced-motion:reduce){.pending svg{animation:none}.arc{transition:none}}
</style>
