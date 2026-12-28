import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {Service} from '../server/service.mjs';
import {createHandler} from '../server/handler.mjs';
import {StripeGateway} from '../server/stripe.mjs';
import {MemoryStore,env,owner,product,settings,seed,user} from './helpers.mjs';

const deployed={...env,STRIPE_SECRET_KEY:'sk_live_fixture',STRIPE_WEBHOOK_SECRET:'whsec_fixture',STRIPE_CARD_CONFIGURATION:'pmc_card',STRIPE_PIX_CONFIGURATION:'pmc_pix'};
const campaignSettings={expectedRevision:0,promotionsEnabled:true,invitesEnabled:true,inviteRewardCents:1500,stripeCard:false,stripePix:false,mpCredit:false,mpDebit:false,mpPix:false};
const seller=user('seller',{seller:true});
const enabledMethod={available:true,display_preference:{value:'on'}};
const checkoutUrl='https://checkout.stripe.com/c/pay/fixture';
const ids={card:'cs_live_cardFixture',account:'acct_stripeRecipient',charge:'ch_chargeFixture'};
const fixtureStripe=new Stripe(deployed.STRIPE_SECRET_KEY);

function setup({orderProduct=product,config={},encryption='existing-acct'}={}){
  const store=new MemoryStore({...seed(),'products/product_1':orderProduct,'privateIntegrations/mercadopago':{encrypted:encryption,revision:1},'privateSellers/seller':{encrypted:'seller-oauth-fixture'},'privateStripeSellers/seller':{accountId:ids.account}});
  const verified=new Set();
  const auth={
    verifyIdToken:async uid=>({uid,email:uid+'@example.com',email_verified:uid==='owner'||verified.has(uid)}),
    getUser:async uid=>({uid,emailVerified:verified.has(uid),disabled:false}),
  };
  const observed={calls:[]};
  let currentSession;
  const stripeClient={
    v2:{core:{accounts:{retrieve:async account=>({id:account,livemode:true,identity:{country:'BR'},configuration:{recipient:{capabilities:{stripe_balance:{stripe_transfers:{status:'active'}}}}}})}}},
    paymentMethodConfigurations:{retrieve:async configuration=>({id:configuration,active:true,livemode:true,[configuration==='pmc_card'?'card':'pix']:enabledMethod})},
    checkout:{sessions:{
      create:async(params,options)=>{
        observed.calls.push({params,options});
        if(observed.creationError)throw observed.creationError;
        return {id:ids.card,livemode:true,url:checkoutUrl};
      },
      retrieve:async()=>structuredClone(currentSession),
      list:async()=>({data:[structuredClone(currentSession)]}),
    }},
    webhooks:fixtureStripe.webhooks,
  };
  const stripe=new StripeGateway(deployed,stripeClient);
  const mp={
    credentials:async()=>({accessToken:'mp-fixture',environment:'production'}),
    account:async()=>({id:'merchant-fixture'}),
    sellerCredentials:async (uid,ownerId)=>({accessToken:'mp-fixture',collectorId:uid===ownerId?'merchant-fixture':'seller-fixture'}),
    checkout:async()=>({checkoutUrl:'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=fixture',preferenceId:'pref-fixture'}),
  };
  const service=new Service(store,auth,{...deployed,...config},mp,undefined,stripe);
  const handle=createHandler({env:deployed,service});
  const request=(path,uid,options={})=>handle(new Request(deployed.APP_URL+'/api'+path,{
    method:options.method||'GET',
    headers:{...(uid?{Authorization:'Bearer '+uid}:{}),...(options.body?{'content-type':'application/json'}:{}),...options.headers},
    body:options.body?JSON.stringify(options.body):options.raw,
  }));
  return {store,service,stripe,request,verified,observed,session:value=>{currentSession=value;}};
}

