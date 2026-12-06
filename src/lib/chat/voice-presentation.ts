import type {FileOffer} from './file-transfer';
import type {MessageDetails} from './message-details';
export type VoiceInfo=NonNullable<MessageDetails['voice']>;
export function isVoiceFile(file:FileOffer,details?:MessageDetails):boolean{
  return /^audio\//.test(file.mime)&&!!(details?.voice||file.details?.voice||/^voice-\d{4}-\d{2}-\d{2}T/.test(file.name)||/^(Голосовое сообщение от |Voice message from )/.test(file.name));
}
export function voiceTitle(sender:string,translate:(source:string)=>string):string{return `${translate('Голосовое сообщение от')} ${sender}`;}
// Envelope of actual microphone samples, never a decorative/random waveform.
export function compactWaveform(samples:readonly number[],count=48):number[]{
  if(!samples.length)return [];
  const size=Math.min(count,samples.length);
  return Array.from({length:size},(_,i)=>{
    const start=Math.floor(i*samples.length/size),end=Math.max(start+1,Math.floor((i+1)*samples.length/size));
    let peak=0;for(let j=start;j<end;j++)peak=Math.max(peak,Number.isFinite(samples[j])?samples[j]:0);
    return Math.round(Math.max(0,Math.min(1,peak))*100);
  });
}
export function audioClock(seconds:number):string{const n=Number.isFinite(seconds)?Math.max(0,Math.floor(seconds)):0;return `${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`;}
