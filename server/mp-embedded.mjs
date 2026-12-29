import {orderPhoto} from './order-photo.mjs';
import {hydrateProfile} from './market-operations.mjs';
import {randomUUID} from 'node:crypto';
import {AppError,assert,boolean,hash,id,integer,key,now,ready,text} from './domain.mjs';

const validKey=value=>typeof value==='string'&&/^APP_USR[-_][\w-]{12,160}$/.test(value);
const payTypes={credit_card:'credit',debit_card:'debit',prepaid_card:'credit',bank_transfer:'pix'};
export const embeddedMethods=config=>[config.mpCredit?'credit':'',config.mpDebit?'debit':'',config.mpPix?'pix':''].filter(Boolean);
const moneyCents=value=>{
  if(typeof value==='string'&&/^\d+(?:\.\d{1,2})?$/.test(value))value=Number(value);
  return typeof value==='number'&&Number.isFinite(value)&&value>=0&&Number.isSafeInteger(Math.round(value*100))?Math.round(value*100):null;
};

// Valores canônicos da conta recebedora; nunca usar a soma informada pelo comprador.
export function mpFinancials(order,payment){
  if(order.useSplit||payment.status!=='approved'||Number(payment.transaction_amount_refunded||0)>0)return {state:'review'};
  const net=moneyCents(payment.transaction_details?.net_received_amount);
  if(net===null||net>order.totalCents)return {state:'unknown'};
  const detail=Array.isArray(payment.fee_details)?payment.fee_details:null;
  const collector=detail?.filter(f=>f?.fee_payer==='collector');
  const known=!!collector&&(collector.length>0||net===order.totalCents)&&collector.every(f=>moneyCents(f.amount)!==null);
  const reportedFeesCents=known?collector.reduce((sum,f)=>sum+moneyCents(f.amount),0):null;
  const mpFeeCents=known?collector.filter(f=>f.type==='mercadopago_fee').reduce((sum,f)=>sum+moneyCents(f.amount),0):null;
  const deductedCents=order.totalCents-net;
  return {state:'verified',netCents:net,deductedCents,reportedFeesCents,mpFeeCents,
    platformNetFeeCents:order.platformCents-deductedCents,checkedAt:payment.date_last_updated||payment.date_created||null};
}

function optionalString(value,max=180){
  if(value===undefined||value===null||value==='')return undefined;
  return text(String(value),1,max);
}
function paymentData(order,form,buyer,method){
  assert(form&&typeof form==='object'&&!Array.isArray(form),400,'FORM','Confira os dados do pagamento.');
  assert(form.transaction_amount===undefined||moneyCents(form.transaction_amount)===order.totalCents,409,'PRICE_CHANGED','O total mudou. Volte ao pedido.');
  // Nenhum campo de cartão bruto é aceito/persistido. O SDK fornece apenas token.
  assert(!['card_number','cardNumber','security_code','securityCode','cvv','expiration_month','expiration_year'].some(k=>k in form),400,'CARD_DATA','Use o formulário seguro do checkout.');
  const identification=form.payer?.identification?.number?form.payer.identification:{number:buyer.documentNumber,type:buyer.documentNumber?.length===11?'CPF':'CNPJ'};
  const doc=text(identification?.number,8,25).replace(/[.\s/-]/g,'').toUpperCase();
  assert(identification?.type==='CPF'&&/^\d{11}$/.test(doc)||identification?.type==='CNPJ'&&/^[A-Z0-9]{12}\d{2}$/.test(doc),400,'DOCUMENT','Confira o CPF ou CNPJ do pagador.');
  assert(typeof buyer.email==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyer.email),400,'EMAIL','Confira seu e-mail no cadastro.');
  const payer={email:buyer.email,identification:{type:identification.type,number:doc}};
  for(const name of ['first_name','last_name']){
    const fullName=(buyer.fullName||'').trim().split(/\s+/);
    const value=optionalString(form.payer?.[name]||(name==='first_name'?fullName[0]:fullName.slice(1).join(' ')),100);
    if(value)payer[name]=value;
  }
  const address={};
  for(const name of ['zip_code','street_name','street_number','neighborhood','city','federal_unit']){
    const value=optionalString(form.payer?.address?.[name],100);
    if(value)address[name]=value;
  }
  if(Object.keys(address).length)payer.address=address;
  const type=method.payment_type_id,card=['credit_card','debit_card','prepaid_card'].includes(type);
  const body={transaction_amount:order.totalCents/100,description:order.productTitle.slice(0,120),payment_method_id:method.id,payer,external_reference:order.id,metadata:{order_id:order.id}};
  if(card){
    const token=text(form.token,16,256);
    assert(/^[A-Za-z0-9_-]+$/.test(token),400,'CARD_TOKEN','Confira o formulário seguro do cartão.');
    body.token=token;
    body.installments=type==='credit_card'?integer(Number(form.installments),1,24):1;
    if(form.issuer_id!==undefined&&form.issuer_id!=='')body.issuer_id=text(String(form.issuer_id),1,30);
    body.three_d_secure_mode='optional';
    body.statement_descriptor='SAM CONECTA';
  }
  if(type==='ticket'){
    assert(payer.first_name&&payer.last_name&&address.zip_code&&address.street_name&&address.street_number&&address.neighborhood&&address.city&&address.federal_unit,400,'BOLETO_ADDRESS','Preencha nome e endereço completos para emitir o boleto.');
  }
  return body;
}

