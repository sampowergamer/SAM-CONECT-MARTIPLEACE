import test from 'node:test';
import assert from 'node:assert/strict';
import {createWebhookSignature,NowPaymentsSDK} from '@nowpaymentsio/nowpayments-sdk-nodejs';
import {seal} from '../server/domain.mjs';
import {createHandler} from '../server/handler.mjs';
import {NowPayments} from '../server/nowpayments.mjs';
import {Service} from '../server/service.mjs';
import {MemoryStore,env,owner,product,seed,user} from './helpers.mjs';

const envCredentials={apiKey:'legacy-crypto-api-fixture',ipnSecret:'legacy-ipn-fixture'};
const panelCredentials={apiKey:'panel-crypto-api-fixture',ipnSecret:'panel-ipn-fixture'};
const controls={promotionsEnabled:false,invitesEnabled:false,inviteRewardCents:0,stripeCard:false,stripePix:false,mpCredit:true,mpDebit:false,mpPix:true};
const payoutTokenFixture='existing-mp-secret-fixture';

function setup({useEnvironment=false}={}){
  const configured={...env,...(useEnvironment?{NOWPAYMENTS_API_KEY:envCredentials.apiKey,NOWPAYMENTS_IPN_SECRET:envCredentials.ipnSecret}:{})};
  const originalMp={revision:4,encrypted:seal({accessToken:payoutTokenFixture,webhookSecret:'fixture-mp-webhook',environment:'production'},env.TOKEN_ENCRYPTION_KEY)};
  const store=new MemoryStore({
    ...seed(),
    'profiles/admin':user('admin',{role:'admin'}),
    'privateIntegrations/mercadopago':originalMp,
    'products/owner_offer':{...product,id:'owner_offer',saleMode:'online',sellerId:'owner'},
  });
  const calls=[],payments=new Map();
  const makeGateway=values=>{
    const options={...configured,NOWPAYMENTS_API_KEY:values.apiKey,NOWPAYMENTS_IPN_SECRET:values.ipnSecret};
    const client=new NowPaymentsSDK({
      apiKey:values.apiKey,ipnSecret:values.ipnSecret,
      fetch:async(url,req)=>{
        const path=new URL(url).pathname;
        calls.push({path,apiKey:values.apiKey});
        if(path==='/v1/merchant/coins')return Response.json({currencies:['btc']});
        if(path==='/v1/full-currencies')return Response.json({currencies:[{code:'btc',name:'Bitcoin',network:'btc',enable:true}]});
        if(path==='/v1/invoice'){
          const invoice=JSON.parse(req.body),invoiceId=String(12399991100+calls.length);
          return Response.json({id:invoiceId,order_id:invoice.order_id,price_amount:invoice.price_amount,price_currency:invoice.price_currency,
            invoice_url:'https://nowpayments.io/payment/?iid='+invoiceId,
          });
        }
        const payment=payments.get(path.split('/').at(-1));
        assert(payment);
        assert.equal(values.apiKey,payment.apiKey);
        return Response.json(payment.body);
      },
    });
    return new NowPayments(options,client);
  };
  const auth={
    verifyIdToken:async token=>({uid:token==='stale'?'owner':token,email:(token==='stale'?'owner':token)+'@example.com',email_verified:true,
      auth_time:Date.now()/1000-(token==='stale'?1800:0),
    }),
  };
  const service=new Service(store,auth,configured,undefined,undefined,undefined,{
    nowPayments:useEnvironment?makeGateway(envCredentials):undefined,makeNowPaymentsGateway:makeGateway,
  });
  const handle=createHandler({env:configured,service});
  const request=(path,{actor='owner',method='GET',body,signature}={})=>handle(new Request(configured.APP_URL+'/api'+path,{
    method,headers:{...(actor?{Authorization:'Bearer '+actor}:{}),...(body?{'Content-Type':'application/json'}:{}),
      ...(signature?{'x-nowpayments-sig':signature}:{}),
    },body:body?JSON.stringify(body):undefined,
  }));
  const save=(body,actor='owner')=>request('/admin/integrations/nowpayments',{actor,method:'PUT',body});
  const enable=async()=>service.commerce.saveSettings(owner,{...controls,nowPaymentsEnabled:true,expectedRevision:(await service.commerce.settings()).revision});
  const create=idem=>service.createOrder(user(),{productId:'owner_offer',paymentMethod:'nowpayments',expectedTotalCents:10000},idem);
  const verify=async(id,apiKey,signatureSecret)=>{
    const order=await store.get('orders',id),paymentId='111'+order.nowInvoiceId;
    const body={order_id:order.id,invoice_id:order.nowInvoiceId,payment_id:paymentId,payment_status:'finished',price_currency:'brl',
      price_amount:100,pay_amount:10,actually_paid:10,outcome_amount:9.8,updated_at:'2026-12-28T12:00:00Z',
    };
    payments.set(paymentId,{apiKey,body});
    return request('/webhooks/nowpayments',{actor:'',method:'POST',body,signature:createWebhookSignature(body,signatureSecret)});
  };
  return {store,service,request,save,enable,create,verify,calls,originalMp};
}

