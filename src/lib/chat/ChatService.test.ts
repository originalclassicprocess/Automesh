import { describe, expect, it, vi } from 'vitest';

import { getAccountId } from '$lib/addressing/address';
import { WebCryptoIdentity } from '$lib/identity/webcrypto';
import { PostQuantumIdentity } from '$lib/identity/post-quantum';
import { bytesToHex } from '$lib/message/encoding';
import { buildSignInput, importPublicKey, parsePayload, verify } from '$lib/message/envelope';
import {CourierController} from '$lib/node/courier-controller';
import {emptyCourierState,restoreCourierState} from '$lib/node/courier-state';
import {emptySessionChats,ensureConversation,setContactState} from './session-chats';
import {createCourierJob,openCourier,signCourier} from '$lib/node/courier-crypto';
import {cipherDigest} from '$lib/node/offline-crypto';
import { ChatService, type ChatMessage } from './ChatService';
import { hybridKeyBundle } from './key-bundle.fixture';
import { encodeMessage } from '$lib/message/transport-codec';
import { avatarFixture } from './avatar.fixture';
import {
  TRANSPORT_CAPABILITIES,
  type Peer,
  type Transport,
  type TransportMessage,
  type TransportStatus,
} from '$lib/transport/transport';

class TestTransport implements Transport {
  readonly capabilities = TRANSPORT_CAPABILITIES.webrtc;

  sentMessage: TransportMessage | null = null;
  sentMessages: TransportMessage[] = [];
  connectedTo: string | null = null;
  peer: TestTransport | null = null;
  address = '';
  autoDeliver = true;
  recovered: string[] = [];
  recoverPeer(peer: string): void { this.recovered.push(peer); this.leave(); }

  private messageHandlers: Array<(message: TransportMessage) => void> = [];
  private statusHandlers: Array<(status: TransportStatus) => void> = [];
  private peerHandlers: Array<(peer: Peer, event: 'joined' | 'left') => void> = [];

  getStatus(): TransportStatus { return 'connected'; }
  async init(address: string): Promise<void> { this.address = address; }
  async connect(peer: Peer): Promise<void> {
    this.connectedTo = peer.address;
    if (this.peer) {
      for (const handler of this.peerHandlers) handler(peer, 'joined');
      for (const handler of this.peer.peerHandlers) {
        handler({ address: this.address, transport: 'webrtc', lastSeen: Date.now() }, 'joined');
      }
    }
  }
  async disconnect(): Promise<void> {}
  async isAvailable(): Promise<boolean> { return true; }
  async discover(): Promise<Peer[]> { return []; }

  async send(message: TransportMessage): Promise<void> {
    this.sentMessage = message;
    this.sentMessages.push(message);
    if (this.autoDeliver && this.peer) queueMicrotask(() => this.peer?.emit(message));
  }

  onMessage(cb: (message: TransportMessage) => void): void {
    this.messageHandlers.push(cb);
  }

  onStatusChange(cb: (status: TransportStatus) => void): void {
    this.statusHandlers.push(cb);
  }

  onPeerChange(cb: (peer: Peer, event: 'joined' | 'left') => void): void {
    this.peerHandlers.push(cb);
  }

  emit(message: TransportMessage): void {
    for (const handler of this.messageHandlers) handler(message);
  }

  leave(): void {
    for (const handler of this.peerHandlers) {
      handler({ address: this.peer?.address ?? '', transport: 'webrtc', lastSeen: Date.now() }, 'left');
    }
    for (const handler of this.peer?.peerHandlers ?? []) {
      handler({ address: this.address, transport: 'webrtc', lastSeen: Date.now() }, 'left');
    }
  }
}

async function connectedPair(version: 1 | 2 = 1) {
  const senderIdentity = await createIdentity(1, version);
  const receiverIdentity = await createIdentity(2, version);
  const senderTransport = new TestTransport();
  const receiverTransport = new TestTransport();
  senderTransport.peer = receiverTransport;
  receiverTransport.peer = senderTransport;
  const sender = new ChatService(senderTransport);
  const receiver = new ChatService(receiverTransport);
  await sender.init(senderIdentity);
  await receiver.init(receiverIdentity);
  const ready: string[] = [];
  sender.onPeerChange((_, event) => { if (event === 'joined') ready.push('sender'); });
  receiver.onPeerChange((_, event) => { if (event === 'joined') ready.push('receiver'); });
  await sender.connect(receiverIdentity.address);
  await vi.waitFor(() => expect(ready).toHaveLength(2));
  return { senderIdentity, receiverIdentity, senderTransport, receiverTransport, sender, receiver };
}

async function createIdentity(lastByte: number, version: 1 | 2 = 1) {
  const seed = new Uint8Array(32);
  seed[31] = lastByte;

  const provider = version === 1 ? new WebCryptoIdentity() : new PostQuantumIdentity();
  const identity = await provider.fromSeed(seed);
  const address = await getAccountId(bytesToHex(identity.publicKey));

  return { provider, address };
}

async function signedFrame(identity: Awaited<ReturnType<typeof createIdentity>>, to: string, content: Uint8Array): Promise<TransportMessage> {
  const timestamp = Date.now();
  const messageId = crypto.randomUUID();
  const metadata = new TextEncoder().encode(JSON.stringify([
    'MeshAutonomy signed envelope v2', identity.address, to, timestamp, messageId,
  ]));
  const signInput = new Uint8Array(4 + metadata.length + content.length);
  new DataView(signInput.buffer).setUint32(0, metadata.length);
  signInput.set(metadata, 4);
  signInput.set(content, 4 + metadata.length);
  const publicKey = await identity.provider.getPublicKeyBytes();
  const payload = new Uint8Array(2 + publicKey.length + content.length);
  new DataView(payload.buffer).setUint16(0, publicKey.length, true);
  payload.set(publicKey, 2);
  payload.set(content, 2 + publicKey.length);
  return {
    to, from: identity.address, payload,
    signature: await identity.provider.sign(signInput), timestamp, messageId, ttl: 7,
  };
}

