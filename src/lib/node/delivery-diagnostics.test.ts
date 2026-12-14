import { describe, expect, it, vi } from 'vitest';
import { CourierController } from './courier-controller';
import { emptyCourierState } from './courier-state';
import { createCourierJob, generateCourierKey, signCourier } from './courier-crypto';
import { cipherDigest } from './offline-crypto';
import { COURIER_PROTOCOL } from './courier-protocol.js';
import { deliveryFailure, queueFailure, deliveryDiagnosticMessages, emptyDeliveryDiagnostics,fileReceiveFailure } from './delivery-diagnostics';
import { WebCryptoIdentity } from '$lib/identity/webcrypto';
import { accountIdFromPublicKey } from '$lib/addressing/account-id.js';
import { encodeChatContent } from '$lib/chat/message-details';
import { emptySessionChats, ensureConversation, setContactState } from '$lib/chat/session-chats';

async function account() {
  const identity = new WebCryptoIdentity(); await identity.create();
  return { identity, address: await accountIdFromPublicKey(await identity.getPublicKeyBytes()) };
}
describe('privacy-safe delivery diagnostics', () => {
  it('records the failed file stage without exposing arbitrary exceptions or private file data',()=>{
    expect(fileReceiveFailure(Error('secret-file-name token=private'),'save-part',0)).toEqual({stage:'save-part',index:0,code:'unclassified_failure'});
    expect(fileReceiveFailure(new DOMException('private origin','QuotaExceededError'),'save-part',3)).toEqual({stage:'save-part',index:3,code:'QuotaExceededError'});
    expect(fileReceiveFailure(Error('attachment_digest_mismatch'),'verify-file',11).code).toBe('attachment_digest_mismatch');
  });
  it('does not present a network outage or an unknown exception as a signature failure',()=>{
    for(const error of [new TypeError('secret fetch URL'),new DOMException('timeout','AbortError'),Error('node_unavailable')]){
      expect(deliveryFailure(error)).toContain('Сетевой запрос');
      expect(queueFailure(error)).toContain('Сетевой запрос');
      expect(deliveryFailure(error)).not.toContain('secret');
    }
    expect(deliveryFailure(Error('unknown'))).not.toContain('подписи');
    expect(deliveryFailure(Error('invalid_courier_signature'))).toContain('не прошли проверку');
    expect(deliveryFailure(Error('invalid_courier_job'))).toContain('дату и время');
    expect(deliveryFailure(Error('invalid_courier_job'))).not.toContain('Подпись');
    const diagnostics={...emptyDeliveryDiagnostics(),failure:'same',remoteInboxFailure:'same',groupInboxFailure:'other'};
    expect(deliveryDiagnosticMessages(diagnostics,'same')).toEqual(['same','other']);
  });
  it('retries HTTPS after a network outage without needing a new signaling connection',async()=>{
    const recipient=await account(),node=await account();
    let state={...emptyCourierState(),node:{url:'https://node.example',nodeId:'a'.repeat(32),address:node.address}},online=false;
    const status=vi.fn();let diagnostic=emptyDeliveryDiagnostics();
    const worker=new CourierController({...recipient,state:()=>state,update:value=>{state=value as typeof state;},chats:emptySessionChats,
      persist:async()=>true,receive:()=>{},delivery:()=>{},publish:async()=>{},error:()=>{},status,diagnostics:value=>{diagnostic=value;},
      request:async(_url,_node,_identity,_address,path)=>{
        if(!online)throw new TypeError('Failed to fetch');
        if(path==='/outbox/status')return {address:node.address,inboxProtocol:'automesh-inbox-v1'};
        if(path==='/inbox/list')return {protocol:'automesh-inbox-v1',deliveries:[],cursor:''};
        throw Error('unexpected_request');
      }});
    try{
      await expect(worker.poll()).rejects.toThrow('Failed to fetch');
      expect(status.mock.calls.at(-1)?.[0].connection).toBe('offline');
      expect(diagnostic.failure).toBe('');
      online=true;await worker.poll();
      expect(status.mock.calls.at(-1)?.[0].connection).toBe('connected');
      expect(diagnostic.inboxAt).toBeGreaterThan(0);expect(diagnostic.failure).toBe('');
      expect(diagnostic.envelopeAt).toBe(0);expect(diagnostic.receiptAt).toBe(0);
    }finally{worker.stop();await worker.settled();recipient.identity.dispose();node.identity.dispose();}
  });
  it('keeps a group sync outage separate from envelope verification until a real successful retry',async()=>{
    const recipient=await account(),node=await account();let now=Date.now(),online=false;
    const clock=vi.spyOn(Date,'now').mockImplementation(()=>now);
    let state={...emptyCourierState(),node:{url:'https://node.example',nodeId:'a'.repeat(32),address:node.address}},diagnostic=emptyDeliveryDiagnostics();
    const worker=new CourierController({...recipient,state:()=>state,update:value=>{state=value as typeof state;},chats:emptySessionChats,
      persist:async()=>true,receive:()=>{},delivery:()=>{},publish:async()=>{},error:()=>{},diagnostics:value=>{diagnostic=value;},
      groups:{posts:()=>[],eligible:()=>false,status:async()=>{},receive:async()=>false,
        recovery:{prepare:async()=>{},records:()=>[],receive:async()=>{},replay:async()=>{}}},
      request:async(_url,_node,_identity,_address,path)=>{
        if(path==='/outbox/status')return {address:node.address,groupStateProtocol:'automesh-group-state-v1'};
        if(path==='/group-state/list'){
          if(!online)throw TypeError('Failed to fetch');
          return {protocol:'automesh-group-state-v1',records:[],cursor:''};
        }
        throw Error('unexpected_request');
      }});
    try{
      await worker.poll();expect(diagnostic.groupStateFailure).toContain('Сетевой запрос');expect(diagnostic.failure).toBe('');
      online=true;await worker.poll();expect(diagnostic.groupStateFailure).not.toBe(''); // Retry cooldown is not a successful check.
      now+=15001;await worker.poll();expect(diagnostic.groupStateFailure).toBe('');
      expect(diagnostic.envelopeAt).toBe(0);expect(diagnostic.receiptAt).toBe(0);
    }finally{worker.stop();await worker.settled();clock.mockRestore();recipient.identity.dispose();node.identity.dispose();}
  });
  it('clears recovered group inbox errors without inventing a failed envelope',async()=>{
    const recipient=await account(),node=await account();let now=Date.now(),online=false;
    const clock=vi.spyOn(Date,'now').mockImplementation(()=>now);
    let state={...emptyCourierState(),node:{url:'https://node.example',nodeId:'a'.repeat(32),address:node.address}},diagnostic=emptyDeliveryDiagnostics();
    const worker=new CourierController({...recipient,state:()=>state,update:value=>{state=value as typeof state;},chats:emptySessionChats,
      persist:async()=>true,receive:()=>{},delivery:()=>{},publish:async()=>{},error:()=>{},diagnostics:value=>{diagnostic=value;},
      groups:{posts:()=>[],eligible:()=>false,status:async()=>{},receive:async()=>false,
        shared:{posts:()=>[],eligible:()=>false,receive:async()=>undefined,record:async()=>{}}},
      request:async(_url,_node,_identity,_address,path)=>{
        if(path==='/outbox/status')return {address:node.address};
        if(path==='/group-inbox/list'){
          if(!online)throw TypeError('Failed to fetch');
          return {protocol:'automesh-inbox-v1',deliveries:[],cursor:''};
        }
        throw Error('unexpected_request');
      }});
    try{
      await worker.poll();await worker.settled();expect(diagnostic.groupInboxFailure).toContain('Сетевой запрос');
      expect(diagnostic.failure).toBe('');expect(diagnostic.remoteInboxFailure??'').toBe('');
      online=true;now+=5001;await worker.poll();await worker.settled();expect(diagnostic.groupInboxFailure).toBe('');
      expect(diagnostic.envelopeAt).toBe(0);expect(diagnostic.receiptAt).toBe(0);
    }finally{worker.stop();await worker.settled();clock.mockRestore();recipient.identity.dispose();node.identity.dispose();}
  });
  it('never displays raw exceptions, message text, addresses or credentials', () => {
    const sensitive = 'secret@example.com message=password-token';
    expect(deliveryFailure(new Error(sensitive))).not.toContain(sensitive);
    expect(deliveryFailure(new Error('courier_not_saved'))).toContain('Подтверждение не отправлено');
    for(const code of ['courier_key_import_failed','courier_key_agreement_failed','courier_decryption_failed','invalid_courier_recipient','invalid_courier_packet','invalid_attachment_manifest'])
      expect(deliveryFailure(new Error(code))).toContain(`Код: ${code}`);
  });
  it('tracks a verified envelope but not a save or receipt before durable persistence, then acknowledges a retry', async () => {
    const [sender, recipient, node] = await Promise.all([account(), account(), account()]);
    const expiresAt = Date.now() + 60000, key = await generateCourierKey(sender.address, expiresAt);
    const bundle = await signCourier('prekeys', { protocol: COURIER_PROTOCOL, from: recipient.address, to: sender.address,
      expiresAt, keys: [{ id: key.id, publicKey: key.publicKey }] }, recipient.identity);
    const id = crypto.randomUUID();
    const job = await createCourierJob(sender.identity, sender.address, node.address, bundle, key, id, Date.now(), encodeChatContent('private text'));
    const hop = await signCourier('hop', { protocol: COURIER_PROTOCOL, courier: node.address, id, digest: await cipherDigest(job.body.packet) }, node.identity);
    let state = { ...emptyCourierState(), keys: [key] }, diagnostic = emptyDeliveryDiagnostics(), saved = false;
    const chats = setContactState(ensureConversation(emptySessionChats(), sender.address), sender.address, 'accepted');
    const receive = vi.fn(), reply = vi.fn();
    const worker = new CourierController({ ...recipient, state: () => state, update: value => { state = value; }, chats: () => chats,
      persist: async () => saved, receive, delivery: () => {}, publish: async () => {}, error: () => {}, diagnostics: value => { diagnostic = value; } });
    try {
      await expect(worker.receive({ from: node.address, job, hop }, reply)).rejects.toThrow('courier_not_saved');
      expect(diagnostic.envelopeAt).toBeGreaterThan(0);
      expect(diagnostic.savedAt).toBe(0); expect(diagnostic.receiptAt).toBe(0); expect(reply).not.toHaveBeenCalled();
      expect(diagnostic.failure).toContain('копия остаётся на ноде');
      saved = true; await worker.receive({ from: node.address, job, hop }, reply);
      expect(reply).toHaveBeenCalledOnce(); expect(receive).toHaveBeenCalledOnce();
      expect(diagnostic.savedAt).toBeGreaterThan(0); expect(diagnostic.receiptAt).toBeGreaterThan(0); expect(diagnostic.failure).toBe('');
      worker.stop(); const snapshot = diagnostic;
      await expect(worker.receive({ from: node.address, job, hop }, reply)).rejects.toThrow('courier_busy');
      expect(diagnostic).toBe(snapshot);
    } finally { worker.stop(); await worker.settled(); }
  });
});
