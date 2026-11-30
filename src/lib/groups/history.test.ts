import { expect, it, vi } from 'vitest';
import { accountIdFromPublicKey } from '$lib/addressing/account-id';
import { encodeAccountId } from '$lib/addressing/bech32m';
import { WebCryptoIdentity } from '$lib/identity/webcrypto';
import { GroupController } from './GroupController';
import { groupEdits, retainGroupActions } from './actions';
import { GROUP_PACKET_BYTES, GROUP_PREFIX, parseGroupFrame, type GroupFrame } from './protocol';
import { groupChronology, restoreGroups, type GroupEntry, type GroupRoom, type GroupRooms } from './storage';

it('preserves and synchronizes more than 128 MLS posts after restart, including older edits and drafts', async () => {
  const accounts = await Promise.all([1, 2].map(async () => {
    const identity = new WebCryptoIdentity(); await identity.create();
    return { identity, address:await accountIdFromPublicKey(await identity.getPublicKeyBytes()) };
  }));
  const rooms: GroupRooms[] = [[], []], packets: GroupFrame[] = [];
  let online = true, failedSave = false;
  const controllers = accounts.map(({identity, address}, index) => new GroupController({
    self:address, identity, active:() => true, allowed:() => true, contact:() => true,
    rooms:() => rooms[index], save:async value => {
      if (failedSave) throw Error('disk full');
      rooms[index] = restoreGroups(structuredClone(value));
    },
    transport:{ ready:() => online, send:async (_peer, frame) => {
      expect(new TextEncoder().encode(GROUP_PREFIX + JSON.stringify(frame)).length).toBeLessThanOrEqual(GROUP_PACKET_BYTES);
      const parsed = parseGroupFrame(frame); expect(parsed).not.toBeNull();
      packets.push(frame);
      queueMicrotask(() => { void controllers[1-index].receive(address, parsed); });
    } },
  }));
  try {
    const id = await controllers[0].create('Long history', [accounts[1].address]);
    await vi.waitFor(() => expect(rooms[1][0]).toBeDefined());
    await controllers[1].accept(id);
    await vi.waitFor(() => expect(rooms.every(([room]) => !!room.mls)).toBe(true));
    for (let i = 0; i < 180; i++) await controllers[0].send(id, `Post ${i}`);
    await vi.waitFor(() => expect(rooms[1][0].entries).toHaveLength(180), { timeout:15000 });
    online = false;
    controllers.forEach((controller, index) => controller.peerOffline(accounts[1-index].address));
    for (let i = 180; i < 360; i++) await controllers[0].send(id, `Post ${i}`);
    const first = rooms[0][0].entries[0];
    await controllers[0].actOnMessage(id, { kind:'edit', targetId:first.id, text:'Edited oldest post', previousRevision:0 });
    const draft = { text:'A durable reply', replyTo:first.id };
    await Promise.all([controllers[0].saveDraft(id,{text:'intermediate'}), controllers[0].saveDraft(id,draft)]);
    expect(rooms[0][0].composerDraft).toEqual(draft);
    failedSave = true;
    await expect(controllers[0].saveDraft(id,{text:'cannot save'})).rejects.toThrow('disk full');
    expect(rooms[0][0].composerDraft).toEqual(draft);
    await expect(controllers[0].settled()).rejects.toThrow('disk full');
    failedSave = false;
    await controllers[0].settled();
    expect(rooms[0][0].composerDraft?.text).toBe('cannot save');
    await controllers[0].saveDraft(id,draft);
    rooms.forEach((room,index) => rooms[index] = restoreGroups(JSON.parse(JSON.stringify(room))));
    expect(rooms[0][0].entries).toHaveLength(360);
    expect(rooms[1][0].entries).toHaveLength(180);
    online = true;
    controllers.forEach((controller,index) => controller.peerOnline(accounts[1-index].address));
    await vi.waitFor(() => expect(rooms[1][0].entries).toHaveLength(360), { timeout:45000 });
    await vi.waitFor(() => expect(groupEdits(rooms[1][0]).get(first.id)?.text).toBe('Edited oldest post'));
    expect(groupChronology(rooms[1][0].entries).map(entry => entry.text)).toEqual(Array.from({length:360},(_,i)=>`Post ${i}`));
    const pages = packets.filter(frame => frame.type === 'sync' && frame.inventory);
    expect(pages.length).toBeGreaterThan(3);
    const before = rooms[1][0].entries.length;
    controllers[0].peerOnline(accounts[1].address);
    await new Promise(resolve => setTimeout(resolve,100));
    await Promise.all(controllers.map(controller => controller.settled()));
    expect(rooms[1][0].entries).toHaveLength(before);
    await controllers[0].saveDraft(id,{text:''});
    expect(rooms[0][0].composerDraft).toBeUndefined();
  } finally {
    controllers.forEach(controller => controller.close());
    accounts.forEach(({identity}) => identity.dispose());
  }
}, 120000);

it('retains edits and reactions throughout a long saved history and sorts a reverse causal chain', () => {
  const from = encodeAccountId(new Uint8Array(20).fill(1));
  const peer = encodeAccountId(new Uint8Array(20).fill(2));
  const entries: GroupEntry[] = Array.from({length:3000},(_,i)=>({
    id:crypto.randomUUID(), from, text:String(i), hash:i.toString(16).padStart(64,'0'), packet:'AAAA', sentAt:3001-i,
  }));
  for (let i=1;i<entries.length;i++) entries[i].after=[entries[i-1].id];
  const room: GroupRoom = {id:crypto.randomUUID(),title:'History',owner:from,members:[from,peer],keys:{},entries};
  const actions: GroupEntry[] = entries.map((entry,i)=>({...entry,id:crypto.randomUUID(),text:'',after:undefined,
    action:{kind:'edit',targetId:entry.id,text:`edit ${i}`,revision:1}}));
  expect(retainGroupActions(room, actions)).toHaveLength(3000);
  room.actions = actions;
  const restored = restoreGroups(JSON.parse(JSON.stringify([room])))[0];
  expect(restored.entries).toHaveLength(3000);
  expect(restored.actions).toHaveLength(3000);
  expect(groupChronology(entries).map(entry=>entry.text)).toEqual(entries.map(entry=>entry.text));
});

it('rejects malformed inventory pages without raising the wire packet limit', () => {
  const frame={type:'sync',group:crypto.randomUUID(),known:[],seen:[],hasWelcome:true,paged:true,actionKnown:'',
    inventory:{id:crypto.randomUUID(),part:0,last:true}};
  expect(parseGroupFrame(frame)).toMatchObject({inventory:frame.inventory});
  expect(parseGroupFrame({...frame,inventory:{...frame.inventory,part:-1}})).toBeNull();
  expect(parseGroupFrame({...frame,inventory:{...frame.inventory,last:'yes'}})).toBeNull();
  expect(parseGroupFrame({...frame,paged:false})).toBeNull();
});
