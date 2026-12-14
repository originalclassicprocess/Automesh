type Sample={server:number;at:number;wall:number};

// Only short-lived requests to this HTTPS node use its clock. This never changes
// device time, peer timestamps, key lifetimes or another node's validation rules.
export class NodeRequestClock {
  private samples=new Map<string,Sample>();
  observe(origin:string,nodeId:string,expiresAt:unknown,started:number,received:number){
    if(typeof expiresAt!=='number'||!Number.isSafeInteger(expiresAt)||expiresAt<30000||expiresAt>8640000000000000||
      !Number.isFinite(started)||!Number.isFinite(received)||received<started||received-started>30000)return;
    const key=origin+'|'+nodeId;
    this.samples.delete(key);
    this.samples.set(key,{server:expiresAt-30000+(received-started)/2,at:received,wall:Date.now()});
    if(this.samples.size>128)this.samples.delete(this.samples.keys().next().value!);
  }
  now(origin:string,nodeId:string,monotonic=performance.now()):number {
    const sample=this.samples.get(origin+'|'+nodeId),age=sample?monotonic-sample.at:-1;
    // Some mobile browsers pause performance.now during device sleep. Also
    // discard a sample when elapsed wall and monotonic time diverge; the next
    // authenticated HTTP challenge refreshes it without widening any expiry.
    const wall=Date.now();
    return sample&&age>=0&&age<=300000&&Math.abs(wall-sample.wall-age)<=5000?Math.floor(sample.server+age):wall;
  }
}
export const nodeRequestClock=new NodeRequestClock();
