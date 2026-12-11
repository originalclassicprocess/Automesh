import type { ChatIdentity } from './ChatService';
import { generateCourierKey, signCourier } from '$lib/node/courier-crypto';
import { COURIER_PROTOCOL } from '$lib/node/courier-protocol.js';
import { COURIER_ROUTE_PROTOCOL } from '$lib/node/courier-route.js';
export async function hybridKeyBundle(from: ChatIdentity, to: string) {
  const now = Date.now(), expiresAt = now + 60_000;
  const keys = await Promise.all(Array.from({length:8},() => generateCourierKey(to,expiresAt)));
  const grant = await signCourier('recipient-inbox',{protocol:'automesh-recipient-inbox-v1',from:from.address,to,courier:from.address,nodeId:'a'.repeat(32),issuedAt:now,expiresAt},from.provider);
  const route = await signCourier('route',{protocol:COURIER_ROUTE_PROTOCOL,kind:'signaling',from:from.address,to,signalingUrl:'wss://queue.example/signal',issuedAt:now,expiresAt},from.provider);
  return signCourier('prekeys',{protocol:COURIER_PROTOCOL,from:from.address,to,expiresAt,keys:keys.map(({id,publicKey})=>({id,publicKey})),route,
    senderQueue:{url:'https://queue.example',nodeId:'a'.repeat(32),address:from.address,grant}},from.provider);
}
