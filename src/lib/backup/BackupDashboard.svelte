<script lang="ts">
  import ChoiceMenu from '$lib/application/ChoiceMenu.svelte';
  import { tr as i18n, locale } from '$lib/i18n/language';
  import { backupLabels, latestCoverage, backupDueAt, backupCalendar, type Coverage, type BackupDashboardState } from './dashboard';
  let {coverage,journal,loading=false,error='',trusted=true,onRefresh,onCreate,onSave,onSection}: {
    coverage:Coverage[];journal:BackupDashboardState;loading?:boolean;error?:string;trusted?:boolean;
    onSection?:(section:import('./selection').BackupSection)=>void;onRefresh:()=>void;onCreate:()=>void;onSave:(journal:BackupDashboardState)=>Promise<boolean>;
  }=$props();
  let saving=$state(false),saveError=$state(false);
  const rows=$derived(coverage.map(current=>{const record=latestCoverage(journal,current.section),saved=record?.coverage.find(c=>c.section===current.section);return {current,record,saved,status:!saved?'unknown':current.missing?'partial':saved.digest===current.digest?'current':saved.partial?'subset':'changed'};}));
  const units:Record<string,string>={contacts:'контактов',chats:'сообщений',groups:'сообщений',ai:'сообщений',radio:'сообщений',library:'элементов',files:'файлов',settings:'набор настроек'};
  const formatBytes=(n:number)=>new Intl.NumberFormat($locale,{style:'unit',unit:n<1024?'byte':n<1048576?'kilobyte':'megabyte',maximumFractionDigits:1}).format(n/(n<1024?1:n<1048576?1024:1048576));
  const ago=(n:number)=>{const days=Math.floor((Date.now()-n)/86400000);return new Intl.RelativeTimeFormat($locale,{numeric:'auto'}).format(-days,'day');};
  const date=(n:number)=>new Date(n).toLocaleString($locale,{dateStyle:'medium',timeStyle:'short'});
  async function reminder(days:number){saving=true;saveError=false;try{saveError=!await onSave({...journal,reminder:{days,startedAt:Date.now(),snoozedUntil:0,notifiedAt:0}});}catch{saveError=true;}finally{saving=false;}}
  function calendar(){const file=new Blob([backupCalendar(journal.reminder.days)],{type:'text/calendar;charset=utf-8'}),url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download='Automesh-backup-reminder.ics';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}
