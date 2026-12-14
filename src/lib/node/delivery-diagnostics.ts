import {safeDeliveryErrorCode} from '$lib/application/delivery-issues';
export type FileReceiveStage='verify'|'fetch'|'decrypt'|'save-part'|'load-parts'|'verify-file'|'save-file'|'persist'|'receipt'|'cleanup';
export function fileReceiveFailure(error:unknown,stage:FileReceiveStage,index:number){
  const known=new Set(['invalid_attachment_part','invalid_attachment_manifest','attachment_digest_mismatch','attachment_transport_closed','file_store_write_failed','file_store_write_aborted','file_store_read_failed','storage_busy']);
  const code=error instanceof Error&&known.has(error.message)?error.message:error instanceof Error&&['QuotaExceededError','OperationError'].includes(error.name)?error.name:safeDeliveryErrorCode(error);
  return {stage,index,code};
}
export type DeliveryDiagnostics = { envelopeAt: number; savedAt: number; receiptAt: number; failure: string;
  fileFailure?:ReturnType<typeof fileReceiveFailure>;
  nodeStoredAt?: number; uploadStartedAt?: number; downloadStartedAt?: number;
  inboxAt?: number; inboxFailure?: string; inboxSupported?: boolean;
  remoteInboxAt?: number; remoteInboxFailure?: string; remoteInboxSources?: number;
  groupStateFailure?: string; groupInboxFailure?: string };
export const emptyDeliveryDiagnostics = (): DeliveryDiagnostics => ({ envelopeAt: 0, savedAt: 0, receiptAt: 0, failure: '' });
export function deliveryFailure(error: unknown): string {
  const code = error instanceof Error ? error.message : '';
  if (error instanceof TypeError || error instanceof Error && ['AbortError','TimeoutError'].includes(error.name) || code === 'node_unavailable' || code === 'not_found')
    return 'Сетевой запрос к ноде не завершился. Повторим автоматически. Это не результат проверки ключей.';
  if(code==='courier_key_import_failed')return 'Браузер не смог открыть сохранённый ключ получения. Конверт остаётся на ноде. Код: courier_key_import_failed.';
  if(code==='courier_key_agreement_failed')return 'Не удалось подготовить расшифровку конверта сохранённым ключом. Подтверждение не отправлено. Код: courier_key_agreement_failed.';
  if(code==='courier_decryption_failed')return 'Зашифрованное содержимое не прошло расшифровку или проверку целостности. Подтверждение не отправлено. Код: courier_decryption_failed.';
  if(code==='invalid_courier_recipient')return 'Конверт не соответствует получателю или сроку сохранённого ключа. Подтверждение не отправлено. Код: invalid_courier_recipient.';
  if(code==='invalid_courier_packet')return 'Поля зашифрованного сообщения не прошли проверку. Подтверждение не отправлено. Код: invalid_courier_packet.';
  if(code==='invalid_attachment_manifest')return 'Описание вложения не прошло проверку. Файл не подтверждён. Код: invalid_attachment_manifest.';
  if(code==='invalid_recipient_grant')return 'Разрешение отправителя для получения очереди не прошло проверку или истекло. Нужен новый подписанный обмен с контактом.';
  if (code === 'courier_key_unavailable') return 'Нет сохранённого ключа для этого конверта. Нужен повторный обмен ключами с контактом; старый конверт автоматически расшифровать нельзя.';
  if (code === 'courier_not_saved') return 'Не удалось сохранить сообщение. Подтверждение не отправлено, копия остаётся на ноде.';
  if (code === 'attachment_relay_update_required') return 'Сервер подключения не поддерживает получение файлов. Нужен обновлённый сигналинг.';
  if (code === 'courier_replay_conflict' || code === 'conflicting_message_id') return 'Конфликт повторного сообщения. Конверт не подтверждён.';
  if(code==='invalid_courier_job')return 'Формат или срок запроса не принят нодой. Проверьте автоматические дату и время устройства. Код: invalid_courier_job.';
  if (['invalid_courier_signature','courier_identity_changed','node_identity_changed'].includes(code))
    return 'Подпись или отправитель конверта не прошли проверку. Конверт не подтверждён.';
  return 'Обработка полученных данных не завершилась. Подробная причина не определена; получение не подтверждено.';
}

export function queueFailure(error: unknown): string {
  if (error instanceof TypeError || error instanceof Error && ['AbortError','TimeoutError'].includes(error.name) || error instanceof Error && error.message === 'node_unavailable')
    return 'Сетевой запрос к ноде не завершился. Повторим автоматически. Это не результат проверки ключей.';
  return 'Не удалось обновить данные группы с ноды. Повторим автоматически.';
}

export function deliveryDiagnosticMessages(diagnostics: DeliveryDiagnostics, channelFailure = ''): string[] {
  return [...new Set([channelFailure, diagnostics.failure, diagnostics.inboxFailure,
    diagnostics.remoteInboxFailure, diagnostics.groupStateFailure, diagnostics.groupInboxFailure].filter((value): value is string => !!value))];
}
