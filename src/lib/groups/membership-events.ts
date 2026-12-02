import { isValidAccountId } from '$lib/addressing/bech32m.js';
import { groupEpoch, uuid, validNickname } from './protocol';
import type { GroupEntry } from './storage';
export type MembershipEvent = {
  id:string; epoch:number; kind:'added'|'left'|'removed'; actor:string; target:string;
  actorName?:string; targetName?:string;
};
export function restoreMembershipEvents(value:unknown):MembershipEvent[] {
  if (!Array.isArray(value)) return [];
  const found = new Set<string>();
  return value.flatMap((event:MembershipEvent) => {
    if (!event || !uuid(event.id) || found.has(event.id) || !groupEpoch(event.epoch) ||
        !['added','left','removed'].includes(event.kind) || !isValidAccountId(event.actor) || !isValidAccountId(event.target)) return [];
    found.add(event.id);
    return [{id:event.id,epoch:event.epoch,kind:event.kind,actor:event.actor,target:event.target,
      ...(validNickname(event.actorName) && event.actorName ? {actorName:event.actorName} : {}),
      ...(validNickname(event.targetName) && event.targetName ? {targetName:event.targetName} : {})}];
  }).sort((a,b) => a.epoch-b.epoch || a.id.localeCompare(b.id));
}
// Membership is a cryptographic epoch boundary, not a sender's wall clock.
// A late old-epoch message remains before its admission/removal notice.
export function membershipEventSlots(events:MembershipEvent[], entries:GroupEntry[], offset=0):Map<string,MembershipEvent[]> {
  const slots = new Map<string,MembershipEvent[]>();
  for (const event of events) {
    const index = entries.findIndex(entry => (entry.epoch ?? 1) >= event.epoch);
    if (index >= 0 && index < offset) continue;
    const key = index < 0 ? '' : entries[index].id;
    slots.set(key,[...(slots.get(key) ?? []),event]);
  }
  return slots;
}