function paymentInstructions(payment){
  if(!payment)return null;
  const result={id:String(payment.id),statusDetail:typeof payment.status_detail==='string'?payment.status_detail:''};
  if(payment.status==='pending'||payment.status==='in_process'){
    const pix=payment.point_of_interaction?.transaction_data;
    if(payment.payment_method_id==='pix'&&pix){
      if(typeof pix.qr_code==='string'&&pix.qr_code.length<=6000)result.pixCode=pix.qr_code;
      if(typeof pix.qr_code_base64==='string'&&pix.qr_code_base64.length<=300000&&/^[A-Za-z0-9+/=]+$/.test(pix.qr_code_base64))result.pixImage=pix.qr_code_base64;
    }
    if(payment.payment_type_id==='ticket'){
      const code=payment.barcode?.content||payment.transaction_details?.verification_code;
      if(typeof code==='string'&&/^[0-9. -]{10,90}$/.test(code))result.barcode=code;
      // O PDF do boleto é um documento externo do emissor oficial.
      const url=payment.transaction_details?.external_resource_url;
      try{const u=new URL(url);if(u.protocol==='https:'&&!u.username&&!u.password&&/(^|\.)(mercadopago\.(com|com\.br)|mercadolivre\.com\.br|mercadolibre\.com)$/.test(u.hostname))result.boletoUrl=u.href;}catch{}
    }
    if(payment.status_detail==='pending_challenge'&&payment.three_ds_info){
      const {external_resource_url,creq}=payment.three_ds_info;
      try{const u=new URL(external_resource_url);
        if(u.protocol==='https:'&&!u.username&&!u.password&&typeof creq==='string'&&/^[\w+/=-]{5,10000}$/.test(creq))
          result.challenge={externalResourceURL:u.href,creq};
      }catch{}
    }
  }
  return result;
}