</script>
<section class="dashboard" aria-label={$i18n.text('Контроль резервных копий')}>
  <p>{$i18n.text('Текущий профиль. Статусы основаны на проверенных файлах копий.')}</p>
  <div class="overview"><div class="legend"><span class="ok">● {$i18n.text('Совпадает с проверенной копией')}</span><span class="changed">● {$i18n.text('Есть изменения или сохранена часть')}</span><span>● {$i18n.text('Проверенной копии нет')}</span></div>
    <button type="button" disabled={loading} onclick={onRefresh}>{$i18n.text(loading?'Проверяем данные…':'Обновить сведения')}</button></div>
  {#if error}<p role="alert">{$i18n.text(error)}</p>{/if}
  {#if !trusted}<p role="status">{$i18n.text('Для полного экспорта включите доверенный режим, чтобы сохранить текущие данные.')}</p>{/if}

  <article class="access"><h4>{$i18n.text('Доступ к аккаунту')}</h4>
    <p>{journal.accessVerifiedAt?$i18n.text('Проверено:')+' '+date(journal.accessVerifiedAt):$i18n.text('Дата проверки доступа не записана. Проверьте сид или файл доступа.')}</p>
    <small>{$i18n.text('Сид восстанавливает вход, но не историю и файлы.')}</small></article>

  <div class="coverage">
    {#each rows as row (row.current.section)}
      <article class:ok={row.status==='current'} class:changed={['changed','partial','subset'].includes(row.status)}>
        <h4>{$i18n.text(backupLabels[row.current.section])}</h4>
        <p>{$i18n.text('На устройстве:')} {row.current.count} {$i18n.text(units[row.current.section])} · {formatBytes(row.current.bytes)}</p>
        {#if row.current.missing}<p class="changed">{$i18n.text('Недоступных вложений:')} {row.current.missing}. {$i18n.text('Сначала скачайте их, чтобы включить в новую копию.')}</p>{/if}
        {#if row.saved&&row.record}
          <strong>{$i18n.text(row.status==='current'?'Проверено, изменений нет':row.status==='partial'?'Копия неполная: есть недоступные файлы':row.status==='subset'?'Сохранена часть раздела':'После копии есть изменения')}</strong>
          <details><summary>{$i18n.text('Подробности и выбор')}</summary><p>{$i18n.text('В проверенной копии:')} {row.saved.count} {$i18n.text(units[row.current.section])} · {formatBytes(row.saved.bytes)}</p>
          <small>{$i18n.text('Создана:')} {date(row.record.createdAt)} · {ago(row.record.createdAt)}<br/>{$i18n.text('Проверена:')} {date(row.record.verifiedAt)}</small>
          </details>
        {:else}<strong>{$i18n.text('Проверенной копии нет')}</strong>{/if}
        {#if onSection}<button type="button" disabled={!trusted||loading} onclick={()=>onSection?.(row.current.section)}>{$i18n.text('Выбрать этот раздел')}</button>{/if}
      </article>
    {/each}
  </div>
  <details><summary>{$i18n.text('Как читать статусы')}</summary>
  <p class="hint">{$i18n.text('Создание или нажатие «Скачать» ещё не подтверждает сохранность файла. Проверка — открыть скачанную копию и проверить пароль и содержимое. Приложение не знает, сохранился ли этот файл у вас впоследствии.')}</p>
  <p class="hint">{$i18n.text('Размеры разделов приблизительные: история и настройки — текст и метаданные, файлы — содержимое. Копии относятся только к данным, доступным при их создании.')}</p>
  </details>
  <details><summary>{$i18n.text('Что можно восстановить')}</summary>
    <p>{$i18n.text('Бумажный сид и копия доступа восстанавливают вход, но не переписку и файлы. Полная копия сохраняет доступ, профили, локальную историю групп и личных чатов, историю ИИ и LoRa, стикеры и доступные вложения.')}</p>
    <p>{$i18n.text('После восстановления группы сначала доступны для чтения. Отправка включается после безопасного обновления ключей. Удалённое участие не восстанавливается архивом.')}</p>
    <p>{$i18n.text('Выборочная копия сохраняет отмеченные разделы. Без доступа к аккаунту группы сохраняются как история для чтения. Исключённые файлы и чаты в копию не входят.')}</p>
    <p>{$i18n.text('Недокачанные файлы, исчезающие сообщения, разрешения нод и модели ИИ в архив не входят. Лимит архива — 128 МБ. Хранение очереди на ноде не заменяет резервную копию.')}</p>
  </details>
  {#if journal.receipts.length}<details><summary>{$i18n.text('Последние проверки копий')}</summary>
    {#each [...journal.receipts].sort((a,b)=>b.verifiedAt-a.verifiedAt) as record (record.id)}
      <article><strong>{$i18n.text(record.mode==='full'?'Полная резервная копия':'Копия данных без сида')}</strong>
        <p>{$i18n.text('Создана:')} {date(record.createdAt)} · {ago(record.createdAt)}<br/>{$i18n.text('Проверена:')} {date(record.verifiedAt)} · {formatBytes(record.archiveBytes)}</p>
        <button type="button" disabled={saving} onclick={async()=>{saving=true;try{saveError=!await onSave({...journal,receipts:journal.receipts.filter(r=>r.id!==record.id)});}catch{saveError=true;}finally{saving=false;}}}>{$i18n.text('Убрать отметку об этой копии')}</button>
      </article>
    {/each}
    <p class="hint">{$i18n.text('Удаляется только отметка в приложении. Сам файл остаётся там, куда вы его сохранили.')}</p>
  </details>{/if}
  <section class="reminders" aria-label={$i18n.text('Напоминания о резервной копии')}>
    <h4>{$i18n.text('Напоминания о резервной копии')}</h4>
    <div class="reminder-choice"><span>{$i18n.text('Как часто напоминать')}</span>
      <ChoiceMenu value={journal.reminder.days} label={$i18n.text('Как часто напоминать')} disabled={saving||!trusted}
        options={[{value:0,label:$i18n.text('Выключены')},{value:1,label:$i18n.text('Каждый день')},{value:7,label:$i18n.text('Каждую неделю')},{value:14,label:$i18n.text('Каждые две недели')},{value:30,label:$i18n.text('Каждые 30 дней')}]}
        onChange={value=>void reminder(Number(value))} /></div>
    {#if backupDueAt(journal)}<p>{$i18n.text('Следующее напоминание:')} {date(backupDueAt(journal))}</p><button type="button" onclick={calendar}>{$i18n.text('Добавить в календарь')}</button>{/if}
    <p class="hint">{$i18n.text('Приложение напомнит при открытии и во время работы. Для уведомлений при закрытом приложении добавьте напоминание в календарь и подтвердите его импорт. Календарное напоминание обновляется отдельно.')}</p>
    {#if saveError}<p role="alert">{$i18n.text('Не удалось сохранить настройку. Повторите.')}</p>{/if}
  </section>
</section>
<style>
  .dashboard{--backup-ok:var(--success,#69c798);--backup-changed:var(--warning,#d7a24f);min-width:0}.overview{display:flex;flex-wrap:wrap;gap:24px;align-items:center;margin:20px 0}.legend{display:grid;gap:10px;flex:1;min-width:160px;font-size:13px}.coverage{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:10px;margin:18px 0}.coverage article{border:1px solid var(--line);border-left:4px solid var(--line);border-radius:12px;padding:12px;min-width:0;overflow-wrap:anywhere}.coverage article.ok{border-left-color:var(--backup-ok)}.coverage article.changed{border-left-color:var(--backup-changed)}h4{margin:0 0 8px}article p{font-size:13px;margin:6px 0}article strong,article small{font-size:12px}.ok{color:var(--backup-ok)}.changed{color:var(--backup-changed)}.hint,small{color:var(--muted);font-size:13px;line-height:1.5}.reminders{border-top:1px solid var(--line);padding-top:16px;margin-top:16px}.reminder-choice{display:grid;gap:8px;max-width:320px}button{min-height:44px;max-width:100%}details{margin:16px 0}
</style>