test('proprietário controla as funções novas sem alterar credenciais e flags do Mercado Pago',async()=>{
  const {store,service,request}=setup();
  assert.deepEqual((await (await request('/bootstrap')).json()).commerce,{revision:0,promotionsEnabled:false,invitesEnabled:false,inviteRewardCents:0});
  assert.equal((await request('/admin/commerce','seller',{method:'PUT',body:campaignSettings})).status,403);
  assert.equal((await request('/admin/commerce','owner',{method:'PUT',body:campaignSettings})).status,200);
  assert.deepEqual(await store.get('settings','public'),{...settings,id:'public'});
  assert.equal((await store.get('privateIntegrations','mercadopago')).encrypted,'existing-acct');
  await assert.rejects(service.commerce.saveSettings(owner,campaignSettings),{code:'CONFIG_CHANGED'});
});

test('pacote pago permite reservar créditos uma vez e o ADM decide quando aparece na vitrine',async()=>{
  const {store,service,request}=setup();
  const {commerce}=service;
  const plan=await commerce.savePlan(owner,{expectedRevision:0,title:'Pacote de destaques',priceCents:3900,slots:7,days:4,enabled:true});
  const payload={planId:plan.id,planRevision:plan.revision,expectedTotalCents:plan.priceCents,paymentMethod:'mercadopago'};
  assert.deepEqual((await (await request('/promotion-plans','seller')).json()).items,[]);
  await assert.rejects(commerce.purchasePlan(seller,settings,payload,'pedido-pacote-exemplo'),{code:'PROMOTION_DISABLED'});
  await commerce.saveSettings(owner,campaignSettings);
  await assert.rejects(commerce.purchasePlan(seller,settings,{...payload,expectedTotalCents:100},'pedido-pacote-exemplo'),{code:'PRICE_CHANGED'});
  const purchase=await commerce.purchasePlan(seller,settings,payload,'pedido-pacote-exemplo');
  assert.equal((await commerce.purchasePlan(seller,settings,payload,'pedido-pacote-exemplo')).id,purchase.id);
  assert.equal((await store.get('products',product.id)).stock,5);
  await assert.rejects(commerce.requestPromotion(seller,settings,product.id,purchase.id),{code:'PROMOTION_CREDIT'});
  const payment={id:'mp-payment-fixture',external_reference:purchase.id,currency_id:'BRL',transaction_amount:39,status:'approved',collector_id:'merchant-fixture',live_mode:true,date_last_updated:'2026-12-28T11:00:00Z',payment_type_id:'bank_transfer',payment_method_id:'pix'};
  await service.settle(purchase.id,payment);
  assert.equal((await store.get('orders',purchase.id)).receivedMethod,'pix');
  await Promise.all([1,2].map(()=>commerce.requestPromotion(seller,settings,product.id,purchase.id)));
  assert.equal((await store.get('orders',purchase.id)).creditsUsed,1);
  await commerce.managePromotion(owner,product.id,{action:'reject'});
  assert.equal((await store.get('orders',purchase.id)).creditsUsed,0);
  await commerce.requestPromotion(seller,settings,product.id,purchase.id);
  await assert.rejects(commerce.managePromotion(seller,product.id,{action:'activate'}),{code:'OWNER_ONLY'});
  await commerce.managePromotion(owner,product.id,{action:'activate'});
  const featured=async()=>(await (await request('/catalog')).json()).items.find(item=>item.id===product.id)?.sponsored;
  assert.equal(await featured(),true);
  await commerce.managePromotion(owner,product.id,{action:'pause'});
  assert.equal(await featured(),false);
  await commerce.managePromotion(owner,product.id,{action:'activate'});
  await commerce.saveSettings(owner,{...campaignSettings,expectedRevision:1,promotionsEnabled:false});
  assert.equal(await featured(),undefined);
  await commerce.saveSettings(owner,{...campaignSettings,expectedRevision:2});
  assert.equal(await featured(),true);
  await service.settle(purchase.id,{...payment,status:'refunded',transaction_amount_refunded:39,date_last_updated:'2026-12-28T12:00:00Z'});
  assert.equal(await featured(),false);
});

