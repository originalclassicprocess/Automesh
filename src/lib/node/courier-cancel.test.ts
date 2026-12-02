import {it,expect,vi} from 'vitest';
import {CourierController} from './courier-controller';
import {emptyCourierState,restoreCourierState,type CourierState} from './courier-state';
import {createCourierJob,generateCourierKey,signCourier,verifyCourier} from './courier-crypto';
import {WebCryptoIdentity} from '$lib/identity/webcrypto';
import {accountIdFromPublicKey} from '$lib/addressing/account-id';
import {emptySessionChats,ensureConversation,setContactState} from '$lib/chat/session-chats';

it.each([false,true])('persists and retries an interrupted node cancellation after restart (legacy group: %s)',async(group)=>{
  const [owner,peer,node]=await Promise.all([0,1,2].map(async()=>{const identity=new WebCryptoIdentity();await identity.create();return{identity,address:await accountIdFromPublicKey(await identity.getPublicKeyBytes())};}));
  const expires=Date.now()+60000,key=await generateCourierKey(owner.address,expires),id=crypto.randomUUID();
  const bundle=await signCourier('prekeys',{protocol:'automesh-courier-v1',from:peer.address,to:owner.address,expiresAt:expires,keys:[{id:key.id,publicKey:key.publicKey}]},peer.identity);
  const job=await createCourierJob(owner.identity,owner.address,node.address,bundle,{id:key.id,publicKey:key.publicKey},id,Date.now(),'test',false);
  let state:CourierState={...emptyCourierState(),node:{url:'https://node.example',nodeId:'a'.repeat(32),address:node.address},pending:[job],
    ...group?{groupJobs:{[id]:{group:crypto.randomUUID(),hash:'a'.repeat(64)}}}:{}};
  const chats=setContactState(ensureConversation(emptySessionChats(),peer.address),peer.address,'accepted');
  chats.byPeer[peer.address].messages=[{id,from:owner.address,text:'test',timestamp:Date.now(),direction:'outgoing',delivery:'queued'}];
  const outcomes=vi.fn(),statuses=vi.fn(async()=>{});let fail=true;
  const worker=()=>new CourierController({...owner,state:()=>state,update:value=>{state=value;},chats:()=>chats,
    persist:async()=>true,receive:()=>{},publish:async()=>{},delivery:()=>{},error:()=>{},outcome:outcomes,
    ...group?{groups:{posts:()=>[],eligible:()=>false,status:statuses,receive:async()=>false}}:{},
    request:async(_u,_n,_i,_a,path,body:any)=>{
      if(path==='/outbox/status')return{address:node.address};
      if(path==='/outbox/receipts')return{receipts:[]};
      if(path==='/outbox/cancel'){expect(state.canceling).toContain(id);await verifyCourier(body.job,'job',owner.address);if(fail)throw Error('node_unavailable');return{status:'canceled'};}
      throw Error('unexpected_request:'+path);
    },
  });
  let first=worker();
  try{
    await expect(first.cancel(id)).rejects.toThrow('node_unavailable');expect(state.canceling).toEqual([id]);first.stop();
    state=restoreCourierState(JSON.parse(JSON.stringify(state)));fail=false;first=worker();await first.poll();
    expect(state.canceling).toEqual([]);expect(state.pending).toHaveLength(0);
    if(group)expect(statuses).toHaveBeenCalledWith(expect.anything(),peer.address,'canceled');
    else expect(outcomes).toHaveBeenCalledWith(peer.address,id,'canceled');
  }finally{first.stop();await first.settled();for(const a of [owner,peer,node])a.identity.dispose();}
});
