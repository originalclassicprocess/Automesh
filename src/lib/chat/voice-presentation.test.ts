import {describe,it,expect} from 'vitest';
import {compactWaveform,isVoiceFile,voiceTitle} from './voice-presentation';
import {normalizeMessageDetails,encodeChatContent,decodeChatContent} from './message-details';
import {isQueueAudio} from './audio-queue';
import {sameFileOffer} from './file-transfer';
const file={id:'f',name:'clip.m4a',mime:'audio/mp4',size:500,sha256:'a'.repeat(64)};
describe('voice identity and bounded waveform',()=>{
 it('retains the real peak envelope and bounds untrusted metadata',()=>{
   const samples=compactWaveform(Array.from({length:1200},(_,i)=>i===601?1:.1));expect(samples).toHaveLength(48);expect(Math.max(...samples)).toBe(100);expect(Math.min(...samples)).toBe(10);
   expect(compactWaveform([])).toEqual([]);
   for(const voice of [{duration:Infinity,waveform:[]},{duration:301,waveform:[]},{duration:1,waveform:Array(65).fill(1)},{duration:1,waveform:[101]},{duration:1,waveform:[NaN]}])expect(normalizeMessageDetails({voice})).toBeNull();
   const details={voice:{duration:12.5,waveform:[0,20,100]}};expect(decodeChatContent(encodeChatContent('',details))?.details).toEqual(details);
 });
 it('distinguishes music, old voice names and new metadata across forwarding and locale',async()=>{
   const details={voice:{duration:10,waveform:[10,60]}};
   expect(isVoiceFile(file,details)).toBe(true);expect(isVoiceFile({...file,name:'voice-2026-12-04T16-29.m4a'})).toBe(true);expect(isVoiceFile(file)).toBe(false);
   expect(isQueueAudio({id:'m',from:'x',direction:'incoming',timestamp:1,text:'',file,details})).toBe(false);
   const {forwardingDetails}=await import('./chat-actions');expect(forwardingDetails({id:'m',from:'x',direction:'incoming',timestamp:1,text:'',file,details},{accountId:'x',nickname:'Nick'},false,'y').voice).toEqual(details.voice);
   expect(voiceTitle('Nick',()=> 'Voice message from')).toBe('Voice message from Nick');
   expect(sameFileOffer({...file,details},{...file})).toBe(true);
 });
});
