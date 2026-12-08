<script lang="ts">
  import {tr as i18n} from '$lib/i18n/language';
  import {decodeAccountAddress} from '$lib/addressing/bech32m.js';
  let {address,kind='account',pending=false,session}:{address:string;kind?:'account'|'node'|'group';pending?:boolean;session?:{self:string;connected:boolean}}=$props();
  const version=$derived(decodeAccountAddress(address)?.version);
  const sessionVersion=$derived(kind==='account'&&session?.connected&&decodeAccountAddress(session.self)?.version===version?version:undefined);
</script>
{#if version}
  <details class="protection-profile">
    <summary>
      {#if kind==='group'}{$i18n.text('Защита группы')}{:else if kind==='node'}{$i18n.text('Ключ ноды')}{:else}{$i18n.text('Ключи аккаунта')}{/if}
      · {version===2?$i18n.text('V2 · гибридная PQ-защита'):$i18n.text('V1 · классическая защита')}
    </summary>
    {#if sessionVersion===2}<p>{$i18n.text('Текущее прямое соединение: X-Wing + AES-256, гибридная PQ-защита.')}</p>
    {:else if sessionVersion===1}<p>{$i18n.text('Текущее прямое соединение использует классический профиль V1.')}</p>{/if}
    {#if version===2}
      <p>{$i18n.text('Подписи: P-256 + ML-DSA-65. Для принятия подписи должны пройти обе проверки.')}</p>
      {#if kind==='group'}<p>{$i18n.text('Групповые сообщения и файлы: MLS с X-Wing и AES-256.')}</p>{/if}
    {:else}
      {#if kind==='node'}<p>{$i18n.text('Прежний ключ P-256. Нода ожидает безопасной смены ключа.')}</p>
      {:else}<p>{$i18n.text('Прежний ключ P-256. Обновление приложения само по себе не меняет версию аккаунта.')}</p>{/if}
    {/if}
    {#if pending}<p role="status">{$i18n.text('Нода обновит ключ после завершения прежней очереди. Накопленные сообщения и файлы сохраняются.')}</p>{/if}
    {#if kind==='node'}
      <p>{$i18n.text('Версия ключа ноды относится к её подписям. Содержимое переписки защищается отдельно ключами участников.')}</p>
    {:else}
      <p>{$i18n.text('Версия ключей не означает PQ-защиту всего устройства. LoRa и живые звонки используют отдельную защиту.')}</p>
    {/if}
  </details>
{/if}
<style>
  .protection-profile{max-width:100%;margin:.6rem 0;color:var(--muted);font-size:.85rem;overflow-wrap:anywhere;}
  summary{cursor:pointer;line-height:1.5;}p{margin:.5rem 0;line-height:1.5;}
</style>