test('convite registra recompensa uma vez, preserva o valor e exige cadastro e e-mail confirmados',async()=>{
  const {store,service,request,verified}=setup();
  const {commerce}=service;
  await assert.rejects(commerce.inviteLink(seller,settings),{code:'INVITES_DISABLED'});
  await commerce.saveSettings(owner,campaignSettings);
  const {code}=await commerce.inviteLink(seller,settings);
  assert.equal((await commerce.inviteLink(seller,settings)).code,code);
  const entry='/me?convite='+code;
  await Promise.all([request(entry,'new-buyer'),request(entry,'new-buyer'),request(entry,'seller')]);
  assert.equal((await store.list('invitationRewards')).items.length,1);
  await commerce.saveSettings(owner,{...campaignSettings,expectedRevision:1,inviteRewardCents:2500});
  assert.equal((await store.get('invitationRewards','new-buyer')).amountCents,1500);
  await assert.rejects(commerce.manageReward(owner,'new-buyer',{action:'approve'}),{code:'INVITEE_EMAIL'});
  verified.add('new-buyer');
  await assert.rejects(commerce.manageReward(owner,'new-buyer',{action:'approve'}),{code:'INVITEE_PROFILE'});
  await store.set('profiles','new-buyer',user('new-buyer'));
  await assert.rejects(commerce.manageReward(seller,'new-buyer',{action:'approve'}),{code:'OWNER_ONLY'});
  await commerce.manageReward(owner,'new-buyer',{action:'approve'});
  await commerce.manageReward(owner,'new-buyer',{action:'paid',reference:'repasse-test-001'});
  await assert.rejects(commerce.manageReward(owner,'new-buyer',{action:'paid',reference:'repasse-test-002'}),{code:'REWARD_STATE'});
  const publicRewards=await (await request('/invites','seller')).json();
  assert.equal(publicRewards.items[0].state,'paid');
  assert.equal(publicRewards.items[0].paymentReference,undefined);
  assert.equal(publicRewards.items[0].inviteeId,undefined);
});

test('editar anúncio conserva o link em gravação antiga e só publica destinos HTTPS aprovados',async()=>{
  const {service,request}=setup();
  const edit={...product,images:[],listingUrl:'https://example.test/catalogo?item=1'};
  await assert.rejects(service.saveProduct(seller,{...edit,listingUrl:'javascript:alert(1)'},product.id),{code:'INVALID_URL'});
  await service.saveProduct(seller,edit,product.id);
  assert.equal((await request('/catalog/product_1/link')).status,404);
  assert.equal((await request('/admin/products/product_1/status','owner',{method:'PUT',body:{status:'published'}})).status,200);
  delete edit.listingUrl;
  await service.saveProduct(owner,edit,product.id);
  const redirect=await request('/catalog/product_1/link');
  assert.equal(redirect.status,303);
  assert.equal(redirect.headers.get('Location'),'https://example.test/catalogo?item=1');
  await service.saveProduct(owner,{...edit,listingUrl:''},product.id);
  assert.equal((await request('/catalog/product_1/link')).status,404);
});

