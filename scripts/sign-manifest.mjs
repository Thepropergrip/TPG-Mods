import { readFile,writeFile } from 'node:fs/promises';
import { generateKeyPairSync,createPrivateKey,createPublicKey,sign } from 'node:crypto';
const root=new URL('../',import.meta.url);
let privateKey;
try { privateKey=createPrivateKey(await readFile(new URL('.local/release-signing.pem',root))); }
catch(error) {
  if(error.code!=='ENOENT') throw error;
  privateKey=generateKeyPairSync('rsa',{modulusLength:3072}).privateKey;
  await writeFile(new URL('.local/release-signing.pem',root),privateKey.export({type:'pkcs8',format:'pem'}));
}
const publicKey=createPublicKey(privateKey), jwk=publicKey.export({format:'jwk'});
await writeFile(new URL('site/testing/signing-key.js',root),'export const signingKey = '+JSON.stringify(jwk)+';\n');
const xml='<RSAKeyValue><Modulus>'+Buffer.from(jwk.n,'base64url').toString('base64')+'</Modulus><Exponent>'+Buffer.from(jwk.e,'base64url').toString('base64')+'</Exponent></RSAKeyValue>';
await writeFile(new URL('updater/PublicKey.cs',root),'internal static class SigningKey { internal const string Xml = "'+xml+'"; }\n');
const payload=await readFile(new URL('.local/manifest-payload.json',root));
const envelope={payload:payload.toString('base64'),signature:sign('sha256',payload,privateKey).toString('base64')};
await writeFile(new URL('.local/Raider-0.49.16-manifest.json',root),JSON.stringify(envelope));
console.log('Signed release manifest. Private signing key remains outside public source.');
