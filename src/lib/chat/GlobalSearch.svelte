<script lang="ts">
  import { tr as i18n, locale } from '$lib/i18n/language';
  import type { SearchKind } from './chat-search';
  import { globalSearch, type GlobalSearchHit } from './global-search';
  import type { LocalChatData } from './local-store';
  let {query,data,self,onOpen,date='',kind='all',total=$bindable(0)}:{query:string;data:LocalChatData;self:string;onOpen:(hit:GlobalSearchHit)=>void;date?:string;kind?:SearchKind;total?:number}=$props();
  let offset=$state(0);
  let settled=$state('');
  $effect(()=>{const value=query;void date;void kind;offset=0;const timer=setTimeout(()=>settled=value,180);return ()=>clearTimeout(timer);});
  const result=$derived(globalSearch(data,self,{query:settled,date,kind,offset,limit:30}));
  $effect(()=>{total=result.total;});
  const labels:Record<string,string>={chat:'Личный чат',group:'Группа',agent:'ИИ-чат',radio:'LoRa'};
</script>
<section class="global-search" aria-label={$i18n.text('Общий поиск')}>
  {#if result.total}
  <h4>{$i18n.text('Сообщения и файлы')} <small>{result.total}</small></h4>
  {#each result.hits as hit (`${hit.kind}:${hit.chat}:${hit.id}`)}
    <button class="result" type="button" onclick={()=>onOpen(hit)}>
      <strong>{(hit.kind==='agent'||hit.kind==='chat'&&hit.chat===self)?$i18n.text(hit.title):hit.title}</strong>
      <small>{$i18n.text(labels[hit.kind])} · {new Date(hit.timestamp).toLocaleString($locale)}</small>
      <span>{hit.file?'📎 '+hit.file:hit.text}</span>
      {#if hit.file&&hit.text}<span>{hit.text}</span>{/if}
    </button>
  {/each}
  {#if offset>0}<button type="button" onclick={()=>offset=Math.max(0,offset-30)}>{$i18n.text('Назад')}</button>{/if}
  {#if offset+result.hits.length<result.total}<button type="button" onclick={()=>offset+=30}>{$i18n.text('Показать ещё')}</button>{/if}
  {/if}
</section>
<style>
  .global-search{min-width:0}.global-search:has(.result){padding:8px 0}.global-search h4{margin:8px 0}.result{display:grid;gap:5px;width:100%;min-width:0;text-align:left;padding:10px;margin:6px 0;overflow-wrap:anywhere}.result span{display:-webkit-box;-webkit-line-clamp:3;line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;font-size:13px}.result small,small{color:var(--muted);font-size:11px}
</style>
