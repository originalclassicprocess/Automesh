const event='automesh-audio-focus';
export function claimAudioFocus(player:HTMLMediaElement){window.dispatchEvent(new CustomEvent(event,{detail:player}));}
export function watchAudioFocus(player:()=>HTMLMediaElement|undefined){const listener=(e:Event)=>{const audio=player();if(audio&&audio!==(e as CustomEvent).detail)audio.pause();};window.addEventListener(event,listener);return ()=>window.removeEventListener(event,listener);}
