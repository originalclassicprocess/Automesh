import type {GroupAppearance} from './appearance';
import type {GroupRoom} from './storage';
import { isValidAccountId } from '$lib/addressing/bech32m.js';
import { groupEpoch, uuid, validNickname } from './protocol';
import type { GroupEntry } from './storage';
export type MembershipEvent = {
  id:string; epoch:number; kind:'added'|'left'|'removed'|'settings'|'recovered'; actor:string; target:string;
  actorName?:string; targetName?:string;title?:string;photo?:true;after?:string[];at?:number;
};
export function restoreMembershipEvents(value:unknown):MembershipEvent[] {
  if (!Array.isArray(value)) return [];
  const found = new Set<string>();
  return value.flatMap((event:MembershipEvent) => {
    if (!event || !uuid(event.id) || found.has(event.id) || !groupEpoch(event.epoch) ||
        !['added','left','removed','settings','recovered'].includes(event.kind) || !isValidAccountId(event.actor) || !isValidAccountId(event.target)) return [];
    found.add(event.id);
    return [{id:event.id,epoch:event.epoch,kind:event.kind,actor:event.actor,target:event.target,
      ...(event.kind==='settings'&&typeof event.title==='string'&&event.title.length>0&&event.title.length<=60&&!/[\u0000-\u001f\u007f]/.test(event.title)?{title:event.title}:{}),
      ...(event.kind==='settings'&&event.photo===true?{photo:true as const}:{}),
      ...(Array.isArray(event.after)&&event.after.length<=10&&event.after.every(uuid)?{after:event.after}:{}),
      ...(typeof event.at==='number'&&Number.isSafeInteger(event.at)&&event.at>0&&event.at<=8.64e15?{at:event.at}:{}),
      ...(validNickname(event.actorName) && event.actorName ? {actorName:event.actorName} : {}),
      ...(validNickname(event.targetName) && event.targetName ? {targetName:event.targetName} : {})}];
  }).sort((a,b) => a.epoch-b.epoch || (a.at??0)-(b.at??0) || a.id.localeCompare(b.id));
}
// Membership is a cryptographic epoch boundary, not a sender's wall clock.
// A late old-epoch message remains before its admission/removal notice.
export function membershipEventSlots(events:MembershipEvent[], entries:GroupEntry[], offset=0):Map<string,MembershipEvent[]> {
  const slots = new Map<string,MembershipEvent[]>();
  for (const event of events) {
    const anchors=event.after?.map(id=>entries.findIndex(entry=>entry.id===id)).filter(index=>index>=0)??[];
    const index = event.kind==='settings' ? anchors.length?Math.max(...anchors)+1:-1 : entries.findIndex(entry => (entry.epoch ?? 1) >= event.epoch);
    if (index >= 0 && index < offset) continue;
    const key = index < 0 || index>=entries.length ? '' : entries[index].id;
    slots.set(key,[...(slots.get(key) ?? []),event]);
  }
  return slots;
}

export function settingsNotices(room:GroupRoom,value:GroupAppearance):MembershipEvent[]{
  if(value.kind!=='settings'||!value.event)return room.membershipEvents??[];
  const e=value.event;
  return restoreMembershipEvents([...(room.membershipEvents??[]),{id:e.id,epoch:value.epoch,kind:'settings',actor:value.by,target:value.by,
    actorName:room.profiles?.[value.by]?.nickname,after:e.after,at:e.at,...e.title?{title:value.title}:{},...e.photo?{photo:true}:{}}]);
}
