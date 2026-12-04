<script lang="ts">
  import { onMount } from 'svelte';
  import { tr as i18n } from '$lib/i18n/language';
  import { isFullBackup, openFullBackup, disposeFullBackup, MAX_FULL_BACKUP_BYTES, type FullBackupContents } from './full-backup';
  import { isDataBackup, openDataBackup } from './data-backup';
  import { openEncryptedBackup, type OpenedBackup } from '$lib/vault/encrypted-backup';
  import { verifiedBackupReceipt, type BackupReceipt } from './dashboard';
  let {owner,profile,onVerified,onAccessVerified}:{owner:string;profile:string;onVerified:(receipt:BackupReceipt)=>Promise<boolean>;onAccessVerified:()=>Promise<boolean>}=$props();
  let file=$state<File>(),password=$state(''),busy=$state(false),notice=$state(''),failed=$state(false);
  let token=0;
  async function check(){
    if(busy||!file||!password)return;
    const work=++token,selected=file,entered=password,expectedOwner=owner,expectedProfile=profile;
    password='';busy=true;notice='';failed=false;
    const guard=()=>{if(token!==work||owner!==expectedOwner||profile!==expectedProfile)throw Error('backup_cancelled');};
    let opened:OpenedBackup|undefined,full:FullBackupContents|undefined;
    try{
      if(selected.size>MAX_FULL_BACKUP_BYTES)throw Error('backup_too_large');
      const header=new Uint8Array(await selected.slice(0,8).arrayBuffer());guard();
      const mode=isDataBackup(header)?'data':'full';
      if(mode==='data')full=await openDataBackup(selected,entered,expectedProfile,guard);
      else if(isFullBackup(header)){opened=await openFullBackup(selected,entered,expectedOwner,guard);full=opened.full;}
      else{opened=await openEncryptedBackup(await selected.text(),entered,expectedOwner);guard();}
      guard();
      if(full){
        const p=full.profiles.find(p=>p.accountId===expectedProfile);if(!p)throw Error('backup_wrong_profile');
        const receipt=await verifiedBackupReceipt(p,mode,full.backupId,full.createdAt,selected.size);guard();
        if(!await onVerified(receipt))throw Error('backup_journal');guard();
      }
      if(opened){if(!await onAccessVerified())throw Error('backup_journal');guard();}
      notice=full?'Копия расшифрована и проверена, включая содержимое файлов.':'Доступ к аккаунту проверен. Этот файл не содержит историю и вложения.';
    }catch(cause){if(token===work){failed=true;const code=cause instanceof Error?cause.message:'';notice=code==='backup_journal'?'Не удалось сохранить результат проверки. Повторите.':code==='backup_wrong_profile'?'В копии нет данных текущего профиля. Откройте нужный профиль.':'Не удалось открыть файл. Проверьте пароль и выберите неповреждённую резервную копию Automesh.';}}
    finally{opened?.seed.fill(0);disposeFullBackup(full);if(token===work)busy=false;}
  }
  onMount(()=>()=>{token++;password='';file=undefined;});
</script>
<details><summary>{$i18n.text('Проверить существующую копию')}</summary>
  <p>{$i18n.text('Проверка не восстанавливает и не заменяет данные. Дата архива сохраняется: повторная проверка старого файла не делает его новой копией.')}</p>
  <form onsubmit={e=>{e.preventDefault();void check();}}>
    <label>{$i18n.text('Файл резервной копии')}<input type="file" accept=".automesh-backup,.automesh-data,application/octet-stream,application/json" disabled={busy} onchange={e=>{token++;file=e.currentTarget.files?.[0];password='';notice='';}}/></label>
    <label>{$i18n.text('Пароль копии')}<input type="password" autocomplete="off" bind:value={password} disabled={busy}/></label>
    <button type="submit" disabled={busy||!file||!password}>{$i18n.text(busy?'Проверяем…':'Проверить файл')}</button>
  </form>
  {#if notice}<p role={failed?'alert':'status'}>{$i18n.text(notice)}</p>{/if}
</details>
<style>details{margin:16px 0}label{display:grid;gap:8px;margin:12px 0}input{box-sizing:border-box;width:100%;min-width:0}button{min-height:44px}</style>
