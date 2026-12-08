import fs from 'node:fs/promises';
import path from 'node:path';
const FILE='provider-registry.json', LEDGER='auth-events.jsonl';
const usernameSafe=v=>typeof v==='string'&&/^[A-Za-z0-9._]{1,30}$/.test(v)?v:'unknown';
async function checked(p){const a=path.resolve(p),root=path.parse(a).root;let c=root;for(const x of a.slice(root.length).split(path.sep).filter(Boolean)){c=path.join(c,x);try{if((await fs.lstat(c)).isSymbolicLink())throw Error('Symlink in private authentication storage.');}catch(e){if(e.code!=='ENOENT')throw e;}}return a;}
async function dir(root){const d=await checked(path.join(root,'auth_ig'));await fs.mkdir(d,{recursive:true,mode:0o700});if(process.platform!=='win32')await fs.chmod(d,0o700);return d;}
export async function readAuthRegistry(root){const p=await checked(path.join(await dir(root),FILE));try{const v=JSON.parse(await fs.readFile(p,'utf8'));return v?.schemaVersion===1&&['node','python'].includes(v?.active?.provider)?v:null;}catch(e){if(e.code==='ENOENT')return null;throw Error('Auth registry invalid; refusing overwrite.');}}
export async function recordAuthSuccess(root,{provider,username,sessionFile}){if(!['node','python'].includes(provider))throw TypeError('Invalid provider.');const d=await dir(root),now=new Date().toISOString(),active={provider,username:usernameSafe(username),verifiedAt:now,sessionFile:String(sessionFile||'').slice(0,240)},data={schemaVersion:1,active,updatedAt:now},target=await checked(path.join(d,FILE)),tmp=await checked(path.join(d,'.'+FILE+'.'+process.pid+'.tmp'));await fs.writeFile(tmp,JSON.stringify(data,null,2)+'\n',{mode:0o600,flag:'wx'});if(process.platform!=='win32')await fs.chmod(tmp,0o600);await fs.rename(tmp,target);if(process.platform!=='win32')await fs.chmod(target,0o600);await event(root,{event:'provider_verified',...active});return data;}
export async function recordAuthFailure(root,{provider,username,reason}){if(!['node','python'].includes(provider))throw TypeError('Invalid provider.');await event(root,{event:'provider_failed',provider,username:usernameSafe(username),reasonCode:/needs_upgrade|out of date|kompatibilitas/i.test(String(reason))?'client_incompatible':'authentication_failed'});}
async function event(root,e){const p=await checked(path.join(await dir(root),LEDGER));await fs.appendFile(p,JSON.stringify({schemaVersion:1,timestamp:new Date().toISOString(),...e})+'\n',{encoding:'utf8',mode:0o600});if(process.platform!=='win32')await fs.chmod(p,0o600);}

export function isCompatibilityFailure(value) {
  const text = String(value || '');
  return /needs_upgrade|ClientNeedsUpgradeError|version of Instagram is out of date|menolak versi|launcher\/sync.{0,80}404|404.{0,80}launcher\/sync/i.test(text);
}

export async function clearAuthRegistry(root) {
  const d = await dir(root);
  const target = await checked(path.join(d, FILE));
  await fs.rm(target, { force: true });
  await event(root, { event: 'provider_logged_out' });
}