test('Stripe preserva valor em BRL, split e webhook autenticado sem duplicar venda ou comissão',async()=>{
  const {store,service,request,observed,session}=setup({orderProduct:{...product,saleMode:'online'}});
  await service.commerce.saveSettings(owner,{...campaignSettings,stripeCard:true,stripePix:true});
  const options=(await (await request('/catalog/product_1/checkout')).json()).options;
  assert.deepEqual(options.map(option=>option.id),['mercadopago','stripe-card','stripe-pix']);
  const checkout={productId:product.id,affiliateId:'affiliate',paymentMethod:'stripe-card',expectedTotalCents:product.priceCents};
  await assert.rejects(service.createOrder(user(),{...checkout,expectedTotalCents:1},'cartao-pedido-teste-1'),{code:'PRICE_CHANGED'});
  const result=await service.createOrder(user(),checkout,'cartao-pedido-teste-1');
  const {params,options:requestOptions}=observed.calls[0];
  assert.equal(params.payment_method_configuration,'pmc_card');
  assert.equal(params.payment_method_types,undefined);
  assert.deepEqual(params.adaptive_pricing,{enabled:false});
  assert.equal(params.line_items[0].price_data.unit_amount,10000);
  assert.equal(params.line_items[0].price_data.currency,'brl');
  assert.equal(params.payment_intent_data.transfer_data.destination,ids.account);
  assert.equal(params.payment_intent_data.application_fee_amount,1500);
  assert.match(requestOptions.idempotencyKey,new RegExp(result.id+'$'));
  assert.equal((await request('/orders/'+result.id+'/launch','seller',{method:'POST',body:{}})).status,404);
  const handoff=await (await request('/orders/'+result.id+'/launch','buyer',{method:'POST',body:{}})).json();
  assert.equal(new URL(handoff.url).origin,deployed.APP_URL);
  assert.equal((await request(handoff.url.split('/api')[1])).headers.get('Location'),checkoutUrl);
  const canonical={
    id:ids.card,mode:'payment',client_reference_id:result.id,metadata:{sam_order_id:result.id},
    currency:'brl',amount_total:10000,livemode:true,status:'complete',payment_status:'paid',
    payment_intent:{amount:10000,amount_received:10000,status:'succeeded',currency:'brl',livemode:true,metadata:{sam_order_id:result.id},
      transfer_data:{destination:ids.account},application_fee_amount:1500,latest_charge:{id:ids.charge,paid:true,amount_refunded:0,payment_method_details:{type:'card',card:{funding:'debit'}}}},
  };
  const event=(type,data,valid=true)=>{
    const raw=JSON.stringify({id:'evt_fixture',type,livemode:true,data:{object:data}});
    const signature=fixtureStripe.webhooks.generateTestHeaderString({payload:raw,secret:valid?deployed.STRIPE_WEBHOOK_SECRET:'whsec_incorrect'});
    return request('/webhooks/stripe',null,{method:'POST',raw,headers:{'stripe-signature':signature}});
  };
  session({...canonical,amount_total:1});
  assert.equal((await event('checkout.session.completed',canonical,false)).status,401);
  assert.equal((await event('checkout.session.completed',canonical)).status,409);
  session({...canonical,payment_intent:{...canonical.payment_intent,transfer_data:{destination:'acct_wrong'}}});
  assert.equal((await event('checkout.session.completed',canonical)).status,409);
  session(canonical);
  assert.equal((await event('checkout.session.completed',canonical)).status,200);
  assert.equal((await event('checkout.session.completed',canonical)).status,200);
  assert.equal((await store.get('products',product.id)).stock,4);
  assert.equal((await store.get('orders',result.id)).paymentStatus,'paid');
  assert.equal((await store.get('orders',result.id)).receivedMethod,'debit');
  assert.equal((await store.get('commissions',result.id)).earnedCents,1000);
  session({...canonical,payment_intent:{...canonical.payment_intent,latest_charge:{id:ids.charge,paid:true,amount_refunded:10000}}});
  assert.equal((await event('charge.refunded',{id:ids.charge,payment_intent:'pi_fixture'})).status,200);
  assert.equal((await store.get('orders',result.id)).paymentStatus,'refunded');
  assert.equal((await store.get('commissions',result.id)).earnedCents,0);
});

test('rejeição definitiva da Stripe devolve estoque e falha incerta preserva a reserva para revisão',async()=>{
  const {store,service,observed}=setup({orderProduct:{...product,saleMode:'online'}});
  await service.commerce.saveSettings(owner,{...campaignSettings,stripePix:true});
  const input={productId:product.id,paymentMethod:'stripe-pix'};
  observed.creationError={type:'StripeInvalidRequestError',statusCode:400};
  await assert.rejects(service.createOrder(user(),input,'pix-compra-rejeitada'),{code:'STRIPE_CHECKOUT_REJECTED'});
  assert.equal((await store.get('products',product.id)).stock,5);
  observed.creationError=new Error('timeout da integração simulada');
  await assert.rejects(service.createOrder(user(),input,'pix-compra-incerta-1'),{code:'CHECKOUT_REVIEW'});
  assert.equal((await store.get('products',product.id)).stock,4);
});
