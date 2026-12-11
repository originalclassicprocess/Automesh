<script lang="ts">
  import { tr as i18n } from '$lib/i18n/language';
  import type { ChatEntry } from './session-chats';
  import { transferActivity, transferLabel } from './transfer-activity';
  import HelpInfo from '$lib/application/HelpInfo.svelte';
  import TransferRing from './TransferRing.svelte';
  let { messages, compact = false, dense = false, onJump, showHelp = false }: {messages: readonly ChatEntry[];compact?:boolean;dense?:boolean;onJump?:(id:string)=>void;showHelp?:boolean} = $props();
  let previous:Record<string,string>={};
  function jump(direction:'outgoing'|'incoming'){
    const ids=messages.filter(m=>transferActivity([m])[direction].count>0).map(m=>m.id);
    const id=ids[(ids.indexOf(previous[direction])+1)%ids.length];if(id){previous[direction]=id;onJump?.(id);}
  }
  const summary = $derived(transferActivity(messages));
</script>
{#if summary.outgoing.count || summary.incoming.count}
  <span class="transfer-badges" class:compact class:dense aria-label={$i18n.text("Передачи файлов")}>
    {#each ['outgoing','incoming'] as direction}
      {@const group = summary[direction as keyof typeof summary]}
      {@const waiting = group.active === 0 && group.failed === 0}
      {@const label = waiting ? `${direction === 'outgoing' ? '↑' : '↓'} ${group.percent === 100 ? $i18n.text("Ждём подтверждения") : $i18n.text("В очереди")}` : direction === 'outgoing' ? $i18n.text("↑ Отправка") : $i18n.text("↓ Приём")}
      {#if group.count}
        {#if compact}<span class="transfer-badge" class:failed={group.failed>0} title={$i18n.system(transferLabel(group,direction==='outgoing'))} aria-label={$i18n.system(transferLabel(group,direction==='outgoing'))}>{label} · {group.count}{#if !waiting || group.bytes > 0} · {group.percent}%{/if}{group.failed?' !':''}</span>
        {:else}<button type="button" disabled={!onJump} onclick={()=>jump(direction as 'outgoing'|'incoming')} class="transfer-badge" class:failed={group.failed > 0} title={$i18n.system(transferLabel(group,direction === 'outgoing'))}
          aria-label={$i18n.system(transferLabel(group,direction === 'outgoing'))}>
          <TransferRing percent={group.percent} pending={group.failed===0}/>
          <span>{dense ? (direction==='outgoing'?'↑':'↓') : label}{dense?'':' ·'} {group.count}{#if !waiting || group.bytes > 0}<span class="percent"> · {group.percent}%</span>{/if}{#if group.failed}<span aria-hidden="true"> !</span>{/if}</span>
        </button>{/if}
      {/if}
    {/each}
    {#if !compact&&showHelp}<HelpInfo label={$i18n.text("Справка о передаче файлов")} text={$i18n("m_9ae015070e45")} />{/if}
  </span>
{/if}
<style>
  .transfer-badges { display:flex;flex-wrap:nowrap;gap:4px;padding:0;min-width:0;max-width:100%; }
  .transfer-badge { display:inline-flex;align-items:center;gap:5px;max-width:100%;border:1px solid var(--line);background:var(--warning-soft);color:var(--warning);border-radius:12px;padding:3px 7px;font-size:12px;font-weight:600;line-height:1.4;font-variant-numeric:tabular-nums; }
  .transfer-badge:disabled{opacity:1} button.transfer-badge{font-family:inherit;min-height:24px;min-width:0;overflow:hidden;white-space:nowrap} .transfer-badge>span{min-width:0;overflow:hidden;text-overflow:ellipsis}
  .dense{gap:3px}.dense .transfer-badge{gap:3px;padding:2px 4px;font-size:10px}.dense :global(.transfer-ring){width:13px;height:13px}
  .failed { color:var(--danger);border-color:var(--danger);background:var(--surface); }
  .compact { padding:2px 0; }.compact .transfer-badge { font-size:11px;padding:2px 6px; }.percent{font-weight:400;white-space:nowrap}
</style>
