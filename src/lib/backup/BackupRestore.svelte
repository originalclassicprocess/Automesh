<script lang="ts">
  import { onMount } from 'svelte';
  import { tr as i18n } from '$lib/i18n/language';
  import { isFullBackup, openFullBackup, disposeFullBackup, MAX_FULL_BACKUP_BYTES, type FullBackupContents } from './full-backup';
  import { isDataBackup, openDataBackup, type DataBackupContents } from './data-backup';
  import { openEncryptedBackup, type OpenedBackup } from '$lib/vault/encrypted-backup';
  import { backupLabels } from './dashboard';
  import type { BackupSection } from './selection';
  let {owner,profile,onRestore,onClose}:{owner:string;profile:string;onRestore:(data:DataBackupContents,guard:()=>void,full:boolean)=>Promise<boolean>;onClose:()=>void}=$props();
  let file=$state<File>(),password=$state(''),busy=$state(false),error=$state(''),notice=$state(''),opened=$state.raw<FullBackupContents>();
  let withAccess=$state(false),identityOnly=$state(false),token=0;
  const discard=()=>{disposeFullBackup(opened);opened=undefined;};
  async function inspect(){
    if(busy||!file||!password)return;const work=++token,selected=file,entered=password;password='';busy=true;error='';notice='';identityOnly=false;discard();
    let identity:OpenedBackup|undefined,full:FullBackupContents|undefined;
    const guard=()=>{if(token!==work)throw Error('backup_cancelled');};
    try{
      if(selected.size>MAX_FULL_BACKUP_BYTES)throw Error('backup_too_large');
      const header=new Uint8Array(await selected.slice(0,8).arrayBuffer());guard();
      withAccess=!isDataBackup(header);
      if(!withAccess)full=await openDataBackup(selected,entered,profile,guard);
      else if(isFullBackup(header)){identity=await openFullBackup(selected,entered,owner,guard);full=identity.full;}
      else{identity=await openEncryptedBackup(await selected.text(),entered,owner);guard();identityOnly=true;}
      guard();if(full&&!full.profiles.some(p=>p.accountId===profile))throw Error('backup_wrong_account');
      opened=full;full=undefined;
    }catch{if(token===work)error='Не удалось открыть файл. Проверьте пароль и выберите неповреждённую резервную копию Automesh.';}
    finally{identity?.seed.fill(0);disposeFullBackup(full);if(token===work)busy=false;}
  }
  async function restore(){
    if(busy||!opened)return;const work=token,full=opened,p=full.profiles.find(p=>p.accountId===profile)!;busy=true;error='';
    const guard=()=>{if(token!==work)throw Error('backup_cancelled');};
    try{if(!await onRestore({...full,accountId:profile,profiles:[p]},guard,withAccess))throw Error('backup_failed');notice='Данные восстановлены в текущем профиле. Сид и права устройств не изменены.';discard();}
    catch(cause){if(token===work)error=cause instanceof Error&&cause.message==='backup_destination_not_empty'?'В этом профиле уже есть переписка, контакты или медиа. Эта версия не объединяет истории и не перезаписывает их.':'Не удалось восстановить копию. Существующие данные не заменены.';}
    finally{if(token===work)busy=false;}
  }
  onMount(()=>()=>{token++;password='';discard();});
</script>
<section aria-label={$i18n.text('Восстановить из копии')}>
  <h4>{$i18n.text('Восстановить из копии')}</h4>
  <p>{$i18n.text('Сначала проверим файл и покажем состав. Данные не изменятся до подтверждения.')}</p>
  <form onsubmit={e=>{e.preventDefault();void inspect();}}>
    <label>{$i18n.text('Файл резервной копии')}<input type="file" accept=".automesh,.automesh-backup,.automesh-data,application/octet-stream,application/json" disabled={busy} onchange={e=>{token++;discard();file=e.currentTarget.files?.[0];password='';error='';identityOnly=false;}}/></label>
    <label>{$i18n.text('Пароль копии')}<input type="password" autocomplete="off" bind:value={password} disabled={busy}/></label>
    <button type="submit" disabled={busy||!file||!password}>{$i18n.text(busy?'Проверяем…':'Проверить и показать состав')}</button>
  </form>
  {#if identityOnly}<p role="status">{$i18n.text('Это копия доступа. Для восстановления входа и списка профилей используйте «Восстановить аккаунт» на экране входа. Переписки и файлов в этой копии нет.')}</p>{/if}
  {#if opened}
    {@const p=opened.profiles.find(p=>p.accountId===profile)!}
    <p>{$i18n.text('Создана:')} {new Date(opened.createdAt).toLocaleString()}</p>
    <ul>{#each (p.data.backupScope?.sections??(withAccess?['contacts','chats','groups','ai','radio','library','files','settings']:['contacts','chats','radio','library','files','settings'])) as section}<li>{$i18n.text(backupLabels[section as BackupSection])}</li>{/each}</ul>
    <p>{p.data.chats.order.reduce((n,id)=>n+p.data.chats.byPeer[id].messages.length,0)+(p.data.experimentalGroups??[]).reduce((n,r)=>n+r.entries.length,0)+(p.data.localAgentHistory?.length??0)+(p.data.meshtastic?.channels.reduce((n,c)=>n+c.messages.length,0)??0)} {$i18n.text('сообщений')} · {p.files.size} {$i18n.text('файлов')}</p>
    {#if opened.summary.missingFiles}<p role="status">{$i18n.text('Недоступных вложений:')} {opened.summary.missingFiles}</p>{/if}
    <p class="hint">{$i18n.text('Здесь восстанавливаются данные открытого профиля только в пустую историю. Для полного восстановления входа и всех профилей используйте экран входа. Существующие чаты не перезаписываются.')}</p>
    <button type="button" class="primary" disabled={busy} onclick={()=>void restore()}>{$i18n.text('Подтвердить восстановление данных')}</button>
  {/if}
  {#if notice}<p role="status">{$i18n.text(notice)}</p>{/if}{#if error}<p role="alert">{$i18n.text(error)}</p>{/if}
  <button type="button" disabled={busy} onclick={onClose}>{$i18n.text('Закрыть')}</button>
</section>
<style>label{display:grid;gap:8px;margin:12px 0}input{box-sizing:border-box;max-width:100%;min-width:0}button{min-height:44px;max-width:100%;margin:4px 4px 4px 0}.hint{font-size:13px;color:var(--muted)}</style>