describe('identity and signed chat messages', () => {
  it('serializes multiple large PQ group controls per peer, without partial deliveries or transport oversize', async () => {
    const p = await connectedPair(2), frames: string[] = [];
    p.receiver.onGroupFrame((_peer, frame) => { frames.push(frame.group); });
    try {
      const groups = Array.from({ length: 4 }, () => crypto.randomUUID());
      await Promise.all(groups.map(group => p.sender.sendGroupFrame(p.receiverIdentity.address, {
        type: 'welcome', group, packet: btoa('x'.repeat(65000)),
      })));
      await vi.waitFor(() => expect(frames).toEqual(groups), { timeout: 10000 });
      expect(p.senderTransport.sentMessages.every(m => m.payload.length <= p.senderTransport.capabilities.maxMessageBytes)).toBe(true);
    } finally { await p.sender.disconnect(); await p.receiver.disconnect(); }
  });
  it('negotiates updates as an authenticated control without chat rows or receipts',async()=>{
    const p=await connectedPair(),received=vi.fn(),a=vi.fn(),b=vi.fn(),ar=vi.fn(),br=vi.fn(),receipt=vi.fn();p.sender.onMessageFeatures(a);p.receiver.onMessageFeatures(b);p.receiver.onMessage(received);
    p.sender.onReactionFeatures(ar);p.receiver.onReactionFeatures(br);p.receiver.onReceipt(receipt);
    try{await p.sender.sendMessageFeatures(p.receiverIdentity.address);await vi.waitFor(()=>{expect(a).toHaveBeenCalledOnce();expect(b).toHaveBeenCalledOnce();});
      await vi.waitFor(()=>{expect(ar).toHaveBeenCalledOnce();expect(br).toHaveBeenCalledOnce();});
      expect(a).toHaveBeenCalledWith(p.receiverIdentity.address);expect(b).toHaveBeenCalledWith(p.senderIdentity.address);expect(received).not.toHaveBeenCalled();expect(receipt).not.toHaveBeenCalled();
      expect(ar).toHaveBeenCalledWith(p.receiverIdentity.address);expect(br).toHaveBeenCalledWith(p.senderIdentity.address);
      await p.sender.sendMessageFeatures(p.receiverIdentity.address);await p.receiver.sendMessageFeatures(p.senderIdentity.address);expect(a).toHaveBeenCalledOnce();expect(b).toHaveBeenCalledOnce();expect(ar).toHaveBeenCalledOnce();expect(br).toHaveBeenCalledOnce();
    }finally{await p.sender.disconnect();await p.receiver.disconnect();}
  });
  it('authenticates v4 edits/reactions through the existing encrypted queue and still delivers normal messages',async()=>{
    const p=await connectedPair(),received:ChatMessage[]=[],receipts:string[]=[];p.receiver.onMessage(m=>{received.push(m);});p.sender.onReceipt((_peer,id)=>receipts.push(id));
    const target=crypto.randomUUID(),update=crypto.randomUUID(),reaction=crypto.randomUUID(),ordinary=crypto.randomUUID();
    try{await p.sender.send('original',p.receiverIdentity.address,target);await p.sender.send('changed',p.receiverIdentity.address,update,{edit:{targetId:target,revision:1}});
      await p.sender.send('',p.receiverIdentity.address,reaction,{reaction:{targetId:target,revision:1,emoji:'👎'}});await p.sender.send('ordinary after update',p.receiverIdentity.address,ordinary);
      await vi.waitFor(()=>expect(receipts).toHaveLength(4));expect(received.map(m=>m.id)).toEqual([target,update,reaction,ordinary]);expect(received.every(m=>m.verified)).toBe(true);
      expect(received[0].text).toBe('original');expect(received[1].details?.edit?.targetId).toBe(target);expect(received[2].details?.reaction?.emoji).toBe('👎');
    }finally{await p.sender.disconnect();await p.receiver.disconnect();}
  });
  it('dispatches history only through authenticated control, never as a chat message or delivery receipt', async () => {
    const pair = await connectedPair(), control = vi.fn(), messages = vi.fn(), receipts = vi.fn();
    pair.receiver.onDeviceControl(control); pair.receiver.onMessage(messages); pair.receiver.onReceipt(receipts);
    try { await pair.sender.sendDeviceControl('history', { marker: 'historical control fixture' }, pair.receiverIdentity.address);
      await vi.waitFor(() => expect(control).toHaveBeenCalledOnce());
      expect(control.mock.calls[0]).toEqual([pair.senderIdentity.address, 'history', { marker: 'historical control fixture' }]);
      expect(messages).not.toHaveBeenCalled(); expect(receipts).not.toHaveBeenCalled();
    } finally { await pair.sender.disconnect(); await pair.receiver.disconnect(); }
  });
  it('rejects network sends to saved messages without blocking a real contact', async () => {
    const pair = await connectedPair();
    try {
      await expect(pair.sender.sendCourierBundle({}, pair.senderIdentity.address)).rejects.toThrow('invalid_peer_address');
      const received = vi.fn(); pair.receiver.onMessage(received);
      await pair.sender.send('Still reachable', pair.receiverIdentity.address);
      await vi.waitFor(() => expect(received).toHaveBeenCalledOnce());
    } finally { await pair.sender.disconnect(); await pair.receiver.disconnect(); }
  });
  it('never sends an old-connection frame after its asynchronous signature finishes on a new connection', async () => {
    const pair = await connectedPair();
    let release!: () => void;
    const gate = new Promise<void>(resolve => release = resolve);
    const sign = pair.senderIdentity.provider.sign.bind(pair.senderIdentity.provider);
    const held = vi.spyOn(pair.senderIdentity.provider,'sign').mockImplementationOnce(async input => { await gate; return sign(input); });
    pair.senderTransport.autoDeliver = false;
    const before = pair.senderTransport.sentMessages.length;
    const sending = pair.sender.send('do not cross the channel boundary',pair.receiverIdentity.address).then(() => 'sent',() => 'rejected');
    try {
      await vi.waitFor(() => expect(held).toHaveBeenCalledOnce());
      pair.senderTransport.leave(); release();
      expect(await sending).toBe('rejected');
      expect(pair.senderTransport.sentMessages).toHaveLength(before);
    } finally { release(); held.mockRestore(); await pair.sender.disconnect(); await pair.receiver.disconnect(); }
  });

  it('does not process an old hello whose verification finishes after the connection was dropped', async () => {
    const pair = await connectedPair();
    const hello = [...pair.senderTransport.sentMessages,...pair.receiverTransport.sentMessages].find(message => parsePayload(message.payload).textBytes[4] === 1)!;
    const recipient = hello.to === pair.senderIdentity.address ? pair.senderTransport : pair.receiverTransport;
    const service = hello.to === pair.senderIdentity.address ? pair.sender : pair.receiver;
    let release!: () => void;
    const gate = new Promise<void>(resolve => release = resolve);
    const verify = crypto.subtle.verify.bind(crypto.subtle);
    const held = vi.spyOn(crypto.subtle,'verify').mockImplementationOnce(async (...args) => { await gate; return verify(...args); });
    const before = recipient.sentMessages.length;
    try {
      recipient.emit(hello);
      await vi.waitFor(() => expect(held).toHaveBeenCalledOnce());
      const pending = (service as unknown as { receiveQueues:Map<string,Promise<void>> }).receiveQueues.get(hello.from)!;
      recipient.leave(); release(); await pending;
      expect(recipient.sentMessages).toHaveLength(before);
    } finally { release(); held.mockRestore(); await pair.sender.disconnect(); await pair.receiver.disconnect(); }
  });

  it('waits for authentication, not just transport connect, before device control traffic', async () => {
    const a = new TestTransport(), b = new TestTransport();
    a.peer = b; b.peer = a; a.autoDeliver = false; b.autoDeliver = false;
    const first = new ChatService(a), second = new ChatService(b);
    const ai = await createIdentity(11), bi = await createIdentity(12);
    await first.init(ai); await second.init(bi);
    let ready = false;
    const waiting = first.connectAndWait(bi.address, 2000).then(() => ready = true);
    try {
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(a.connectedTo).toBe(bi.address); expect(ready).toBe(false);
      a.autoDeliver = true; b.autoDeliver = true;
      for (const message of [...a.sentMessages]) b.emit(message);
      for (const message of [...b.sentMessages]) a.emit(message);
      await waiting; expect(ready).toBe(true);
      await first.connectAndWait(bi.address, 1);
    } finally { await first.disconnect(); await second.disconnect(); }
  });

  it('times out instead of treating an unauthenticated peer as ready', async () => {
    const chat = new ChatService(new TestTransport());
    await chat.init(await createIdentity(11));
    try { await expect(chat.connectAndWait((await createIdentity(12)).address, 20)).rejects.toThrow('peer_unreachable'); }
    finally { await chat.disconnect(); }
  });

  it('cancels authentication waiters immediately when the account locks', async () => {
    const chat = new ChatService(new TestTransport()); await chat.init(await createIdentity(11));
    const pending = chat.connectAndWait((await createIdentity(12)).address);
    const denied = expect(pending).rejects.toThrow('chat_session_closed');
    await chat.disconnect(); await denied;
  });
  it('delivers call controls only through authenticated encryption, not as messages or receipts', async () => {
    const { sender, receiver, receiverIdentity, senderIdentity, senderTransport } = await connectedPair();
    const calls: unknown[] = [], messages: ChatMessage[] = [];
    receiver.onCall((peer, signal) => { calls.push({ peer, signal }); }); receiver.onMessage(message => { messages.push(message); });
    const signal = { kind: 'invite' as const, id: crypto.randomUUID(), expires: Date.now() + 45000 };
    const stopping = vi.fn(); sender.onDisconnect(stopping);
    try {
      await sender.sendCall(signal, receiverIdentity.address);
      await vi.waitFor(() => expect(calls).toEqual([{ peer: senderIdentity.address, signal }]));
      expect(messages).toHaveLength(0);
      expect(new TextDecoder().decode(senderTransport.sentMessage!.payload)).not.toContain(signal.id);
      const signed = senderTransport.sentMessage!;
      senderTransport.peer!.emit(signed);
      await new Promise(resolve => setTimeout(resolve, 30)); expect(calls).toHaveLength(1);
    } finally { await sender.disconnect(); await receiver.disconnect(); }
    expect(stopping).toHaveBeenCalledOnce();
  });
  it('delivers participant pin controls inside the encrypted authenticated session', async () => {
    const { sender, receiver, receiverIdentity, senderIdentity, senderTransport } = await connectedPair();
    const messages: ChatMessage[] = []; receiver.onMessage(message => { messages.push(message); });
    const details = { pin: { targetId: crypto.randomUUID(), revision: 1 } };
    try {
      await sender.send('', receiverIdentity.address, crypto.randomUUID(), details);
      await vi.waitFor(() => expect(messages).toHaveLength(1));
      expect(messages[0]).toMatchObject({ from: senderIdentity.address, text: '', details });
      expect(new TextDecoder().decode(senderTransport.sentMessage!.payload)).not.toContain(details.pin.targetId);
    } finally { await sender.disconnect(); await receiver.disconnect(); }
  });
  it('keeps queue ownership and authenticated metadata when the transport mutates its original buffer', async () => {
    const { sender, receiver, senderIdentity, receiverIdentity, senderTransport, receiverTransport } = await connectedPair();
    senderTransport.autoDeliver = false;
    const received: ChatMessage[] = []; receiver.onMessage(message => { received.push(message); });
    try {
      await sender.send('snapshot at the boundary', receiverIdentity.address);
      const original = senderTransport.sentMessage!, id = original.messageId, timestamp = original.timestamp;
      receiverTransport.emit(original);
      original.from = receiverIdentity.address; original.messageId = crypto.randomUUID(); original.timestamp++;
      original.payload.fill(0); original.signature.fill(0);
      await vi.waitFor(() => expect(received).toHaveLength(1));
      expect(received[0]).toMatchObject({ id, timestamp, from: senderIdentity.address, text: 'snapshot at the boundary' });
      await vi.waitFor(() => expect((receiver as unknown as { receiveQueues: Map<string, Promise<void>> }).receiveQueues.size).toBe(0));
    } finally { await sender.disconnect(); await receiver.disconnect(); }
  });
  it('transmits rich replies and contact cards inside the authenticated encrypted session', async () => {
    const { sender, receiver, receiverIdentity, senderIdentity, senderTransport } = await connectedPair();
    const messages: ChatMessage[] = []; receiver.onMessage(message => { messages.push(message); });
    const details = { reply: { id: crypto.randomUUID(), from: senderIdentity.address, preview: 'quoted' },
      contactCard: { accountId: senderIdentity.address, nickname: 'Alice' }, allowForwardAttribution: false };
    await sender.send('answer', receiverIdentity.address, crypto.randomUUID(), details);
    await vi.waitFor(() => expect(messages).toHaveLength(1));
    expect(messages[0].details).toEqual(details);
    expect(new TextDecoder().decode(senderTransport.sentMessage!.payload)).not.toContain('quoted');
    await sender.disconnect(); await receiver.disconnect();
  });
  it('serializes simultaneous copies of a valid signed ciphertext before accepting its counter', async () => {
    const { receiverIdentity, senderTransport, receiverTransport, sender, receiver } = await connectedPair();
    const received: ChatMessage[] = [];
    receiver.onMessage(message => received.push(message));
    senderTransport.autoDeliver = false;
    try {
      await sender.send('one delivery only', receiverIdentity.address);
      const message = senderTransport.sentMessage!;
      for (let i = 0; i < 32; i++) receiverTransport.emit(message);
      const queue = (receiver as unknown as { receiveQueues: Map<string, Promise<void>> }).receiveQueues.get(message.from)!;
      await queue;
      expect(received.map(item => item.text)).toEqual(['one delivery only']);
      expect(receiverTransport.sentMessages.filter(item => parsePayload(item.payload).textBytes[4] === 5)).toHaveLength(1);
    } finally { await sender.disconnect(); await receiver.disconnect(); }
  });
  it('does not bypass replay protection by changing ECDSA s to n-s', async () => {
    const { receiverIdentity, senderTransport, receiverTransport, sender, receiver } = await connectedPair();
    const received: ChatMessage[] = [];
    receiver.onMessage(message => received.push(message));
    senderTransport.autoDeliver = false;
    await sender.send('one message', receiverIdentity.address);
    const original = senderTransport.sentMessage!;
    expect(original.signature.length).toBe(64);
    const order = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
    const s = BigInt(`0x${bytesToHex(original.signature.slice(32))}`);
    const alternate = original.signature.slice();
    const hex = (order - s).toString(16).padStart(64, '0');
    for (let i = 0; i < 32; i++) alternate[32 + i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    const { pubKeyBytes, textBytes } = parsePayload(original.payload);
    expect(await verify(buildSignInput(textBytes, original.timestamp, original.messageId, original.from, original.to),
      alternate, await importPublicKey(pubKeyBytes))).toBe(true);
    receiverTransport.emit(original);
    await vi.waitFor(() => expect(received).toHaveLength(1));
    receiverTransport.emit({ ...original, signature: alternate });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(received).toHaveLength(1);
    await sender.disconnect(); await receiver.disconnect();
  });
  it('bounds incoming verification work even when an established peer floods frames', async () => {
    const { receiverIdentity, senderTransport, receiverTransport, sender, receiver } = await connectedPair();
    senderTransport.autoDeliver = false;
    await sender.send('bounded', receiverIdentity.address);
    const original = crypto.subtle.verify.bind(crypto.subtle);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const verify = vi.spyOn(crypto.subtle, 'verify').mockImplementation(async (...args) => { await gate; return original(...args); });
    try {
      for (let i = 0; i < 1000; i++) receiverTransport.emit(senderTransport.sentMessage!);
      expect((receiver as unknown as { incomingCount: number }).incomingCount).toBe(128);
      await vi.waitFor(() => expect(verify).toHaveBeenCalledTimes(1));
      await receiver.disconnect(); release();
      await new Promise(resolve => setTimeout(resolve, 20));
      expect((receiver as unknown as { incomingCount: number }).incomingCount).toBe(0);
      expect(verify).toHaveBeenCalledTimes(1);
    } finally { release(); verify.mockRestore(); await sender.disconnect(); await receiver.disconnect(); }
  });
  it('does not deliver an outgoing signature completed after disconnect and reinitialization', async () => {
    const { senderIdentity, receiverIdentity, senderTransport, sender, receiver } = await connectedPair();
    const count = senderTransport.sentMessages.length;
    const original = senderIdentity.provider.sign.bind(senderIdentity.provider);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let signing = false;
    const spy = vi.spyOn(senderIdentity.provider, 'sign').mockImplementation(async bytes => { signing = true; await gate; return original(bytes); });
    const pending = sender.send('must not escape after logout', receiverIdentity.address);
    const rejected = expect(pending).rejects.toThrow('chat_session_closed');
    try {
      await vi.waitFor(() => expect(signing).toBe(true));
      await sender.disconnect();
      await sender.init(await createIdentity(3));
      release(); await rejected;
      expect(senderTransport.sentMessages).toHaveLength(count);
    } finally { release(); spy.mockRestore(); await sender.disconnect(); await receiver.disconnect(); }
  });

  it('does not start an already queued send in a new account session', async () => {
    const { receiverIdentity, senderTransport, sender, receiver } = await connectedPair();
    const count = senderTransport.sentMessages.length;
    const pending = sender.send('old account content', receiverIdentity.address);
    const rejected = expect(pending).rejects.toThrow('chat_session_closed');
    await sender.disconnect();
    await sender.init(await createIdentity(3));
    await rejected;
    expect(senderTransport.sentMessages).toHaveLength(count);
    await sender.disconnect(); await receiver.disconnect();
  });

  it('does not expose peer identity after verification completes following disconnect', async () => {
    const { receiverIdentity, senderTransport, receiverTransport, sender, receiver } = await connectedPair();
    senderTransport.autoDeliver = false;
    await sender.send('old session', receiverIdentity.address);
    const observed: string[] = [];
    receiver.onPeerIdentity(peer => observed.push(peer));
    const original = crypto.subtle.verify.bind(crypto.subtle);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let verifying = false;
    const spy = vi.spyOn(crypto.subtle, 'verify').mockImplementation(async (...args) => { verifying = true; await gate; return original(...args); });
    try {
      receiverTransport.emit(senderTransport.sentMessage!);
      await vi.waitFor(() => expect(verifying).toBe(true));
      await receiver.disconnect(); release();
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(observed).toEqual([]);
    } finally { release(); spy.mockRestore(); await sender.disconnect(); await receiver.disconnect(); }
  });
  it('allows either address to request a personal connection', async () => {
    const identity = await createIdentity(1);
    const transport = new TestTransport();
    const chat = new ChatService(transport);
    await chat.init(identity);

    const otherAddress = (await createIdentity(2)).address;
    await chat.connect(otherAddress);
    expect(transport.connectedTo).toBe(otherAddress);
  });

  it('restores the same address from the same seed', async () => {
    const first = await createIdentity(1);
    const second = await createIdentity(1);

    expect(second.address).toBe(first.address);
  });

  it('rejects a valid signature when the claimed sender address is spoofed', async () => {
    const { senderIdentity, receiverIdentity, senderTransport, receiverTransport, sender, receiver } = await connectedPair();
    const received: ChatMessage[] = [];
    const knownKeys: string[] = [];

    receiver.onMessage((message) => received.push(message));
    receiver.onPeerIdentity((accountId, publicKey) => knownKeys.push(`${accountId}:${publicKey}`));

    senderTransport.autoDeliver = false;
    await sender.send('hello', receiverIdentity.address);
    expect(senderTransport.sentMessage).not.toBeNull();

    const validMessage = senderTransport.sentMessage!;
    receiverTransport.emit({
      ...validMessage,
      from: (await createIdentity(3)).address,
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toHaveLength(0);
    expect(knownKeys).toHaveLength(0);

    receiverTransport.emit(validMessage);
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toMatchObject({
      text: 'hello',
      from: senderIdentity.address,
      verified: true,
    });
    expect(knownKeys).toHaveLength(1);
    expect(knownKeys[0]).toMatch(new RegExp(`^${senderIdentity.address}:04[0-9a-f]{128}$`));
    await sender.disconnect(); await receiver.disconnect();
  });

  it('accepts a signed nickname without putting it in chat history', async () => {
    const { senderIdentity, receiverIdentity, sender, receiver } = await connectedPair();
    const names: string[] = [];
    const messages: ChatMessage[] = [];
    receiver.onProfile((accountId, nickname) => names.push(`${accountId}:${nickname}`));
    receiver.onMessage((message) => messages.push(message));

    await sender.sendProfile('Alice', receiverIdentity.address);
    await vi.waitFor(() => expect(names).toEqual([`${senderIdentity.address}:Alice`]));
    expect(messages).toHaveLength(0);
    await sender.disconnect(); await receiver.disconnect();
  });

  it('exchanges signed profile links privately, without chat messages, and rejects invalid controls', async () => {
    const { senderIdentity, receiverIdentity, sender, receiver, senderTransport } = await connectedPair();
    const links: unknown[] = [], messages: ChatMessage[] = [], receipts: string[] = [];
    receiver.onProfileLinks((peer, value) => links.push({peer,value}));
    receiver.onMessage(message => messages.push(message)); sender.onReceipt((peer,id) => receipts.push(`${peer}:${id}`));
    const value=[{label:'Site',url:'https://example.com/'}];
    await sender.sendProfileLinks(value,receiverIdentity.address);
    await vi.waitFor(()=>expect(links).toEqual([{peer:senderIdentity.address,value}]));
    expect(new TextDecoder().decode(senderTransport.sentMessage!.payload)).not.toContain('example.com');
    await (sender as unknown as {sendPayload(value:string,peer:string):Promise<void>}).sendPayload('\u0000mesh-profile-links-v1:[{"label":"unsafe","url":"javascript:alert(1)"}]',receiverIdentity.address);
    await sender.sendProfileLinks([],receiverIdentity.address);
    await vi.waitFor(()=>expect(links).toHaveLength(2));expect(links[1]).toEqual({peer:senderIdentity.address,value:[]});
    expect(messages).toHaveLength(0);expect(receipts).toHaveLength(0);
    await sender.disconnect();await receiver.disconnect();
  });

  it('exchanges encrypted avatars and explicit removal without messages or receipts', async () => {
    const { senderIdentity, receiverIdentity, sender, receiver, senderTransport } = await connectedPair();
    const photos: string[] = [], messages: ChatMessage[] = [], receipts: string[] = [];
    receiver.onAvatar((peer, photo) => photos.push(`${peer}:${photo}`));
    receiver.onMessage(message => messages.push(message)); sender.onReceipt((peer,id) => receipts.push(`${peer}:${id}`));
    const photo = avatarFixture();
    await sender.sendAvatar(photo, receiverIdentity.address);
    await vi.waitFor(() => expect(photos).toEqual([`${senderIdentity.address}:${photo}`]));
    expect(new TextDecoder().decode(senderTransport.sentMessage!.payload)).not.toContain(photo);
    await sender.sendAvatar('', receiverIdentity.address);
    await vi.waitFor(() => expect(photos).toHaveLength(2)); expect(photos[1]).toBe(`${senderIdentity.address}:`);
    await expect(sender.sendAvatar('https://tracker.test/avatar', receiverIdentity.address)).rejects.toThrow('invalid_avatar');
    // Malicious but authenticated controls must not replace the saved avatar.
    await (sender as unknown as { sendPayload(value: string, peer: string): Promise<void> }).sendPayload('\u0000mesh-avatar-v1:data:image/svg+xml;base64,PHN2Zy8+', receiverIdentity.address);
    await sender.sendProfile('after invalid avatar', receiverIdentity.address);
    const names: string[] = []; receiver.onProfile((_peer, name) => names.push(name));
    await vi.waitFor(() => expect(names).toContain('after invalid avatar'));
    expect(photos).toHaveLength(2); expect(messages).toHaveLength(0); expect(receipts).toHaveLength(0);
    await sender.disconnect(); await receiver.disconnect();
  });

  it('acknowledges only after acceptance and ties the receipt to the stable message ID', async () => {
    const { receiverIdentity, sender, receiver } = await connectedPair();
    const messageId = crypto.randomUUID();
    let release!: () => void;
    const accepted = new Promise<void>((resolve) => { release = resolve; });
    const receipts: string[] = [];
    receiver.onMessage(async () => { await accepted; });
    sender.onReceipt((peer, id) => receipts.push(`${peer}:${id}`));

    await sender.send('queued text', receiverIdentity.address, messageId);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(receipts).toHaveLength(0);
    release();
    await vi.waitFor(() => expect(receipts).toEqual([`${receiverIdentity.address}:${messageId}`]));
    await sender.disconnect(); await receiver.disconnect();
  });

  it('can retry with the same message ID and receive another receipt', async () => {
    const { receiverIdentity, senderTransport, receiverTransport, sender, receiver } = await connectedPair();
    const messageId = crypto.randomUUID();
    const received: string[] = [];
    const receipts: string[] = [];
    receiver.onMessage((message) => { received.push(message.id); });
    sender.onReceipt((peer, id) => { receipts.push(`${peer}:${id}`); });
    receiverTransport.autoDeliver = false; // first receipt is lost
    await sender.send('retry me', receiverIdentity.address, messageId);
    await vi.waitFor(() => expect(received).toEqual([messageId]));
    expect(receipts).toHaveLength(0);

    receiverTransport.autoDeliver = true;
    await sender.send('retry me', receiverIdentity.address, messageId);
    await vi.waitFor(() => expect(receipts).toEqual([`${receiverIdentity.address}:${messageId}`]));
    expect(received).toEqual([messageId, messageId]); // UI deduplicates the second accepted copy
    const encryptedAttempts = senderTransport.sentMessages.filter((message) => message.messageId === messageId);
    expect(encryptedAttempts).toHaveLength(2);
    expect(encryptedAttempts[0].payload).not.toEqual(encryptedAttempts[1].payload);
    await sender.disconnect(); await receiver.disconnect();
  });

  it('exchanges contact consent and read settings only inside encrypted authenticated frames', async () => {
    const { senderIdentity, receiverIdentity, senderTransport, sender, receiver } = await connectedPair();
    const accepted: string[] = [];
    const preferences: string[] = [];
    const reads: string[] = [];
    const messages: ChatMessage[] = [];
    receiver.onContactAccepted((peer) => accepted.push(peer));
    receiver.onReadPreference((peer, enabled) => preferences.push(`${peer}:${enabled}`));
    receiver.onReadReceipt((peer, id) => reads.push(`${peer}:${id}`));
    receiver.onMessage((message) => { messages.push(message); });
    const messageId = crypto.randomUUID();

    await sender.sendContactAccepted(receiverIdentity.address);
    await sender.sendReadPreference(true, receiverIdentity.address);
    await sender.sendReadReceipt(messageId, receiverIdentity.address);
    await vi.waitFor(() => expect(reads).toEqual([`${senderIdentity.address}:${messageId}`]));
    expect(accepted).toEqual([senderIdentity.address]);
    expect(preferences).toEqual([`${senderIdentity.address}:true`]);
    expect(messages).toHaveLength(0);
    for (const frame of senderTransport.sentMessages.slice(-3)) {
      expect(new TextDecoder().decode(frame.payload)).not.toContain('mesh-read-');
      expect(new TextDecoder().decode(frame.payload)).not.toContain('mesh-contact-');
    }
    await sender.disconnect(); await receiver.disconnect();
  });

  it('does not acknowledge a message rejected by local storage', async () => {
    const { receiverIdentity, sender, receiver } = await connectedPair();
    const receipts: string[] = [];
    receiver.onMessage(() => { throw new Error('storage_failed'); });
    sender.onReceipt((peer, id) => { receipts.push(`${peer}:${id}`); });
    await sender.send('not persisted', receiverIdentity.address);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(receipts).toHaveLength(0);
    await sender.disconnect(); await receiver.disconnect();
  });

  it('rejects a signed message redirected to a different recipient', async () => {
    const { senderIdentity, receiverIdentity, senderTransport, sender, receiver } = await connectedPair();
    const intendedIdentity = await createIdentity(2);
    const wrongIdentity = await createIdentity(3);
    const wrongTransport = new TestTransport();
    const wrongRecipient = new ChatService(wrongTransport);
    const received: ChatMessage[] = [];
    await wrongRecipient.init(wrongIdentity);
    wrongRecipient.onMessage((message) => received.push(message));

    senderTransport.autoDeliver = false;
    await sender.send('for another account', intendedIdentity.address);
    wrongTransport.emit({ ...senderTransport.sentMessage!, to: wrongIdentity.address });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toHaveLength(0);
    await sender.disconnect(); await receiver.disconnect(); await wrongRecipient.disconnect();
  });

  it('puts no plaintext on the wire and rejects ciphertext tampering and replay', async () => {
    const { receiverIdentity, senderTransport, receiverTransport, sender, receiver } = await connectedPair();
    const received: ChatMessage[] = [];
    receiver.onMessage((message) => received.push(message));
    senderTransport.autoDeliver = false;
    await sender.send('private phrase', receiverIdentity.address);
    const original = senderTransport.sentMessage!;
    expect(new TextDecoder().decode(original.payload)).not.toContain('private phrase');

    const payload = original.payload.slice();
    payload[payload.length - 1] ^= 1;
    receiverTransport.emit({ ...original, payload });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toHaveLength(0);

    receiverTransport.emit(original);
    await vi.waitFor(() => expect(received).toHaveLength(1));
    receiverTransport.emit(original);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toHaveLength(1);
    await sender.disconnect(); await receiver.disconnect();
  });

  it('establishes fresh ciphertext after a connection is dropped', async () => {
    const { receiverIdentity, senderTransport, receiverTransport, sender, receiver } = await connectedPair();
    const received: ChatMessage[] = [];
    receiver.onMessage((message) => received.push(message));
    await sender.send('before', receiverIdentity.address);
    await vi.waitFor(() => expect(received).toHaveLength(1));
    const oldPacket = senderTransport.sentMessage!;

    senderTransport.leave();
    const newReady: string[] = [];
    sender.onPeerChange((_, event) => { if (event === 'joined') newReady.push('sender'); });
    receiver.onPeerChange((_, event) => { if (event === 'joined') newReady.push('receiver'); });
    await sender.connect(receiverIdentity.address);
    await vi.waitFor(() => expect(newReady).toHaveLength(2));
    await sender.send('after', receiverIdentity.address);
    await vi.waitFor(() => expect(received).toHaveLength(2));
    receiverTransport.emit(oldPacket);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toHaveLength(2);
    await sender.disconnect(); await receiver.disconnect();
  });

  it('does not accept even correctly signed plaintext as a downgrade', async () => {
    const { senderIdentity, receiverIdentity, receiverTransport, sender, receiver } = await connectedPair();
    const received: ChatMessage[] = [];
    receiver.onMessage((message) => received.push(message));
    const oldStyle = await signedFrame(senderIdentity, receiverIdentity.address,
      new TextEncoder().encode('\u0000mesh-chat-v1:exposed text'));
    receiverTransport.emit(oldStyle);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(received).toHaveLength(0);
    await sender.disconnect(); await receiver.disconnect();
  });

  it('sends file offer, acceptance, and binary chunks only inside the authenticated encrypted session', async () => {
    const { senderIdentity, receiverIdentity, senderTransport, sender, receiver } = await connectedPair();
    const offers: string[] = [];
    const controls: string[] = [];
    const chunks: Uint8Array[] = [];
    receiver.onFileOffer((peer, offer) => offers.push(`${peer}:${offer.name}`));
    sender.onFileControl((peer, id, action) => controls.push(`${peer}:${id}:${action}`));
    receiver.onFileChunk((peer, id, index, bytes) => {
      expect(peer).toBe(senderIdentity.address);
      expect(id).toBe('12345678-1234-4234-8234-123456789abc');
      expect(index).toBe(0);
      chunks.push(bytes);
    });
    const offer = { id: '12345678-1234-4234-8234-123456789abc', name: 'private.txt', size: 3,
      mime: 'text/plain', sha256: 'a'.repeat(64) };
    await sender.sendFileOffer(offer, receiverIdentity.address);
    expect(new TextDecoder().decode(senderTransport.sentMessage!.payload)).not.toContain('private.txt');
    await vi.waitFor(() => expect(offers).toEqual([`${senderIdentity.address}:private.txt`]));
    await receiver.sendFileControl('accept', offer.id, senderIdentity.address);
    await vi.waitFor(() => expect(controls).toEqual([`${receiverIdentity.address}:${offer.id}:accept`]));
    await sender.sendFileChunk(offer.id, 0, new Uint8Array([0, 255, 1]), receiverIdentity.address);
    await vi.waitFor(() => expect(chunks).toHaveLength(1));
    expect(chunks[0]).toEqual(new Uint8Array([0, 255, 1]));
    await sender.disconnect(); await receiver.disconnect();
  });

  it('rejects a modified or replayed encrypted file chunk', async () => {
    const { receiverIdentity, senderTransport, receiverTransport, sender, receiver } = await connectedPair();
    const chunks: Uint8Array[] = [];
    receiver.onFileChunk((_peer, _id, _index, bytes) => chunks.push(bytes));
    senderTransport.autoDeliver = false;
    await sender.sendFileChunk('12345678-1234-4234-8234-123456789abc', 0,
      new Uint8Array([1, 2, 3]), receiverIdentity.address);
    const original = senderTransport.sentMessage!;
    const damaged = original.payload.slice();
    damaged[damaged.length - 1] ^= 1;
    receiverTransport.emit({ ...original, payload: damaged });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(chunks).toHaveLength(0);
    receiverTransport.emit(original);
    await vi.waitFor(() => expect(chunks).toHaveLength(1));
    receiverTransport.emit(original);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(chunks).toHaveLength(1);
    await sender.disconnect(); await receiver.disconnect();
  });
});

it('retains a sender queue grant received over encrypted chat and automatically polls after a fresh unlock without an own node',async()=>{
 const f=await connectedPair(),node=await createIdentity(7);
 let as={...emptyCourierState(),enabled:true,node:{url:'https://queue.example',nodeId:'a'.repeat(32),address:node.address}},bs=emptyCourierState(),saved=emptyCourierState();
 const chats=(peer:string)=>setContactState(ensureConversation(emptySessionChats(),peer),peer,'accepted');
 const ac=chats(f.receiverIdentity.address),bc=chats(f.senderIdentity.address);
 const request=vi.fn(async(_url:string,_node:string,_identity:unknown,address:string,path:string,body:any)=>{
  expect(address).toBe(f.receiverIdentity.address);expect(path).toBe('/receive/list');expect(body.grant.body.from).toBe(f.senderIdentity.address);expect(body.grant.body.to).toBe(address);
  return {protocol:'automesh-inbox-v1',deliveries:[],cursor:''};
 });
 const a=new CourierController({address:f.senderIdentity.address,identity:f.senderIdentity.provider,state:()=>as,update:s=>as=s as typeof as,chats:()=>ac,persist:async()=>true,receive:()=>{},delivery:()=>{},error:()=>{},publish:(peer,value)=>f.sender.sendCourierBundle(value,peer)});
 const makeReceiver=()=>new CourierController({address:f.receiverIdentity.address,identity:f.receiverIdentity.provider,state:()=>bs,update:s=>bs=s,chats:()=>bc,persist:async()=>{saved=JSON.parse(JSON.stringify(bs));return true;},receive:()=>{},delivery:()=>{},error:()=>{},publish:(peer,value)=>f.receiver.sendCourierBundle(value,peer),request});
 let b=makeReceiver();
 f.receiver.onCourierBundle((peer,value)=>b.accept(peer,value));
 try{
  await a.publish(f.receiverIdentity.address);
  await vi.waitFor(()=>expect(saved.bundles[f.senderIdentity.address]?.body.senderQueue?.grant.body.to).toBe(f.receiverIdentity.address));
  b.start();await vi.waitFor(()=>expect(request).toHaveBeenCalled());b.stop();await b.settled();
  bs=restoreCourierState(saved);expect(bs.node).toBeNull();request.mockClear();b=makeReceiver();b.start();
  await vi.waitFor(()=>expect(request).toHaveBeenCalled());
 }finally{a.stop();b.stop();await a.settled();await b.settled();node.provider.dispose();await f.sender.disconnect();await f.receiver.disconnect();}
});

it.each([0,17])('replenishes a depleted key cache with %s remaining in the opposite direction over the real encrypted chat',async(remaining)=>{
 const f=await connectedPair();let now=Date.now();const clock=vi.spyOn(Date,'now').mockImplementation(()=>now);
 let as=emptyCourierState(),bs=emptyCourierState();
 const chats=(peer:string)=>{const c=setContactState(ensureConversation(emptySessionChats(),peer),peer,'accepted');c.byPeer[peer].connection='connected';return c;};
 const ac=chats(f.receiverIdentity.address),bc=chats(f.senderIdentity.address),messages:ChatMessage[]=[];f.receiver.onMessage(m=>messages.push(m));
 const a=new CourierController({address:f.senderIdentity.address,identity:f.senderIdentity.provider,state:()=>as,update:s=>as=s,chats:()=>ac,persist:async()=>true,receive:()=>{},delivery:()=>{},error:()=>{},publish:(peer,value)=>f.sender.sendCourierBundle(value,peer)});
 const b=new CourierController({address:f.receiverIdentity.address,identity:f.receiverIdentity.provider,state:()=>bs,update:s=>bs=s,chats:()=>bc,persist:async()=>true,receive:()=>{},delivery:()=>{},error:()=>{},publish:(peer,value)=>f.receiver.sendCourierBundle(value,peer)});
 f.sender.onCourierBundle((peer,value)=>a.accept(peer,value));f.receiver.onCourierBundle((peer,value)=>b.accept(peer,value));
 try{
  await a.publish(f.receiverIdentity.address);await vi.waitFor(()=>{expect(as.bundles[f.receiverIdentity.address]?.body.keys).toHaveLength(32);expect(bs.bundles[f.senderIdentity.address]?.body.keys).toHaveLength(32);});
  const beforeA=as.bundles[f.receiverIdentity.address],beforeB=bs.bundles[f.senderIdentity.address],old=bs.keys.find(k=>k.id===beforeA.body.keys[0].id)!;
  const node=await createIdentity(3),id=crypto.randomUUID();
  const job=await createCourierJob(f.senderIdentity.provider,f.senderIdentity.address,node.address,beforeA,beforeA.body.keys[0],id,Date.now(),'pending before refresh');
  for(const k of beforeA.body.keys)as.used[k.id]=k===beforeA.body.keys[0]?job.body.expiresAt+86400000:now+86400000;
  for(const k of beforeB.body.keys.slice(0,32-remaining))bs.used[k.id]=now+86400000;
  now+=6000;await a.publish(f.receiverIdentity.address);
  await vi.waitFor(()=>{
   const fresh=as.bundles[f.receiverIdentity.address].body.keys;expect(fresh.filter(k=>!as.used[k.id])).toHaveLength(32);
   expect(bs.bundles[f.senderIdentity.address].body.keys.filter(k=>!bs.used[k.id])).toHaveLength(remaining||32);
  });
  expect(bs.keys.find(k=>k.id===old.id)?.retired).toBe(true);expect(restoreCourierState(bs).version).toBe(3);
  expect(restoreCourierState(bs).keys.find(k=>k.id===old.id)?.privateKey).toBe(old.privateKey);
  const hop=await signCourier('hop',{protocol:'automesh-courier-v1',courier:node.address,id,digest:await cipherDigest(job.body.packet)},node.provider);
  expect((await openCourier(job,hop,old,f.receiverIdentity.address)).content).toBe('pending before refresh');
  const count=as.keys.length;now+=6000;await a.publish(f.receiverIdentity.address);await a.settled();await b.settled();expect(as.keys).toHaveLength(count);
  expect(messages).toHaveLength(0);node.provider.dispose();
 }finally{a.stop();b.stop();await a.settled();await b.settled();clock.mockRestore();await f.sender.disconnect();await f.receiver.disconnect();}
});

describe('post-quantum ChatService integration', () => {
  it('uses the existing chat queue and receipts with hybrid sessions and composite identities', async () => {
    const p = await connectedPair(2);
    const received: ChatMessage[] = [], receipts: string[] = [];
    p.receiver.onMessage(message => { received.push(message); });
    p.sender.onReceipt((_peer, id) => receipts.push(id));
    try {
      const ids = Array.from({ length: 3 }, () => crypto.randomUUID());
      await Promise.all(ids.map((id, i) => p.sender.send(`PQ message ${i}`, p.receiverIdentity.address, id)));
      await vi.waitFor(() => expect(receipts).toHaveLength(3), { timeout: 5000 });
      expect(received.map(message => message.id)).toEqual(ids);
      expect(received.map(message => message.text)).toEqual(['PQ message 0', 'PQ message 1', 'PQ message 2']);
      expect(received.every(message => message.verified)).toBe(true);
      expect(p.senderTransport.sentMessages.every(message => message.signature.length === 3378)).toBe(true);
      expect(new TextDecoder().decode(p.senderTransport.sentMessages[0].payload.slice(2024, 2028))).toBe('MAE\u0002');
    } finally { await p.sender.disconnect(); await p.receiver.disconnect(); p.senderIdentity.provider.dispose(); p.receiverIdentity.provider.dispose(); }
  });

  it('exchanges full hybrid prekey bundles with signed route and inbox grant over the direct session', async () => {
    const p = await connectedPair(2), received: unknown[] = [];
    try {
      const bundle = await hybridKeyBundle(p.senderIdentity,p.receiverIdentity.address);
      expect(JSON.stringify(bundle).length).toBeGreaterThan(32768);
      p.receiver.onCourierBundle((_peer,value) => { received.push(value); });
      p.receiver.onOfflineBundle((_peer,value) => { received.push(value); });
      await p.sender.sendCourierBundle(bundle,p.receiverIdentity.address);
      await p.sender.sendOfflineBundle(bundle,p.receiverIdentity.address);
      await vi.waitFor(() => expect(received).toEqual([bundle,bundle]),{timeout:5000});
      expect(p.senderTransport.sentMessages.every(m => encodeMessage(m).byteLength < 64 * 1024)).toBe(true);
      await expect(p.sender.sendCourierBundle({oversize:'x'.repeat(65537)},p.receiverIdentity.address)).rejects.toThrow('courier_bundle_limit');
    } finally { await p.sender.disconnect(); await p.receiver.disconnect(); p.senderIdentity.provider.dispose(); p.receiverIdentity.provider.dispose(); }
  });

  it('paces V2 files by receiver acceptance without holding text or reverse-transfer send queues', async () => {
    const p = await connectedPair(2), id = crypto.randomUUID();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let chunks = 0, acknowledged = false;
    const rows: string[] = [];
    p.receiver.onFileChunk(async () => { chunks++; if (chunks === 1) await gate; return true; });
    p.sender.onFileChunk(() => true);
    p.receiver.onMessage(message => { rows.push(message.text); });
    try {
      await Promise.all([p.sender.sendMessageFeatures(p.receiverIdentity.address), p.receiver.sendMessageFeatures(p.senderIdentity.address)]);
      await vi.waitFor(() => expect(p.sender.supportsFileFlow(p.receiverIdentity.address) && p.receiver.supportsFileFlow(p.senderIdentity.address)).toBe(true));
      const batch = Promise.all(Array.from({ length: 4 }, (_, index) => p.sender.sendFileChunk(id, index, new Uint8Array(16384), p.receiverIdentity.address))).then(() => { acknowledged = true; });
      await vi.waitFor(() => expect(chunks).toBe(1));
      expect(acknowledged).toBe(false);
      // These sends must not wait on the receiver's blocked chunk handler.
      await p.sender.send('text during file', p.receiverIdentity.address);
      const reverse = p.receiver.sendFileChunk(crypto.randomUUID(), 0, new Uint8Array([9]), p.senderIdentity.address);
      release(); await Promise.all([batch, reverse]);
      await vi.waitFor(() => expect(rows).toEqual(['text during file']));
      expect(chunks).toBe(4);
    } finally { release(); await p.sender.disconnect(); await p.receiver.disconnect(); p.senderIdentity.provider.dispose(); p.receiverIdentity.provider.dispose(); }
  });

  it('bounds unacknowledged chunks and recovers a silent peer after the ACK deadline', async () => {
    const p = await connectedPair(2);
    p.receiver.onFileChunk(() => false);
    try {
      await Promise.all([p.sender.sendMessageFeatures(p.receiverIdentity.address),p.receiver.sendMessageFeatures(p.senderIdentity.address)]);
      await vi.waitFor(() => expect(p.sender.supportsFileFlow(p.receiverIdentity.address)).toBe(true));
      vi.useFakeTimers();
      const id = crypto.randomUUID();
      const sends = Array.from({length:8},(_,index) => p.sender.sendFileChunk(id,index,new Uint8Array([1]),p.receiverIdentity.address));
      const settled = Promise.allSettled(sends);
      await expect(p.sender.sendFileChunk(id,8,new Uint8Array([1]),p.receiverIdentity.address)).rejects.toThrow('file_window_full');
      await vi.advanceTimersByTimeAsync(60_000);
      expect((await settled).every(r => r.status === 'rejected')).toBe(true);
      expect(p.senderTransport.recovered).toEqual([p.receiverIdentity.address]);
    } finally { vi.useRealTimers(); await p.sender.disconnect(); await p.receiver.disconnect(); p.senderIdentity.provider.dispose(); p.receiverIdentity.provider.dispose(); }
  });

  it('does not acknowledge unaccepted chunks and rejects their waits on disconnect', async () => {
    const p = await connectedPair(2);
    p.receiver.onFileChunk(() => false);
    try {
      await Promise.all([p.sender.sendMessageFeatures(p.receiverIdentity.address), p.receiver.sendMessageFeatures(p.senderIdentity.address)]);
      await vi.waitFor(() => expect(p.sender.supportsFileFlow(p.receiverIdentity.address)).toBe(true));
      let completed = false;
      const send = p.sender.sendFileChunk(crypto.randomUUID(), 0, new Uint8Array([1]), p.receiverIdentity.address).then(() => { completed = true; });
      const rejected = expect(send).rejects.toThrow('file_transfer_closed');
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(completed).toBe(false);
      p.senderTransport.leave(); await rejected;
      expect(p.sender.supportsFileFlow(p.receiverIdentity.address)).toBe(false);
    } finally { await p.sender.disconnect(); await p.receiver.disconnect(); p.senderIdentity.provider.dispose(); p.receiverIdentity.provider.dispose(); }
  });

  it('transfers file chunks through the same encrypted channel without plaintext chat rows', async () => {
    const p = await connectedPair(2), chunks: Uint8Array[] = [], controls: string[] = [], rows: ChatMessage[] = [];
    const id = crypto.randomUUID(), file = new Uint8Array(16000).fill(37);
    p.receiver.onFileChunk((_peer, key, index, bytes) => { expect(key).toBe(id); expect(index).toBe(chunks.length); chunks.push(bytes); });
    p.receiver.onMessage(message => { rows.push(message); });
    p.sender.onFileControl((_peer, key, action) => { expect(key).toBe(id); controls.push(action); });
    try {
      await p.sender.sendFileChunk(id, 0, file, p.receiverIdentity.address);
      await p.sender.sendFileChunk(id, 1, file, p.receiverIdentity.address);
      await vi.waitFor(() => expect(chunks).toHaveLength(2), { timeout: 5000 });
      expect(chunks).toEqual([file, file]);
      await p.receiver.sendFileControl('received', id, p.senderIdentity.address);
      await vi.waitFor(() => expect(controls).toEqual(['received']), { timeout: 5000 });
      expect(rows).toHaveLength(0);
    } finally { await p.sender.disconnect(); await p.receiver.disconnect(); p.senderIdentity.provider.dispose(); p.receiverIdentity.provider.dispose(); }
  });

  it('rejects a mixed identity profile before sending a handshake', async () => {
    const signer = await createIdentity(9, 2), old = await createIdentity(10, 1);
    const transport = new TestTransport(), chat = new ChatService(transport);
    try {
      await chat.init(signer);
      await expect(chat.connect(old.address)).rejects.toThrow('secure_crypto_profile_mismatch');
      expect(transport.sentMessages).toHaveLength(0);
    } finally { await chat.disconnect(); signer.provider.dispose(); old.provider.dispose(); }
  });
});
