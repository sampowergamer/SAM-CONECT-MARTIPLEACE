import test from 'node:test';
import assert from 'node:assert/strict';
import {Service} from '../server/service.mjs';
import {MemoryStore,env,owner,product,settings,seed,user} from './helpers.mjs';
const config={expectedRevision:0,promotionsEnabled:false,invitesEnabled:false,mpCredit:true,mpDebit:true,mpPix:true,stripeCard:false,stripePix:false,inviteRewardCents:0,centralCollection:true,centralAuthorized:true};
function setup(){
  const store=new MemoryStore({...seed(),'products/product_1':{...product,saleMode:'online'}});
  let payment,seen,created=0;
  const mp={
    credentials:async()=>({accessToken:'central-fixture',webhookSecret:'fixture',environment:'production'}),
    account:async()=>({id:'central-account'}),
    sellerCredentials:async()=>{throw Error('should not need seller OAuth')},
    checkout:async (order,token)=>{seen={order,token};return {checkoutUrl:'https://www.mercadopago.com.br/checkout/fixture',preferenceId:'fixture'};},
    request:async()=>payment,
    findPayments:async()=>payment?[payment]:[],
  };
  const payouts={configured:()=>true,create:async()=>{created++;return {batchId:'batch-fixture',transactionId:'tx-fixture'};}};
  const service=new Service(store,{},env,mp,undefined,undefined,{mpPayouts:payouts});
  return {service,store,seen:()=>seen,created:()=>created,setPayment:p=>{payment=p;}};
}
test('checkout centralizado exige autorização, oferece MP a vendedor sem OAuth e preserva recebedor',async()=>{
  const {service,store,seen}=setup();
  assert.deepEqual(await service.commerce.paymentOptions(settings,{sellerId:'seller'}),[]);
  await assert.rejects(service.commerce.saveSettings(owner,{...config,centralAuthorized:false}),{code:'CENTRAL_AUTHORIZATION'});
  await assert.rejects(service.commerce.saveSettings(user(),config),{code:'OWNER_ONLY'});
  await service.commerce.saveSettings(owner,config);
  const options=await service.commerce.paymentOptions(settings,{sellerId:'seller'});
  assert.deepEqual(options,[{id:'mercadopago',provider:'Mercado Pago',methods:['credit','debit','pix'],collectionMode:'central'}]);
  assert.deepEqual(await service.commerce.paymentOptions({...settings,paymentsEnabled:false},{sellerId:'seller'}),[]);
  await assert.rejects(service.createOrder(user(),{productId:product.id,paymentMethod:'stripe-card'},'central-stripe-refused'),{code:'PAYMENT_METHOD'});
  await assert.rejects(service.createOrder(user(),{productId:product.id,collectionMode:'standard'},'central-stale-checkout'),{code:'COLLECTOR_CHANGED'});
  const {id}=await service.createOrder(user(),{productId:product.id,collectionMode:'central',affiliateId:'affiliate'},'central-order-fixture');
  assert.equal(seen().token,'central-fixture');
  assert.equal(seen().order.useSplit,false);
  assert.equal(seen().order.sellerCents,8500);
  assert.equal(seen().order.collectorId,'central-account');
  assert.equal((await store.get('orders',id)).collectionMode,'central');
  await service.commerce.saveSettings(owner,{...config,expectedRevision:1,centralCollection:false});
  assert.equal(await service.orderToken(await store.get('orders',id)),'central-fixture');
});
test('repasse vendedor exige confirmação, liberação, entrega, líquido suficiente e autorização do proprietário',async()=>{
  const {service,store,setPayment,created}=setup();
  await service.commerce.saveSettings(owner,{...config,mpPayoutsEnabled:true});
  const {id}=await service.createOrder(user(),{productId:product.id,collectionMode:'central',affiliateId:'affiliate'},'central-order-payout');
  await service.pix.saveDestination(user('seller',{seller:true}),settings,{type:'EMAIL',value:'seller@example.test',expectedRevision:0});
  const payment={id:123,external_reference:id,collector_id:'central-account',currency_id:'BRL',transaction_amount:100,status:'approved',live_mode:true,date_last_updated:'2026-12-28T11:00:00Z',money_release_status:'pending',transaction_details:{net_received_amount:97}};
  setPayment(payment);
  await service.settle(id,payment);
  assert.equal((await service.pix.preview(owner,'seller',id)).availableCents,0);
  await service.manualUpdate(owner,id,{action:'fulfill',fulfillment:'completed'});
  setPayment({...payment,money_release_status:'released',transaction_details:{net_received_amount:90}});
  await service.syncOrder(id);
  assert.equal((await service.pix.preview(owner,'seller',id)).availableCents,0);
  setPayment({...payment,money_release_status:'released'});
  await service.syncOrder(id);
  assert.equal((await service.pix.preview(owner,'seller',id)).availableCents,8500);
  const body={kind:'seller',targetId:id,amountCents:8500,expectedAvailableCents:8500,expectedDestinationRevision:1};
  await assert.rejects(service.pix.create(user(),body,'central-payout-invalid'),{code:'OWNER_ONLY'});
  const transfer=await service.pix.create(owner,body,'central-payout-fixture');
  assert.equal(created(),1);
  await assert.rejects(service.pix.create(owner,body,'central-payout-duplicate'),{code:'PAYOUT_PENDING'});
  await service.pix.update(transfer.id,{state:'credited',batchId:'batch-fixture',transactionId:'tx-fixture',providerUpdatedAt:'2026-12-28T12:00:00Z'});
  assert.equal((await store.get('orders',id)).sellerPaidCents,8500);
  assert.equal((await service.pix.preview(owner,'seller',id)).availableCents,0);
  setPayment({...payment,status:'refunded',transaction_amount_refunded:100,date_last_updated:'2026-12-28T13:00:00Z'});
  await service.syncOrder(id);
  assert.equal((await store.get('orders',id)).sellerPaidCents,8500);
  assert.equal((await service.pix.preview(owner,'seller',id)).availableCents,0);
  assert.equal((await service.pix.preview(owner,'commission',id)).availableCents,0);
});
