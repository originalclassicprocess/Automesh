import { expect,it } from 'vitest';
import { membershipEventSlots, restoreMembershipEvents, type MembershipEvent } from './membership-events';
import { encodeAccountId } from '$lib/addressing/bech32m.js';
import type { GroupEntry } from './storage';
it('preserves one event per authenticated change and places notices by epochs despite skewed or late message times',()=>{
  const [actor,target]=[1,2].map(n=>encodeAccountId(new Uint8Array(20).fill(n)));
  const event:MembershipEvent={id:crypto.randomUUID(),epoch:2,kind:'added',actor,target};
  const restored=restoreMembershipEvents([event,event,{...event,id:'invalid'},null]); expect(restored).toEqual([event]);
  const entries=[{id:'old',epoch:1,sentAt:99999},{id:'new',epoch:2,sentAt:1}] as GroupEntry[];
  expect(membershipEventSlots(restored,entries).get('new')).toEqual([event]);
  expect(membershipEventSlots(restored,entries,2).size).toBe(0);
  expect(membershipEventSlots(restored,entries.slice(0,1)).get('')).toEqual([event]);
});

it('deduplicates a rename notice and anchors it after the signed prior messages',()=>{
  const actor=encodeAccountId(new Uint8Array(20).fill(1)),anchor=crypto.randomUUID();
  const event:MembershipEvent={id:crypto.randomUUID(),epoch:1,kind:'settings',actor,target:actor,title:'New',after:[anchor],at:12345};
  const restored=restoreMembershipEvents([event,event]);expect(restored).toEqual([event]);
  const entries=[{id:anchor,epoch:1},{id:'later',epoch:1}] as GroupEntry[];
  expect(membershipEventSlots(restored,entries).get('later')).toEqual([event]);
  expect(membershipEventSlots(restored,entries.slice(0,1)).get('')).toEqual([event]);
});
