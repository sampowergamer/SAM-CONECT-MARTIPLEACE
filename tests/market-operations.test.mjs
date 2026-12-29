import test from 'node:test';
import assert from 'node:assert/strict';
import {Service} from '../server/service.mjs';
import {rulesFor,suggestedRates,specificationInput,referralRate,hydrateProfile,structuredProfile} from '../server/market-operations.mjs';
import {ready,seal} from '../server/domain.mjs';
import {MemoryStore,env,user,owner,seed,product,settings} from './helpers.mjs';
const make=(extra={})=>{const store=new MemoryStore({...seed(),...extra});return {store,service:new Service(store,{},env)};};
test('categoria nova, valores limitados e sugestão sem alterar pedido',async()=>{
 const {service,store}=make();
 await assert.rejects(service.ops.saveRules(user(),{rules:[]}),e=>e.code==='OWNER_ONLY');
 const next=await service.ops.saveRules(owner,{expectedRevision:1,rules:[{category:'Outros',schema:'general',affiliateBp:400,teamBp:600,maxAffiliateCents:500,maxTeamCents:1000},{category:'Veículos',schema:'vehicle',affiliateBp:500,teamBp:700,maxAffiliateCents:10000,maxTeamCents:20000}]});
 assert.equal(rulesFor(next,'Veículos').schema,'vehicle');
 assert.deepEqual(suggestedRates(next,'Veículos',1000000,920000),{affiliateBp:100,teamBp:200});
 assert.equal((await store.get('products','product_1')).affiliateBp,1000);
 await assert.rejects(service.ops.saveRules(owner,{expectedRevision:1,rules:next.categoryRules}),e=>e.code==='CONFIG_CHANGED');
});
test('ficha de veículo exige campos e mantém condição e quilometragem',()=>{
 const data=specificationInput({condition:'used',brand:'Marca',model:'Modelo',year:2020,mileage:90000,fuel:'Flex',transmission:'Manual'},'vehicle');
 assert.equal(data.mileage,90000);assert.equal(data.condition,'used');
 assert.throws(()=>specificationInput({condition:'used',brand:'',model:'',year:2020},'vehicle'));
});
test('afiliação só é registrada com Pix, e repetição mantém um registro',async()=>{
 const a=user('affiliate',{affiliate:true});const {service,store}=make();
 await assert.rejects(service.ops.join(a,settings,product.id),e=>e.code==='PIX_DESTINATION');
 await store.set('privatePixDestinations',a.uid,{type:'EMAIL',mask:'••••.com',encrypted:seal({type:'EMAIL',value:'affiliate@example.com'},env.TOKEN_ENCRYPTION_KEY)});
 const x=await service.ops.join(a,settings,product.id),y=await service.ops.join(a,settings,product.id);
 assert.equal(x.id,y.id);assert.equal(x.bp,1000);assert.equal((await service.ops.affiliateWork(a)).items.length,1);
});
test('equipe tem taxa distinta e pedido trava uma única comissão',async()=>{
 const p={...product,teamRequested:true,teamBp:1500},a=user('affiliate',{affiliate:true,teamStatus:'active'});
 const {service,store}=make({'products/product_1':p,'profiles/affiliate':a});
 assert.deepEqual(referralRate(p,a),{bp:1500,role:'team'});
 const order=await service.createOrder(user(),{productId:p.id,affiliateId:a.uid},'team-order-20261228-0001');
 const doc=await store.get('orders',order.id);assert.equal(doc.affiliateCents,1500);assert.equal(doc.referralRole,'team');
 await store.set('products',p.id,{...p,teamBp:500});assert.equal((await store.get('orders',order.id)).affiliateCents,1500);
});
test('dados privados são criptografados e só proprietário recente pode consultar',async()=>{
 const {service,store}=make();const address=structuredProfile({addressDetails:{cep:'01001000',street:'Rua fictícia',number:'1',district:'Centro',city:'São Paulo',uf:'SP'}});
 await service.ops.saveProfile(user(),{...address,fullName:'Comprador teste',documentNumber:'00000000000',phone:'11900000000',completed:true,consent:{version:'v1',acceptedAt:new Date().toISOString()}});
 const stored=await store.get('profiles','buyer');assert.ok(!stored.documentNumber&&!stored.address&&!stored.phone);
 assert.equal((await hydrateProfile(store,stored,env)).documentNumber,'00000000000');
 assert.equal((await service.ops.people(owner,'')).items.find(p=>p.uid==='buyer').documentMask,'••••0000');
 await assert.rejects(service.ops.disclose(user(),'buyer',{reason:'Verificação solicitada'}),e=>e.code==='OWNER_ONLY');
 await assert.rejects(service.ops.disclose({...owner,authTime:1},'buyer',{reason:'Verificação solicitada'}),e=>e.code==='REAUTHENTICATE');
 assert.equal((await service.ops.disclose(owner,'buyer',{reason:'Verificação solicitada'})).documentNumber,'00000000000');
 assert.throws(()=>ready({...user(),profileConfirmedAt:'2020-01-01'}, {...settings,requireFreshProfile:true}),e=>e.code==='PROFILE_REQUIRED');
});
test('analítica opcional, agregada e sem consulta de texto ou identidade',async()=>{
 const {service,store}=make();const cfg={...settings,analyticsEnabled:true};
 assert.deepEqual(await service.ops.analytics(user(),cfg,{type:'searches',category:'Outros',query:'dado privado'}),{recorded:false});
 await service.ops.analytics(user('buyer',{analyticsConsent:true}),cfg,{type:'searches',category:'Outros',query:'dado privado'});
 const r=(await store.list('marketSignals')).items[0];assert.equal(r.searches,1);assert.ok(!r.uid&&!r.query);
});
test('equipe requer aprovação, bonificação única e valor disponível para Pix',async()=>{
 const a=user('affiliate',{affiliate:true});const {service,store}=make();
 await service.ops.teamRequest(a,settings);assert.equal((await store.get('profiles',a.uid)).teamStatus,'requested');
 await assert.rejects(service.ops.manageTeam(owner,a.uid,{status:'active'}),e=>e.code==='PIX_DESTINATION');
 await store.set('privatePixDestinations',a.uid,{type:'EMAIL',mask:'••••.com',revision:1,encrypted:seal({type:'EMAIL',value:'affiliate@example.com'},env.TOKEN_ENCRYPTION_KEY)});
 await service.ops.manageTeam(owner,a.uid,{status:'active'});assert.equal((await store.get('profiles',a.uid)).teamStatus,'active');
 const b={amountCents:500,reason:'Meta alcançada',reference:'META-001'};await service.ops.grantBonus(owner,a.uid,b);
 await assert.rejects(service.ops.grantBonus(owner,a.uid,b),e=>e.code==='BONUS_EXISTS');const row=(await store.list('teamBonuses')).items[0];assert.equal((await service.pix.preview(owner,'bonus',row.id)).availableCents,500);
});
