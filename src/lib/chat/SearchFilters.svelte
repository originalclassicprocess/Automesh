<script lang="ts">
import ChoiceMenu from '$lib/application/ChoiceMenu.svelte';
import {tr as i18n} from '$lib/i18n/language';
import type {SearchKind} from './chat-search';
let {date=$bindable(''),kind=$bindable<SearchKind>('all')}=$props();
</script>
<div class="filters" aria-label={$i18n.text('Общий поиск')}>
<div><span>{$i18n.text('Тип')}</span><ChoiceMenu value={kind} label={$i18n.text('Тип')} options={['all','images','videos','audio','files','links'].map((value,index)=>({value,label:$i18n.text(['Все','Фото','Видео','Аудио','Файлы','Ссылки'][index])}))} onChange={value=>kind=value as SearchKind}/></div>
<label><span>{$i18n.text('Дата')}</span><input type="date" bind:value={date}/></label>
</div>
<style>.filters{display:flex;gap:8px;margin:0 0 8px;min-width:0}.filters>div,.filters>label{flex:1;min-width:0;display:grid;gap:4px;font-size:12px}.filters input{box-sizing:border-box;width:100%;min-width:0;min-height:44px}</style>
