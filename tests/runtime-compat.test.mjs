import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('build e API funcionam com require(ESM) desabilitado, incluindo validacao de assinatura',()=>{
  const build=spawnSync(process.execPath,['--no-experimental-require-module','scripts/build.mjs'],{encoding:'utf8',timeout:60000});
  assert.equal(build.status,0,build.stderr||build.stdout);
  const script=`
    import {createRequire} from 'node:module';
    import {dirname,join} from 'node:path';
    import {generateKeyPairSync} from 'node:crypto';
    import assert from 'node:assert/strict';
    const require=createRequire(import.meta.url);
    const sdk=await import('firebase-admin/auth');
    assert.equal(typeof sdk.getAuth,'function');
    const firebaseRequire=createRequire(require.resolve('firebase-admin/auth'));
    const {retrieveSigningKeys}=firebaseRequire(join(dirname(firebaseRequire.resolve('jwks-rsa')),'utils.js'));
    const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
    const jwk={...publicKey.export({format:'jwk'}),kid:'runtime-test',use:'sig',alg:'RS256'};
    const keys=await retrieveSigningKeys([jwk]);
    assert.equal(keys.length,1);assert.equal(keys[0].kid,'runtime-test');
    const jwt=require('jsonwebtoken');
    const token=jwt.sign({sub:'runtime-test'},privateKey,{algorithm:'RS256',expiresIn:60,header:{kid:'runtime-test'}});
    assert.equal(jwt.verify(token,keys[0].getPublicKey(),{algorithms:['RS256']}).sub,'runtime-test');
    const wrong=generateKeyPairSync('rsa',{modulusLength:2048});
    assert.throws(()=>jwt.verify(token,wrong.publicKey,{algorithms:['RS256']}));
    const passportSecret=firebaseRequire('jwks-rsa').passportJwtSecret({
      jwksUri:'https://unused.example/keys',
      cache:false,
      getKeysInterceptor:async()=>[jwk]
    });
    const resolvedKey=await new Promise((resolve,reject)=>passportSecret({},token,(error,key)=>error?reject(error):resolve(key)));
    assert.equal(jwt.verify(token,resolvedKey,{algorithms:['RS256']}).sub,'runtime-test');
    const invalid=await new Promise((resolve,reject)=>passportSecret({},'invalid-token',(error,key)=>error?reject(error):resolve(key)));
    assert.equal(invalid,null);
    const {createHandler}=await import('./server/handler.mjs');
    const handler=createHandler({env:{}});
    const response=await handler(new Request('https://samconectmk.netlify.app/api/bootstrap'));
    assert.equal(response.status,200);assert.equal((await response.json()).configured,false);
    console.log('RUNTIME_COMPAT_OK');
  `;
  const result=spawnSync(process.execPath,['--no-experimental-require-module','--input-type=module','-e',script],{encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.stderr||result.stdout);
  assert.match(result.stdout,/RUNTIME_COMPAT_OK/);
});