export class MpEmbedded {
  constructor(service){this.service=service;this.store=service.store;}
  async config(store=this.store){
    const [doc,integr]=await Promise.all([store.get('privateIntegrations','mpEmbedded'),store.get('privateIntegrations','mercadopago')]);
    const configured=validKey(doc?.publicKey)&&doc?.credentialRevision===integr?.revision&&!!doc?.accountId;
    return {...doc,revision:doc?.revision||0,enabled:!!doc?.enabled,configured};
  }
  async status(user){
    this.service.owner(user);const c=await this.config();
    return {enabled:c.enabled,configured:c.configured,hasPublicKey:validKey(c.publicKey),revision:c.revision};
  }
  async save(user,body){
    this.service.owner(user,true);
    const enabled=boolean(body.enabled),current=await this.config();
    const publicKey=body.publicKey?text(body.publicKey,12,180):current.publicKey||'';
    const revision=await this.store.get('privateIntegrations','mercadopago');
    let accountId=current.accountId||'';
    if(enabled){
      assert(validKey(publicKey),409,'MP_PUBLIC_KEY','Informe a Public Key de produção da mesma aplicação do Mercado Pago.');
      const credentials=await this.service.mp.credentials();
      assert(revision&&credentials.environment==='production'&&credentials.webhookSecret&&credentials.accessToken,409,'MP_CREDENTIALS','Use a integração de produção e o webhook cadastrados.');
      accountId=String((await this.service.mp.account(credentials.accessToken)).id);
      assert(accountId&&accountId!=='undefined',409,'MP_CREDENTIALS','Não foi possível conferir a conta recebedora.');
      const methods=await this.service.mp.request('/v1/payment_methods',credentials.accessToken);
      assert(Array.isArray(methods)&&methods.some(m=>payTypes[m.payment_type_id]&&m.status==='active'),409,'MP_METHODS','A conta não retornou meios de pagamento elegíveis.');
    }
    return this.store.transaction(async tx=>{
      const old=await tx.get('privateIntegrations','mpEmbedded'),integr=await tx.get('privateIntegrations','mercadopago');
      assert((old?.revision||0)===body.expectedRevision&&(integr?.revision||0)===(revision?.revision||0),409,'CONFIG_CHANGED','A integração mudou. Atualize a página.');
      tx.set('privateIntegrations','mpEmbedded',{publicKey,enabled,accountId,credentialRevision:revision?.revision||0,revision:(old?.revision||0)+1,updatedAt:now()});
      this.service.audit(tx,user,'mp.embedded.updated','mpEmbedded',{enabled});
      return {saved:true};
    });
  }
  async prepare(gateway,config){
    const c=await this.config();
    assert(c.enabled&&c.configured&&gateway.liveMode&&!gateway.useSplit&&c.accountId===gateway.collectorId,409,'EMBEDDED_SETUP','O checkout próprio precisa da Public Key e da conta autorizada.');
    const methods=embeddedMethods(config);
    assert(methods.length,409,'MP_METHODS','Nenhum meio de pagamento foi habilitado.');
    return {...gateway,embedded:true,embeddedRevision:c.revision};
  }
  async assertCurrent(order,config,store=this.store){
    const c=await this.config(store);
    assert(c.enabled&&c.configured&&order.embeddedRevision===c.revision&&c.accountId===order.collectorId,409,'EMBEDDED_SETUP','A configuração mudou. Cancele o pedido não pago e abra um novo.');
    assert(embeddedMethods(config).length,409,'MP_METHODS','Nenhum meio de pagamento está habilitado.');
    return c;
  }
  async launch(user,order){
    assert(order?.buyerId===user.uid&&order.embedded===true,404,'NOT_FOUND','Pedido de pagamento não encontrado.');
    await this.service.limit(user.uid,'checkout-ticket',12);
    const ticket=id()+id();
    await this.store.set('paymentTickets',hash(ticket),{buyerId:user.uid,orderId:order.id,expiresAt:Date.now()+30*60000});
    const url=new URL('/pagar.html',this.service.env.APP_URL);
    url.searchParams.set('order',order.id);
    url.hash=ticket;
    return {url:url.href};
  }
  async authorize(request,orderId){
    const ticket=request.headers.get('x-sam-checkout')||'';
    assert(/^[\w-]{48}$/.test(ticket),401,'PAYMENT_SESSION','Reabra o pagamento em Meus pedidos.');
    const session=await this.store.get('paymentTickets',hash(ticket));
    assert(session?.orderId===orderId&&session.expiresAt>Date.now(),401,'PAYMENT_SESSION','Sessão de pagamento expirada. Reabra em Meus pedidos.');
    const [order,buyer]=await Promise.all([this.store.get('orders',key(orderId)),this.store.get('profiles',session.buyerId)]);
    assert(order?.embedded===true&&order.buyerId===session.buyerId&&buyer?.status==='active',404,'NOT_FOUND','Pedido indisponível.');
    return {order,buyer:await hydrateProfile(this.store,buyer,this.service.env)};
  }
  async view(order,payment=null,buyer=null){
    const c=await this.config(),cfg=await this.service.commerce.settings();
    const publicSettings=await this.service.settings();
    const canPay=order.paymentStatus==='awaiting_checkout'&&!order.embeddedAttemptId&&c.enabled&&c.configured&&c.revision===order.embeddedRevision&&publicSettings.paymentsEnabled&&this.service.env.PAYMENTS_ENABLED==='true';
    const methods=canPay?embeddedMethods(cfg):[];
    return {id:order.id,title:order.productTitle,productImage:await orderPhoto(this.store,order),kind:order.kind||'product',totalCents:order.totalCents,status:order.paymentStatus,client:order.client,
      brand:publicSettings.brand,email:buyer?.email||'',canPay:canPay&&methods.length>0,canCancel:order.paymentStatus==='awaiting_checkout'&&!order.embeddedAttemptId,
      publicKey:c.configured&&c.accountId===order.collectorId?c.publicKey:'',
      methods,review:!!order.checkoutError||!!order.embeddedAttemptId&&!order.paymentId,
      payment:paymentInstructions(payment)};
  }
  async read(order,buyer,sync=false){
    if(sync){
      await this.service.limit(buyer.uid||order.buyerId,'embedded-read',12);
      if(order.embeddedAttemptId&&!order.paymentId)order=await this.service.syncOrder(order.id);
    }
    let payment=null;
    if(order.paymentId&&sync){
      const token=await this.service.orderToken(order);
      payment=await this.service.mp.request('/v1/payments/'+encodeURIComponent(order.paymentId),token);
      order=await this.service.settle(order.id,payment);
    }
    return this.view(order,payment,buyer);
  }
  async pay(order,buyer,form){
    await this.service.limit(order.buyerId,'embedded-pay',8);
    assert(order.paymentStatus==='awaiting_checkout'&&!order.embeddedAttemptId,409,'PAYMENT_STARTED','O pagamento deste pedido já foi iniciado. Consulte o estado antes de repetir.');
    const settings=await this.service.settings(),config=await this.service.commerce.settings();
    ready(buyer,settings);
    this.service.checkoutAllowed('mercadopago-embedded',settings,config);
    await this.assertCurrent(order,config);
    const token=await this.service.orderToken(order);
    const methodId=text(form?.payment_method_id,2,50);
    assert(/^[a-zA-Z0-9_-]+$/.test(methodId),400,'PAYMENT_METHOD','Meio de pagamento inválido.');
    const methods=await this.service.mp.request('/v1/payment_methods',token);
    const method=Array.isArray(methods)?methods.find(m=>m.id===methodId&&m.status==='active'):null;
    const group=method&&payTypes[method.payment_type_id];
    assert(group&&embeddedMethods(config).includes(group)&&(group!=='pix'||methodId==='pix'),409,'PAYMENT_METHOD','Este meio de pagamento não está habilitado na conta.');
    const payload=paymentData(order,form,buyer,method);
    payload.notification_url=this.service.env.APP_URL+'/api/webhooks/mercadopago?order='+order.id;
    const attempt=randomUUID();
    const current=await this.store.transaction(async tx=>{
      const fresh=await tx.get('orders',order.id),latestBuyer=await tx.get('profiles',order.buyerId),latest=await this.service.settings(tx);
      const controls=await this.service.commerce.settings(tx);
      ready(latestBuyer,latest);
      this.service.checkoutAllowed('mercadopago-embedded',latest,controls);
      await this.assertCurrent(fresh,controls,tx);
      assert(embeddedMethods(controls).includes(group),409,'PAYMENT_METHOD','Meio de pagamento desativado.');
      assert(fresh.embedded===true&&fresh.paymentStatus==='awaiting_checkout'&&!fresh.embeddedAttemptId&&fresh.totalCents===order.totalCents,409,'PAYMENT_STARTED','O pagamento já foi iniciado. Consulte o pedido.');
      if(fresh.kind==='promotion')assert(controls.promotionsEnabled,409,'PROMOTION_DISABLED','Promoções desativadas.');
      else{
        const seller=await tx.get('profiles',fresh.sellerId),product=await tx.get('products',fresh.productId);
        assert(latest.marketplaceEnabled&&product?.status==='published'&&seller?.status==='active',409,'UNAVAILABLE','Anúncio indisponível.');
        assert(fresh.collectionMode!=='central'||controls.centralCollection,409,'COLLECTOR_CHANGED','O recebimento central foi pausado. Cancele o pedido não pago.');
      }
      const next={...fresh,embeddedAttemptId:attempt,updatedAt:now()};
      tx.set('orders',fresh.id,next);return next;
    });
    try{
      const payment=await this.service.mp.request('/v1/payments',token,payload,'POST',attempt);
      const settled=await this.service.settle(current.id,payment);
      return this.view(settled,payment,buyer);
    }catch{
      // Resultado desconhecido: jamais gerar outro pagamento no mesmo pedido.
      await this.store.transaction(async tx=>{const fresh=await tx.get('orders',order.id);if(!fresh.paymentId)tx.set('orders',fresh.id,{...fresh,checkoutError:true,updatedAt:now()});});
      throw new AppError(502,'PAYMENT_REVIEW','Não foi possível confirmar o envio. Consulte este pedido; não repita o pagamento.');
    }
  }
  async cancel(order,buyer){
    return this.store.transaction(async tx=>{
      const current=await tx.get('orders',order.id);
      assert(current?.buyerId===order.buyerId&&current.embedded&&current.paymentStatus==='awaiting_checkout'&&!current.embeddedAttemptId,409,'PAYMENT_STARTED','O pagamento já foi iniciado; consulte seu estado.');
      const p=current.inventoryState==='reserved'?await tx.get('products',current.productId):null;
      if(p)tx.set('products',p.id,{...p,stock:p.stock+1});
      tx.set('orders',current.id,{...current,paymentStatus:'cancelled',inventoryState:current.inventoryState==='reserved'?'released':current.inventoryState,updatedAt:now()});
      return {cancelled:true};
    });
  }
}
