import test from 'node:test';
import assert from 'node:assert/strict';
import {Service} from '../server/service.mjs';
import {MemoryStore,env,user,owner,product,seed} from './helpers.mjs';

test('galeria aceita dez fotos e só o proprietário aprova a comissão',async()=>{
  const store=new MemoryStore(seed());
  const service=new Service(store,{verifyIdToken:async token=>({
    uid:token,email:token==='owner'?owner.email:'seller@example.com',email_verified:true,
  })},env,null,{put:async value=>value});
  const seller=user('seller',{seller:true});
  const images=Array.from({length:10},(_,index)=>`https://images.example/photo-${index}.jpg`);
  const input={...product,images,affiliateRequested:true,affiliateBp:9000};
  await assert.rejects(service.saveProduct(seller,{...input,images:[...images,images[0]]}),{code:'IMAGE_LIMIT'});
  const {id}=await service.saveProduct(seller,input);
  let saved=await store.get('products',id);
  assert.equal(saved.affiliateBp,0);
  assert.equal(saved.affiliateRequested,true);
  assert.deepEqual(saved.images,images);
  assert.equal(saved.image,images[0]);
  const path=`/admin/products/${id}/status`;
  const url=new URL(path,env.APP_URL);
  const call=token=>service.route(new Request(url,{method:'PUT',headers:{Authorization:`Bearer ${token}`}}),path,{status:'published',affiliateBp:750},url);
  await assert.rejects(call('seller'));
  await call('owner');
  await service.saveProduct(seller,{...input,affiliateBp:8000},id);
  saved=await store.get('products',id);
  assert.equal(saved.affiliateBp,750);
  assert.equal(saved.status,'pending');
  await service.saveProduct(seller,{...input,affiliateRequested:false},id);
  assert.equal((await store.get('products',id)).affiliateBp,0);
});
