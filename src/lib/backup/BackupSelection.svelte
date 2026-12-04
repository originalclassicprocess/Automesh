<script lang="ts">
  import { untrack } from 'svelte';
  import { tr as i18n } from '$lib/i18n/language';
  import type { LocalChatData } from '$lib/chat/local-store';
  import { allBackupScope, fileKinds, selectableSections, selectBackupData, type BackupPlan, type BackupSection } from './selection';
  import { backupLabels } from './dashboard';
  import { referencedBackupFiles } from './full-backup';
  import ChoiceMenu from '$lib/application/ChoiceMenu.svelte';
  let {data,self,onChoose,onClose,initialSection}:{data:LocalChatData;self:string;initialSection?:BackupSection;onChoose:(plan:BackupPlan)=>void;onClose:()=>void}=$props();
  let sections=$state<BackupSection[]>(untrack(()=>initialSection?[initialSection]:[...selectableSections])),kinds=$state([...fileKinds]);
  let access=$state(false),scope=$state('current');
  let gifs=$state(true),excludedPacks=$state<string[]>([]);
  let excludedChats=$state<string[]>([]),excludedGroups=$state<string[]>([]),excludedRadio=$state<string[]>([]);
  const toggle=(values:string[],value:string)=>values.includes(value)?values.filter(v=>v!==value):[...values,value];
  const plan=$derived<BackupPlan>({access,accounts:scope==='current'?[self]:undefined,scope:{...allBackupScope(),sections,fileKinds:kinds,...(scope==='current'?{packs:(data.mediaLibrary?.packs??[]).filter(p=>!excludedPacks.includes(p.id)).map(p=>p.id),gifs}:{}),
    ...(scope==='current'?{chats:data.chats.order.filter(p=>!excludedChats.includes(p)),groups:(data.experimentalGroups??[]).filter(r=>!excludedGroups.includes(r.id)).map(r=>r.id),radio:(data.meshtastic?.channels??[]).map(c=>`${c.node}:${c.key}`).filter(id=>!excludedRadio.includes(id))}:{})}});
  const chosen=$derived(selectBackupData(data,plan.scope,access));
  const messages=$derived(chosen.chats.order.reduce((n,p)=>n+chosen.chats.byPeer[p].messages.length,0)+(chosen.experimentalGroups??[]).reduce((n,r)=>n+r.entries.length,0)+(chosen.localAgentHistory?.length??0)+(chosen.meshtastic?.channels.reduce((n,c)=>n+c.messages.length,0)??0));
  const files=$derived([...referencedBackupFiles(chosen).values()]);
  const bytes=$derived(files.reduce((n,f)=>n+f.size,0)+new TextEncoder().encode(JSON.stringify(chosen)).length);
  const kindLabels={images:'Фото',videos:'Видео',audio:'Аудио',documents:'Документы и другие файлы'};
