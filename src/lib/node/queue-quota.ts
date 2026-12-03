export type MessageQuota={profileMessages:number;profileMessageLimit:number;profileMessageBytes:number;profileMessageByteLimit:number;nodeMessages:number;nodeMessageLimit:number;nodeRecords:number;nodeRecordLimit:number};
export type QueueQuota = { protocol:'automesh-queue-quota-v1';profileFiles:number;profileFileLimit:number;profileFileBytes?:number;nodeFiles:number;nodeFileLimit:number;reservedBytes:number;maxBytes:number;
  groupOwn?:number;groupRelayed?:number;groupObjects?:number;groupFileOwn?:number;groupFileRelayed?:number } & Partial<MessageQuota>;
export type GroupStateQuota={protocol:'automesh-group-state-v1';objects:number;bytes:number;maxBytes:number;profileMaxBytes:number;objectLimit:number};
export type QueueSnapshot = { checkedAt:number;messages:number;storedIds?:string[];quota?:QueueQuota;groupState?:GroupStateQuota };
const number=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>=0;
export function readQueueSnapshot(raw:unknown,now=Date.now()):QueueSnapshot|undefined {
  if(!raw||typeof raw!=='object')return;
  const value=raw as Record<string,unknown>;
  if(!number(value.messages))return;
  const q=value.quota as QueueQuota|undefined;
  const valid=q?.protocol==='automesh-queue-quota-v1'&&[q.profileFiles,q.profileFileLimit,q.nodeFiles,q.nodeFileLimit,q.reservedBytes,q.maxBytes].every(number);
  const capacity=readMessageQuota(q);
  const ids = value.storedIds;
  const storedIds = Array.isArray(ids) && ids.length <= 100 && ids.length === value.messages &&
    ids.every(id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)) && new Set(ids).size === ids.length ? ids as string[] : undefined;
  const g=value.groupState as GroupStateQuota|undefined;
  const groupState=g?.protocol==='automesh-group-state-v1'&&[g.objects,g.bytes,g.maxBytes,g.profileMaxBytes,g.objectLimit].every(number)?{protocol:g.protocol,objects:g.objects,bytes:g.bytes,maxBytes:g.maxBytes,profileMaxBytes:g.profileMaxBytes,objectLimit:g.objectLimit}:undefined;
  return {checkedAt:now,...groupState?{groupState}:{},messages:value.messages,...(storedIds ? { storedIds } : {}),...valid?{quota:{protocol:q!.protocol,profileFiles:q!.profileFiles,profileFileLimit:q!.profileFileLimit,
    ...(number(q!.profileFileBytes)?{profileFileBytes:q!.profileFileBytes}:{}),nodeFiles:q!.nodeFiles,nodeFileLimit:q!.nodeFileLimit,
    reservedBytes:q!.reservedBytes,maxBytes:q!.maxBytes,...capacity,
    ...Object.fromEntries(['groupOwn','groupRelayed','groupObjects','groupFileOwn','groupFileRelayed'].flatMap(k=>number(q?.[k as keyof QueueQuota])?[[k,q![k as keyof QueueQuota]]]:[]))}}:{}};
}
export function readMessageQuota(q:QueueQuota|undefined):MessageQuota|undefined{
  const fields=['profileMessages','profileMessageLimit','profileMessageBytes','profileMessageByteLimit','nodeMessages','nodeMessageLimit','nodeRecords','nodeRecordLimit'] as const;
  return q&&fields.every(k=>number(q[k]))?Object.fromEntries(fields.map(k=>[k,q[k]])) as MessageQuota:undefined;
}
export const messageQuotaFull=(q:QueueQuota|undefined)=>!!q&&!!readMessageQuota(q)&&(q.profileMessages!>=q.profileMessageLimit!||q.profileMessageBytes!>=q.profileMessageByteLimit!||q.nodeMessages!>=q.nodeMessageLimit!||q.nodeRecords!>=q.nodeRecordLimit!);
export const freshQueueSnapshot=(snapshot:QueueSnapshot|undefined,now=Date.now())=>!!snapshot&&now-snapshot.checkedAt<=45000&&now>=snapshot.checkedAt-5000;
export function queueQuotaFull(q:QueueQuota|undefined):boolean {
  return !!q&&(q.profileFiles>=q.profileFileLimit||q.nodeFiles>=q.nodeFileLimit||q.reservedBytes>=q.maxBytes||messageQuotaFull(q));
}
export function queueQuotaLabel(q:QueueQuota|undefined):string {
  if(!q)return 'Квота не проверена';
  if(q.profileFiles>=q.profileFileLimit)return 'Квота файлов профиля заполнена';
  if(q.nodeFiles>=q.nodeFileLimit)return 'Файловые слоты ноды заполнены';
  if(q.reservedBytes>=q.maxBytes)return 'Место на ноде заполнено';
  if(messageQuotaFull(q))return 'Квота сообщений заполнена';
  return 'Квота ноды';
}
