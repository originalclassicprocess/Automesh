import { describe, expect, it } from 'vitest';
import { groupDelivery, groupRecipients, groupTransferEntry } from './presentation';
import { transferActivity } from '$lib/chat/transfer-activity';
import { groupChronology, groupEntryUnread, type GroupEntry, type GroupRoom } from './storage';

const post = (id: string, sentAt: number, fields: Partial<GroupEntry> = {}): GroupEntry => ({
  id, sentAt, from:'a', text:id, hash:id, packet:id, ...fields,
});
const room: GroupRoom = { id:'group', title:'Group', owner:'a', members:['a','b','c','d','e'], keys:{}, entries:[] };

describe('group conversation presentation', () => {
  it('keeps search, retry pause and 100% awaiting confirmation yellow before confirmed node storage', () => {
    const file={id:'file',name:'file',mime:'application/octet-stream',size:100,sha256:'f'.repeat(64)};
    const entry=post('file',1,{file});
    const progress={bytes:50,total:100,uploading:true};
    expect(groupDelivery(room,entry,'a',false,'searching').status.tone).toBe('waiting');
    expect(groupDelivery(room,entry,'a').status.tone).toBe('waiting');
    expect(groupDelivery(room,entry,'a',false,'sending',undefined,Date.now(),progress).status).toMatchObject({label:'Отправляем 50%',tone:'waiting'});
    expect(groupDelivery(room,entry,'a',false,'sending',undefined,Date.now(),{...progress,bytes:100}).status).toMatchObject({label:'Подтверждаем сохранение',tone:'waiting'});
    expect(groupDelivery(room,{...entry,nodeFileStatus:{b:'stored'}},'a').status.tone).toBe('success');
    expect(groupDelivery(room,entry,'b',false,undefined,undefined,Date.now(),{...progress,uploading:false}).status).toMatchObject({label:'Получаем 50%',tone:'waiting'});
    // Having the sender's local preview is not a remote handoff. The shared
    // header badge must remain visible until node or recipient confirmation.
    expect(transferActivity([groupTransferEntry(room,entry,'a',true,progress,'sending')]).outgoing).toMatchObject({count:1,percent:50});
    expect(transferActivity([groupTransferEntry(room,{...entry,nodeFileStatus:{b:'stored',c:'stored',d:'stored',e:'stored'}},'a',true,progress)]).outgoing.count).toBe(0);
    expect(transferActivity([groupTransferEntry(room,{...entry,nodeFileStatus:{b:'expired'}},'a',true,progress)]).outgoing.count).toBe(0);
  });
  it('keeps the observed exchange across slow clocks and inserts independent history by sender time', () => {
    const first = post('first', 70_000);
    const second = post('second', 8_000, { from:'b', after:['first'] });
    const third = post('third', 71_000, { after:['first','second'] });
    const late = post('late', 2_000, { from:'c', unread:true });
    for (const entries of [[third, second, first, late], [late, second, third, first]]) {
      const history = groupChronology(entries);
      expect(history.map(item => item.id)).toEqual(['late','first','second','third']);
      expect(history.filter(item => groupEntryUnread(item, 'b')).map(item => item.id)).toEqual(['late']);
    }
  });

  it('uses confirmed file bytes for delivery status even if the card is already read', () => {
    const twoRecipients = { ...room, members:['a','b','c'] };
    const file = { id:'file', name:'file.bin', mime:'application/octet-stream', size:3, sha256:'f'.repeat(64) };
    const entry = post('file', 1, { file, receivedBy:['b','c'], nodeStatus:{ b:'delivered', c:'stored' } });
    expect(groupDelivery(twoRecipients, entry, 'a').status).toMatchObject({ label:'Ожидаем подключения', tone:'waiting' });
    expect(groupRecipients(twoRecipients, entry).every(item => item.card && !item.file)).toBe(true);
    expect(groupDelivery(twoRecipients, { ...entry, nodeFileStatus:{ b:'stored' } }, 'a'))
      .toMatchObject({ status:{ label:'Сохранено на ноде', tone:'success' }, count:'1/2' });
    expect(groupDelivery(twoRecipients, { ...entry, fileReceivedBy:['b'], nodeFileStatus:{ c:'delivered' } }, 'a'))
      .toMatchObject({ status:{ label:'Получено всеми', tone:'success' } });
    expect(groupDelivery(twoRecipients, entry, 'c').status).toMatchObject({ label:'Ожидает загрузки' });
    expect(groupDelivery(twoRecipients, { ...entry, fileReady:true }, 'c').status).toMatchObject({ label:'Файл получен', tone:'success' });
  });

  it('keeps automatic retry pauses yellow and green only for a confirmed remote copy', () => {
    const entry = post('message', 1);
    expect(groupDelivery(room, entry, 'a').status).toMatchObject({ label:'Ожидаем подключения', tone:'waiting' });
    expect(groupDelivery(room, entry, 'a', false, undefined, new Set(['b'])).status)
      .toMatchObject({ label:'Ищем получателя', tone:'waiting' });
    expect(groupDelivery(room, entry, 'a', false, 'sending').status).toMatchObject({ label:'Отправляем', tone:'waiting' });
    expect(groupDelivery(room, { ...entry, nodeStatus:{ b:'finished' } }, 'a').status.tone).toBe('waiting');
    expect(groupDelivery(room, { ...entry, receivedBy:['b'] }, 'a', false, 'sending'))
      .toMatchObject({ status:{ label:'Получено', tone:'success' }, count:'1/4' });
    expect(groupDelivery(room, { ...entry, receivedBy:['b'], nodeStatus:{ c:'stored', d:'stored', e:'stored' } }, 'a'))
      .toMatchObject({ status:{ label:'Сохранено на ноде', tone:'success' }, count:undefined });
    const all = { ...entry, receivedBy:['b','c','d','e'] };
    expect(groupDelivery(room, all, 'a').status).toMatchObject({ label:'Получено всеми', tone:'success' });
    const receipts = all.receivedBy.map(by => ({ by, state:'read' as const, hash:entry.hash, publicKey:'', signature:'' }));
    expect(groupDelivery(room, { ...all, receipts }, 'a').status).toMatchObject({ label:'Прочитано всеми', tone:'success' });
  });
});
