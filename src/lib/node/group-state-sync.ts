import {GROUP_STATE_PROTOCOL,parseGroupArchive,archiveSlot,type GroupArchive} from '$lib/groups/recovery';
export type GroupStateSource={url:string;nodeId:string;address:string};
type Groups={prepare():Promise<void>;records():Iterable<GroupArchive>;receive(value:unknown):Promise<void>;replay():Promise<void>};
// Metadata sync has its own bounded scheduling; a failed node state checkpoint
// must not block chat packets or attachment transfers.
export class GroupStateSync {
  private busy=new Set<string>();
  private observed=new Map<string,Map<string,string>>();
  private cursors=new Map<string,string>();
  private uploads=new Map<string,Map<string,string>>();
  private obsolete=new Map<string,Set<string>>();
  private retry=new Map<string,number>();
  constructor(private port:{self:string;active():boolean;groups:Groups;request(source:GroupStateSource,path:string,body:unknown):Promise<any>}){}
  async poll(source:GroupStateSource,write=false){
    const id=source.url+'|'+source.nodeId;
    if(!this.port.active()||this.busy.has(id)||Date.now()<(this.retry.get(id)??0))return false;
    this.busy.add(id);
    try{
      // Download checkpoints before preparing this session's own copy, so an
      // empty/new session cannot replace the last usable encrypted checkpoint.
      const result=await this.port.request(source,'/group-state/list',{cursor:this.cursors.get(id)??''});
      if(!this.port.active())return;
      if(result?.protocol!==GROUP_STATE_PROTOCOL||!Array.isArray(result.records)||result.records.length>4||
        typeof result.cursor!=='string'||result.cursor!==''&&!/^[a-f0-9]{64}$/.test(result.cursor))throw Error('invalid_group_state');
      const records:GroupArchive[]=result.records.flatMap((raw:unknown)=>{const a=parseGroupArchive(raw);return a?[a]:[];});
      const observed=this.observed.get(id)??new Map<string,string>();this.observed.set(id,observed);
      for(const value of records)observed.set(value.body.group+':'+archiveSlot(value),value.signature);
      records.sort((a:GroupArchive,b:GroupArchive)=>Number(b.body.kind==='checkpoint')-Number(a.body.kind==='checkpoint')||a.body.epoch-b.body.epoch||a.body.revision-b.body.revision);
      for(const value of records){if(!this.port.active())return;await this.port.groups.receive(value).catch(()=>{});}
      await this.port.groups.replay();
      this.cursors.set(id,result.cursor);
      // Finish the full initial scan before publishing backups: a checkpoint
      // later in the inbox may contain a group missing from this device.
      if(result.cursor===''){
        await this.port.groups.prepare();
        const known=this.uploads.get(id)??new Map<string,string>();this.uploads.set(id,known);let sent=0;
        for(const [slot,signature]of known)if(observed.get(slot)!==signature)known.delete(slot);
        for(const value of this.port.groups.records()){
          if(!this.port.active())return;
          if(!write&&!(value.body.from===this.port.self&&(value.body.kind==='leave'||value.body.kind==='repair'&&value.body.repair?.type==='request')))continue;
          const slot=value.body.group+':'+archiveSlot(value);
          if(known.get(slot)===value.signature||this.obsolete.get(id)?.has(value.signature))continue;
          // A node accepts only its configured members as storage custodians.
          const answer=await this.port.request(source,'/group-state/put',{value});
          if(answer?.protocol!==GROUP_STATE_PROTOCOL||typeof answer.id!=='string'||!/^[a-f0-9]{64}$/.test(answer.id)||
            !Number.isSafeInteger(answer.revision)||!Number.isSafeInteger(answer.epoch)||answer.epoch<value.body.epoch||
            answer.epoch===value.body.epoch&&(value.body.kind==='checkpoint'?(!Number.isSafeInteger(answer.stateEpoch)||answer.stateEpoch!<value.body.stateEpoch!||answer.stateEpoch===value.body.stateEpoch&&answer.revision<value.body.revision):answer.revision<value.body.revision))throw Error('invalid_group_state');
          if(answer.obsolete===true){const retired=this.obsolete.get(id)??new Set<string>();retired.add(value.signature);if(retired.size>8192)retired.delete(retired.values().next().value!);this.obsolete.set(id,retired);}
          known.set(slot,value.signature);if(++sent>=4)break;
        }
      }
      if(result.cursor==='')this.observed.delete(id);
      this.retry.delete(id);
      return true;
    }catch(error){if(this.port.active())this.retry.set(id,Date.now()+15000);throw error;}finally{this.busy.delete(id);}
  }
}
