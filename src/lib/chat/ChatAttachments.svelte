<script lang="ts">
  import { tr as i18n } from '$lib/i18n/language';
  import type { ChatEntry } from './session-chats';
  import { contactMedia, type ContactMediaCategory } from './contact-media';
  import { inlineMediaFor } from './media-preview';
  import { messageLinks } from './message-links';
  import { formatBytes } from '$lib/application/storage-summary';
  import ChatIcon from './ChatIcon.svelte';
  let {messages,openMessage,preview=()=>({destroy(){}}),url=()=>'',error=()=>false,canOpen=()=>false}:{
    messages:ChatEntry[];openMessage(id:string):void;
    preview?(node:HTMLElement,id:string):{destroy():void};url?(id:string):string;error?(id:string):boolean;canOpen?(message:ChatEntry):boolean;
  }=$props();
  let category=$state<ContactMediaCategory|'links'>('all'),limit=$state(24);
  const categories=[{id:'all',label:'Все'},{id:'image',label:'Фото'},{id:'video',label:'Видео'},
    {id:'audio',label:'Аудио'},{id:'sticker',label:'Стикеры'},{id:'other',label:'Файлы'},{id:'links',label:'Ссылки'}] as const;
  const entries=$derived(category==='links'?messages.filter(m=>messageLinks(m.text).some(p=>p.href)).slice().sort((a,b)=>b.timestamp-a.timestamp):contactMedia(messages,category));
</script>
<section aria-label={$i18n.text('Вложения')}>
  <nav aria-label={$i18n.text('Категории вложений')}>{#each categories as item}
    <button type="button" aria-pressed={category===item.id} onclick={()=>{category=item.id;limit=24;}}>{$i18n.text(item.label)}</button>
  {/each}</nav>
  <div class="media-grid">
    {#each entries.slice(0,limit) as message(message.id)}
      <button type="button" class="media-item" onclick={()=>openMessage(message.id)} title={$i18n.text('Перейти к сообщению')}>
        {#if category==='links'}<span class="link-text">{message.text}</span>
        {:else if message.file}
          {@const kind=inlineMediaFor(message.file)?.kind??'other'}
          <span class="thumbnail" use:preview={message.id}>
            {#if canOpen(message)&&url(message.id)&&!error(message.id)&&kind==='image'}
              <img src={url(message.id)} alt={message.file.name} loading="lazy" />
            {:else if canOpen(message)&&url(message.id)&&!error(message.id)&&kind==='video'}
              <!-- svelte-ignore a11y_media_has_caption -->
              <video src={url(message.id)} muted playsinline preload="metadata" aria-label={message.file.name}></video><span>▶</span>
            {:else}<ChatIcon name={kind==='audio'?'microphone':'attachment'} />{/if}
          </span>
          <span class="file-name">{message.file.name}</span>
          <small>{$i18n.system(formatBytes(message.file.size))}{!canOpen(message)?$i18n.text('· Не загружено'):error(message.id)?$i18n.text('· Нет превью'):''}</small>
        {/if}
      </button>
    {:else}<p>{$i18n.text('В этой категории пока нет вложений.')}</p>{/each}
  </div>
  {#if entries.length>limit}<button type="button" onclick={()=>limit+=24}>{$i18n.text('Показать ещё')}</button>{/if}
  <small>{$i18n.text('Только история этого устройства. Нажмите вложение, чтобы открыть его сообщение.')}</small>
</section>
<style>
  section{min-width:0}nav{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0}nav button{min-height:36px;font-size:13px}
  nav button[aria-pressed=true]{background:var(--accent-soft);color:var(--accent)}
  .media-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(120px,100%),1fr));gap:8px;min-width:0}
  .media-item{display:flex;flex-direction:column;gap:5px;text-align:start;padding:8px;min-width:0;max-width:100%;overflow:hidden}
  .thumbnail{display:grid;place-items:center;position:relative;width:100%;aspect-ratio:1;background:var(--surface-alt);border-radius:8px;overflow:hidden}
  .thumbnail img,.thumbnail video{width:100%;height:100%;object-fit:contain;max-width:100%}.thumbnail span{position:absolute}
  .file-name{width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.link-text{overflow-wrap:anywhere;white-space:pre-wrap}
  small{font-size:12px;color:var(--muted)}p{grid-column:1/-1}
</style>
