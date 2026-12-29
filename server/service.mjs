import {listingPhoto} from '../shared/checkout-photo.mjs';
import {optionalListingStock} from '../shared/inventory.mjs';
import {MarketOps,rulesFor,specificationInput,referralRate,hydrateProfile,structuredProfile} from './market-operations.mjs';
import {AppError,assert,now,id,hash,key,text,integer,image,https,defaults,settingsInput,profileInput,productInput,splitMoney,requireOwner,requireAdmin,operate,ready,seal,unseal,validWebhook,paymentTransition,providerRegistry,challenge,readProviderEvent} from './domain.mjs';
import {MercadoPago} from './mercadopago.mjs';
import {FirebaseImages} from './images.mjs';
import {StripeGateway} from './stripe.mjs';
import {Commerce} from './commerce.mjs';
import {NowPayments,nowPaymentsEvent} from './nowpayments.mjs';
import {NowPaymentsSettings,environmentCredential} from './nowpayments-settings.mjs';
import {MercadoPagoPayouts} from './mercadopago-payouts.mjs';
import {PixTransfers} from './pix-transfers.mjs';
import {MpEmbedded,mpFinancials} from './mp-embedded.mjs';
import {CryptoEmbedded} from './crypto-embedded.mjs';

export class Service {
  constructor(store,auth,env,provider,images,stripe,{nowPayments,makeNowPaymentsGateway,mpPayouts}={}){
    this.store=store;this.auth=auth;this.env=env;
    this.mp=provider||new MercadoPago(store,env);
    this.images=images||new FirebaseImages(store,env);
    this.stripe=stripe||new StripeGateway(env);
    this.nowSettings=new NowPaymentsSettings(this,nowPayments||new NowPayments(env),makeNowPaymentsGateway);
    this.mpPayouts=mpPayouts||new MercadoPagoPayouts(env);
    this.commerce=new Commerce(this);
    this.pix=new PixTransfers(this,this.mpPayouts);
    this.embedded=new MpEmbedded(this);
    this.cryptoEmbedded=new CryptoEmbedded(this);this.ops=new MarketOps(this);
  }
  async settings(store=this.store){return {...defaults,...await store.get('settings','public')};}
  async user(request,inviteCode){
    const bearer=request.headers.get('authorization')||'';assert(bearer.startsWith('Bearer '),401,'LOGIN_REQUIRED','Entre na sua conta.');
    let token;try{token=await this.auth.verifyIdToken(bearer.slice(7),true);}catch{throw new AppError(401,'INVALID_SESSION','Sua sessão expirou. Entre novamente.');}
    const owner=!!token.email_verified&&!!this.env.ADMIN_EMAIL&&token.email?.toLowerCase()===this.env.ADMIN_EMAIL.toLowerCase();
    let p=await this.store.get('profiles',token.uid);
    if(!p){p={uid:token.uid,email:token.email||'',fullName:token.name||'',photo:token.picture||'',status:'active',role:'user',completed:false,createdAt:now()};
      p=await this.store.transaction(async tx=>{const old=await tx.get('profiles',token.uid);if(old)return old;await this.commerce.attributeInvite(tx,p,inviteCode);tx.set('profiles',token.uid,p);return p;});}
    assert(p.status==='active',403,'SUSPENDED','Sua conta está desativada. Contate a administração.');
    return {...p,uid:token.uid,isOwner:owner,isAdmin:owner||p.role==='admin',emailVerified:!!token.email_verified,authTime:token.auth_time};
  }
  audit(tx,user,action,target,detail={}){tx.set('audit',id(),{actor:user.uid,action,target,detail,createdAt:now()});}
  notice(tx,nid,title,message,audience,orderId=''){tx.set('notifications',nid,{title,message,audience:[...new Set(audience.filter(Boolean))],orderId,createdAt:now()});}
  async limit(uid,action,maximum,windowMs=60000){
    const stamp=Math.floor(Date.now()/windowMs),rid=hash(`${uid}:${action}:${stamp}`);
    await this.store.transaction(async tx=>{const r=await tx.get('rates',rid);assert((r?.count||0)<maximum,429,'RATE_LIMIT','Muitas tentativas. Aguarde um pouco e tente novamente.');tx.set('rates',rid,{count:(r?.count||0)+1,expiresAt:Date.now()+windowMs*2});});
  }
  owner(user,recent=false){requireOwner(user);if(recent)assert(Date.now()/1000-user.authTime<900,401,'REAUTHENTICATE','Entre novamente na conta para alterar credenciais.');}
  publicProduct(p){const {sellerId,title,description,category,priceCents,affiliateBp,teamBp,teamRequested,specifications,image,images,saleMode,stock,status,listingUrl,createdAt,updatedAt}=p;return {id:p.id,sellerId,title,description,category,priceCents,affiliateBp,teamBp,teamRequested,specifications,image,images,saleMode,stock,stockOptional:optionalListingStock(p),status,listingUrl,createdAt,updatedAt};}
  async saveSettings(user,body){
    this.owner(user);const result=await this.store.transaction(async tx=>{
      const old={...defaults,...await tx.get('settings','public')};assert(body.expectedRevision===old.revision,409,'CONFIG_CHANGED','As configurações mudaram. Atualize a página e tente novamente.');
      const next=settingsInput(body,old);
      if((old.termsText||old.privacyText)&&(next.termsText!==old.termsText||next.privacyText!==old.privacyText))assert(next.termsVersion!==old.termsVersion,400,'TERMS_VERSION','Atualize a versão ao alterar os termos ou a privacidade.');
      if(next.paymentsEnabled){
        assert(this.env.PAYMENTS_ENABLED==='true',409,'PAYMENTS_ENV','Ative PAYMENTS_ENABLED no ambiente Netlify após homologar a conta.');
        const integration=await tx.get('privateIntegrations','mercadopago');const health=await tx.get('integrationHealth','mercadopago');
        assert(integration&&health?.credentialRevision===integration.revision&&health?.authenticated&&Date.now()-Date.parse(health.checkedAt)<900000,409,'TEST_REQUIRED','Salve as credenciais e teste a conexão Mercado Pago antes de habilitar os pagamentos.');
      }
      next.revision=old.revision+1;next.updatedAt=now();tx.set('settings','public',next);this.audit(tx,user,'settings.updated','public',{revision:next.revision});return next;
    });return result;
  }
  async saveIntegration(user,body){
    this.owner(user,true);await this.limit(user.uid,'credentials',10);
    const allowed=['accessToken','clientId','clientSecret','webhookSecret'];
    await this.store.transaction(async tx=>{
      const old=await tx.get('privateIntegrations','mercadopago'),config={...defaults,...await tx.get('settings','public')};assert(body.expectedRevision===(old?.revision||0),409,'CONFIG_CHANGED','A conexão mudou. Atualize a página.');
      const c=old?unseal(old.encrypted,this.env.TOKEN_ENCRYPTION_KEY):{};
      for(const k of allowed)if(body[k])c[k]=text(body[k],1,4000);
      if(body.environment!==undefined){assert(['test','production'].includes(body.environment),400,'ENVIRONMENT','Ambiente inválido.');c.environment=body.environment;}
      assert(c.accessToken&&c.webhookSecret,400,'CREDENTIALS','Informe Access Token e segredo da assinatura Webhook.');
      tx.set('privateIntegrations','mercadopago',{encrypted:seal(c,this.env.TOKEN_ENCRYPTION_KEY),revision:(old?.revision||0)+1,updatedAt:now()});
      tx.set('settings','public',{...config,paymentsEnabled:false,revision:config.revision+1,updatedAt:now()});
      this.audit(tx,user,'integration.credentials.updated','mercadopago');
    });
    return {saved:true};
  }
  async integrations(user){
    this.owner(user);const doc=await this.store.get('privateIntegrations','mercadopago');
    const c=doc?unseal(doc.encrypted,this.env.TOKEN_ENCRYPTION_KEY):{};
    const health=await this.store.get('integrationHealth','mercadopago');
    const [nowpayments,firebaseHealth]=await Promise.all([this.nowSettings.status(),this.store.get('integrationHealth','firebase')]);
    return {providers:providerRegistry,mercadopago:{revision:doc?.revision||0,configured:!!doc,environment:c.environment||'test',fields:{accessToken:!!c.accessToken,clientId:!!c.clientId,clientSecret:!!c.clientSecret,webhookSecret:!!c.webhookSecret},health},nowpayments,firebase:{projectId:this.env.FIREBASE_PROJECT_ID,health:firebaseHealth}};
  }
  async testIntegration(user,provider){
    this.owner(user);await this.limit(user.uid,'connection-test',6);let result;
    if(provider==='nowpayments')return this.nowSettings.test();
    if(provider==='firebase'){
      const probe=id();await this.store.set('connectionProbes',probe,{createdAt:now()});const read=await this.store.get('connectionProbes',probe);await this.store.remove('connectionProbes',probe);
      result={authenticated:true,checkedAt:now(),checks:[{name:'Sessão administrativa validada',ok:true},{name:'Leitura e gravação no Firestore',ok:!!read}],scope:'Não testa entregas de e-mail, push, cotas nem disponibilidade futura.'};
    }else if(provider==='mercadopago'){
      const doc=await this.store.get('privateIntegrations','mercadopago');assert(doc,409,'CREDENTIALS','Cadastre as credenciais primeiro.');
      const c=unseal(doc.encrypted,this.env.TOKEN_ENCRYPTION_KEY);
      try{const account=await this.mp.account(c.accessToken);result={authenticated:true,credentialRevision:doc.revision,checkedAt:now(),accountId:String(account.id),checks:[{name:'API respondeu e autenticou a conta',ok:true},{name:'Segredo de Webhook cadastrado',ok:!!c.webhookSecret},{name:'OAuth de vendedores configurado',ok:!!(c.clientId&&c.clientSecret)}],scope:'Autenticação confirmada. Pagamento, repasse, estorno e retorno ao APK exigem teste de ponta a ponta.'};}
      catch(e){result={authenticated:false,credentialRevision:doc.revision,checkedAt:now(),checks:[{name:'Autenticação',ok:false}],scope:e.message};}
    }else throw new AppError(422,'ADAPTER_REQUIRED','Este serviço ainda precisa de um conector implementado.');
    await this.store.set('integrationHealth',provider,result);return result;
  }
  async saveProduct(user,body,productId=''){
    const cfg=await this.settings();ready(user,cfg);assert(cfg.marketplaceEnabled,409,'MARKETPLACE_DISABLED','O catálogo está desativado.');assert(user.seller||user.isAdmin,403,'SELLER_REQUIRED','Ative a opção de vendedor no seu perfil.');
    const data=productInput(body,cfg),schema=rulesFor(cfg,data.category).schema;if(body.specifications!==undefined)data.specifications=specificationInput(body.specifications,schema);else if(!productId&&['vehicle','realEstate','electronics'].includes(schema))throw new AppError(400,'SPECIFICATIONS','Preencha a ficha técnica da categoria.');
    if(productId){
      const existing=await this.store.get('products',key(productId));
      assert(existing,404,'NOT_FOUND','Produto não encontrado.');
      assert(existing.sellerId===user.uid||user.isAdmin,403,'FORBIDDEN','Você não pode alterar esse produto.');
    }
    data.images=await Promise.all(data.images.map(value=>this.images.put(value,user.uid)));
    data.image=data.images[0]||'';
    const pid=productId||id();await this.store.transaction(async tx=>{const old=productId?await tx.get('products',key(pid)):null;
      assert(!productId||old,404,'NOT_FOUND','Produto não encontrado.');assert(!old||old.sellerId===user.uid||user.isAdmin,403,'FORBIDDEN','Você não pode alterar esse produto.');
      const affiliateRequested=body.affiliateRequested===undefined
        ? old?.affiliateRequested ?? Boolean(old?.affiliateBp)
        : data.affiliateRequested;
      const affiliateBp=affiliateRequested ? old?.affiliateBp||0 : 0;
      const teamRequested=body.teamRequested===undefined?old?.teamRequested===true:body.teamRequested===true;const teamBp=teamRequested?old?.teamBp||0:0;splitMoney(data.priceCents,cfg.platformFeeBp,affiliateBp);splitMoney(data.priceCents,cfg.platformFeeBp,teamBp);
      const result={...old,...data,stock:data.stock??old?.stock??1,affiliateRequested,affiliateBp,teamRequested,teamBp,sellerId:old?.sellerId||user.uid,status:user.isAdmin?(old?.status||'published'):'pending',createdAt:old?.createdAt||now(),updatedAt:now()};tx.set('products',pid,result);this.audit(tx,user,'product.saved',pid);
      this.notice(tx,id(),'Produto atualizado',data.title,['admin',user.uid]);});return {id:pid};
  }
  orderKey(user,idem,namespace=''){
    assert(idem&&/^[A-Za-z0-9_-]{16,100}$/.test(idem),400,'IDEMPOTENCY_KEY','Chave de pedido ausente. Atualize e tente novamente.');
    return hash(`${user.uid}:${namespace}${idem}`);
  }
  checkoutAllowed(method,settings,config){
    if(method==='mercadopago'||method==='mercadopago-embedded')assert(settings.paymentsEnabled&&this.env.PAYMENTS_ENABLED==='true',409,'PAYMENTS_DISABLED','Os pagamentos pelo Mercado Pago estão desativados.');
    else if(['nowpayments','nowpayments-embedded'].includes(method))assert(config.nowPaymentsEnabled,409,'PAYMENT_METHOD','O pagamento em criptomoedas está desativado.');
    else assert((method==='stripe-card'&&config.stripeCard||method==='stripe-pix'&&config.stripePix)&&this.stripe.configured(method),409,'PAYMENT_METHOD','Este meio de pagamento está desativado.');
  }
  async prepareCheckout(method,{sellerId='',platform=false,central=false,config}={}){
    if(method==='mercadopago'||method==='mercadopago-embedded'){
      if(method==='mercadopago-embedded')assert(platform||central,409,'EMBEDDED_SELLER','O checkout próprio exige recebimento da plataforma autorizado.');
      const credentials=await this.mp.credentials();
      if(central)assert(credentials.environment==='production'&&credentials.accessToken&&credentials.webhookSecret,409,'MP_CREDENTIALS','Credenciais de produção do Mercado Pago incompletas.');
      const account=sellerId&&!central?null:await this.mp.account(credentials.accessToken);
      const seller=account?{accessToken:credentials.accessToken,collectorId:String(account.id)}:await this.mp.sellerCredentials(sellerId,platform?sellerId:'');
      const gateway={...seller,provider:'mercadopago',liveMode:credentials.environment==='production',useSplit:!platform&&!central};
      return method==='mercadopago-embedded'?this.embedded.prepare(gateway,config||await this.commerce.settings()):gateway;
    }
    if(['nowpayments','nowpayments-embedded'].includes(method)){
      const direct=method==='nowpayments-embedded';
      assert(platform||direct&&central&&config?.nowCentralCollection,409,'NOW_SELLER','Este vendedor recebe pelo Mercado Pago.');
      const connection=await this.nowSettings.current();
      assert(connection.configured,409,'NOW_SETUP','Cadastre as credenciais da NOWPayments em Integrações.');
      return {provider:'nowpayments',collectorId:'nowpayments-platform',liveMode:true,useSplit:false,nowCredentialId:connection.credentialId,...(direct?{embedded:true,cryptoEmbedded:true,central}: {})};
    }
    assert(['stripe-card','stripe-pix'].includes(method),400,'PAYMENT_METHOD','Meio de pagamento inválido.');
    assert(this.stripe.live()||this.env.STRIPE_ALLOW_TEST_CHECKOUT==='true',409,'STRIPE_ENVIRONMENT','Use as credenciais de produção da Stripe para receber pagamentos.');
    const configuration=await this.stripe.methodConfiguration(method);
    let collectorId='';
    if(!platform){
      const seller=await this.store.get('privateStripeSellers',sellerId);
      assert(seller,409,'STRIPE_SELLER','O vendedor ainda precisa de uma conta Stripe Connect vinculada.');
      collectorId=await this.stripe.recipient(seller.accountId);
    }
    return {provider:'stripe',configuration,collectorId,liveMode:this.stripe.live(),useSplit:!platform};
  }
  async startCheckout(order,gateway,returnToken){
    if(gateway.embedded)return {id:order.id,embedded:true}; // Nenhuma cobrança antes do botão Pagar.
    try{
      let checkout;
      if(gateway.provider==='stripe')checkout=await this.stripe.checkout(order,gateway.configuration,returnToken);
      else if(gateway.provider==='nowpayments')checkout=await (await this.nowSettings.gateway(order.nowCredentialId)).checkout(order,returnToken);
      else checkout=await this.mp.checkout(order,gateway.accessToken,returnToken);
      await this.store.transaction(async tx=>{const current=await tx.get('orders',order.id);tx.set('orders',order.id,{...current,...checkout,paymentStatus:current.paymentStatus==='awaiting_checkout'?'pending':current.paymentStatus,updatedAt:now()});});
      return {id:order.id,...checkout};
    }catch(error){
      const rejected=await this.store.transaction(async tx=>{
        const current=await tx.get('orders',order.id);
        const rejectedByProvider=error instanceof AppError&&['STRIPE_CHECKOUT_REJECTED','NOW_CHECKOUT_REJECTED'].includes(error.code)
          &&current.paymentStatus==='awaiting_checkout'&&!current.stripeSessionId&&!current.nowInvoiceId;
        if(rejectedByProvider){
          const product=current.inventoryState==='reserved'?await tx.get('products',current.productId):null;
          if(product)tx.set('products',product.id,{...product,stock:product.stock+1});
          tx.set('orders',order.id,{...current,paymentStatus:'rejected',inventoryState:current.inventoryState==='reserved'?'released':current.inventoryState,updatedAt:now()});
        }else{
          tx.set('orders',order.id,{...current,checkoutError:true,updatedAt:now()});
          this.notice(tx,`checkout_${order.id}`,'Checkout precisa de revisão','Não foi possível confirmar a criação do checkout. Confira o pedido antes de repetir.',['admin',order.buyerId],order.id);
        }
        return rejectedByProvider;
      });
      if(rejected)throw error;
      throw new AppError(502,'CHECKOUT_REVIEW',`Pedido ${order.id} registrado, mas o checkout precisa de revisão. Consulte Meus pedidos.`);
    }
  }
  async createOrder(user,body,idem){
    const idemId=this.orderKey(user,idem),existing=await this.store.get('orderKeys',idemId);if(existing)return {id:existing.orderId};
    await this.limit(user.uid,'orders',15);
    const product=await this.store.get('products',key(body.productId));assert(product,404,'NOT_FOUND','Produto não encontrado.');
    const cfg=await this.settings();ready(user,cfg);assert(user.emailVerified,403,'EMAIL_REQUIRED','Confirme seu e-mail antes de comprar.');
    const method=body.paymentMethod||'mercadopago';
    let gateway=null,platform=false,central=false;
    if(product.saleMode==='online'){
      const commerce=await this.commerce.settings();
      this.checkoutAllowed(method,cfg,commerce);
      const seller=await this.store.get('profiles',product.sellerId);
      platform=!!seller?.email&&seller.email.toLowerCase()===this.env.ADMIN_EMAIL?.toLowerCase();
      central=commerce.centralCollection&&!platform;
      assert(!central||(['mercadopago','mercadopago-embedded'].includes(method)||method==='nowpayments-embedded'&&commerce.nowCentralCollection),409,'CENTRAL_PROVIDER','Este anúncio recebe pela central Mercado Pago.');
      if(body.collectionMode!==undefined)assert(body.collectionMode===(central?'central':'standard'),409,'COLLECTOR_CHANGED','O recebedor mudou. Abra o checkout novamente.');
      gateway=await this.prepareCheckout(method,{sellerId:product.sellerId,platform,central,config:commerce});
    }
    const orderId=id(),returnToken=id()+id();
    const result=await this.store.transaction(async tx=>{
      const duplicate=await tx.get('orderKeys',idemId);if(duplicate)return {id:duplicate.orderId};
      const settings={...defaults,...await tx.get('settings','public')},p=await tx.get('products',product.id),seller=await tx.get('profiles',product.sellerId);
      const freshBuyer=await tx.get('profiles',user.uid);ready({...user,...freshBuyer},settings);
      assert(settings.marketplaceEnabled&&p?.status==='published'&&p.stock>0&&seller?.status==='active',409,'UNAVAILABLE','Produto indisponível.');
      assert(p.sellerId!==user.uid,400,'OWN_PRODUCT','Você não pode comprar o próprio produto.');
      assert(p.sellerId===product.sellerId&&p.saleMode===product.saleMode,409,'PRODUCT_CHANGED','O produto mudou. Tente novamente.');
      if(body.expectedTotalCents!==undefined)assert(body.expectedTotalCents===p.priceCents,409,'PRICE_CHANGED','O preço mudou. Abra o checkout novamente.');
      if(p.saleMode==='online'){
        const commerce=await this.commerce.settings(tx);
        this.checkoutAllowed(method,settings,commerce);
        assert(central===(commerce.centralCollection&&!platform),409,'COLLECTOR_CHANGED','O recebedor mudou. Abra o checkout novamente.');
        if(gateway.embedded&&!gateway.cryptoEmbedded)await this.embedded.assertCurrent(gateway,commerce,tx);
        if(gateway.cryptoEmbedded&&central)assert(commerce.nowCentralCollection,409,'NOW_CENTRAL','Recebimento central em cripto desativado.');
        if(gateway.nowCredentialId)await this.nowSettings.assertCurrent(gateway.nowCredentialId,tx);
        assert(platform===(!!seller.email&&seller.email.toLowerCase()===this.env.ADMIN_EMAIL?.toLowerCase()),409,'COLLECTOR_CHANGED','O recebedor mudou. Abra o checkout novamente.');
        if(gateway.provider==='stripe'&&gateway.useSplit){
          const current=await tx.get('privateStripeSellers',p.sellerId);
          assert(current?.accountId===gateway.collectorId,409,'COLLECTOR_CHANGED','O recebedor mudou. Abra o checkout novamente.');
        }
      }
      let affiliateId='',referralRole='',referralBp=0;
      if(body.affiliateId&&settings.affiliatesEnabled&&(p.affiliateBp>0||p.teamRequested&&p.teamBp>0)){
        key(body.affiliateId);const aff=await tx.get('profiles',body.affiliateId),rate=referralRate(p,aff);
        assert(aff?.status==='active'&&aff.completed&&rate.bp>0,400,'AFFILIATE_INVALID','Indicação indisponível.');if(rate.role==='team')ready(aff,settings);
        assert(![user.uid,p.sellerId].includes(body.affiliateId),400,'SELF_REFERRAL','A indicação deve ser de outra pessoa.');
        affiliateId=body.affiliateId;referralRole=rate.role;referralBp=rate.bp;
      }
      const amounts=splitMoney(p.priceCents,settings.platformFeeBp,referralBp);
      const order={id:orderId,productId:p.id,productTitle:p.title,productImage:listingPhoto(p),sellerId:p.sellerId,buyerId:user.uid,affiliateId,members:[...new Set([user.uid,p.sellerId,affiliateId].filter(Boolean))],totalCents:p.priceCents,...amounts,feeBp:settings.platformFeeBp,affiliateBp:referralBp,referralRole,productCategory:p.category||'Outros',paymentStatus:p.saleMode==='manual'?'manual_review':'awaiting_checkout',saleMode:p.saleMode,fulfillment:'new',inventoryState:'reserved',configRevision:settings.revision,client:['android','android-adm'].includes(body.client)?body.client:'web',returnTokenHash:hash(returnToken),liveMode:gateway?.liveMode||false,collectorId:gateway?.collectorId||'',useSplit:gateway?.useSplit||false,...(gateway?{paymentProvider:gateway.provider,paymentMethod:method}:{}),createdAt:now(),updatedAt:now(),commissionCents:0,recognizedFeeCents:0};
      if(central){order.collectionMode="central";order.sellerPaidCents=0;order.fundsReleased=false;order.providerNetCents=0;}
      if(gateway?.embedded){order.embedded=true;if(gateway.cryptoEmbedded)order.cryptoEmbedded=true;else order.embeddedRevision=gateway.embeddedRevision;}
      if(gateway?.nowCredentialId)order.nowCredentialId=gateway.nowCredentialId;
      tx.set('orders',orderId,order);tx.set('orderKeys',idemId,{orderId});tx.set('products',p.id,{...p,stock:p.stock-1});
      this.notice(tx,`new_${orderId}`,p.saleMode==='manual'?'Negociação precisa de atendimento':'Pedido criado',p.title,['admin',user.uid,p.sellerId],orderId);this.audit(tx,user,'order.created',orderId);return {id:orderId,newOrder:order};
    });
    return result.newOrder?.saleMode==='online'?this.startCheckout(result.newOrder,gateway,returnToken):{id:result.id};
  }
  async settle(orderId,payment,provider='mercadopago'){
    return this.store.transaction(async tx=>{
      const o=await tx.get('orders',key(orderId));assert(o&&o.saleMode==='online',404,'NOT_FOUND','Pedido não encontrado.');
      assert((o.paymentProvider||'mercadopago')===provider,409,'PAYMENT_PROVIDER','O provedor não corresponde ao pedido.');
      if(provider==='nowpayments'&&o.paymentId===String(payment.id)&&(
        o.paymentStatus==='refunded'||o.paymentStatus==='paid'&&!['approved','refunded'].includes(payment.status)
      ))return o;
      if(o.cryptoEmbedded&&provider==='nowpayments')assert((!o.nowDirectPaymentId||o.nowDirectPaymentId===String(payment.id))&&(!o.paymentId||o.paymentId===String(payment.id)),409,'PAYMENT_REFERENCE','A cobrança em cripto não corresponde ao pedido.');
      let transition=paymentTransition(o,payment);
      if(provider==='nowpayments'&&o.cryptoEmbedded){
        const financial=payment.nowFinancial||null;
        if(!transition&&String(payment.id)===o.paymentId&&Date.parse(payment.date_last_updated)>=Date.parse(o.paymentUpdatedAt)&&JSON.stringify(o.nowFinancial)!==JSON.stringify(financial)){
          transition={paymentId:o.paymentId,paymentStatus:o.paymentStatus,paymentUpdatedAt:payment.date_last_updated,refundedCents:o.refundedCents||0,commissionCents:o.commissionCents,recognizedFeeCents:o.recognizedFeeCents,updatedAt:now()};
        }
        if(transition)Object.assign(transition,{nowDirectPaymentId:String(payment.id),nowFinancial:financial});
      }
      if(o.collectionMode==='central'&&provider==='mercadopago'){
        const net=payment.transaction_details?.net_received_amount;
        const providerNetCents=typeof net==='number'&&Number.isFinite(net)&&net>=0?Math.round(net*100):0;
        const fundsReleased=payment.money_release_status==='released'&&payment.status==='approved'&&!Number(payment.transaction_amount_refunded||0);
        if(!transition&&String(payment.id)===o.paymentId&&Date.parse(payment.date_last_updated||payment.date_created)>=Date.parse(o.paymentUpdatedAt)
          &&(o.fundsReleased!==fundsReleased||o.providerNetCents!==providerNetCents)){
          transition={paymentId:o.paymentId,paymentStatus:o.paymentStatus,paymentUpdatedAt:payment.date_last_updated||payment.date_created,
            refundedCents:o.refundedCents||0,commissionCents:o.commissionCents,recognizedFeeCents:o.recognizedFeeCents,updatedAt:now()};
        }
        if(transition)Object.assign(transition,{fundsReleased,providerNetCents});
      }
      if(provider==='mercadopago'&&!o.useSplit){
        const financial=mpFinancials(o,payment);
        if(!transition&&String(payment.id)===o.paymentId&&Date.parse(payment.date_last_updated||payment.date_created)>=Date.parse(o.paymentUpdatedAt)&&JSON.stringify(o.mpFinancial)!==JSON.stringify(financial)){
          transition={paymentId:o.paymentId,paymentStatus:o.paymentStatus,paymentUpdatedAt:payment.date_last_updated||payment.date_created,refundedCents:o.refundedCents||0,commissionCents:o.commissionCents,recognizedFeeCents:o.recognizedFeeCents,updatedAt:now()};
        }
        if(transition)transition.mpFinancial=financial;
      }
      if(provider==='stripe'&&transition&&o.paymentId===transition.paymentId&&o.paymentStatus===transition.paymentStatus&&o.refundedCents===transition.refundedCents){
        const next={...o,paymentUpdatedAt:transition.paymentUpdatedAt,...(transition.receivedMethod?{receivedMethod:transition.receivedMethod}:{})};
        tx.set('orders',o.id,next);
        return next;
      }
      if(!transition){
        if(o.paymentId&&o.paymentId!==String(payment.id)&&payment.status==='approved'&&!(o.additionalPayments||[]).includes(String(payment.id))){
          const next={...o,needsAttention:true,additionalPayments:[...(o.additionalPayments||[]),String(payment.id)].slice(-20)};tx.set('orders',o.id,next);this.notice(tx,hash(`duplicate:${o.id}:${payment.id}`),'Possível pagamento em duplicidade','Confira o pedido e os pagamentos no provedor.',['admin',...o.members],o.id);return next;
        }return o;
      }
      const p=o.kind==='promotion'?null:await tx.get('products',o.productId),ledger=o.affiliateId?await tx.get('commissions',o.id):null;
      let inventoryState=o.inventoryState,attention=!!o.needsAttention;
      const paid=['paid','partially_refunded'].includes(transition.paymentStatus);
      if(paid&&inventoryState==='released'){if(p&&p.stock>0)tx.set('products',p.id,{...p,stock:p.stock-1});else attention=true;inventoryState='consumed';}
      else if(paid&&inventoryState==='reserved')inventoryState='consumed';
      else if(['cancelled','rejected'].includes(transition.paymentStatus)&&inventoryState==='reserved'){if(p)tx.set('products',p.id,{...p,stock:p.stock+1});inventoryState='released';}
      const next={...o,...transition,inventoryState,needsAttention:attention,...(provider==='stripe'?{stripeSessionId:payment.id}:{}),
        ...(provider==='nowpayments'?{cryptoReview:payment.providerReview===true}:{}),
      };tx.set('orders',o.id,next);
      if(o.affiliateId)tx.set('commissions',o.id,{...ledger,orderId:o.id,affiliateId:o.affiliateId,referralRole:o.referralRole||'affiliate',productTitle:o.productTitle,earnedCents:transition.commissionCents,paidCents:ledger?.paidCents||0,paymentStatus:transition.paymentStatus,...(o.collectionMode==='central'?{centralCollection:true}:{}),...(o.cryptoEmbedded?{cryptoCollection:true}:{}),updatedAt:now()});
      this.notice(tx,hash(`${o.id}:${transition.paymentId}:${transition.paymentUpdatedAt}:${transition.paymentStatus}`),'Pagamento atualizado',`${o.productTitle}: ${{paid:'pago',pending:'pendente',rejected:'recusado',cancelled:'cancelado',refunded:'estornado',partially_refunded:'estorno parcial',charged_back:'contestação',disputed:'em contestação'}[transition.paymentStatus]||transition.paymentStatus}.`,['admin',...o.members],o.id);
      return next;
    });
  }
  safeOrder(order,user){const {returnTokenHash,nowCredentialId,embeddedAttemptId,embeddedRevision,mpFinancial,providerNetCents,nowFinancial,nowSettlement,...safe}=order;return {...safe,...(user?.isOwner?{...(mpFinancial?{mpFinancial}:{}),...(nowFinancial?{nowFinancial}:{}),...(nowSettlement?{nowSettlement}:{}),...(providerNetCents!==undefined?{providerNetCents}:{})}:{})};}
  async orderToken(order){
    if(order.kind==='promotion'||order.collectionMode==='central'){
      const central=await this.mp.credentials(),account=await this.mp.account(central.accessToken);
      assert(String(account.id)===order.collectorId,409,'COLLECTOR_CHANGED','A conta de recebimento mudou. Revise este pedido no ADM.');
      return central.accessToken;
    }
    const seller=await this.store.get('profiles',order.sellerId);const ownerId=seller?.email?.toLowerCase()===this.env.ADMIN_EMAIL?.toLowerCase()?order.sellerId:'';
    const c=await this.mp.sellerCredentials(order.sellerId,ownerId);assert(c.collectorId===order.collectorId,409,'COLLECTOR_CHANGED','A conta de recebimento mudou. Revise este pedido no ADM.');return c.accessToken;
  }
  async syncOrder(orderId){
    const o=await this.store.get('orders',key(orderId));assert(o,404,'NOT_FOUND','Pedido não encontrado.');if(o.saleMode!=='online')return o;
    if(o.paymentProvider==='stripe'){
      const payment=await this.stripe.payment(o);
      return payment?this.settle(o.id,payment,'stripe'):o;
    }
    if(o.paymentProvider==='nowpayments'){
      const gateway=await this.nowSettings.gateway(o.nowCredentialId);
      const payment=await gateway.payment(o,o.nowDirectPaymentId||o.paymentId);
      return payment?this.settle(o.id,payment,'nowpayments'):o;
    }
    const token=await this.orderToken(o);
    let result=o;
    if(!o.useSplit&&o.paymentId){
      const canonical=await this.mp.request('/v1/payments/'+encodeURIComponent(o.paymentId),token);
      result=await this.settle(o.id,canonical);
    }
    const payments=await this.mp.findPayments(o,token);
    for(const p of payments){
      if(!o.useSplit&&o.paymentId&&String(p.id)===o.paymentId)continue;
      const canonical=!o.useSplit?await this.mp.request('/v1/payments/'+encodeURIComponent(p.id),token):p;
      result=await this.settle(o.id,canonical);
    }
    return result;
  }
  async stripeWebhook(request){
    const event=await this.stripe.webhook(request);
    if(!event)return {received:true,ignored:true};
    const order=await this.store.get('orders',key(event.orderId));
    assert(order?.paymentProvider==='stripe',404,'NOT_FOUND','Pedido da Stripe não encontrado.');
    const payment=await this.stripe.payment(order,event.sessionId,event.eventType);
    await this.settle(order.id,payment,'stripe');
    return {received:true};
  }
  async nowPaymentsWebhook(request){
    const body=await readProviderEvent(request),event=nowPaymentsEvent(body);
    const order=event?await this.store.get('orders',key(event.orderId)):null;
    const known=order?.paymentProvider==='nowpayments';
    const credentialId=known?order.nowCredentialId||environmentCredential:(await this.nowSettings.current()).credentialId;
    const gateway=await this.nowSettings.gateway(credentialId);
    const signature=request.headers.get('x-nowpayments-sig')||'';
    let valid=gateway.verifyWebhookSignature(body,signature);
    if(!valid&&known){
      const current=await this.nowSettings.current();
      if(current.configured&&current.credentialId!==credentialId){
        const currentGateway=await this.nowSettings.gateway(current.credentialId);
        valid=currentGateway.verifyWebhookSignature(body,signature);
      }
    }
    assert(valid,401,'WEBHOOK_SIGNATURE','Assinatura inválida.');
    if(!known)return {received:true,ignored:true};
    const payment=await gateway.payment(order,event.id,event.invoiceId);
    await this.settle(order.id,payment,'nowpayments');
    return {received:true};
  }
  async webhook(request,url){
    const dataId=url.searchParams.get('data.id');let orderId=url.searchParams.get('order');
    const c=await this.mp.credentials();assert(validWebhook({signature:request.headers.get('x-signature'),requestId:request.headers.get('x-request-id'),dataId,secret:c.webhookSecret}),401,'WEBHOOK_SIGNATURE','Assinatura inválida.');
    const body=await request.json().catch(()=>({}));if(body.type!=='payment')return {received:true,ignored:true};
    assert(String(body.data?.id)===String(dataId),400,'WEBHOOK_ID','Identificador inconsistente.');
    if(!orderId){const r=await this.store.list('orders',[['collectorId','==',String(body.user_id||'')]],'',1);if(!r.items.length)return {received:true,ignored:true};orderId=r.items[0].id;}
    const o=await this.store.get('orders',key(orderId));assert(o,404,'NOT_FOUND','Pedido não encontrado.');const token=await this.orderToken(o);
    const payment=await this.mp.request(`/v1/payments/${encodeURIComponent(dataId)}`,token);
    const targetId=url.searchParams.get('order')||payment.external_reference;await this.settle(key(targetId),payment);return {received:true};
  }
  async manualUpdate(user,oid,body){
    requireAdmin(user);return this.store.transaction(async tx=>{
      const o=await tx.get('orders',key(oid));assert(o,404,'NOT_FOUND','Pedido não encontrado.');
      assert(o.kind!=='promotion',409,'PROMOTION_ORDER','O pacote é gerenciado na área de promoções.');
      const p=await tx.get('products',o.productId),ledger=o.affiliateId?await tx.get('commissions',o.id):null;
      if(body.action==='confirm'){
        assert(o.saleMode==='manual'&&o.paymentStatus==='manual_review',409,'MANUAL_ONLY','A confirmação manual é exclusiva de negociações assistidas abertas.');
        const reference=text(body.reference,5,180);assert(body.totalCents===o.totalCents,400,'AMOUNT','O valor recebido precisa corresponder ao pedido.');
        tx.set('orders',o.id,{...o,paymentStatus:'paid',manualReference:reference,confirmedBy:user.uid,inventoryState:'consumed',commissionCents:o.affiliateCents,recognizedFeeCents:o.platformCents,updatedAt:now()});
        if(o.affiliateId)tx.set('commissions',o.id,{...ledger,orderId:o.id,affiliateId:o.affiliateId,referralRole:o.referralRole||'affiliate',productTitle:o.productTitle,earnedCents:o.affiliateCents,paidCents:ledger?.paidCents||0,paymentStatus:'paid',updatedAt:now()});
      }else if(body.action==='cancel'){
        assert(o.saleMode==='manual'&&o.paymentStatus==='manual_review',409,'MANUAL_ONLY','Apenas negociações assistidas abertas podem ser canceladas manualmente.');
        tx.set('orders',o.id,{...o,paymentStatus:'cancelled',inventoryState:'released',updatedAt:now()});if(p)tx.set('products',p.id,{...p,stock:p.stock+1});
      }else if(body.action==='fulfill'){
        assert(['paid','partially_refunded'].includes(o.paymentStatus),409,'UNPAID','O pagamento precisa estar confirmado.');
        assert(['processing','shipped','completed'].includes(body.fulfillment),400,'FULFILLMENT','Situação de entrega inválida.');tx.set('orders',o.id,{...o,fulfillment:body.fulfillment,updatedAt:now()});
      }else throw new AppError(400,'ACTION','Ação inválida.');
      this.audit(tx,user,`order.${body.action}`,o.id);this.notice(tx,id(),'Pedido atualizado',o.productTitle,['admin',...o.members],o.id);return {saved:true};
    });
  }
  async route(request,path,body,url){
    const method=request.method;
    const imageRoute=path.match(/^\/images\/([\w-]+)$/);if(imageRoute&&method==='GET')return this.images.read(imageRoute[1]);
    if(path==='/webhooks/mercadopago'&&method==='POST')return this.webhook(request,url);
    if(path==='/webhooks/mercadopago-payouts'&&method==='POST')return this.pix.webhook(request,url);
    if(path==='/webhooks/stripe'&&method==='POST')return this.stripeWebhook(request);
    if(path==='/webhooks/nowpayments'&&method==='POST')return this.nowPaymentsWebhook(request);
    if(path==='/checkout/redirect'&&method==='GET')return this.commerce.followCheckout(url.searchParams.get('token'));
    const payPage=path.match(/^\/checkout\/sam\/([\w-]{24})(?:\/(pay|sync|cancel))?$/);
    if(payPage){
      const {order,buyer}=await this.embedded.authorize(request,payPage[1]);
      const checkout=order.cryptoEmbedded?this.cryptoEmbedded:this.embedded;
      if(method==='GET'&&!payPage[2])return checkout.read(order,buyer,true);
      if(method==='POST'&&payPage[2]==='pay')return checkout.pay(order,buyer,body);
      if(method==='POST'&&payPage[2]==='sync')return checkout.read(order,buyer,true);
      if(method==='POST'&&payPage[2]==='cancel')return this.embedded.cancel(order,buyer);
      throw new AppError(404,'NOT_FOUND','Operação não encontrada.');
    }
    if(path==='/oauth/mercadopago/callback'&&method==='GET'){
      await this.mp.oauthFinish(url.searchParams.get('code'),url.searchParams.get('state'));return {redirect:`${this.env.APP_URL}/?connected=mercadopago#vendas`};
    }
    if(path==='/return/status'&&method==='GET'){
      const o=await this.store.get('orders',key(url.searchParams.get('order')));assert(o&&hash(url.searchParams.get('token')||'')===o.returnTokenHash,404,'NOT_FOUND','Retorno não encontrado.');
      return {id:o.id,status:o.paymentStatus,totalCents:o.totalCents,client:o.client};
    }
    if(path==='/mobile/exchange'&&method==='POST'){
      key(body.code);text(body.verifier,43,160);await this.limit(hash(body.code),'exchange',5);
      const uid=await this.store.transaction(async tx=>{const c=await tx.get('mobileCodes',hash(body.code));assert(c&&!c.used&&c.expiresAt>Date.now()&&c.challenge===challenge(body.verifier),401,'MOBILE_CODE','Autorização inválida ou expirada.');tx.set('mobileCodes',hash(body.code),{...c,used:true});return c.uid;});
      const profile=await this.store.get('profiles',uid);assert(profile?.status==='active',403,'SUSPENDED','Conta desativada.');return {customToken:await this.auth.createCustomToken(uid)};
    }
    if(path==='/catalog'&&method==='GET'){
      const cfg=await this.settings();if(!cfg.marketplaceEnabled)return {items:[],nextCursor:null};
      const cursor=url.searchParams.get('cursor')||'';
      const result=await this.store.list('products',[['status','==','published']],cursor);
      const flags=await this.commerce.settings();
      const extra=!cursor&&flags.promotionsEnabled?await this.store.list('products',[['promotion.endsAt','>',now()]],'',100):{items:[]};
      const listings=await this.commerce.decorateListings([...new Map([...result.items,...extra.items.filter(item=>item.status==='published')].map(item=>[item.id,item])).values()]);
      const pageIds=new Set(result.items.map(item=>item.id));
      return {...result,items:listings.filter(item=>item.sponsored||pageIds.has(item.id))};
    }
    const catalogItem=path.match(/^\/catalog\/([\w-]{1,128})(?:\/(link|checkout))?$/);
    if(catalogItem&&method==='GET'){
      const cfg=await this.settings();
      assert(cfg.marketplaceEnabled,404,'NOT_FOUND','Anúncio indisponível.');
      const product=await this.store.get('products',catalogItem[1]);
      assert(product?.status==='published',404,'NOT_FOUND','Anúncio indisponível.');
      if(catalogItem[2]==='link'){
        assert(product.listingUrl,404,'NOT_FOUND','O anúncio não possui link externo.');
        return {redirect:https(product.listingUrl)};
      }
      if(catalogItem[2]==='checkout'){
        const seller=await this.store.get('profiles',product.sellerId);
        const options=product.saleMode==='online'&&product.stock>0&&seller?.status==='active'
          ? await this.commerce.paymentOptions(cfg,{sellerId:product.sellerId,platform:!!seller.email&&seller.email.toLowerCase()===this.env.ADMIN_EMAIL?.toLowerCase()}) : [];
        return {product:this.publicProduct(product),options};
      }
      return (await this.commerce.decorateListings([product]))[0];
    }
    if(path==='/news'&&method==='GET')return this.store.list('news',[['published','==',true]],url.searchParams.get('cursor')||'');
    if(path==='/projects'&&method==='GET'){const cfg=await this.settings();if(!cfg.projectsEnabled)return {items:[],nextCursor:null};return this.store.list('projects',[['status','==','published']],url.searchParams.get('cursor')||'');}
    const user=await this.user(request,path==='/me'&&method==='GET'?url.searchParams.get('convite'):undefined),cfg=await this.settings();
    if(path==='/me'&&method==='GET'){
      const sellerConnections=await Promise.all([this.store.get('privateSellers',user.uid),this.store.get('privateStripeSellers',user.uid)]);
      return {user:await hydrateProfile(this.store,user,this.env),settings:cfg,sellerConnected:!!sellerConnections[0],stripeSellerConnected:!!sellerConnections[1],commerce:this.commerce.flags(await this.commerce.settings())};
    }
    if(path==='/profile'&&method==='PUT'){
      const address=structuredProfile(body);
      return this.ops.saveProfile(user,{...profileInput({...body,address:address.address},cfg),...address,analyticsConsent:body.analyticsConsent===true});

    }
    if(path==='/affiliations/work'&&method==='GET')return this.ops.affiliateWork(user);
    if(path==='/team/request'&&method==='POST')return this.ops.teamRequest(user,cfg);
    if(path==='/privacy/requests'&&method==='POST')return this.ops.privacyRequest(user,body);
    if(path==='/privacy/requests'&&method==='GET')return this.store.list('privacyRequests',[['uid','==',user.uid]],url.searchParams.get('cursor')||'');
    if(path==='/analytics'&&method==='POST')return this.ops.analytics(user,cfg,body);
    const affiliateRoute=path.match(/^\/products\/([\w-]+)\/affiliate$/);
    if(affiliateRoute&&method==='POST')return this.ops.join(user,cfg,affiliateRoute[1]);
    if(path==='/pix-destination'&&method==='GET')return this.pix.destination(user);
    if(path==='/pix-destination'&&method==='PUT')return this.pix.saveDestination(user,cfg,body);
    if(path==='/mobile/authorize'&&method==='POST'){
      assert(typeof body.challenge==='string'&&/^[A-Za-z0-9_-]{43}$/.test(body.challenge),400,'CHALLENGE','Solicitação de login inválida.');await this.limit(user.uid,'mobile-auth',10);const code=id();await this.store.set('mobileCodes',hash(code),{uid:user.uid,challenge:body.challenge,expiresAt:Date.now()+120000,used:false});return {code};
    }
    if(path==='/notifications'&&method==='GET')return this.store.list('notifications',[[ 'audience',user.isAdmin?'array-contains-any':'array-contains',user.isAdmin?[user.uid,'admin']:user.uid]],url.searchParams.get('cursor')||'');
    if(path==='/products/mine'&&method==='GET')return this.store.list('products',[['sellerId','==',user.uid]],url.searchParams.get('cursor')||'');
    if(path==='/products'&&method==='POST')return this.saveProduct(user,body);
    let m;
    if((m=path.match(/^\/products\/([\w-]+)$/))&&method==='PUT')return this.saveProduct(user,body,m[1]);
    if(path==='/orders'&&method==='POST')return this.createOrder(user,body,request.headers.get('idempotency-key'));
    if(path==='/orders'&&method==='GET')return this.store.list('orders',[['members','array-contains',user.uid]],url.searchParams.get('cursor')||'').then(r=>({...r,items:r.items.map(o=>this.safeOrder(o,user))}));
    if((m=path.match(/^\/orders\/([\w-]+)\/launch$/))&&method==='POST'){const order=await this.store.get('orders',key(m[1]));return order?.embedded?this.embedded.launch(user,order):this.commerce.launchOrder(user,m[1]);}
    if((m=path.match(/^\/orders\/([\w-]+)(\/sync)?$/))){
      const o=await this.store.get('orders',m[1]);assert(o&&(o.members.includes(user.uid)||user.isAdmin),404,'NOT_FOUND','Pedido não encontrado.');
      if(method==='POST'&&m[2]){await this.limit(user.uid,'payment-sync',8);return this.safeOrder(await this.syncOrder(o.id),user);}if(method==='GET'&&!m[2])return this.safeOrder(o,user);
    }
    if(path==='/commissions'&&method==='GET')return this.store.list('commissions',[['affiliateId','==',user.uid]],url.searchParams.get('cursor')||'');
    if(path==='/promotion-plans'&&method==='GET'){
      if(!(await this.commerce.settings()).promotionsEnabled||!cfg.marketplaceEnabled)return {items:[],nextCursor:null};
      return this.store.list('promotionPlans',[['enabled','==',true]],url.searchParams.get('cursor')||'');
    }
    if((m=path.match(/^\/promotion-plans\/([\w-]+)\/checkout$/))&&method==='GET'){
      const plan=await this.store.get('promotionPlans',key(m[1]));
      assert(plan?.enabled&&(await this.commerce.settings()).promotionsEnabled&&cfg.marketplaceEnabled,404,'NOT_FOUND','Pacote indisponível.');
      return {plan,options:await this.commerce.paymentOptions(cfg,{platform:true})};
    }
    if(path==='/promotion-orders'&&method==='GET'){
      const orders=await this.store.list('orders',[['promotionBuyerId','==',user.uid]],url.searchParams.get('cursor')||'');
      return {...orders,items:orders.items.map(order=>this.safeOrder(order,user))};
    }
    if(path==='/promotion-orders'&&method==='POST')return this.commerce.purchasePlan(user,cfg,body,request.headers.get('idempotency-key'));
    if((m=path.match(/^\/products\/([\w-]+)\/promotion$/))&&method==='POST')return this.commerce.requestPromotion(user,cfg,m[1],body.purchaseId);
    if(path==='/invites/link'&&method==='POST')return this.commerce.inviteLink(user,cfg);
    if(path==='/invites'&&method==='GET'){
      const [config,link,rewards]=await Promise.all([this.commerce.settings(),this.store.get('inviteOwners',user.uid),this.store.list('invitationRewards',[['inviterId','==',user.uid]],url.searchParams.get('cursor')||'')]);
      return {enabled:config.invitesEnabled,rewardCents:config.inviteRewardCents,code:link?.code||'',nextCursor:rewards.nextCursor,
        items:rewards.items.map(({amountCents,state,createdAt,paidAt,pendingPixId})=>({amountCents,state:pendingPixId?'processing':state,createdAt,paidAt})),
      };
    }
    if(path==='/seller/connect'&&method==='POST'){ready(user,cfg);assert(user.seller,403,'SELLER_REQUIRED','Ative seu perfil de vendedor.');return {url:await this.mp.oauthStart(user)};}
    if(path==='/project-requests'&&method==='POST'){
      ready(user,cfg);assert(cfg.projectsEnabled,409,'PROJECTS_DISABLED','Projetos não habilitados.');const p=await this.store.get('projects',key(body.projectId));assert(p?.status==='published',404,'NOT_FOUND','Projeto indisponível.');
      const rid=id();await this.store.transaction(async tx=>{tx.set('projectRequests',rid,{uid:user.uid,projectId:p.id,projectTitle:p.title,amountCents:integer(body.amountCents,p.minimumCents),status:'requested',createdAt:now()});this.notice(tx,id(),'Interesse em projeto',p.title,['admin',user.uid]);});return {id:rid,status:'requested'};
    }
    if(!path.startsWith('/admin/'))throw new AppError(404,'NOT_FOUND','Operação não encontrada.');
    requireAdmin(user);
    if((m=path.match(/^\/admin\/crypto-settlement\/([\w-]+)$/))&&method==='PUT')return this.cryptoEmbedded.reconcile(user,m[1],body);
    if(path==='/admin/category-rules'&&method==='GET'){this.owner(user);return {revision:cfg.revision,rules:cfg.categories.map(c=>rulesFor(cfg,c)),platformFeeBp:cfg.platformFeeBp};}
    if(path==='/admin/category-rules'&&method==='PUT')return this.ops.saveRules(user,body);
    if(path==='/admin/users'&&method==='GET')return this.ops.people(user,url.searchParams.get('cursor')||'');
    if((m=path.match(/^\/admin\/team\/([\w-]+)$/))&&method==='PUT')return this.ops.manageTeam(user,m[1],body);
    if((m=path.match(/^\/admin\/team\/([\w-]+)\/bonus$/))&&method==='POST')return this.ops.grantBonus(user,m[1],body);
    if(path==='/admin/team-bonuses'&&method==='GET'){this.owner(user);return this.store.list('teamBonuses',[],url.searchParams.get('cursor')||'');}
    if((m=path.match(/^\/admin\/people\/([\w-]+)\/private$/))&&method==='POST')return this.ops.disclose(user,m[1],body);
    if(path==='/admin/business'&&method==='PUT')return this.ops.legal(user,body);
    if(path==='/admin/privacy-requests'&&method==='GET'){this.owner(user);return this.store.list('privacyRequests',[],url.searchParams.get('cursor')||'');}
    if((m=path.match(/^\/admin\/privacy-requests\/([\w-]+)$/))&&method==='PUT')return this.ops.privacyResolve(user,m[1],body);
    if(path==='/admin/intelligence'&&method==='GET')return this.ops.intelligence(user);
    if(path==='/admin/health'&&method==='GET')return this.ops.health(user);
    if(path==='/admin/embedded-checkout'&&method==='GET')return this.embedded.status(user);
    if(path==='/admin/embedded-checkout'&&method==='PUT')return this.embedded.save(user,body);
    if(path==='/admin/commerce'&&method==='GET'){
      this.owner(user);
      return {config:await this.commerce.settings(),mpCheckout:{environmentEnabled:this.env.PAYMENTS_ENABLED==='true',panelEnabled:cfg.paymentsEnabled,configured:!!await this.store.get('privateIntegrations','mercadopago')},stripe:{card:this.stripe.configured('stripe-card'),pix:this.stripe.configured('stripe-pix'),live:this.stripe.live()},
        mpPayoutsConfigured:this.mpPayouts.configured(),nowPaymentsConfigured:(await this.nowSettings.current()).configured,
      };
    }
    if(path==='/admin/commerce'&&method==='PUT')return this.commerce.saveSettings(user,body);
    if(path==='/admin/pix-transfers'&&method==='GET')return this.pix.list(user,url.searchParams.get('cursor')||'');
    if(path==='/admin/pix-transfers'&&method==='POST')return this.pix.create(user,body,request.headers.get('idempotency-key'));
    if((m=path.match(/^\/admin\/pix-transfers\/(invite|commission|seller|bonus)\/([\w-]+)$/))&&method==='GET')return this.pix.preview(user,m[1],m[2]);
    if((m=path.match(/^\/admin\/pix-transfers\/([\w-]+)\/sync$/))&&method==='POST')return this.pix.sync(user,m[1],body);
    if(path==='/admin/promotion-plans'&&method==='GET'){this.owner(user);return this.store.list('promotionPlans',[],url.searchParams.get('cursor')||'');}
    if(path==='/admin/promotion-plans'&&method==='POST')return this.commerce.savePlan(user,body);
    if((m=path.match(/^\/admin\/promotion-plans\/([\w-]+)$/))&&method==='PUT')return this.commerce.savePlan(user,body,m[1]);
    if(path==='/admin/promotions'&&method==='GET'){this.owner(user);return this.store.list('products',[['promotion.state','in',['pending','active','paused']]],url.searchParams.get('cursor')||'');}
    if((m=path.match(/^\/admin\/products\/([\w-]+)\/promotion$/))&&method==='PUT')return this.commerce.managePromotion(user,m[1],body);
    if(path==='/admin/invites'&&method==='GET'){
      this.owner(user);
      const rewards=await this.store.list('invitationRewards',[],url.searchParams.get('cursor')||'',50);
      const uids=[...new Set(rewards.items.flatMap(record=>[record.inviterId,record.inviteeId]))];
      const names=new Map(await Promise.all(uids.map(async uid=>[uid,(await this.store.get('profiles',uid))?.fullName||''])));
      return {...rewards,items:rewards.items.map(item=>({...item,inviterName:names.get(item.inviterId),inviteeName:names.get(item.inviteeId)}))};
    }
    if((m=path.match(/^\/admin\/invites\/([\w-]+)$/))&&method==='PUT')return this.commerce.manageReward(user,m[1],body);
    if((m=path.match(/^\/admin\/users\/([\w-]+)\/stripe$/))&&method==='PUT')return this.commerce.stripeForSeller(user,m[1],body.accountId);
    if(path==='/admin/settings'&&method==='PUT')return this.saveSettings(user,body);
    if(path==='/admin/integrations'&&method==='GET')return this.integrations(user);
    if(path==='/admin/integrations/mercadopago'&&method==='PUT')return this.saveIntegration(user,body);
    if(path==='/admin/integrations/nowpayments'&&method==='PUT')return this.nowSettings.save(user,body);
    if((m=path.match(/^\/admin\/integrations\/([\w-]+)\/test$/))&&method==='POST')return this.testIntegration(user,m[1]);
    if(path==='/admin/database'&&method==='PUT'){this.owner(user);throw new AppError(409,'MIGRATION_REQUIRED','A troca de banco exige adaptador, cópia, validação e plano de retorno. O banco atual foi preservado.');}
    if(path==='/admin/seller-payouts'&&method==='GET'){this.owner(user);const result=await this.store.list('orders',[['collectionMode','==','central']],url.searchParams.get('cursor')||'');return {...result,items:result.items.map(o=>this.safeOrder(o,user))};}
    const lists={'/admin/users':'profiles','/admin/products':'products','/admin/orders':'orders','/admin/news':'news','/admin/projects':'projects','/admin/project-requests':'projectRequests','/admin/commissions':'commissions','/admin/audit':'audit'};
    if(lists[path]&&method==='GET'){
      if(['/admin/audit','/admin/users','/admin/commissions'].includes(path))this.owner(user);
      const r=await this.store.list(lists[path],[],url.searchParams.get('cursor')||'');return {...r,items:lists[path]==='orders'?r.items.map(o=>this.safeOrder(o,user)):r.items};
    }
    if((m=path.match(/^\/admin\/users\/([\w-]+)$/))&&method==='PUT'){
      this.owner(user);assert(m[1]!==user.uid,400,'OWNER_PROTECTED','A conta proprietária não pode ser desativada por este painel.');
      await this.store.transaction(async tx=>{const p=await tx.get('profiles',m[1]);assert(p,404,'NOT_FOUND','Usuário não encontrado.');assert(['active','suspended'].includes(body.status)&&['user','admin'].includes(body.role),400,'STATUS','Situação ou função inválida.');tx.set('profiles',p.uid,{...p,status:body.status,role:body.role,updatedAt:now()});this.audit(tx,user,'user.updated',p.uid,{status:body.status,role:body.role});});if(body.status==='suspended')await this.auth.revokeRefreshTokens(m[1]);return {saved:true};
    }
    if((m=path.match(/^\/admin\/products\/([\w-]+)\/status$/))&&method==='PUT'){
      assert(['published','paused','rejected'].includes(body.status),400,'STATUS','Situação inválida.');await this.store.transaction(async tx=>{const p=await tx.get('products',m[1]);assert(p,404,'NOT_FOUND','Produto não encontrado.');let affiliateBp=p.affiliateBp||0;
      if(body.affiliateBp!==undefined){
        this.owner(user);
        affiliateBp=integer(body.affiliateBp,0,10000);
        assert(!affiliateBp||(p.affiliateRequested??Boolean(p.affiliateBp)),400,'AFFILIATE_NOT_REQUESTED','O vendedor precisa solicitar afiliados para este anúncio.');
      }
      let teamBp=p.teamBp||0;if(body.teamBp!==undefined){this.owner(user);teamBp=integer(body.teamBp,0,10000);assert(!teamBp||p.teamRequested,400,'TEAM_NOT_REQUESTED','O vendedor precisa autorizar a equipe de vendas.');}splitMoney(p.priceCents,cfg.platformFeeBp,affiliateBp);splitMoney(p.priceCents,cfg.platformFeeBp,teamBp);
      tx.set('products',p.id,{...p,affiliateBp,teamBp,status:body.status,updatedAt:now()});this.audit(tx,user,'product.moderated',p.id,{status:body.status,affiliateBp,teamBp});});return {saved:true};
    }
    if((m=path.match(/^\/admin\/orders\/([\w-]+)$/))&&method==='PUT')return this.manualUpdate(user,m[1],body);
    if((m=path.match(/^\/admin\/commissions\/([\w-]+)\/payout$/))&&method==='POST'){
      this.owner(user);const reference=text(body.reference,5,180),amount=integer(body.amountCents,1);
      await this.store.transaction(async tx=>{
        const payoutId=hash(`${m[1]}:${reference}`),previous=await tx.get('payouts',payoutId),c=await tx.get('commissions',m[1]);
        if(previous){assert(previous.amountCents===amount,409,'PAYOUT_REFERENCE','Essa referência já foi registrada com outro valor.');return;}
        const config=await this.commerce.settings(tx);
        assert(!c?.pendingPixId&&!config.mpPayoutsEnabled,409,'PAYOUT_PENDING','Use o fluxo de repasse Mercado Pago para esta comissão.');
        assert(!c?.centralCollection,409,'CENTRAL_PAYOUT','Use o repasse Pix da central para este pedido.');
        assert(c&&c.earnedCents-c.paidCents>=amount,409,'BALANCE','Valor superior à comissão pendente de repasse.');
        tx.set('commissions',c.id,{...c,paidCents:c.paidCents+amount,updatedAt:now()});
        tx.set('payouts',payoutId,{orderId:c.id,affiliateId:c.affiliateId,amountCents:amount,reference,recordedBy:user.uid,createdAt:now()});
        this.audit(tx,user,'commission.external-payout.recorded',c.id,{amountCents:amount,reference});
        this.notice(tx,payoutId,'Repasse registrado','A administração registrou um repasse externo de comissão.',[c.affiliateId,'admin'],c.id);
      });return {saved:true};
    }
    if(path==='/admin/news'&&method==='POST'){
      const nid=body.id?key(body.id):id(),data={title:text(body.title,3,160),body:text(body.body,5,10000),image:await this.images.put(body.image,user.uid),published:body.published===true,updatedAt:now()};await this.store.transaction(async tx=>{tx.set('news',nid,data);this.audit(tx,user,'news.saved',nid);});return {id:nid};
    }
    if(path==='/admin/projects'&&method==='POST'){
      this.owner(user);const pid=body.id?key(body.id):id();assert(['draft','published','paused'].includes(body.status),400,'STATUS','Situação inválida.');
      const data={title:text(body.title,3,120),description:text(body.description,10,10000),image:await this.images.put(body.image,user.uid),minimumCents:integer(body.minimumCents,100),targetCents:integer(body.targetCents,100),estimatedMonthlyBp:integer(body.estimatedMonthlyBp,0,10000),status:body.status,updatedAt:now()};
      await this.store.transaction(async tx=>{tx.set('projects',pid,data);this.audit(tx,user,'project.saved',pid);});return {id:pid};
    }
    throw new AppError(404,'NOT_FOUND','Operação não encontrada.');
  }
}
