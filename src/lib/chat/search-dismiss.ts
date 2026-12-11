// Preserve mouse/touch result clicks, including Safari buttons that do not take focus.
export function dismissSearch(node: HTMLElement, dismiss: () => void) {
  let pointerInside=false;
  let timer: ReturnType<typeof setTimeout>, releaseTimer:ReturnType<typeof setTimeout>;
  const outside=(event:PointerEvent)=>{
    pointerInside=event.composedPath().includes(node)||!!(event.target instanceof Element&&event.target.closest('[data-search-toggle]'));
    if(!pointerInside)dismiss();
  };
  const release=()=>{clearTimeout(releaseTimer);releaseTimer=setTimeout(()=>pointerInside=false,0);};
  const focus=(event:FocusEvent)=>{
    if(pointerInside||event.relatedTarget instanceof Node&&node.contains(event.relatedTarget))return;
    clearTimeout(timer);timer=setTimeout(()=>{if(node.isConnected&&!node.contains(document.activeElement))dismiss();},0);
  };
  const escape=(event:KeyboardEvent)=>{if(!event.defaultPrevented&&event.key==='Escape'&&!event.isComposing){event.stopPropagation();dismiss();}};
  document.addEventListener('pointerdown',outside,true);document.addEventListener('pointerup',release,true);document.addEventListener('pointercancel',release,true);node.addEventListener('focusout',focus);node.addEventListener('keydown',escape);
  return {destroy(){clearTimeout(timer);clearTimeout(releaseTimer);document.removeEventListener('pointerdown',outside,true);document.removeEventListener('pointerup',release,true);document.removeEventListener('pointercancel',release,true);node.removeEventListener('focusout',focus);node.removeEventListener('keydown',escape);}};
}
