import { messageStatus, type MessageStatus } from '$lib/chat/message-presentation';
import type { ChatEntry } from '$lib/chat/session-chats';
import { groupAudience, type GroupEntry, type GroupRoom } from './storage';
import { transferPercent, type FileProgress } from '$lib/chat/transfer-progress';

export type GroupDeliveryPhase = 'searching' | 'sending' | 'canceling';

export function groupChatEntry(entry: GroupEntry, self: string, ready = false): ChatEntry {
  return { ...(entry.restoredFromBackup ? {restoredFromBackup:true} : {}), id:entry.id, from:entry.from, text:entry.text, timestamp:entry.sentAt ?? 0,
    ...(entry.voice?{details:{voice:entry.voice}}:{}),direction:entry.from === self ? 'outgoing' : 'incoming', ...(entry.file ? {
      file:entry.file, fileStatus:ready || entry.fileReady || entry.fileNode ? 'ready' : 'offered',
    } : {}) };
}

export function groupRecipients(room: GroupRoom, entry: GroupEntry, now=Date.now()) {
  const recipients = groupAudience(room, entry).filter(peer => peer !== entry.from);
  const accepted = new Set(entry.receivedBy);
  const read = new Set(entry.receipts?.filter(receipt => receipt.state === 'read').map(receipt => receipt.by));
  for (const receipt of entry.receipts ?? []) accepted.add(receipt.by);
  const files = new Set(entry.fileReceivedBy);
  return recipients.map(peer => {
    const expired=entry.nodeStorage&&entry.nodeStorage.expiresAt<=now;
    const cardNode = expired&&entry.nodeStatus?.[peer]==='stored'?'expired':entry.nodeStatus?.[peer];
    const fileNode = expired&&entry.nodeFileStatus?.[peer]==='stored'?'expired':entry.nodeFileStatus?.[peer];
    const file = files.has(peer) || fileNode === 'delivered';
    const card = accepted.has(peer) || cardNode === 'delivered' || file;
    return { peer, card, file, cardNode, fileNode, read:read.has(peer),
      received:entry.file ? file : card,
      stored:entry.file ? !file && fileNode === 'stored' : !card && cardNode === 'stored' };
  });
}

export function groupTransferEntry(room: GroupRoom, entry: GroupEntry, self: string, ready = false, progress?: FileProgress, activity?: GroupDeliveryPhase): ChatEntry {
  const message = groupChatEntry(entry,self,ready);
  if (!entry.file) return message;
  if (entry.from === self) {
    const peers=groupRecipients(room,entry);
    return {...message,fileStatus:entry.transferStopped?'canceled':activity==='sending'?'sending':'offered',fileProgress:progress?.bytes,
      nodeQueue:peers.some(peer=>peer.fileNode==='expired')?'expired':peers.some(peer=>peer.fileNode==='canceled')?'canceled':undefined,
      delivery:peers.every(peer=>peer.received||peer.stored)?'stored':'queued'};
  }
  return {...message,fileProgress:progress?.bytes,fileAccepted:entry.fileRequested,
    ...entry.transferStopped?{fileStatus:'canceled' as const}:message.fileStatus!=='ready'&&progress?{fileStatus:'receiving' as const}:{}};
}

export function groupDelivery(room: GroupRoom, entry: GroupEntry, self: string, ready = false,
  activity?: GroupDeliveryPhase, searching?: ReadonlySet<string>,now=Date.now(),progress?:FileProgress): { status:MessageStatus; count?: string } {
  const message = groupChatEntry(entry, self, ready);
  if(entry.restoredFromBackup)return {status:messageStatus(message)};
  if(entry.transferStopped&&entry.from!==self&&message.fileStatus!=='ready')return {status:messageStatus({...message,fileStatus:'canceled'})};
  if (entry.from !== self) return { status:messageStatus(progress && !progress.uploading && message.fileStatus !== 'ready'
    ? {...message,fileStatus:'receiving',fileProgress:progress.bytes} : message) };
  const recipients = groupRecipients(room, entry,now);
  const total = recipients.length;
  const received = recipients.filter(peer => peer.received).length;
  const stored = recipients.filter(peer => peer.stored).length;
  const seen = recipients.filter(peer => peer.received && peer.read).length;
  const result = (icon: string, label: string, detail: string, tone: MessageStatus['tone'], count?: string) =>
    ({ status:{ icon, label, detail, tone }, count });
  if (!total) return { status:messageStatus({ ...message, delivery:'delivered' }, true) };
  if (seen === total)
    return result('✓✓', 'Прочитано всеми', 'Все получатели подтвердили получение и прочтение сообщения.', 'success');
  if (received === total)
    return result('✓', 'Получено всеми', 'Все получатели подтвердили получение сообщения целиком.', 'success');
  if(activity==='canceling')return result('◷','Отменяем на ноде','Передача с этого устройства остановлена. Ждём подтверждения отмены на вашей ноде. Уже полученные копии у участников и других нод не удаляются.','waiting');
  if (stored) return result('☁', 'Сохранено на ноде', entry.transferStopped ? 'Локальная отправка остановлена. Подтверждённая копия на ноде остаётся доступной получателям, пока её отмена не подтверждена.' : received + stored === total
    ? 'Для каждого получателя есть подтверждение получения или сохранения полной копии на ноде. Приложение можно закрыть, пока нода доступна.'
    : 'Нода сохранила полную копию для части получателей. Для остальных доставка продолжается. Оставьте приложение открытым.',
    'success', received + stored === total ? undefined : `${stored}/${total}`);
  if (received) return result('✓', 'Получено', entry.transferStopped ? 'Часть участников уже получила сообщение. Локальная отправка остановлена; полученные копии у них сохраняются.' : 'Часть участников получила сообщение целиком. Чтобы остальные могли получить его, оставьте приложение открытым.',
    'success', `${received}/${total}`);
  if(entry.transferStopped)return result('⊘','Остановлено на этом устройстве','Локальная отправка остановлена. Копии, уже принятые участниками или другими нодами, могут продолжать доставляться.','neutral');
  if(recipients.some(peer=>(entry.file?peer.fileNode:peer.cardNode)==='expired'))
    return result('◷','Срок хранения истёк','Нода удалила общую копию по сроку. Локальная копия осталась; её можно отправить заново.','error');
  if(recipients.some(peer=>(entry.file?peer.fileNode:peer.cardNode)==='canceled'))
    return result('⊘','Отменено вами','Нода подтвердила удаление общей копии. Уже полученные копии остаются у участников.','neutral');
  if (activity === 'sending')
    return result('↑', progress ? transferPercent(progress.bytes,progress.total) === 100 ? 'Подтверждаем сохранение' : `Отправляем ${transferPercent(progress.bytes,progress.total)}%` : 'Отправляем', 'Идёт передача. Процент показывает байты текущего маршрута; сохранение подтверждается отдельно. Оставьте приложение открытым до подтверждения.', 'waiting');
  if (activity === 'searching' || recipients.some(({ peer }) => room.members.includes(peer) && searching?.has(peer)))
    return result('◷', 'Ищем получателя', 'Ищем участника или ноду, которые смогут принять сообщение. Оставьте приложение открытым.', 'waiting');
  return result('◷', progress && progress.bytes > 0 ? transferPercent(progress.bytes,progress.total) === 100 ? 'Подтверждаем сохранение' : `Продолжим передачу ${transferPercent(progress.bytes,progress.total)}%` : 'Ожидаем подключения',
    'Сообщение сохранено здесь. Подтверждения полной копии пока нет. Автоматически повторим при доступном подключении; оставьте приложение открытым.', 'waiting');
}
