import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify} from 'node:crypto';
import {NowPaymentsSDK,createWebhookSignature} from '@nowpaymentsio/nowpayments-sdk-nodejs';
import {Service} from '../server/service.mjs';
import {createHandler} from '../server/handler.mjs';
import {MercadoPagoPayouts} from '../server/mercadopago-payouts.mjs';
import {NowPayments} from '../server/nowpayments.mjs';
import {MemoryStore,env,owner,product,seed,user} from './helpers.mjs';

const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const config={
  ...env,MP_PAYOUT_PRIVATE_KEY_BASE64:Buffer.from(privateKey.export({type:'pkcs8',format:'pem'})).toString('base64'),
  MP_PAYOUT_ACCESS_TOKEN:'APP_USR-fixture-payout',
  NOWPAYMENTS_API_KEY:'crypto-fixture',NOWPAYMENTS_IPN_SECRET:'ipn-fixture',
};
const switches={expectedRevision:0,promotionsEnabled:false,invitesEnabled:true,inviteRewardCents:1250,stripeCard:false,stripePix:false,mpCredit:true,mpDebit:true,mpPix:true};
const pixKey='affiliate-pix@example.test';
const datetime=offset=>'2026-12-28T11:00:0'+offset+'Z';

function harness(){
  const calls=[];
  const transfers=new Map();
  let nextCrypto;
  const fixture={};
  const store=new MemoryStore({
    ...seed(),
    'commissions/sale_1':{orderId:'sale_1',affiliateId:'affiliate',productTitle:'Venda aprovada',earnedCents:3700,paidCents:0,paymentStatus:'paid'},
    'invitationRewards/guest':{inviterId:'affiliate',inviteeId:'guest',amountCents:1250,state:'approved',createdAt:datetime(0)},
    'products/owner_offer':{...product,id:'owner_offer',saleMode:'online',sellerId:'owner'},
    'products/partner_offer':{...product,id:'partner_offer',saleMode:'online'},
    'privateSellers/seller':{fixture:true},
  });
  const auth={
    verifyIdToken:async uid=>({uid,email:uid+'@example.com',email_verified:true,auth_time:Date.now()/1000}),
    getUser:async uid=>({uid,emailVerified:true,disabled:false}),
  };
  const payoutGateway=new MercadoPagoPayouts(config,async(url,options)=>{
    assert.match(url,/^https:\/\/api\.mercadopago\.com\/v1\/payouts/);
    assert.equal(options.headers.Authorization,'Bearer '+config.MP_PAYOUT_ACCESS_TOKEN);
    if(options.method==='POST'){
      const body=JSON.parse(options.body);
      assert.equal(options.headers['X-enforce-signature'],'true');
      assert.equal(options.headers['X-test-token'],'false');
      assert.equal(options.headers['X-Idempotency-Key'],body.external_reference);
      assert(verify(null,Buffer.from(options.body),publicKey,Buffer.from(options.headers['X-signature'],'base64')));
      assert.equal(body.transactions[0].type,'pix');
      assert.deepEqual(body.transactions[0].pix,{type:'EMAIL',chave:pixKey});
      const sequence=String(transfers.size).padStart(16,'0');
      const record={
        batchId:'POP'+sequence,transactionId:'TOP'+sequence,reference:body.external_reference,
        callback:body.config.notification_url,amount:body.transactions[0].amount,
        status:'approved',detail:'',date:datetime(0),
      };
      transfers.set(record.transactionId,record);
      if(fixture.uncertain)throw new Error('mock timeout');
      return Response.json({id:record.batchId,external_reference:record.reference,status:'created',
        transactions:[{id:record.transactionId,external_reference:record.reference,amount:record.amount}],
      },{status:202});
    }
    const record=transfers.get(new URL(url).pathname.split('/').at(-1));
    assert(record&&url.includes(record.batchId));
    return Response.json({
      id:record.transactionId,external_reference:record.reference,status:record.status,
      status_detail:record.detail,last_update_date:record.date,amount:record.amount,
    });
  });
  const sdk=new NowPaymentsSDK({
    apiKey:config.NOWPAYMENTS_API_KEY,ipnSecret:config.NOWPAYMENTS_IPN_SECRET,
    fetch:async(url,options)=>{
      const path=new URL(url).pathname;
      assert.equal(new URL(url).hostname,'api.nowpayments.io');
      if(path==='/v1/merchant/coins')return Response.json({currencies:['btc','ltc']});
        if(path==='/v1/full-currencies')return Response.json({currencies:[{code:'btc',name:'Bitcoin',network:'btc',enable:true},{code:'ltc',name:'Litecoin',network:'ltc',enable:true}]});
      if(path==='/v1/invoice'){
        const raw=JSON.parse(options.body);
        calls.push(raw);
        return Response.json({
          id:'12395011001',order_id:raw.order_id,price_amount:raw.price_amount,price_currency:raw.price_currency,
          invoice_url:'https://nowpayments.io/payment/?iid=12395011001',
        });
      }
      assert.match(path,/^\/v1\/payment\/\d+$/);
      return Response.json(nextCrypto);
    },
  });
  const service=new Service(store,auth,config,undefined,undefined,undefined,{
    nowPayments:new NowPayments(config,sdk),mpPayouts:payoutGateway,
  });
  const handle=createHandler({service,env:config});
  const request=(path,{uid,method='GET',body,idem,signature}={})=>handle(new Request(path.startsWith('https://')?path:config.APP_URL+'/api'+path,{
    method,headers:{...(uid?{Authorization:'Bearer '+uid}:{}),...(body?{'Content-Type':'application/json'}:{}),
      ...(idem?{'Idempotency-Key':idem}:{}),...(signature?{'x-nowpayments-sig':signature}:{}),
    },body:body?JSON.stringify(body):undefined,
  }));
  const savePix=(uid,expectedRevision=0,value=pixKey)=>request('/pix-destination',{uid,method:'PUT',body:{type:'EMAIL',value,expectedRevision}});
  const payoutEvent=(record,override)=>request(record.callback,{method:'POST',body:{
    id:record.transactionId,external_reference:record.reference,payout:{id:record.batchId,external_reference:record.reference},
    status:'success',status_detail:'accredited',...override,
  }});
  return {store,service,request,savePix,payoutEvent,transfers,calls,fixture,cryptoPayment:payment=>{nextCrypto=payment;}};
}