test('somente o proprietário com sessão recente cadastra credenciais e a API do painel omite os segredos',async()=>{
  const {store,request,save,enable,create,calls,originalMp}=setup();
  const values={...panelCredentials,expectedRevision:0};
  await assert.rejects(enable(),{code:'NOW_SETUP'});
  assert.equal((await save(values,'buyer')).status,403);
  assert.equal((await save(values,'admin')).status,403);
  assert.equal((await save(values,'stale')).status,401);
  assert.equal((await save({apiKey:values.apiKey,expectedRevision:0})).status,400);
  assert.equal((await save(values)).status,200);
  assert.equal((await save(values)).status,409);
  const saved=await store.get('privateIntegrations','nowpayments');
  const credentials=await store.get('privateNowPaymentsCredentials',saved.credentialId);
  assert(credentials.encrypted.value);
  assert(!JSON.stringify([saved,credentials]).includes(values.apiKey));
  assert(!JSON.stringify([saved,credentials]).includes(values.ipnSecret));
  assert.equal((await request('/admin/integrations',{actor:'buyer'})).status,403);
  const metadata=await (await request('/admin/integrations')).json();
  assert.equal(metadata.nowpayments.source,'panel');
  assert.equal(metadata.nowpayments.revision,1);
  assert(!JSON.stringify(metadata).includes(values.apiKey));
  assert(!JSON.stringify(metadata).includes(values.ipnSecret));
  const check=await (await request('/admin/integrations/nowpayments/test',{method:'POST',body:{}})).json();
  assert.equal(check.authenticated,true);
  assert.equal(check.coinCount,1);
  assert.deepEqual(calls,[{path:'/v1/merchant/coins',apiKey:values.apiKey},{path:'/v1/full-currencies',apiKey:values.apiKey}]);
  assert.deepEqual(await store.get('privateIntegrations','mercadopago'),{...originalMp,id:'mercadopago'});
  await assert.rejects(create('checkout-before-enable'),{code:'PAYMENT_METHOD'});
  await enable();
  const order=await create('checkout-panel-keys-fixture');
  assert.equal((await store.get('orders',order.id)).nowCredentialId,saved.credentialId);
  assert.equal(calls.at(-1).apiKey,values.apiKey);
  const visible=await (await request('/orders/'+order.id,{actor:'buyer'})).json();
  assert.equal(visible.nowCredentialId,undefined);
});

test('migração e troca das chaves conservam faturas, inclusive notificações assinadas com o IPN novo',async()=>{
  const {store,service,save,enable,create,verify,calls,originalMp}=setup({useEnvironment:true});
  await enable();
  const legacyOrder=await create('checkout-env-keys-fixture');
  const legacy=await store.get('orders',legacyOrder.id);
  delete legacy.nowCredentialId;
  await store.set('orders',legacyOrder.id,legacy);
  const migrated=await (await save({apiKey:'',ipnSecret:'',expectedRevision:0})).json();
  assert.deepEqual(migrated,{saved:true,paused:false});
  assert((await store.get('privateNowPaymentsCredentials','environment')).encrypted.value);
  const beforeRotation=await create('checkout-migrated-fixture');
  const firstKeyId=(await store.get('orders',beforeRotation.id)).nowCredentialId;
  const rotated=await (await save({...panelCredentials,expectedRevision:1})).json();
  assert.deepEqual(rotated,{saved:true,paused:true});
  assert.equal((await service.commerce.settings()).nowPaymentsEnabled,false);
  assert(await store.get('privateNowPaymentsCredentials',firstKeyId));
  assert.equal((await verify(legacyOrder.id,envCredentials.apiKey,'incorrect-ipn-fixture')).status,401);
  assert.equal((await verify(legacyOrder.id,envCredentials.apiKey,envCredentials.ipnSecret)).status,200);
  assert.equal((await verify(beforeRotation.id,envCredentials.apiKey,panelCredentials.ipnSecret)).status,200);
  assert.equal((await store.get('orders',beforeRotation.id)).paymentStatus,'paid');
  await enable();
  const newOrder=await create('checkout-rotated-fixture');
  assert.equal(calls.at(-1).apiKey,panelCredentials.apiKey);
  assert.equal((await verify(newOrder.id,panelCredentials.apiKey,panelCredentials.ipnSecret)).status,200);
  const updatedSecret='second-rotation-fixture';
  assert.equal((await save({apiKey:'',ipnSecret:updatedSecret,expectedRevision:2})).status,200);
  await enable();
  const newKeys=await service.nowSettings.current();
  assert.equal(calls.at(-1).apiKey,panelCredentials.apiKey);
  assert.notEqual(newKeys.credentialId,(await store.get('orders',newOrder.id)).nowCredentialId);
  assert.deepEqual(await store.get('privateIntegrations','mercadopago'),{...originalMp,id:'mercadopago'});
});
