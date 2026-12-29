import test from 'node:test';
import assert from 'node:assert/strict';
import {Service} from '../server/service.mjs';
import {mpFinancials} from '../server/mp-embedded.mjs';
import {MemoryStore,env,owner,product,settings,seed,user} from './helpers.mjs';
import {createHandler} from '../server/handler.mjs';
const controls={expectedRevision:0,promotionsEnabled:false,invitesEnabled:false,mpCredit:true,mpDebit:true,mpPix:true,mpBoleto:true,stripeCard:false,stripePix:false,inviteRewardCents:0,centralCollection:true,centralAuthorized:true};
const methods=[{id:'pix',payment_type_id:'bank_transfer',status:'active'},{id:'visa',payment_type_id:'credit_card',status:'active'},{id:'bolbradesco',payment_type_id:'ticket',status:'active'},{id:'unavailable',payment_type_id:'debit_card',status:'inactive'}];
function setup(status='approved'){
 const buyer=user('buyer',{documentNumber:'12345678901',fullName:'Cliente Teste'});
 const store=new MemoryStore({...seed(),'privateIntegrations/mercadopago':{revision:5},'products/product_1':{...product,saleMode:'online'},'profiles/buyer':buyer});
 let payment,requests=[];
 const mp={
  credentials:async()=>({environment:'production',accessToken:'fixture',webhookSecret:'fixture'}),
  account:async()=>({id:'central-account'}),
  sellerCredentials:async()=>{throw Error('seller OAuth should not be needed');},
  checkout:async()=>{throw Error('must not create hosted redirect');},
  request:async(path,token,body,method,idem)=>{
   if(path==='/v1/payment_methods')return methods;
   if(path==='/v1/payments'&&method==='POST'){
    requests.push({path,token,body,method,idem});
    payment={id:321,external_reference:body.external_reference,collector_id:'central-account',currency_id:'BRL',transaction_amount:100,status,live_mode:true,payment_method_id:body.payment_method_id,payment_type_id:'bank_transfer',date_last_updated:'2026-12-28T11:00:00Z',money_release_status:status==='approved'?'released':'pending',transaction_details:{net_received_amount:97},fee_details:[{fee_payer:'collector',type:'mercadopago_fee',amount:3}],...(status==='pending'?{point_of_interaction:{transaction_data:{qr_code:'pix-code-test',qr_code_base64:'QUJDRA=='}}}:{})};
    return payment;
   }
   if(path==='/v1/payments/321')return payment;
   throw Error('unexpected path '+path);
  },findPayments:async()=>payment?[payment]:[]
 };
 const service=new Service(store,{verifyIdToken:async()=>({uid:buyer.uid,email:buyer.email,email_verified:true,auth_time:Date.now()/1000})},env,mp);
 return {service,store,buyer,requests};
}
const publicKey='APP_USR-fixture-public-key-123456';
async function activate(service){
 await service.commerce.saveSettings(owner,controls);
 await assert.rejects(service.embedded.save(user(),{expectedRevision:0,publicKey,enabled:true}),{code:'OWNER_ONLY'});
 await service.embedded.save(owner,{expectedRevision:0,publicKey,enabled:true});
}
const form={payment_method_id:'pix',transaction_amount:100,payer:{identification:{type:'CPF',number:'12345678901'}}};
async function make(service,buyer,suffix='fixture'){return service.createOrder(buyer,{productId:product.id,paymentMethod:'mercadopago-embedded',collectionMode:'central',affiliateId:'affiliate'},'embedded-'+suffix+'-checkout');}
test('checkout SAM mantém usuário na plataforma e registra os valores reais exclusivamente para o ADM',async()=>{
 const {service,store,buyer,requests}=setup();await activate(service);
 assert.deepEqual(await service.commerce.paymentOptions(settings,{sellerId:'seller'}),[{id:'mercadopago-embedded',provider:'Pagamento SAM CONECTA',methods:['credit','debit','pix'],collectionMode:'central'}]);
 assert.equal((await service.embedded.status(owner)).configured,true);
 assert.equal((await service.commerce.settings()).mpBoleto,false);
 const result=await make(service,buyer);assert.equal(result.embedded,true);assert.equal(requests.length,0);
 const order=await store.get('orders',result.id),launch=await service.embedded.launch(buyer,order),url=new URL(launch.url);
 assert.equal(url.origin,env.APP_URL);assert.equal(url.pathname,'/pagar.html');assert.equal(url.searchParams.get('order'),order.id);
 const ticket=url.hash.slice(1);const request=new Request(env.APP_URL+'/api/checkout/sam/'+order.id,{headers:{'X-Sam-Checkout':ticket}});
 await assert.rejects(service.embedded.authorize(request,'other-order'),{code:'PAYMENT_SESSION'});
 await assert.rejects(service.embedded.launch(user('stranger'),order),{code:'NOT_FOUND'});
 const auth=await service.embedded.authorize(request,order.id);assert.equal(auth.buyer.uid,buyer.uid);
 const handler=createHandler({env,service});const opening=await handler(request);assert.equal(opening.status,200);assert.equal((await opening.json()).canPay,true);
 await assert.rejects(service.embedded.pay(order,buyer,{...form,transaction_amount:1}),{code:'PRICE_CHANGED'});assert.equal(requests.length,0);
 await assert.rejects(service.embedded.pay(order,buyer,{...form,payment_method_id:'bolbradesco'}),{code:'PAYMENT_METHOD'});
 await assert.rejects(service.embedded.pay(order,buyer,{...form,payment_method_id:'unavailable'}),{code:'PAYMENT_METHOD'});assert.equal(requests.length,0);
 const [first,second]=await Promise.allSettled([service.embedded.pay(order,buyer,form),service.embedded.pay(order,buyer,form)]);
 assert.equal([first,second].filter(x=>x.status==='fulfilled').length,1);
 const value=[first,second].find(x=>x.status==='fulfilled').value;assert.equal(value.status,'paid');assert.equal(value.mpFinancial,undefined);
 assert.equal(requests.length,1);assert.match(requests[0].idem,/^[\w-]{36}$/);assert.equal(requests[0].body.transaction_amount,100);
 const stored=await store.get('orders',order.id);assert.equal(stored.sellerCents,8500);assert.equal(stored.affiliateCents,1000);assert.equal(stored.platformCents,500);
 assert.equal(stored.mpFinancial.deductedCents,300);assert.equal(stored.mpFinancial.mpFeeCents,300);assert.equal(stored.mpFinancial.platformNetFeeCents,200);
 assert.equal(service.safeOrder(stored,buyer).mpFinancial,undefined);assert.equal(service.safeOrder(stored,owner).mpFinancial.netCents,9700);
 assert.equal(stored.fundsReleased,true);assert.equal((await store.get('commissions',order.id)).earnedCents,1000);
});
test('Pix pendente retorna instruções, sem confirmar a compra, e cartão não aceita dados brutos',async()=>{
 const {service,store,buyer,requests}=setup('pending');await activate(service);
 const result=await make(service,buyer,'pending');const order=await store.get('orders',result.id);
 await assert.rejects(service.embedded.pay(order,buyer,{...form,payment_method_id:'visa',card_number:'raw-not-allowed'}),{code:'CARD_DATA'});
 assert.equal(requests.length,0);
 const next=await service.embedded.pay(order,buyer,form);assert.equal(next.status,'pending');assert.equal(next.payment.pixCode,'pix-code-test');assert.equal(next.canPay,false);
 const stored=await store.get('orders',order.id);assert.equal(stored.commissionCents,0);assert.equal((await service.embedded.read(stored,buyer,true)).payment.pixCode,'pix-code-test');
 await assert.rejects(service.embedded.cancel(stored,buyer),{code:'PAYMENT_STARTED'});
});
test('cancelamento anterior à cobrança libera estoque e sessão antiga não pode pagar',async()=>{
 const {service,store,buyer}=setup();await activate(service);
 const result=await make(service,buyer,'cancel');const order=await store.get('orders',result.id);
 assert.equal((await store.get('products',product.id)).stock,4);assert.equal((await service.embedded.cancel(order,buyer)).cancelled,true);assert.equal((await store.get('products',product.id)).stock,5);
 await assert.rejects(service.embedded.cancel(order,buyer),{code:'PAYMENT_STARTED'});
 const second=await make(service,buyer,'changed');await store.set('privateIntegrations','mercadopago',{revision:6});assert.equal((await service.embedded.status(owner)).configured,false);
 await assert.rejects(service.embedded.pay(await store.get('orders',second.id),buyer,form),{code:'EMBEDDED_SETUP'});
});
test('conciliação não inventa tarifas nem contabiliza estornos como pagamento integral',()=>{
 const o={totalCents:10000,platformCents:500,useSplit:false};
 const p={status:'approved',transaction_details:{net_received_amount:'96.50'},fee_details:[]};
 const f=mpFinancials(o,p);assert.equal(f.deductedCents,350);assert.equal(f.mpFeeCents,null);assert.equal(f.platformNetFeeCents,150);
 assert.equal(mpFinancials(o,{...p,transaction_details:{}}).state,'unknown');
 assert.equal(mpFinancials(o,{...p,transaction_amount_refunded:1}).state,'review');
 assert.equal(mpFinancials(o,{...p,transaction_details:{net_received_amount:90}}).platformNetFeeCents,-500);
});