test('Pix usa chave protegida e saldo apurado, com baixa somente após a confirmação canônica',async()=>{
  const {store,service,request,savePix,payoutEvent,transfers}=harness();
  assert.equal((await savePix('affiliate')).status,200);
  assert.equal((await savePix('affiliate',0,'invalido')).status,400);
  const saved=await (await request('/pix-destination',{uid:'affiliate'})).json();
  assert.deepEqual(saved.destination,{type:'EMAIL',mask:'•••• test',revision:1});
  assert(!JSON.stringify(await store.get('privatePixDestinations','affiliate')).includes(pixKey));
  assert.equal((await (await request('/pix-destination',{uid:'buyer'})).json()).destination,null);
  const body={kind:'commission',targetId:'sale_1',amountCents:2200,expectedAvailableCents:3700,expectedDestinationRevision:1};
  const send=(uid='owner',data=body,idem='pix-commission-fixture')=>request('/admin/pix-transfers',{uid,method:'POST',body:data,idem});
  assert.equal((await send()).status,409);
  await service.commerce.saveSettings(owner,{...switches,mpPayoutsEnabled:true});
  assert.equal((await send('affiliate')).status,403);
  assert.equal((await send('owner',{...body,expectedDestinationRevision:2})).status,409);
  const creation=await Promise.all([send(),send()]);
  assert(creation.every(response=>response.status===200));
  const [first,repeat]=await Promise.all(creation.map(response=>response.json()));
  assert.equal(first.id,repeat.id);
  assert.equal(transfers.size,1);
  assert.equal((await send('owner',body,'pix-commission-new-id')).status,409);
  assert.equal((await store.get('commissions','sale_1')).paidCents,0);
  assert.equal((await request('/admin/commissions/sale_1/payout',{uid:'owner',method:'POST',body:{reference:'pix-externo',amountCents:700}})).status,409);
  const [transfer]=transfers.values();
  const invalid=new URL(transfer.callback);invalid.searchParams.delete('token');
  assert.equal((await request(invalid.href,{method:'POST',body:{}})).status,401);
  assert.equal((await payoutEvent(transfer)).status,200);
  assert.equal((await store.get('commissions','sale_1')).paidCents,0);
  Object.assign(transfer,{status:'success',detail:'accredited',date:datetime(1)});
  await Promise.all([payoutEvent(transfer),payoutEvent(transfer)]);
  assert.equal((await store.get('commissions','sale_1')).paidCents,2200);
  assert.equal((await store.get('commissions','sale_1')).pendingPixId,'');
  assert.equal((await store.get('pixTransfers',first.id)).state,'credited');
  Object.assign(transfer,{status:'refunded',detail:'refunded',date:datetime(2)});
  await payoutEvent(transfer);
  await payoutEvent(transfer);
  assert.equal((await store.get('commissions','sale_1')).paidCents,0);
});

