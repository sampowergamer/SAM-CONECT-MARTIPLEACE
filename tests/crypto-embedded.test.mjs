import test from 'node:test';
import assert from 'node:assert/strict';
import {NowPaymentsSDK,createWebhookSignature} from '@nowpaymentsio/nowpayments-sdk-nodejs';
import {NowPayments} from '../server/nowpayments.mjs';
import {Service} from '../server/service.mjs';
import {createHandler} from '../server/handler.mjs';
import {MemoryStore,env,owner,product,settings,seed,user} from './helpers.mjs';

const config={...env,NOWPAYMENTS_API_KEY:'fixture-api-key',NOWPAYMENTS_IPN_SECRET:'fixture-ipn-secret'};
const switches={expectedRevision:0,promotionsEnabled:false,invitesEnabled:false,mpCredit:true,mpDebit:true,mpPix:true,stripeCard:false,stripePix:false,inviteRewardCents:0,centralCollection:true,centralAuthorized:true,nowPaymentsEnabled:true,nowCentralCollection:true,nowCentralAuthorized:true};
function setup(){
 const buyer=user('buyer',{documentNumber:'12345678901'}),store=new MemoryStore({...seed(),'profiles/buyer':buyer,'products/product_1':{...product,saleMode:'online'},'products/owner_offer':{...product,id:'owner_offer',sellerId:'owner',saleMode:'online'}});
 let payment,requests=[],fail=false,throwUnknown=false;
 const sdk=new NowPaymentsSDK({apiKey:config.NOWPAYMENTS_API_KEY,ipnSecret:config.NOWPAYMENTS_IPN_SECRET,fetch:async(url,options)=>{
   const p=new URL(url).pathname;
   assert.equal(new URL(url).hostname,'api.nowpayments.io');
   if(p==='/v1/merchant/coins')return Response.json({currencies:['btc','usdttrc20','disabled']});
   if(p==='/v1/full-currencies')return Response.json({currencies:[{code:'btc',name:'Bitcoin',network:'btc',enable:true},{code:'usdttrc20',name:'Tether',network:'trx',enable:true},{code:'disabled',name:'Disabled',network:'disabled',enable:false}]});
   if(p==='/v1/estimate')return Response.json({estimated_amount:fail?0.001:10});
   if(p==='/v1/min-amount')return Response.json({min_amount:1});
   if(p==='/v1/payment'&&options.method==='POST'){
     const body=JSON.parse(options.body);requests.push(body);
     payment={payment_id:'123456789',order_id:body.order_id,price_amount:body.price_amount,price_currency:'brl',pay_currency:body.pay_currency,pay_amount:10,pay_address:'fixture-address-abc123',payin_extra_id:'1234',network:'trx',actually_paid:0,outcome_amount:0,outcome_currency:'usdttrc20',payment_status:'waiting',created_at:'2026-12-28T21:00:00Z',updated_at:'2026-12-28T21:00:00Z'};
     if(throwUnknown)throw Error('network');
     return Response.json(payment);
   }
   if(p==='/v1/payment/123456789')return Response.json(payment);
   throw Error('unexpected '+p);
 }});
 const mp={credentials:async()=>({environment:'production',accessToken:'fixture',webhookSecret:'fixture'}),account:async()=>({id:'central-account'})};
 const auth={verifyIdToken:async()=>({uid:'buyer',email:buyer.email,email_verified:true,auth_time:Date.now()/1000})};
 const service=new Service(store,auth,config,mp,undefined,undefined,{nowPayments:new NowPayments(config,sdk),mpPayouts:{configured:()=>true}});
 const handle=createHandler({service,env:config});
 return {service,store,buyer,requests,handle,update:p=>{payment={...payment,...p}},setMinimumFail:()=>{fail=true},setUnknown:()=>{throwUnknown=true}};
}
const newOrder=(service,buyer,productId='product_1',suffix='default')=>service.createOrder(buyer,{productId,paymentMethod:'nowpayments-embedded',collectionMode:productId==='product_1'?'central':'standard',affiliateId:'affiliate',expectedTotalCents:10000},'embedded-crypto-'+suffix);
test('checkout principal oferece cripto em anúncios próprios e centralizados somente após autorização',async()=>{
 const {service,store,buyer}=setup();
 await assert.rejects(service.commerce.saveSettings(owner,{...switches,nowCentralAuthorized:false}),{code:'NOW_CENTRAL_AUTHORIZATION'});
 await service.commerce.saveSettings(owner,{...switches,nowCentralCollection:false});
 assert.equal((await service.commerce.paymentOptions(settings,{sellerId:'seller'})).some(o=>o.id==='nowpayments-embedded'),false);
 assert.equal((await service.commerce.paymentOptions(settings,{platform:true})).some(o=>o.id==='nowpayments-embedded'),true);
 await assert.rejects(newOrder(service,buyer),{code:'CENTRAL_PROVIDER'});
 await service.commerce.saveSettings(owner,{...switches,expectedRevision:1});
 assert.deepEqual((await service.commerce.paymentOptions(settings,{sellerId:'seller'})).map(o=>o.id),['mercadopago','nowpayments-embedded']);
 const result=await newOrder(service,buyer);assert.equal(result.embedded,true);assert.equal(result.checkoutUrl,undefined);
 const order=await store.get('orders',result.id);assert.equal(order.cryptoEmbedded,true);assert.equal(order.sellerCents,8500);
});
test('cripto dentro do SAM: moeda habilitada, token privado, preço do servidor, IPN assinado e repasse após conversão',async()=>{
 const {service,store,buyer,requests,handle,update}=setup();await service.commerce.saveSettings(owner,switches);
 const {id}=await newOrder(service,buyer);let order=await store.get('orders',id);
 const url=new URL((await service.embedded.launch(buyer,order)).url);assert.equal(url.pathname,'/pagar.html');assert.equal(url.origin,config.APP_URL);
 const req=path=>new Request(config.APP_URL+'/api/checkout/sam/'+id+path,{headers:{'x-sam-checkout':url.hash.slice(1)}});
 const initial=await handle(req(''));assert.equal(initial.status,200);const view=await initial.json();assert.deepEqual(view.currencies.map(c=>c.code),['btc','usdttrc20']);assert.equal(view.provider,'nowpayments');
 await assert.rejects(service.cryptoEmbedded.pay(order,buyer,{currency:'disabled'}),{code:'NOW_CURRENCY'});assert.equal(requests.length,0);
 const trials=await Promise.allSettled([service.cryptoEmbedded.pay(order,buyer,{currency:'usdttrc20',amount:1,address:'malicious'}),service.cryptoEmbedded.pay(order,buyer,{currency:'usdttrc20'})]);
 assert.equal(trials.filter(x=>x.status==='fulfilled').length,1);assert.equal(requests.length,1);
 const payload=requests[0];assert.equal(payload.price_amount,100);assert.equal(payload.price_currency,'brl');assert.equal(payload.is_fee_paid_by_user,false);assert.equal(payload.order_id,id);assert.equal(payload.payout_address,undefined);
 const result=trials.find(x=>x.status==='fulfilled').value;assert.equal(result.status,'pending');assert.equal(result.crypto.address,'fixture-address-abc123');assert.equal(result.crypto.memo,'1234');assert.equal(result.crypto.providerStatus,'waiting');
 const event={order_id:id,payment_id:'123456789'};
 const hook=signature=>handle(new Request(config.APP_URL+'/api/webhooks/nowpayments',{method:'POST',headers:{'content-type':'application/json','x-nowpayments-sig':signature},body:JSON.stringify(event)}));
 update({payment_status:'partially_paid',actually_paid:5,updated_at:'2026-12-28T21:01:00Z'});
 assert.equal((await hook('bad')).status,401);assert.equal((await hook(createWebhookSignature(event,config.NOWPAYMENTS_IPN_SECRET))).status,200);
 assert.equal((await store.get('orders',id)).paymentStatus,'pending');assert.equal((await store.get('commissions',id)).earnedCents,0);
 update({payment_status:'finished',actually_paid:10,outcome_amount:9.7,fee:{currency:'usdttrc20',serviceFee:.3},updated_at:'2026-12-28T21:02:00Z'});
 assert.equal((await hook(createWebhookSignature(event,config.NOWPAYMENTS_IPN_SECRET))).status,200);
 order=await store.get('orders',id);assert.equal(order.paymentStatus,'paid');assert.equal(order.nowFinancial.outcomeAmount,'9.7');assert.equal(order.fundsReleased,false);assert.equal(service.safeOrder(order,buyer).nowFinancial,undefined);
 await service.manualUpdate(owner,id,{action:'fulfill',fulfillment:'completed'});
 assert.equal((await service.pix.preview(owner,'seller',id)).availableCents,0);
 await assert.rejects(service.cryptoEmbedded.reconcile(buyer,id,{netCents:9700,fundedCents:9700,reference:'bank-ref-1',confirmed:true}),{code:'OWNER_ONLY'});
 await assert.rejects(service.cryptoEmbedded.reconcile(owner,id,{netCents:9000,fundedCents:9000,reference:'bank-ref-1',confirmed:true}),{code:'NOW_SETTLEMENT_BALANCE'});
 await service.cryptoEmbedded.reconcile(owner,id,{netCents:9000,fundedCents:9500,reference:'bank-ref-1',confirmed:true});
 assert.equal((await service.pix.preview(owner,'seller',id)).availableCents,8500);
 assert.equal((await service.pix.preview(owner,'commission',id)).availableCents,1000);
 await assert.rejects(service.cryptoEmbedded.reconcile(owner,id,{netCents:9000,fundedCents:9500,reference:'bank-ref-1',confirmed:true}),{code:'NOW_SETTLEMENT'});
 update({payment_status:'refunded',updated_at:'2026-12-28T21:03:00Z'});await service.syncOrder(id);assert.equal((await service.pix.preview(owner,'seller',id)).availableCents,0);
});
test('valor abaixo do mínimo não gera cobrança e permite selecionar outra moeda',async()=>{
 const {service,store,buyer,requests,setMinimumFail}=setup();await service.commerce.saveSettings(owner,switches);const {id}=await newOrder(service,buyer,'owner_offer','minimum');const order=await store.get('orders',id);setMinimumFail();
 await assert.rejects(service.cryptoEmbedded.pay(order,buyer,{currency:'btc'}),{code:'NOW_DIRECT_REJECTED'});assert.equal(requests.length,0);assert.equal((await service.cryptoEmbedded.read(await store.get('orders',id),buyer)).canPay,true);
});
test('falha incerta não permite nova cobrança e IPN recupera o pedido',async()=>{
 const {service,store,buyer,requests,setUnknown,handle,update}=setup();await service.commerce.saveSettings(owner,switches);const {id}=await newOrder(service,buyer,'owner_offer','network');const order=await store.get('orders',id);setUnknown();
 await assert.rejects(service.cryptoEmbedded.pay(order,buyer,{currency:'btc'}),{code:'PAYMENT_REVIEW'});assert.equal(requests.length,1);
 await assert.rejects(service.cryptoEmbedded.pay(await store.get('orders',id),buyer,{currency:'btc'}),{code:'PAYMENT_STARTED'});
 const event={order_id:id,payment_id:'123456789'};update({payment_status:'finished',actually_paid:10,outcome_amount:9.7,updated_at:'2026-12-28T21:04:00Z'});
 const r=await handle(new Request(config.APP_URL+'/api/webhooks/nowpayments',{method:'POST',headers:{'content-type':'application/json','x-nowpayments-sig':createWebhookSignature(event,config.NOWPAYMENTS_IPN_SECRET)},body:JSON.stringify(event)}));assert.equal(r.status,200);
 assert.equal((await store.get('orders',id)).paymentStatus,'paid');
 assert.equal((await service.pix.preview(owner,'commission',id)).availableCents,0);
});
test('pacote de destaque utiliza o mesmo checkout e só ganha créditos após pagamento integral',async()=>{
 const {service,store,buyer,requests,update}=setup();await service.commerce.saveSettings(owner,{...switches,promotionsEnabled:true});
 const seller={...buyer,seller:true};await store.set('profiles',buyer.uid,seller);
 const plan=await service.commerce.savePlan(owner,{title:'Pacote teste',priceCents:10000,slots:5,days:7,enabled:true,expectedRevision:0});
 const {id,embedded}=await service.commerce.purchasePlan(seller,settings,{planId:plan.id,planRevision:plan.revision,expectedTotalCents:10000,paymentMethod:'nowpayments-embedded'},'crypto-promotion-package');
 assert.equal(embedded,true);const order=await store.get('orders',id);assert.equal(order.kind,'promotion');assert.equal(order.platformCents,10000);
 await service.cryptoEmbedded.pay(order,seller,{currency:'usdttrc20'});assert.equal(requests.length,1);assert.equal((await store.get('orders',id)).paymentStatus,'pending');
 update({payment_status:'finished',actually_paid:10,outcome_amount:9.7,updated_at:'2026-12-28T21:05:00Z'});
 await service.syncOrder(id);assert.equal((await store.get('orders',id)).paymentStatus,'paid');assert.equal((await store.get('orders',id)).plan.slots,5);
});
test('pagamento parcialmente recebido e expirado continua em revisão, sem liberar estoque',async()=>{
 const {service,store,buyer,update}=setup();await service.commerce.saveSettings(owner,switches);
 const {id}=await newOrder(service,buyer,'product_1','expired');await service.cryptoEmbedded.pay(await store.get('orders',id),buyer,{currency:'btc'});
 update({payment_status:'expired',actually_paid:1,updated_at:'2026-12-28T21:06:00Z'});
 const result=await service.cryptoEmbedded.read(await store.get('orders',id),buyer);
 assert.equal(result.status,'pending');assert.equal(result.review,true);assert.equal(result.crypto,null);assert.equal((await store.get('products',product.id)).stock,4);
});
test('cancelamento antes de gerar cripto devolve reserva; cobrança gerada não pode ser cancelada localmente',async()=>{
 const {service,store,buyer}=setup();await service.commerce.saveSettings(owner,switches);
 const first=await newOrder(service,buyer,'owner_offer','cancel-before');
 const before=await store.get('orders',first.id);
 assert.equal((await service.cryptoEmbedded.view(before,buyer)).canCancel,true);
 const previousStock=(await store.get('products','owner_offer')).stock;
 await service.embedded.cancel(before,buyer);
 assert.equal((await store.get('products','owner_offer')).stock,previousStock+1);
 await assert.rejects(service.embedded.cancel(before,buyer),{code:'PAYMENT_STARTED'});
 const second=await newOrder(service,buyer,'owner_offer','cancel-after');
 const generated=await service.cryptoEmbedded.pay(await store.get('orders',second.id),buyer,{currency:'btc'});
 assert.equal(generated.canCancel,false);
 await assert.rejects(service.embedded.cancel(await store.get('orders',second.id),buyer),{code:'PAYMENT_STARTED'});
});
