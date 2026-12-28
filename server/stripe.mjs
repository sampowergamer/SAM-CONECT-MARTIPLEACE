import Stripe from 'stripe';
import {AppError,assert,now} from './domain.mjs';

const checkoutEvents=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired']);
const chargeEvents=new Set(['charge.refunded','charge.dispute.created','charge.dispute.updated','charge.dispute.closed']);
const metadataId=value=>typeof value==='string'?value:value?.id||'';
const cardTypes=new Map([['credit','credit_card'],['debit','debit_card'],['prepaid','prepaid_card']]);

export function trustedCheckout(value,provider){
  try{
    const url=new URL(value);
    if(url.protocol!=='https:'||url.username||url.password||url.port)return false;
    if(provider==='stripe')return url.hostname==='checkout.stripe.com';
    if(provider==='nowpayments')return ['nowpayments.io','www.nowpayments.io'].includes(url.hostname)&&/^\/payment\/?$/.test(url.pathname);
    return ['mercadopago.com','mercadopago.com.br'].some(host=>url.hostname===host||url.hostname.endsWith('.'+host));
  }catch{return false;}
}

export class StripeGateway {
  constructor(env,client){this.env=env;this.client=client;}
  configured(method){
    const key=this.env.STRIPE_SECRET_KEY||'';
    const configuration=method==='stripe-pix'?this.env.STRIPE_PIX_CONFIGURATION:this.env.STRIPE_CARD_CONFIGURATION;
    return /^(sk|rk)_(live|test)_/.test(key)&&/^whsec_/.test(this.env.STRIPE_WEBHOOK_SECRET||'')&&/^pmc_[A-Za-z0-9]+$/.test(configuration||'');
  }
  live(){return /^(sk|rk)_live_/.test(this.env.STRIPE_SECRET_KEY||'');}
  api(){
    assert(this.env.STRIPE_SECRET_KEY,409,'STRIPE_SETUP','Configure a Stripe no servidor.');
    this.client??=new Stripe(this.env.STRIPE_SECRET_KEY,{apiVersion:'2026-12-16.endive',timeout:12000,maxNetworkRetries:1});
    return this.client;
  }
  async methodConfiguration(method){
    assert(this.configured(method),409,'STRIPE_SETUP','Configure a chave, o webhook e os meios da Stripe no servidor.');
    const pix=method==='stripe-pix';
    const configuration=await this.api().paymentMethodConfigurations.retrieve(pix?this.env.STRIPE_PIX_CONFIGURATION:this.env.STRIPE_CARD_CONFIGURATION);
    const methodName=pix?'pix':'card',capability=configuration[methodName];
    const allowed=pix?['pix']:['card','link','apple_pay','google_pay'];
    assert(configuration.active&&configuration.livemode===this.live()&&capability?.available&&capability.display_preference?.value==='on',409,'STRIPE_METHOD','Este meio ainda precisa ser habilitado na configuração de pagamentos da Stripe.');
    const includesOtherMethod=Object.entries(configuration).some(([name,entry])=>!allowed.includes(name)&&entry?.available&&entry?.display_preference?.value==='on');
    assert(!includesOtherMethod,409,'STRIPE_METHOD','Use configurações separadas na Stripe para cartão e Pix.');
    return configuration.id;
  }
  async recipient(accountId){
    assert(/^acct_[A-Za-z0-9]{8,}$/.test(accountId),400,'STRIPE_ACCOUNT','Informe uma conta conectada Stripe válida.');
    const account=await this.api().v2.core.accounts.retrieve(accountId,{include:['configuration.recipient','identity']});
    const transfers=account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers;
    assert(account.livemode===this.live()&&account.identity?.country?.toUpperCase()==='BR'&&transfers?.status==='active',409,'STRIPE_RECIPIENT','A conta brasileira do vendedor precisa estar habilitada para receber pela Stripe Connect.');
    return account.id;
  }
  async checkout(order,configuration,returnToken){
    const metadata={sam_order_id:order.id};
    const intent={metadata};
    if(order.useSplit){
      intent.transfer_data={destination:order.collectorId};
      const fee=order.platformCents+order.affiliateCents;
      if(fee>0)intent.application_fee_amount=fee;
    }
    const returnUrl=new URL('/retorno.html',this.env.APP_URL);
    returnUrl.search=new URLSearchParams({order:order.id,token:returnToken});
    let checkout;
    try{
      checkout=await this.api().checkout.sessions.create({
        mode:'payment',locale:'pt-BR',client_reference_id:order.id,metadata,
        integration_identifier:'sam-conecta-vitrine-npqdhktx',payment_method_configuration:configuration,
        adaptive_pricing:{enabled:false},payment_intent_data:intent,success_url:returnUrl.href,cancel_url:returnUrl.href,
        line_items:[{quantity:1,price_data:{currency:'brl',unit_amount:order.totalCents,product_data:{name:order.productTitle}}}],
      },{idempotencyKey:'sam-conecta-'+order.id});
    }catch(error){
      if(error.type==='StripeInvalidRequestError'&&error.statusCode===400)
        throw new AppError(422,'STRIPE_CHECKOUT_REJECTED','A Stripe recusou este pedido. Confira o limite desse meio de pagamento ou escolha outro.');
      throw error;
    }
    assert(checkout.livemode===order.liveMode&&trustedCheckout(checkout.url,'stripe'),502,'STRIPE_CHECKOUT','A Stripe não retornou um checkout válido.');
    return {checkoutUrl:checkout.url,stripeSessionId:checkout.id};
  }
  async webhook(request){
    const payload=await request.text();
    assert(Buffer.byteLength(payload)<=600000,413,'BODY_TOO_LARGE','Notificação muito grande.');
    assert(this.env.STRIPE_WEBHOOK_SECRET,503,'STRIPE_SETUP','Webhook da Stripe não configurado.');
    const stripe=this.api();
    let event;
    try{event=stripe.webhooks.constructEvent(payload,request.headers.get('stripe-signature')||'',this.env.STRIPE_WEBHOOK_SECRET);}catch{throw new AppError(401,'WEBHOOK_SIGNATURE','Assinatura inválida.');}
    assert(event.livemode===this.live(),409,'PAYMENT_ENVIRONMENT','Ambiente da notificação diferente da integração.');
    const object=event.data.object;
    let session;
    if(checkoutEvents.has(event.type))session=object;
    else if(chargeEvents.has(event.type)){
      const paymentIntent=metadataId(object.payment_intent);
      if(!paymentIntent)return null;
      const sessions=await stripe.checkout.sessions.list({payment_intent:paymentIntent,limit:1});
      session=sessions.data[0];
    }
    if(!session?.metadata?.sam_order_id)return null;
    return {orderId:session.metadata.sam_order_id,sessionId:session.id,eventType:event.type};
  }
  async payment(order,sessionId=order.stripeSessionId,eventType){
    if(!sessionId)return null;
    assert(/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)&&(!order.stripeSessionId||order.stripeSessionId===sessionId),409,'PAYMENT_REFERENCE','Sessão de checkout diferente do pedido.');
    const stripe=this.api(),checkedAt=now();
    const session=await stripe.checkout.sessions.retrieve(sessionId,{expand:['payment_intent.latest_charge']});
    assert(session.id===sessionId&&session.mode==='payment'&&session.client_reference_id===order.id&&session.metadata?.sam_order_id===order.id,409,'PAYMENT_REFERENCE','A sessão não corresponde ao pedido.');
    assert(session.currency==='brl'&&session.amount_total===order.totalCents&&session.livemode===order.liveMode,409,'PAYMENT_AMOUNT','Valor, moeda ou ambiente diferente do pedido.');
    const intent=session.payment_intent;
    if(intent&&typeof intent==='object'){
      assert(intent.amount===order.totalCents&&intent.currency==='brl'&&intent.livemode===order.liveMode&&intent.metadata?.sam_order_id===order.id,409,'PAYMENT_REFERENCE','O pagamento não corresponde ao pedido.');
      const expectedFee=order.useSplit?order.platformCents+order.affiliateCents:0;
      assert(metadataId(intent.transfer_data?.destination)===(order.useSplit?order.collectorId:'')&&(intent.application_fee_amount||0)===expectedFee,409,'PAYMENT_COLLECTOR','Recebedor ou comissão diferente do pedido.');
    }
    const charge=intent?.latest_charge;
    let status='pending';
    if(session.payment_status==='paid'){
      assert(intent?.status==='succeeded'&&intent.amount_received===order.totalCents&&charge?.paid,409,'PAYMENT_STATUS','O recebimento ainda não foi confirmado.');
      status='approved';
      if(charge.disputed){
        const disputes=await stripe.disputes.list({charge:charge.id,limit:1});
        const dispute=disputes.data[0]?.status;
        if(dispute==='lost')status='charged_back';
        else if(dispute!=='won'&&dispute!=='warning_closed')status='in_mediation';
      }
    }else if(session.status==='expired')status='cancelled';
    else if(eventType==='checkout.session.async_payment_failed'||intent?.status==='canceled'||session.status==='complete'&&intent?.status==='requires_payment_method')status='rejected';
    const method=charge?.payment_method_details;
    return {
      id:session.id,external_reference:session.metadata.sam_order_id,currency_id:'BRL',transaction_amount:session.amount_total/100,
      collector_id:order.collectorId,live_mode:session.livemode,status,transaction_amount_refunded:(charge?.amount_refunded||0)/100,date_last_updated:checkedAt,
      payment_method_id:method?.type,
      payment_type_id:method?.type==='card'?cardTypes.get(method.card?.funding)||'card':undefined,
    };
  }
}
