import assert from 'node:assert/strict';
import {registerHooks,builtinModules} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {Readable} from 'node:stream';
import {createPqNodeIdentity} from '../nodes/packages/runtime/src/pq-identity.js';
import {accountIdFromPublicKey} from '../src/lib/addressing/account-id.js';
import {createECDH,randomBytes} from 'node:crypto';
const directory=process.argv[2];if(!directory)throw Error('Supply packaged app directory');
const identity=await createPqNodeIdentity(randomBytes(32));
const account=await accountIdFromPublicKey(identity.publicKey);
const hooks=registerHooks({resolve(specifier,context,next){
  if(!specifier.startsWith('file:')&&!specifier.startsWith('node:')&&!builtinModules.includes(specifier))throw Error('Unbundled push dependency: '+specifier);
  return next(specifier,context);
}});
const module=await import(pathToFileURL(resolve(directory,'server/notifications.js')).href);
const service=module.createNotifications({origin:'https://automesh.online',directory:':memory:'});
try {
  const request=Readable.from([]);request.method='GET';request.headers={};request.socket={remoteAddress:'127.0.0.1'};
  let status,result;await service.handle(request,{writeHead(s){status=s;},end(value){result=JSON.parse(value);}},'/api/notifications/config');
  assert.equal(status,200);assert.match(result.publicKey,/^[A-Za-z0-9_-]{87}$/);
  const device=createECDH('prime256v1');device.generateKeys();const vapid=createECDH('prime256v1');vapid.generateKeys();
  const details=module.notificationRequestDetails({endpoint:'https://fcm.googleapis.com/fcm/send/disposable-package-test',keys:{p256dh:device.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}},'{"kind":"test"}',{
    vapidDetails:{subject:'https://automesh.online',publicKey:vapid.getPublicKey().toString('base64url'),privateKey:vapid.getPrivateKey().toString('base64url')},TTL:60});
  assert.equal(details.headers['Content-Encoding'],'aes128gcm');assert.match(details.headers.Authorization,/^vapid /);assert.ok(details.body.length>32);
  assert.ok(!details.body.includes(Buffer.from('kind')),'payload must be encrypted');
  const body={subscription:{endpoint:'https://fcm.googleapis.com/fcm/send/disposable-package-register',keys:{p256dh:device.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}},allowed:[],locale:'en',node:true};
  const input={account,device:randomBytes(32).toString('base64url'),at:Date.now(),nonce:randomBytes(32).toString('base64url'),body,publicKey:Buffer.from(identity.publicKey).toString('base64url'),signature:''};
  input.signature=Buffer.from(await identity.sign(module.notificationProof('https://automesh.online/api/notifications','register',input))).toString('base64url');
  const registration=Readable.from([Buffer.from(JSON.stringify(input))]);registration.method='POST';registration.headers={'content-type':'application/json'};registration.socket={remoteAddress:'127.0.0.1'};
  await service.handle(registration,{writeHead(s){status=s;},end(value){result=JSON.parse(value);}},'/api/notifications/register');
  assert.equal(status,200);assert.equal(result.registered,true);
  console.log('Packaged provider with PQ registration, VAPID signing and Web Push encryption passed with Node built-ins only; no network notification sent.');
}finally{identity.close();await service.close();hooks.deregister();}
