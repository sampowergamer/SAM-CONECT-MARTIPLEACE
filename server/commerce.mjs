import {assert,boolean,defaults,hash,id,integer,key,now,ready,text} from './domain.mjs';
import {trustedCheckout} from './stripe.mjs';
import {embeddedMethods} from './mp-embedded.mjs';

const commerceDefaults={revision:0,promotionsEnabled:false,invitesEnabled:false,inviteRewardCents:0,stripeCard:false,stripePix:false,mpCredit:false,mpDebit:false,mpPix:false,mpBoleto:false,mpPayoutsEnabled:false,nowPaymentsEnabled:false,centralCollection:false,nowCentralCollection:false};
const isCurrent=promotion=>promotion?.endsAt&&Date.parse(promotion.endsAt)>Date.now();
const usablePack=order=>order?.kind==='promotion'&&order.paymentStatus==='paid'&&order.liveMode===true;
const clientName=value=>['android','android-adm'].includes(value)?value:'web';

export class Commerce {
  constructor(service){this.service=service;this.store=service.store;}
  async settings(store=this.store){return {...commerceDefaults,...await store.get('settings','commerce')};}
  flags(settings){return {revision:settings.revision,promotionsEnabled:settings.promotionsEnabled,invitesEnabled:settings.invitesEnabled,inviteRewardCents:settings.inviteRewardCents,...(settings.centralCollection?{centralCollection:true}:{})};}
  async saveSettings(user,body){
    this.service.owner(user);
    const fields=['promotionsEnabled','invitesEnabled','stripeCard','stripePix','mpCredit','mpDebit','mpPix'];
    const next=Object.fromEntries(fields.map(name=>[name,boolean(body[name])]));
    next.inviteRewardCents=integer(body.inviteRewardCents??0,next.invitesEnabled?1:0);
    if(body.mpPayoutsEnabled!==undefined)next.mpPayoutsEnabled=boolean(body.mpPayoutsEnabled);
    if(body.nowPaymentsEnabled!==undefined)next.nowPaymentsEnabled=boolean(body.nowPaymentsEnabled);
    const initial=await this.settings();
    next.mpBoleto=false; // Boleto desativado para novas cobranças.
    if(body.centralCollection!==undefined)next.centralCollection=boolean(body.centralCollection);
    if(body.nowCentralCollection!==undefined)next.nowCentralCollection=boolean(body.nowCentralCollection);
    if(next.nowCentralCollection&&!initial.nowCentralCollection){
      assert(body.nowCentralAuthorized===true,409,'NOW_CENTRAL_AUTHORIZATION','Confirme a autorização da NOWPayments e sua capacidade de converter para BRL e financiar os repasses.');
      assert((next.centralCollection??initial.centralCollection)&&(next.nowPaymentsEnabled??initial.nowPaymentsEnabled),409,'NOW_CENTRAL','Ative recebimento central e criptomoedas primeiro.');
    }
    if((next.centralCollection??initial.centralCollection)===false)next.nowCentralCollection=false;
    if(next.centralCollection&&!initial.centralCollection){
      assert(body.centralAuthorized===true,409,'CENTRAL_AUTHORIZATION','Confirme a autorização contratual do Mercado Pago para receber vendas de terceiros e fazer repasses.');
      const credentials=await this.service.mp.credentials();
      assert(credentials.environment==='production'&&credentials.accessToken&&credentials.webhookSecret,409,'MP_CREDENTIALS','Configure as credenciais de produção e o webhook Mercado Pago.');
      await this.service.mp.account(credentials.accessToken);
      next.centralAuthorizedAt=now();
    }
    if(next.mpPayoutsEnabled)assert(this.service.mpPayouts.configured(),409,'MP_PAYOUT_SETUP','Configure o Access Token Payouts e a chave Ed25519 na Netlify.');
    let activeNowCredential='';
    if(next.nowPaymentsEnabled&&!(await this.settings()).nowPaymentsEnabled){
      const connection=await this.service.nowSettings.current();
      await (await this.service.nowSettings.gateway(connection.credentialId)).check();
      activeNowCredential=connection.credentialId;
    }
    if(next.stripeCard||next.stripePix)assert(this.service.stripe.live()||this.service.env.STRIPE_ALLOW_TEST_CHECKOUT==='true',409,'STRIPE_ENVIRONMENT','Configure as credenciais de produção da Stripe para habilitar este meio.');
    if(next.stripeCard)await this.service.stripe.methodConfiguration('stripe-card');
    if(next.stripePix)await this.service.stripe.methodConfiguration('stripe-pix');
    return this.store.transaction(async tx=>{
      const previous=await this.settings(tx);
      assert(previous.revision===body.expectedRevision,409,'CONFIG_CHANGED','As configurações mudaram. Atualize e tente novamente.');
      if(activeNowCredential)await this.service.nowSettings.assertCurrent(activeNowCredential,tx);
      const updated={mpPayoutsEnabled:previous.mpPayoutsEnabled,nowPaymentsEnabled:previous.nowPaymentsEnabled,centralCollection:previous.centralCollection,nowCentralCollection:previous.nowCentralCollection,centralAuthorizedAt:previous.centralAuthorizedAt||null,...next,revision:previous.revision+1,updatedAt:now()};
      tx.set('settings','commerce',updated);
      this.service.audit(tx,user,'commerce.updated','commerce',{revision:updated.revision});
      return updated;
    });
  }
  async paymentOptions(settings,{sellerId='',platform=false}={}){
    const config=await this.settings();
    const options=[];
    const central=config.centralCollection&&!platform;
    if(settings.paymentsEnabled&&this.service.env.PAYMENTS_ENABLED==='true'&&(platform||central||await this.store.get('privateSellers',sellerId))){
      const methods=embeddedMethods(config);
      const custom=(platform||central)?await this.service.embedded.config():null;
      if(custom?.enabled){
        if(custom.configured&&methods.length)options.push({id:'mercadopago-embedded',provider:'Pagamento SAM CONECTA',methods,...(central?{collectionMode:'central'}:{})});
      }else options.push({id:'mercadopago',provider:'Mercado Pago',methods,...(central?{collectionMode:'central'}:{})});
    }
    const crypto=(platform||central&&config.nowCentralCollection)&&config.nowPaymentsEnabled&&(await this.service.nowSettings.current()).configured
      ? [{id:'nowpayments-embedded',provider:'Criptomoedas · SAM CONECTA',methods:['crypto'],...(central?{collectionMode:'central'}:{})}]:[];
    if(central)return [...options,...crypto]; // Stripe mantiene o contrato existente.

    if(!this.service.stripe.live()&&this.service.env.STRIPE_ALLOW_TEST_CHECKOUT!=='true')return [...options,...crypto];
    if(!platform&&!await this.store.get('privateStripeSellers',sellerId))return options;
    if(config.stripeCard&&this.service.stripe.configured('stripe-card'))options.push({id:'stripe-card',provider:'Stripe',methods:['credit','debit'],test:!this.service.stripe.live()});
    if(config.stripePix&&this.service.stripe.configured('stripe-pix'))options.push({id:'stripe-pix',provider:'Stripe',methods:['pix'],test:!this.service.stripe.live()});
    return [...options,...crypto];
  }
  async stripeForSeller(user,sellerUid,accountId){
    this.service.owner(user,true);
    await this.service.limit(user.uid,'stripe-seller',8);
    const account=await this.service.stripe.recipient(text(accountId,10,100));
    const seller=key(sellerUid);
    await this.store.transaction(async tx=>{
      const profile=await tx.get('profiles',seller);
      const current=await tx.get('privateStripeSellers',seller);
      const linked=await tx.get('privateStripeAccounts',account);
      assert(profile?.status==='active'&&profile.seller,404,'SELLER_REQUIRED','Vendedor ativo não encontrado.');
      assert(!linked||linked.sellerId===seller,409,'STRIPE_ACCOUNT_IN_USE','Essa conta já está vinculada a outro vendedor.');
      if(current?.accountId&&current.accountId!==account)tx.remove('privateStripeAccounts',current.accountId);
      tx.set('privateStripeSellers',seller,{accountId:account,updatedAt:now()});
      tx.set('privateStripeAccounts',account,{sellerId:seller});
      this.service.audit(tx,user,'stripe.seller.linked',seller);
    });
    return {saved:true};
  }
  async savePlan(user,body,planId=id()){
    this.service.owner(user);
    const plan={title:text(body.title,2,100),priceCents:integer(body.priceCents,100),slots:integer(body.slots,1),days:integer(body.days,1,3650),enabled:boolean(body.enabled)};
    return this.store.transaction(async tx=>{
      const previous=await tx.get('promotionPlans',key(planId));
      assert((previous?.revision||0)===body.expectedRevision,409,'CONFIG_CHANGED','O pacote mudou. Atualize e tente novamente.');
      const updated={...plan,revision:(previous?.revision||0)+1,createdAt:previous?.createdAt||now(),updatedAt:now()};
      tx.set('promotionPlans',planId,updated);
      this.service.audit(tx,user,'promotion.plan.saved',planId);
      return {...updated,id:planId};
    });
  }
  async purchasePlan(user,settings,body,idem){
    ready(user,settings);
    assert(user.emailVerified,403,'EMAIL_REQUIRED','Confirme seu e-mail antes de comprar.');
    assert(user.seller||user.isAdmin,403,'SELLER_REQUIRED','Ative seu perfil de vendedor.');
    const orderKey=this.service.orderKey(user,idem,'promotion:');
    const duplicate=await this.store.get('orderKeys',orderKey);
    if(duplicate)return {id:duplicate.orderId};
    await this.service.limit(user.uid,'promotion-checkout',12);
    const planId=key(body.planId), provider=body.paymentMethod||'mercadopago';
    const initial=await this.settings();
    const plan=await this.store.get('promotionPlans',planId);
    assert(initial.promotionsEnabled&&plan?.enabled,409,'PROMOTION_DISABLED','Pacote indisponível.');
    this.service.checkoutAllowed(provider,settings,initial);
    const gateway=await this.service.prepareCheckout(provider,{platform:true,config:initial});
    const orderId=id(),returnToken=id()+id();
    const order=await this.store.transaction(async tx=>{
      const again=await tx.get('orderKeys',orderKey);
      if(again)return {id:again.orderId};
      const config=await this.settings(tx),plan=await tx.get('promotionPlans',planId);
      const currentSettings={...defaults,...await tx.get('settings','public')};
      const buyer=await tx.get('profiles',user.uid);
      ready({...user,...buyer},currentSettings);
      assert(config.promotionsEnabled&&currentSettings.marketplaceEnabled&&plan?.enabled,409,'PROMOTION_DISABLED','Pacote indisponível.');
      assert(buyer?.seller||user.isAdmin,403,'SELLER_REQUIRED','Ative seu perfil de vendedor.');
      assert(plan.revision===body.planRevision&&plan.priceCents===body.expectedTotalCents,409,'PRICE_CHANGED','O pacote mudou. Abra o checkout novamente.');
      this.service.checkoutAllowed(provider,currentSettings,config);
      if(gateway.embedded&&!gateway.cryptoEmbedded)await this.service.embedded.assertCurrent(gateway,config,tx);
      if(gateway.nowCredentialId)await this.service.nowSettings.assertCurrent(gateway.nowCredentialId,tx);
      const newOrder={
        id:orderId,kind:'promotion',promotionBuyerId:user.uid,plan:{id:planId,title:plan.title,slots:plan.slots,days:plan.days},creditsUsed:0,
        productId:'promotion_'+planId,productTitle:'Promoção · '+plan.title,sellerId:user.uid,buyerId:user.uid,affiliateId:'',members:[user.uid],
        totalCents:plan.priceCents,platformCents:plan.priceCents,affiliateCents:0,sellerCents:0,saleMode:'online',inventoryState:'none',
        paymentStatus:'awaiting_checkout',fulfillment:'new',client:clientName(body.client),returnTokenHash:hash(returnToken),
        paymentProvider:gateway.provider,paymentMethod:provider,collectorId:gateway.collectorId,liveMode:gateway.liveMode,useSplit:false,
        ...(gateway.nowCredentialId?{nowCredentialId:gateway.nowCredentialId}:{}),
        ...(gateway.embedded?{embedded:true,...(gateway.cryptoEmbedded?{cryptoEmbedded:true}:{embeddedRevision:gateway.embeddedRevision})}:{}),
        createdAt:now(),updatedAt:now(),commissionCents:0,recognizedFeeCents:0,
      };
      tx.set('orders',orderId,newOrder);
      tx.set('orderKeys',orderKey,{orderId});
      this.service.audit(tx,user,'promotion.pack.ordered',orderId);
      return newOrder;
    });
    return order.id===orderId?this.service.startCheckout(order,gateway,returnToken):{id:order.id};
  }
  async requestPromotion(user,settings,productId,purchaseId){
    ready(user,settings);
    return this.store.transaction(async tx=>{
      const config=await this.settings(tx),product=await tx.get('products',key(productId)),order=await tx.get('orders',key(purchaseId));
      assert(config.promotionsEnabled,409,'PROMOTION_DISABLED','Promoções estão pausadas.');
      assert(product?.sellerId===user.uid&&product.status==='published',404,'NOT_FOUND','Escolha um anúncio seu e publicado.');
      const prior=product.promotion;
      if(prior?.state==='pending'&&prior.purchaseId===purchaseId)return {saved:true};
      assert(prior?.state!=='pending'&&!isCurrent(prior),409,'PROMOTION_EXISTS','Este anúncio já tem um destaque pendente ou vigente.');
      assert(usablePack(order)&&order.buyerId===user.uid&&order.creditsUsed<order.plan.slots,409,'PROMOTION_CREDIT','Escolha um pacote pago que ainda tenha créditos.');
      const promotion={state:'pending',purchaseId,days:order.plan.days,requestedAt:now()};
      tx.set('products',product.id,{...product,promotion});
      tx.set('orders',purchaseId,{...order,creditsUsed:order.creditsUsed+1});
      this.service.notice(tx,id(),'Destaque solicitado',product.title,['admin']);
      this.service.audit(tx,user,'promotion.requested',productId,{purchaseId});
      return {saved:true};
    });
  }
  async managePromotion(user,productId,body){
    this.service.owner(user);
    return this.store.transaction(async tx=>{
      const config=await this.settings(tx),product=await tx.get('products',key(productId));
      assert(product,404,'NOT_FOUND','Anúncio não encontrado.');
      const previous=product.promotion;
      const pack=previous?.purchaseId?await tx.get('orders',previous.purchaseId):null;
      let promotion;
      if(body.action==='grant'||body.action==='activate'){
        assert(config.promotionsEnabled&&product.status==='published',409,'PROMOTION_DISABLED','Ative a promoção e publique o anúncio antes de destacar.');
        if(body.action==='grant'){
          assert(previous?.state!=='pending'&&!isCurrent(previous),409,'PROMOTION_EXISTS','Revise o destaque atual do anúncio.');
          promotion={days:integer(body.days,1,3650),source:'admin'};
        }else{
          assert(previous?.state==='pending'||previous?.state==='paused'&&isCurrent(previous),409,'PROMOTION_STATE','Não há destaque elegível para ativar.');
          assert(!previous.purchaseId||usablePack(pack),409,'PROMOTION_CREDIT','O pacote precisa estar pago.');
          promotion={...previous};
        }
        promotion={...promotion,state:'active',activatedAt:promotion.activatedAt||now(),endsAt:promotion.endsAt||new Date(Date.now()+promotion.days*86400000).toISOString()};
      }else if(body.action==='pause'){
        assert(previous?.state==='active',409,'PROMOTION_STATE','Este anúncio não possui um destaque ativo.');
        promotion={...previous,state:'paused'};
      }else{
        assert(body.action==='reject'&&previous?.state==='pending',409,'PROMOTION_STATE','Escolha uma solicitação pendente para recusar.');
        promotion={...previous,state:'rejected'};
        if(pack&&pack.creditsUsed>0)tx.set('orders',pack.id,{...pack,creditsUsed:pack.creditsUsed-1});
      }
      tx.set('products',productId,{...product,promotion});
      this.service.audit(tx,user,'promotion.'+body.action,productId);
      return {saved:true};
    });
  }
  async decorateListings(products){
    const config=await this.settings();
    const results=products.map(product=>this.service.publicProduct(product));
    if(!config.promotionsEnabled)return results;
    const candidates=products.filter(product=>product.stock>0&&product.promotion?.state==='active'&&isCurrent(product.promotion));
    const purchases=await Promise.all([...new Set(candidates.map(product=>product.promotion.purchaseId).filter(Boolean))].map(async purchase=>[purchase,await this.store.get('orders',purchase)]));
    const orders=new Map(purchases);
    const featured=new Set(candidates.filter(product=>product.promotion.source==='admin'||usablePack(orders.get(product.promotion.purchaseId))).map(product=>product.id));
    return results.map(product=>({...product,sponsored:featured.has(product.id)}));
  }
  async inviteLink(user,settings){
    ready(user,settings);
    assert(user.emailVerified,403,'EMAIL_REQUIRED','Confirme seu e-mail antes de convidar.');
    const claim=await this.store.transaction(async tx=>{
      const program=await this.settings(tx);
      assert(program.invitesEnabled,409,'INVITES_DISABLED','O programa de convites está pausado.');
      const existing=await tx.get('inviteOwners',user.uid);
      if(existing)return existing;
      const code=id();
      tx.set('inviteOwners',user.uid,{code});
      tx.set('inviteCodes',code,{inviterId:user.uid,createdAt:now()});
      return {code};
    });
    return {code:claim.code};
  }
  async attributeInvite(tx,profile,code){
    if(!/^[\w-]{24}$/.test(code||''))return;
    const [settings,invite]=await Promise.all([this.settings(tx),tx.get('inviteCodes',code)]);
    if(!settings.invitesEnabled||!invite||invite.inviterId===profile.uid)return;
    const inviter=await tx.get('profiles',invite.inviterId);
    if(inviter?.status!=='active'||!inviter.completed)return;
    tx.set('invitationRewards',profile.uid,{inviterId:invite.inviterId,inviteeId:profile.uid,amountCents:settings.inviteRewardCents,state:'pending',createdAt:now()});
  }
  async manageReward(user,inviteeId,body){
    this.service.owner(user);
    const uid=key(inviteeId);
    if(body.action==='approve'){
      const account=await this.service.auth.getUser(uid).catch(()=>null);
      assert(account?.emailVerified&&!account.disabled,409,'INVITEE_EMAIL','O convidado precisa confirmar o e-mail.');
    }
    return this.store.transaction(async tx=>{
      const reward=await tx.get('invitationRewards',uid);
      assert(reward,404,'NOT_FOUND','Convite não encontrado.');
      const invitee=await tx.get('profiles',reward.inviteeId),inviter=await tx.get('profiles',reward.inviterId);
      let updated;
      if(body.action==='approve'){
        assert(reward.state==='pending'&&invitee?.completed&&invitee.status==='active'&&inviter?.status==='active',409,'INVITEE_PROFILE','O convidado precisa ter cadastro completo e as duas contas devem estar ativas.');
        updated={...reward,state:'approved',approvedAt:now()};
      }else if(body.action==='reject'){
        assert(reward.state==='pending',409,'REWARD_STATE','Somente convites em análise podem ser recusados.');
        updated={...reward,state:'rejected'};
      }else{
        assert(body.action==='paid'&&reward.state==='approved',409,'REWARD_STATE','Somente recompensas aprovadas podem ter repasse registrado.');
        const config=await this.settings(tx);
        assert(!reward.pendingPixId&&!config.mpPayoutsEnabled,409,'PAYOUT_PENDING','Use o fluxo de repasse Mercado Pago para este convite.');
        updated={...reward,state:'paid',paidAt:now(),paymentReference:text(body.reference,5,180)};
      }
      tx.set('invitationRewards',uid,updated);
      this.service.audit(tx,user,'invite.'+body.action,uid);
      this.service.notice(tx,id(),'Convite atualizado','Consulte o status da recompensa em Convidar e ganhar.',[reward.inviterId]);
      return {saved:true};
    });
  }
  async launchOrder(user,orderId){
    const order=await this.store.get('orders',key(orderId));
    assert(order?.buyerId===user.uid&&['pending','awaiting_checkout'].includes(order.paymentStatus)&&trustedCheckout(order.checkoutUrl,order.paymentProvider),404,'NOT_FOUND','Checkout indisponível.');
    const token=id()+id();
    await this.store.set('checkoutLinks',hash(token),{orderId,expiresAt:Date.now()+5*60000});
    const url=new URL('/api/checkout/redirect',this.service.env.APP_URL);
    url.searchParams.set('token',token);
    return {url:url.href};
  }
  async followCheckout(token){
    const link=await this.store.get('checkoutLinks',hash(text(token,48,48)));
    assert(link&&link.expiresAt>Date.now(),404,'NOT_FOUND','Abra o checkout novamente em Meus pedidos.');
    const order=await this.store.get('orders',link.orderId);
    assert(order&&['pending','awaiting_checkout'].includes(order.paymentStatus)&&trustedCheckout(order.checkoutUrl,order.paymentProvider),404,'NOT_FOUND','Checkout indisponível.');
    return {redirect:order.checkoutUrl};
  }
}