</script>
<section class="selection" aria-label={$i18n.text('Выбрать, что сохранить')}>
  <h4>{$i18n.text('Выбрать, что сохранить')}</h4>
  <p>{$i18n.text('Все выбранные разделы попадут в один зашифрованный файл.')}</p>
  <label class="choice"><input type="checkbox" bind:checked={access} onchange={()=>{if(!access)scope='current';}}/><span><strong>{$i18n.text('Доступ к аккаунту и список профилей')}</strong><small>{$i18n.text('Включает сид. Файл сможет восстановить вход в аккаунт.')}</small></span></label>
  {#if access}<ChoiceMenu value={scope} label={$i18n.text('Какие профили сохранить')} options={[{value:'current',label:$i18n.text('Текущий профиль')},{value:'all',label:$i18n.text('Все сохранённые профили аккаунта')}]} onChange={v=>scope=v}/>{/if}
  <div class="tools"><button type="button" onclick={()=>{sections=[...selectableSections];kinds=[...fileKinds];excludedChats=[];excludedGroups=[];excludedRadio=[];excludedPacks=[];gifs=true;}}>{$i18n.text('Выбрать все разделы')}</button><button type="button" onclick={()=>sections=[]}>{$i18n.text('Снять выбор')}</button></div>
  {#each selectableSections as section}
    <article>
      <label class="choice"><input type="checkbox" checked={sections.includes(section)} onchange={()=>sections=toggle(sections,section) as BackupSection[]}/><strong>{$i18n.text(backupLabels[section])}</strong></label>
      {#if sections.includes(section)&&scope==='current'&&section==='chats'}
        <details><summary>{$i18n.text('Выбрать личные чаты')}</summary>{#each data.chats.order as peer}<label class="choice"><input type="checkbox" checked={!excludedChats.includes(peer)} onchange={()=>excludedChats=toggle(excludedChats,peer)}/><span>{peer===self?$i18n.text('Сохранённые'):data.aliases[peer]||data.declaredNames[peer]||peer}</span></label>{/each}</details>
      {:else if sections.includes(section)&&scope==='current'&&section==='groups'}
        <details><summary>{$i18n.text('Выбрать группы')}</summary>{#each data.experimentalGroups??[] as room}<label class="choice"><input type="checkbox" checked={!excludedGroups.includes(room.id)} onchange={()=>excludedGroups=toggle(excludedGroups,room.id)}/><span>{room.title}</span></label>{/each}</details>
      {:else if sections.includes(section)&&scope==='current'&&section==='radio'}
        <details><summary>{$i18n.text('Выбрать каналы LoRa')}</summary>{#each data.meshtastic?.channels??[] as channel}{@const id=`${channel.node}:${channel.key}`}<label class="choice"><input type="checkbox" checked={!excludedRadio.includes(id)} onchange={()=>excludedRadio=toggle(excludedRadio,id)}/><span>{channel.name||'LoRa'}</span></label>{/each}</details>
      {:else if sections.includes(section)&&scope==='current'&&section==='library'}
        <details><summary>{$i18n.text('Выбрать GIF и наборы стикеров')}</summary><label class="choice"><input type="checkbox" bind:checked={gifs}/><span>GIF</span></label>{#each data.mediaLibrary?.packs??[] as pack}<label class="choice"><input type="checkbox" checked={!excludedPacks.includes(pack.id)} onchange={()=>excludedPacks=toggle(excludedPacks,pack.id)}/><span>{pack.name}</span></label>{/each}</details>
      {:else if sections.includes(section)&&section==='files'}
        <div class="kinds">{#each fileKinds as kind}<label class="choice"><input type="checkbox" checked={kinds.includes(kind)} onchange={()=>kinds=toggle(kinds,kind) as typeof kinds}/><span>{$i18n.text(kindLabels[kind])}</span></label>{/each}</div>
      {/if}
    </article>
  {/each}
  <p class="hint">{$i18n.text('Ответы, реакции, закрепы и сведения об участниках сохраняются вместе с выбранной перепиской. Для файлов без переписки сохраняются их карточки и необходимые имена.')}</p>
  {#if !access&&sections.includes('groups')}<p class="hint">{$i18n.text('Группы без копии доступа сохраняются как история для чтения, без ключей отправки и автоматического подключения.')}</p>{/if}
  {#if scope==='all'}<p class="hint">{$i18n.text('Выбранные разделы сохранятся во всех профилях. Предварительные числа ниже относятся к открытому профилю; точный состав будет показан после сборки файла.')}</p>{/if}
  <div class="summary" role="status"><strong>{$i18n.text('Состав выбранной копии')}</strong><p>{messages} {$i18n.text('сообщений')} · {files.length} {$i18n.text('файлов')} · ~{(bytes/1048576).toFixed(1)} MB</p><p>{$i18n.text(access?'Доступ к аккаунту включён.':'Вход в аккаунт эта копия не восстанавливает.')}</p></div>
  <button class="primary" type="button" disabled={!access&&!sections.length} onclick={()=>onChoose(plan)}>{$i18n.text('Продолжить сохранение')}</button>
  <button type="button" onclick={onClose}>{$i18n.text('Отмена')}</button>
</section>
<style>
  .selection{min-width:0}.choice{display:flex;align-items:center;gap:10px;min-height:44px;padding:6px 0;overflow-wrap:anywhere}.choice input{flex-shrink:0}.choice span{min-width:0}small{display:block;color:var(--muted);margin-top:5px}.tools{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}article{padding:10px 12px;border:1px solid var(--line);border-radius:12px;margin:8px 0}details{margin-left:24px}.kinds{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:4px}.hint{font-size:13px;color:var(--muted);line-height:1.5}.summary{padding:14px;border:1px solid var(--line);border-radius:12px;margin:14px 0}button{min-height:44px;max-width:100%;margin:4px 4px 4px 0}
</style>