test('recompensa exige o valor integral e um resultado incerto é recuperado pela notificação',async()=>{
  const {store,service,request,savePix,payoutEvent,transfers,fixture}=harness();
  await savePix('affiliate');
  await service.commerce.saveSettings(owner,{...switches,mpPayoutsEnabled:true});
  fixture.uncertain=true;
  const body={kind:'invite',targetId:'guest',amountCents:1250,expectedAvailableCents:1250,expectedDestinationRevision:1};
  const send=(data=body,idem='pix-invitation-fixture')=>request('/admin/pix-transfers',{uid:'owner',method:'POST',body:data,idem});
  assert.equal((await send({...body,amountCents:999})).status,409);
  const unconfirmed=await send();
  assert.equal(unconfirmed.status,502);
  assert.equal((await unconfirmed.json()).error.code,'PAYOUT_REVIEW');
  assert.equal((await send(body,'pix-invite-new-attempt')).status,409);
  assert.equal((await store.get('invitationRewards','guest')).state,'approved');
  assert.equal((await request('/admin/invites/guest',{uid:'owner',method:'PUT',body:{action:'paid',reference:'already-paid-remote'}})).status,409);
  const [transfer]=transfers.values();
  Object.assign(transfer,{status:'success',detail:'accredited',date:datetime(3)});
  assert.equal((await payoutEvent(transfer)).status,200);
  assert.equal((await store.get('invitationRewards','guest')).state,'paid');
  transfer.amount={currency:'BRL',value:1};
  assert.equal((await payoutEvent(transfer)).status,409);
  transfer.amount={currency:'BRL',value:12.50};
  Object.assign(transfer,{status:'refunded',detail:'refunded',date:datetime(4)});
  await payoutEvent(transfer);
  assert.equal((await store.get('invitationRewards','guest')).state,'approved');
});

test('NOWPayments usa cobrança em reais e só liquida o pedido com pagamento integral validado',async()=>{
  const {store,service,request,calls,cryptoPayment}=harness();
  assert.deepEqual((await (await request('/catalog/owner_offer/checkout')).json()).options.map(option=>option.id),['mercadopago']);
  await service.commerce.saveSettings(owner,{...switches,nowPaymentsEnabled:true});
  const own=await (await request('/catalog/owner_offer/checkout')).json();
  const other=await (await request('/catalog/partner_offer/checkout')).json();
  assert.deepEqual(own.options.map(option=>option.id),['mercadopago','nowpayments-embedded']);
  assert.deepEqual(other.options.map(option=>option.id),['mercadopago']);
  const order={productId:'owner_offer',affiliateId:'affiliate',paymentMethod:'nowpayments',expectedTotalCents:10000};
  await assert.rejects(service.createOrder(user(),{...order,productId:'partner_offer'},'crypto-partner-fixture'),{code:'NOW_SELLER'});
  const result=await service.createOrder(user(),order,'crypto-order-fixture');
  assert.equal(calls[0].price_amount,100);
  assert.equal(calls[0].price_currency,'brl');
  assert.equal(calls[0].order_id,result.id);
  assert.equal(calls[0].ipn_callback_url,config.APP_URL+'/api/webhooks/nowpayments');
  assert.equal((await store.get('orders',result.id)).paymentStatus,'pending');
  const launch=await request('/orders/'+result.id+'/launch',{uid:'buyer',method:'POST',body:{}});
  assert.equal((await request((await launch.json()).url)).headers.get('Location'),result.checkoutUrl);
  const event={payment_id:12395011111,invoice_id:12395011001,order_id:result.id};
  const canonical={...event,price_amount:100,price_currency:'brl',pay_amount:10,actually_paid:4,outcome_amount:3,
    payment_status:'partially_paid',updated_at:datetime(0)};
  const webhook=(body=event,valid=true)=>request('/webhooks/nowpayments',{method:'POST',body,
    signature:createWebhookSignature(body,valid?config.NOWPAYMENTS_IPN_SECRET:'wrong-ipn'),
  });
  cryptoPayment({...canonical,price_amount:1});
  assert.equal((await webhook(event,false)).status,401);
  assert.equal((await webhook()).status,409);
  cryptoPayment(canonical);
  assert.equal((await webhook()).status,200);
  assert.equal((await store.get('orders',result.id)).cryptoReview,true);
  assert.equal((await store.get('commissions',result.id)).earnedCents,0);
  cryptoPayment({...canonical,payment_status:'finished',updated_at:datetime(1)});
  await webhook();
  assert.equal((await store.get('orders',result.id)).paymentStatus,'pending');
  cryptoPayment({...canonical,payment_status:'finished',actually_paid:10,outcome_amount:9.7,updated_at:datetime(2)});
  assert.equal((await webhook()).status,200);
  assert.equal((await webhook()).status,200);
  assert.equal((await store.get('orders',result.id)).receivedMethod,'crypto');
  assert.equal((await store.get('orders',result.id)).paymentStatus,'paid');
  assert.equal((await store.get('commissions',result.id)).earnedCents,1000);
  assert.equal((await store.get('products','owner_offer')).stock,4);
  cryptoPayment({...canonical,payment_status:'refunded',updated_at:datetime(3)});
  assert.equal((await webhook()).status,200);
  assert.equal((await store.get('orders',result.id)).paymentStatus,'refunded');
  assert.equal((await store.get('commissions',result.id)).earnedCents,0);
});
