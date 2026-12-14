import{afterEach,describe,it,expect,vi}from'vitest';
import{NodeRequestClock}from'./request-clock';
import{validAttachmentRequest,ATTACHMENT_PROTOCOL}from'./attachment-protocol.js';
afterEach(()=>vi.restoreAllMocks());
describe('node-scoped short request time',()=>{
  it.each([-60000,60000])('keeps strict attachment expiry valid with a device clock skew of %s ms',skew=>{
    const server=1800000000000,clock=new NodeRequestClock();
    const now=vi.spyOn(Date,'now').mockReturnValue(server+skew);
    clock.observe('https://one.example','a',server+30000,100,300);
    const proof=(expiresAt:number)=>({body:{protocol:ATTACHMENT_PROTOCOL,id:'a'.repeat(32),index:0,requestId:'b'.repeat(32),expiresAt},publicKey:'04'+'a'.repeat(128),signature:'b'.repeat(128)});
    const old=proof(Date.now()+30000),corrected=proof(clock.now('https://one.example','a',1300)+30000);
    expect(clock.now('https://two.example','a',1300)).toBe(server+skew);
    expect(clock.now('https://one.example','b',1300)).toBe(server+skew);
    now.mockReturnValue(server+1100);
    expect(validAttachmentRequest(old)).toBe(false);expect(validAttachmentRequest(corrected)).toBe(true);
    expect(clock.now('https://one.example','a',300301)).toBe(server+1100);
  });
  it('ignores malformed clocks and samples delayed beyond the challenge lifetime',()=>{
    const clock=new NodeRequestClock();vi.spyOn(Date,'now').mockReturnValue(12345);
    for(const expiry of [undefined,NaN,Infinity,'1800000000000',0,Number.MAX_SAFE_INTEGER])clock.observe('https://one.example','a',expiry,0,100);
    clock.observe('https://one.example','a',1800000030000,0,30001);
    expect(clock.now('https://one.example','a',100)).toBe(12345);
  });
  it('discards a sample when device sleep pauses the monotonic clock or wall time jumps',()=>{
    const clock=new NodeRequestClock(),server=1800000000000,wall=vi.spyOn(Date,'now').mockReturnValue(server);
    clock.observe('https://one.example','a',server+30000,0,100);
    wall.mockReturnValue(server+60000);
    expect(clock.now('https://one.example','a',101)).toBe(server+60000);
    clock.observe('https://one.example','a',server+90000,101,201);
    expect(clock.now('https://one.example','a',201)).toBe(server+60050);
    wall.mockReturnValue(server-60000);
    expect(clock.now('https://one.example','a',202)).toBe(server-60000);
  });
});
