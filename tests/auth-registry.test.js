import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import{readAuthRegistry,recordAuthFailure,recordAuthSuccess}from'../src/auth-registry.js';
test('registry stores active provider and non-secret events',async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'nexora-auth-'));try{await recordAuthSuccess(root,{provider:'python',username:'xarvionex',sessionFile:'auth_ig/instagrapi-settings.json'});assert.equal((await readAuthRegistry(root)).active.provider,'python');const log=await fs.readFile(path.join(root,'auth_ig','auth-events.jsonl'),'utf8');assert.match(log,/provider_verified/);assert.doesNotMatch(log,/password|cookie|token|sessionid/i);}finally{await fs.rm(root,{recursive:true,force:true});}});
test('failure ledger records reason code only',async()=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'nexora-auth-'));try{await recordAuthFailure(root,{provider:'node',username:'xarvionex',reason:'needs_upgrade password=secret'});const log=await fs.readFile(path.join(root,'auth_ig','auth-events.jsonl'),'utf8');assert.match(log,/client_incompatible/);assert.doesNotMatch(log,/secret|password=/);}finally{await fs.rm(root,{recursive:true,force:true});}});
test('registry rejects symlinked storage',async()=>{if(process.platform==='win32')return;const root=await fs.mkdtemp(path.join(os.tmpdir(),'nexora-auth-')),outside=await fs.mkdtemp(path.join(os.tmpdir(),'nexora-out-'));try{await fs.symlink(outside,path.join(root,'auth_ig'));await assert.rejects(readAuthRegistry(root),/Symlink/);}finally{await fs.rm(root,{recursive:true,force:true});await fs.rm(outside,{recursive:true,force:true});}});

test('compatibility failover excludes generic HTTP 400 and includes explicit client upgrade rejection',async()=>{
 const {isCompatibilityFailure}=await import('../src/auth-registry.js');
 assert.equal(isCompatibilityFailure('Endpoint login legacy menolak request. HTTP 400'),false);
 assert.equal(isCompatibilityFailure('HTTP 400 · needs_upgrade · ClientNeedsUpgradeError'),true);
 assert.equal(isCompatibilityFailure('HTTP 404 · /api/v1/launcher/sync/'),true);
 assert.equal(isCompatibilityFailure('challenge_required HTTP 400'),false);
});
