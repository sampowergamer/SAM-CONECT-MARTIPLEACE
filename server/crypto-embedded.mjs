import {orderPhoto} from './order-photo.mjs';
import {randomUUID} from 'node:crypto';
import {AppError,assert,hash,integer,key,now,ready,text} from './domain.mjs';
import {cryptoCode} from './nowpayments.mjs';

// A mesma sessão segura do checkout SAM é reutilizada. A carteira e a cotação vêm exclusivamente do provedor.
export class CryptoEmbedded {
  constructor(service){this.service=service;this.store=service.store;}
  async allowed(order,config,store=this.store){
    assert(config.nowPaymentsEnabled,409,'PAYMENT_METHOD','Criptomoedas estão desativadas.');
    if(order.collectionMode==='central'||order.central)assert(config.centralCollection&&config.nowCentralCollection,409,'NOW_CENTRAL','Recebimento central em cripto está desativado.');
    await this.service.nowSettings.assertCurrent(order.nowCredentialId,store);
  }
  async view(order,buyer,payment=null){
    const cfg=await this.service.commerce.settings(),settings=await this.service.settings();
    const connection=await this.service.nowSettings.current();
    const canPay=order.paymentStatus==='awaiting_checkout'&&!order.embeddedAttemptId&&cfg.nowPaymentsEnabled
      &&(order.collectionMode!=='central'||cfg.centralCollection&&cfg.nowCentralCollection)&&connection.configured&&connection.credentialId===order.nowCredentialId&&!settings.maintenance;
    let currencies=[],currencyIssue='';
    if(order.paymentStatus==='awaiting_checkout'&&!order.embeddedAttemptId&&!canPay){
      if(settings.maintenance)currencyIssue='NOW_MAINTENANCE';
      else if(!cfg.nowPaymentsEnabled)currencyIssue='NOW_DISABLED';
      else if(order.collectionMode==='central'&&!(cfg.centralCollection&&cfg.nowCentralCollection))currencyIssue='NOW_CENTRAL';
      else if(!connection.configured)currencyIssue='NOW_SETUP';
      else if(connection.credentialId!==order.nowCredentialId)currencyIssue='CONFIG_CHANGED';
    }
    if(canPay){
      try{currencies=await (await this.service.nowSettings.gateway(order.nowCredentialId)).currencies();}
      catch(error){currencyIssue=error instanceof AppError?error.code:'NOW_CONNECTION';}
    }
    return {id:order.id,title:order.productTitle,productImage:await orderPhoto(this.store,order),kind:order.kind||'product',totalCents:order.totalCents,status:order.paymentStatus,client:order.client,brand:settings.brand,
      provider:'nowpayments',methods:canPay?['crypto']:[],currencies,currencyIssue,canPay,canCancel:order.paymentStatus==='awaiting_checkout'&&!order.embeddedAttemptId,
      review:!!order.checkoutError||!!order.cryptoReview||!!order.embeddedAttemptId&&!order.paymentId&&!order.nowDirectPaymentId,
      crypto:order.paymentStatus==='pending'?payment?.nowInstructions||null:null};
  }
  async read(order,buyer){
    await this.service.limit(order.buyerId,'crypto-read',12);
    let payment=null;const pid=order.nowDirectPaymentId||order.paymentId;
    if(pid){const gateway=await this.service.nowSettings.gateway(order.nowCredentialId);payment=await gateway.payment(order,pid);order=await this.service.settle(order.id,payment,'nowpayments');}
    return this.view(order,buyer,payment);
  }
  async pay(order,buyer,form){
    await this.service.limit(order.buyerId,'crypto-pay',8);
    assert(order.cryptoEmbedded&&order.paymentStatus==='awaiting_checkout'&&!order.embeddedAttemptId,409,'PAYMENT_STARTED','O pagamento já foi iniciado. Consulte sua situação.');
    const currency=cryptoCode(form?.currency);
    assert(currency,400,'NOW_CURRENCY','Escolha a moeda e rede disponíveis.');
    const gateway=await this.service.nowSettings.gateway(order.nowCredentialId),currencies=await gateway.currencies();
    const selected=currencies.find(c=>c.code===currency);
    assert(selected,409,'NOW_CURRENCY','Moeda não disponível para esta conta.');
    const attempt=randomUUID();
    const current=await this.store.transaction(async tx=>{
      const fresh=await tx.get('orders',order.id),profile=await tx.get('profiles',order.buyerId),settings=await this.service.settings(tx),config=await this.service.commerce.settings(tx);
      ready(profile,settings);
      assert(fresh?.cryptoEmbedded&&fresh.paymentStatus==='awaiting_checkout'&&!fresh.embeddedAttemptId&&fresh.totalCents===order.totalCents,409,'PAYMENT_STARTED','O pagamento já foi iniciado.');
      await this.allowed(fresh,config,tx);
      if(fresh.kind==='promotion')assert(config.promotionsEnabled,409,'PROMOTION_DISABLED','Promoções desativadas.');
      else{
        const product=await tx.get('products',fresh.productId),seller=await tx.get('profiles',fresh.sellerId);
        assert(settings.marketplaceEnabled&&product?.status==='published'&&seller?.status==='active',409,'UNAVAILABLE','Anúncio indisponível.');
      }
      const next={...fresh,embeddedAttemptId:attempt,nowPayCurrency:currency,nowPayNetwork:selected.network,nowPayNetworkKnown:selected.networkKnown!==false,nowRequiresMemo:selected.requiresMemo===true,updatedAt:now()};
      tx.set('orders',fresh.id,next);return next;
    });
    let pid;
    try{
      pid=await gateway.createEmbedded(current,currency);
    }catch(error){
      await this.store.transaction(async tx=>{
        const fresh=await tx.get('orders',order.id);
        if(fresh.embeddedAttemptId!==attempt||fresh.paymentId||fresh.nowDirectPaymentId)return;
        if(error instanceof AppError&&error.code==='NOW_DIRECT_REJECTED'){
          const {embeddedAttemptId,nowPayCurrency,nowPayNetwork,nowPayNetworkKnown,nowRequiresMemo,...remaining}=fresh;
          tx.set('orders',fresh.id,{...remaining,updatedAt:now()});
        }else tx.set('orders',fresh.id,{...fresh,checkoutError:true,updatedAt:now()});
      });
      if(error instanceof AppError&&error.code==='NOW_DIRECT_REJECTED')throw error;
      throw new AppError(502,'PAYMENT_REVIEW','Não foi possível confirmar a criação. Não gere outro pagamento; consulte o pedido.');
    }
    const saved=await this.store.transaction(async tx=>{
      const fresh=await tx.get('orders',order.id);
      assert(fresh.embeddedAttemptId===attempt&&(!fresh.paymentId||fresh.paymentId===pid)&&(!fresh.nowDirectPaymentId||fresh.nowDirectPaymentId===pid),409,'PAYMENT_REFERENCE','A cobrança precisa de revisão.');
      const next={...fresh,nowDirectPaymentId:pid,updatedAt:now()};tx.set('orders',fresh.id,next);return next;
    });
    // Mesmo se a próxima consulta falhar, o identificador permanece para a recuperação.
    const payment=await gateway.payment(saved,pid);
    const settled=await this.service.settle(saved.id,payment,'nowpayments');
    return this.view(settled,buyer,payment);
  }
  async reconcile(user,orderId,body){
    this.service.owner(user,true);await this.service.limit(user.uid,'crypto-reconcile',8);
    const netCents=integer(body.netCents,0),fundedCents=integer(body.fundedCents,0);
    const reference=text(body.reference,5,180);
    assert(body.confirmed===true,400,'NOW_SETTLEMENT','Confirme a conversão, depósito e valor disponível para repasses.');
    const referenceId=hash('now-brl:'+reference.toLowerCase().replace(/\s+/g,''));
    return this.store.transaction(async tx=>{
      const o=await tx.get('orders',key(orderId)),other=await tx.get('cryptoSettlementRefs',referenceId);
      assert(o?.paymentProvider==='nowpayments'&&o.cryptoEmbedded&&o.paymentStatus==='paid'&&o.liveMode===true&&Number(o.nowFinancial?.outcomeAmount)>0,409,'NOW_SETTLEMENT','Confirme primeiro a liquidação da cobrança pela NOWPayments.');
      assert(!o.nowSettlement&&!other,409,'NOW_SETTLEMENT','Este pedido ou comprovante já foi conciliado.');
      assert(!o.sellerPaidCents,409,'NOW_SETTLEMENT','Já existe repasse deste pedido.');
      const due=(o.collectionMode==='central'?o.sellerCents:0)+(o.affiliateCents||0);
      assert(fundedCents>=due,409,'NOW_SETTLEMENT_BALANCE','O saldo em reais precisa cobrir os valores combinados com vendedor e afiliado. Complemente a diferença pela plataforma.');
      const settlement={netCents,fundedCents,reference,recordedAt:now(),actor:user.uid};
      const next={...o,nowSettlement:settlement,fundsReleased:true,updatedAt:now()};
      tx.set('orders',o.id,next);tx.set('cryptoSettlementRefs',referenceId,{orderId:o.id});
      this.service.audit(tx,user,'crypto.brl.reconciled',o.id,{netCents,fundedCents});return {saved:true};
    });
  }
}
