import type { GroupRoom, GroupEntry } from '$lib/groups/storage';
import { chatNotificationsMuted, groupNotificationKey, type NotificationState } from './state';
export function notificationGroups(rooms:readonly GroupRoom[],self:string){
  return rooms.filter(room=>room.mls&&!room.departed&&!room.leaving&&room.members.includes(self)).slice(0,12);
}
const fresh=(entry:GroupEntry,now:number)=>!!entry.sentAt&&entry.sentAt>now-86400000&&entry.sentAt<now+300000;
export function freshGroupAlerts(before:readonly GroupRoom[],after:readonly GroupRoom[],self:string,state:NotificationState,viewing:string,now=Date.now()){
  return notificationGroups(after,self).flatMap(room=>{
    if(!state.enabled||viewing===groupNotificationKey(room.id)||chatNotificationsMuted(state,groupNotificationKey(room.id),now))return [];
    const known=new Set(before.find(value=>value.id===room.id)?.entries.map(entry=>entry.id));
    const entries=room.entries.filter(entry=>!known.has(entry.id)&&entry.from!==self&&!entry.hidden&&!entry.action&&entry.unread&&fresh(entry,now));
    const mention=entries.some(entry=>entry.mentions?.some(([, ,peer])=>peer===self));
    return entries.length&&(state.groupModes?.[room.id]!=='mentions'||mention)?[{group:room.id,mention}]:[];
  });
}
export function groupNotificationCandidates(rooms:readonly GroupRoom[],self:string,now=Date.now()){
  return notificationGroups(rooms,self).flatMap(room=>room.members.filter(peer=>peer!==self).flatMap(peer=>{
    const pending=room.entries.filter(entry=>entry.from===self&&!entry.action&&fresh(entry,now)&&
      (entry.audience??room.members).includes(peer)&&!(entry.receivedBy??[]).includes(peer));
    const active=pending.filter(entry=>!entry.hidden&&!entry.transferStopped);
    const entry=active.filter(entry=>entry.mentions?.some(([, ,value])=>value===peer)).at(-1)??active.at(-1)??pending.at(-1);
    if(!entry)return [];
    const stored=entry.nodeStorage?.status==='stored'||(entry.file?entry.nodeFileStatus?.[peer]==='stored':entry.nodeStatus?.[peer]==='stored');
    return [{group:room.id,peer,id:entry.id,mention:!!entry.mentions?.some(([, ,value])=>value===peer),kind:entry.hidden||entry.transferStopped?'cancel' as const:stored?'message' as const:'attempt' as const}];
  }));
}
