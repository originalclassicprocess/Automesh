import {expect,it} from 'vitest';
import {encodeAccountId} from '$lib/addressing/bech32m.js';
import {freshGroupAlerts,groupNotificationCandidates} from './groups';
import {emptyNotifications,muteChatNotifications,groupNotificationKey,normalizeNotifications} from './state';
import type {GroupRoom} from '$lib/groups/storage';
const [self,peer]=[1,2].map(n=>encodeAccountId(new Uint8Array(20).fill(n)));
function room():GroupRoom{return{id:crypto.randomUUID(),title:'Private',mls:'state',owner:self,members:[self,peer],keys:{},entries:[{id:crypto.randomUUID(),from:peer,text:'@me',sentAt:Date.now(),unread:true,hash:'a'.repeat(64),packet:'sealed',mentions:[[0,3,self]]}]};}
it('alerts once for a newly committed incoming message and skips replay, file-state changes, history and the viewed group',()=>{
  const r=room(),state={...emptyNotifications(),enabled:true};
  expect(freshGroupAlerts([], [r],self,state,'')).toEqual([{group:r.id,mention:true}]);
  expect(freshGroupAlerts([r],[structuredClone(r)],self,state,'')).toEqual([]);
  expect(freshGroupAlerts([],[r],self,state,groupNotificationKey(r.id))).toEqual([]);
  r.entries[0].sentAt=Date.now()-2*86400000;expect(freshGroupAlerts([],[r],self,state,'')).toEqual([]);
});
it('persists group-only preferences and limits the mentions mode without muting ordinary contacts',()=>{
  const r=room(),state={...emptyNotifications(),enabled:true,groupModes:{[r.id]:'mentions' as const}};
  r.entries[0].mentions=undefined;expect(freshGroupAlerts([],[r],self,state,'')).toEqual([]);
  r.entries[0].mentions=[[0,3,self]];expect(freshGroupAlerts([],[r],self,state,'')).toHaveLength(1);
  const muted=normalizeNotifications(muteChatNotifications(state,groupNotificationKey(r.id),3600000));
  expect(muted.groupModes?.[r.id]).toBe('mentions');expect(muted.muted?.[peer]).toBeUndefined();expect(freshGroupAlerts([],[r],self,muted,'')).toEqual([]);
});
it('considers the frozen audience, delivery acknowledgements and cancellation, and never notifies from relayed messages',()=>{
  const r=room();expect(groupNotificationCandidates([r],self)).toEqual([]);
  r.entries[0].from=self;expect(groupNotificationCandidates([r],self)).toEqual([]);
  r.entries[0].nodeStatus={[peer]:'stored'};expect(groupNotificationCandidates([r],self)).toHaveLength(1);
  r.entries[0].receivedBy=[peer];expect(groupNotificationCandidates([r],self)).toEqual([]);
  r.entries[0].receivedBy=[];r.entries[0].transferStopped=true;expect(groupNotificationCandidates([r],self)[0].kind).toBe('cancel');
  r.entries[0].audience=[self];expect(groupNotificationCandidates([r],self)).toEqual([]);
});

it('waits for the full file on the node, does not confuse a card ACK with a full receipt and excludes P2P recipients',()=>{
  const r=room(),entry=r.entries[0];entry.from=self;entry.receivedBy=[peer];
  entry.file={id:entry.id,name:'image.jpg',mime:'image/jpeg',size:10,sha256:'b'.repeat(64)};
  entry.nodeStorage={courier:self,custodian:self,expiresAt:Date.now()+10000,status:'uploading'};
  expect(groupNotificationCandidates([r],self)).toEqual([]);
  entry.nodeStorage.status='stored';expect(groupNotificationCandidates([r],self)).toHaveLength(1);
  entry.fileReceivedBy=[peer];expect(groupNotificationCandidates([r],self)).toEqual([]);
});
it('does not alert for a file card or a P2P copy; alerts once after durable node download',()=>{
  const r=room(),state={...emptyNotifications(),enabled:true},entry=r.entries[0];
  entry.file={id:entry.id,name:'image.jpg',mime:'image/jpeg',size:10,sha256:'b'.repeat(64)};
  expect(freshGroupAlerts([],[r],self,state,'')).toEqual([]);
  const before=structuredClone(r);entry.fileReady=true;expect(freshGroupAlerts([before],[r],self,state,'')).toEqual([]);
  entry.route={peer,node:self};expect(freshGroupAlerts([before],[r],self,state,'')).toHaveLength(1);
  expect(freshGroupAlerts([structuredClone(r)],[r],self,state,'')).toEqual([]);
});
