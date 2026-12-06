import {expect,it} from 'vitest';
import {nodeTransferUpdate,peerDisconnectedMessage,fileEntryUpdate,effectiveDeliveryIssue} from './node-transfer';
import {emptySessionChats,ensureConversation,saveChats,restoreChats,type ChatEntry} from './session-chats';
import {nodeInteractionGroups} from './node-queue-overview';
const m:ChatEntry={id:'file',from:'me',direction:'outgoing',text:'',timestamp:1,delivery:'queued',fileStatus:'sending',fileProgress:42,deliveryIssue:'node_unavailable'};
it('keeps completed files confirmed after late failures/cancels and still permits local deletion',()=>{
 const done={...m,fileStatus:'ready' as const,delivery:'read' as const,deliveryIssue:undefined};
 for(const fileStatus of ['failed','rejected','canceled','sending','queued'] as const)
   expect(fileEntryUpdate(done,{fileStatus,fileProgress:0,fileAccepted:false})).toEqual(done);
 expect(fileEntryUpdate(done,{fileProgress:0})).toEqual(done);
 expect(fileEntryUpdate(done,{fileDeleted:true})).toMatchObject({fileStatus:'ready',delivery:'read',fileDeleted:true});
 expect(fileEntryUpdate(m,{fileStatus:'ready'}).fileStatus).toBe('ready');
});
it('preserves independent HTTPS progress when signaling disconnects, while resetting an interrupted direct transfer',()=>{
 const upload=nodeTransferUpdate(m,'uploading');expect(upload.deliveryIssue).toBeUndefined();expect(peerDisconnectedMessage(upload)).toBe(upload);
 expect(peerDisconnectedMessage(m)).toMatchObject({fileProgress:0,fileStatus:'queued'});
 expect(nodeTransferUpdate({...m,deliveryIssue:'node_full'},'preparing').deliveryIssue).toBe('node_full');
});
it('never restores runtime activity or labels an unstarted durable reservation as uploading',()=>{
 const state=ensureConversation(emptySessionChats(),'peer');state.byPeer.peer.messages=[{...m,courierStage:'uploading'}];
 const saved=saveChats(state);expect(JSON.stringify(saved)).not.toContain('courierStage');
 expect(restoreChats(saved).byPeer.peer.messages[0].courierStage).toBeUndefined();
 const groups=nodeInteractionGroups([{...m,deliveryIssue:undefined,fileStatus:'queued'}],new Set(['file']));
 expect(groups.transmitting).toHaveLength(0);expect(groups.retrying).toHaveLength(1);
});

it('reconciles node-quota failure, direct transfer, late node callback and durable receipt in every display',async()=>{
 const {messageStatus}=await import('./message-presentation');const {transferActivity}=await import('./transfer-activity');const {deliveryAttention}=await import('./delivery-attention');
 const file={id:'f',name:'music.mp3',mime:'audio/mpeg',size:100,sha256:'a'.repeat(64)};
 const queued={...m,file,fileStatus:'queued' as const,deliveryIssue:'node_storage_full' as const,fileProgress:0};
 expect(messageStatus(queued).tone).toBe('error');
 let direct=fileEntryUpdate(queued,{fileStatus:'sending',fileProgress:10});
 expect(direct.deliveryIssue).toBeUndefined();
 direct={...direct,deliveryIssue:'node_storage_full'}; // old HTTPS worker completes late
 expect(effectiveDeliveryIssue(direct)).toBeUndefined();expect(messageStatus(direct).tone).toBe('waiting');expect(transferActivity([direct]).outgoing.failed).toBe(0);expect(deliveryAttention([direct])).toBeNull();
 const awaiting=fileEntryUpdate(direct,{fileStatus:'offered',fileProgress:100});expect(messageStatus(awaiting).tone).toBe('waiting');
 const done=fileEntryUpdate(awaiting,{fileStatus:'ready'});expect(done.deliveryIssue).toBeUndefined();expect(messageStatus(done).tone).toBe('success');expect(transferActivity([done]).outgoing.count).toBe(0);
 const disconnected=peerDisconnectedMessage(direct);expect(effectiveDeliveryIssue(disconnected)).toBe('node_storage_full');
 expect(nodeTransferUpdate(queued,'uploading').deliveryIssue).toBeUndefined();
 expect(effectiveDeliveryIssue({...direct,deliveryIssue:'primary_policy_invalid'})).toBe('primary_policy_invalid');
});

it('keeps a late HTTPS progress/activity callback from replacing the active direct route',()=>{
 const file={id:'f',name:'f',mime:'audio/mpeg',size:100,sha256:'b'.repeat(64)};
 const node=fileEntryUpdate({...m,file,courierStage:'uploading'},{fileStatus:'sending',fileProgress:70},'node');expect(node.fileRoute).toBe('node');expect(node.courierStage).toBe('uploading');
 const direct=fileEntryUpdate(node,{fileStatus:'sending',fileProgress:10});expect(direct.fileRoute).toBe('direct');expect(direct.courierStage).toBeUndefined();
 expect(nodeTransferUpdate(direct,'retrying')).toBe(direct);expect(fileEntryUpdate(direct,{fileStatus:'sending',fileProgress:80},'node')).toBe(direct);
 const interrupted=peerDisconnectedMessage(direct);expect(interrupted.fileRoute).toBeUndefined();
 const resumed=fileEntryUpdate(interrupted,{fileStatus:'sending',fileProgress:80},'node');expect(resumed.fileRoute).toBe('node');expect(resumed.fileProgress).toBe(80);
 const done=fileEntryUpdate(resumed,{fileStatus:'ready'});expect(done.fileRoute).toBeUndefined();expect(fileEntryUpdate(done,{fileStatus:'failed'},'node').fileStatus).toBe('ready');
});
