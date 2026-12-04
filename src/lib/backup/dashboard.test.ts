import {describe,it,expect} from 'vitest';
import {backupCoverage,verifiedBackupReceipt,latestCoverage,backupDueAt,backupCalendar,emptyBackupDashboard,normalizeBackupDashboard} from './dashboard';
import {normalizeLocalChatData,sealChatData,openSealedChatData,deriveChatStoreKey} from '$lib/chat/local-store';
import {encodeAccountId} from '$lib/addressing/bech32m.js';
const owner=encodeAccountId(new Uint8Array(20).fill(1));
const id='10000000-0000-4000-8000-000000000001';
const base=()=>normalizeLocalChatData({selfNickname:'Private name',chats:{order:[owner],byPeer:{[owner]:{messages:[{id,from:owner,direction:'outgoing',text:'Private history',timestamp:1,delivery:'queued'}]}}}});
describe('backup dashboard evidence and reminders',()=>{
  it('records only bounded metadata, encrypts it with profile storage, and distinguishes changed content from delivery progress',async()=>{
    const data=base(),profile={accountId:owner,data,files:new Map<string,Uint8Array>()};
    const r=await verifiedBackupReceipt(profile,'full',id,new Date(Date.now()-86400000).toISOString(),100);
    expect(JSON.stringify(r)).not.toContain('Private');
    const journal={...emptyBackupDashboard(),receipts:[r]};data.backupDashboard=journal;
    const key=await deriveChatStoreKey(new Uint8Array(32).fill(4),owner),sealed=await sealChatData(key,owner,data);
    expect((await openSealedChatData(key,owner,sealed)).backupDashboard).toEqual(journal);
    data.chats.byPeer[owner].messages[0].delivery='read';
    const same=await backupCoverage(data,new Map());
    expect(same.find(c=>c.section==='chats')?.digest).toBe(r.coverage.find(c=>c.section==='chats')?.digest);
    data.chats.byPeer[owner].messages[0].text='Changed';
    expect((await backupCoverage(data,new Map())).find(c=>c.section==='chats')?.digest).not.toBe(r.coverage.find(c=>c.section==='chats')?.digest);
    expect(latestCoverage(journal,'groups')?.id).toBe(id);
  });
  it('does not turn a data-only copy or rechecking an old file into fresh full protection',async()=>{
    const old=Date.now()-20*86400000,p={accountId:owner,data:base(),files:new Map<string,Uint8Array>()};
    const full=await verifiedBackupReceipt(p,'full',id,new Date(old).toISOString(),200);
    const partial=await verifiedBackupReceipt(p,'data',id,new Date().toISOString(),100);
    expect(partial.coverage.map(c=>c.section)).not.toContain('groups');expect(partial.coverage.map(c=>c.section)).not.toContain('ai');
    const state={...emptyBackupDashboard(),receipts:[full,partial],reminder:{days:7,startedAt:old-86400000,snoozedUntil:0,notifiedAt:0}};
    expect(backupDueAt(state)).toBe(old+7*86400000);
    state.reminder.snoozedUntil=Date.now()+86400000;
    expect(backupDueAt(state)).toBe(state.reminder.snoozedUntil);
  });
  it('rejects malformed/unbounded journal fields and exports a private recurring calendar event',()=>{
    const state=normalizeBackupDashboard({receipts:[{id,accountId:owner,createdAt:Infinity,verifiedAt:1,mode:'full'}],reminder:{days:999}});
    expect(state).toEqual(emptyBackupDashboard());
    const ics=backupCalendar(7,Date.UTC(2026,11,3,12));
    expect(ics).toContain('RRULE:FREQ=DAILY;INTERVAL=7\r\n');expect(ics).toContain('BEGIN:VALARM');expect(ics).toContain('DTSTART:20261210T120000Z');
    expect(ics).not.toContain(owner);expect(()=>backupCalendar(0)).toThrow();
  });
});
