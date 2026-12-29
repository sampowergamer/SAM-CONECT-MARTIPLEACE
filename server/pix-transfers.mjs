import {AppError,assert,hash,id,integer,key,now,readProviderEvent,ready,seal,text,unseal} from './domain.mjs';

const sources=new Map([
  ['bonus',{table:'teamBonuses',recipient:'recipientId'}],
  ['invite',{table:'invitationRewards',recipient:'inviterId'}],
  ['commission',{table:'commissions',recipient:'affiliateId'}],
  ['seller',{table:'orders',recipient:'sellerId'}],
]);
const busyStates=new Set(['submitting','pending','review']);
const centralReady=order=>order?.collectionMode==='central'&&order.liveMode===true&&order.paymentStatus==='paid'&&order.fundsReleased===true&&order.fulfillment==='completed'&&!order.needsAttention&&(order.paymentProvider==='nowpayments'?order.nowSettlement?.fundedCents:order.providerNetCents)>=order.sellerCents+order.affiliateCents;
const cryptoReady=order=>order?.cryptoEmbedded&&order.paymentProvider==='nowpayments'&&order.paymentStatus==='paid'&&order.fundsReleased===true&&order.nowSettlement?.fundedCents>=order.affiliateCents&&!order.needsAttention;
function available(kind,source,order){
  if(kind==='seller')return centralReady(source)?Math.max(0,source.sellerCents-(source.sellerPaidCents||0)):0;
  if(source.centralCollection&&!centralReady(order))return 0;
  if(source.cryptoCollection&&!source.centralCollection&&!cryptoReady(order))return 0;
  if(kind==='bonus')return ['approved','paid'].includes(source.state)?Math.max(0,source.amountCents-(source.paidCents||0)):0;
  if(kind==='invite')return source.state==='approved'?source.amountCents:0;
  if(source.paymentStatus&&!['paid','partially_refunded'].includes(source.paymentStatus))return 0;
  return Math.max(0,source.earnedCents-(source.paidCents||0));
}

function pixKey(input){
  const type=input.type;
  let value=text(input.value,3,150);
  if(type==='CPF'||type==='CNPJ'){
    value=value.replace(/[.\s/-]/g,'');
    assert((type==='CPF'?/^\d{11}$/:/^[A-Z0-9]{12}\d{2}$/i).test(value),400,'PIX_KEY','Confira o documento cadastrado como chave Pix.');
    value=value.toUpperCase();
  }else if(type==='PHONE'){
    value=value.replace(/[()\s-]/g,'');
    if(/^\d{10,11}$/.test(value))value='+55'+value;
    assert(/^\+55\d{10,11}$/.test(value),400,'PIX_KEY','Informe o telefone da chave Pix com DDD.');
  }else if(type==='EMAIL'){
    assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),400,'PIX_KEY','Confira o e-mail cadastrado como chave Pix.');
  }else{
    assert(type==='PIX_CODE'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value),400,'PIX_KEY','Confira a chave Pix aleatória.');
  }
  return {type,value,mask:'•••• '+value.slice(-4)};
}

const safeDestination=value=>value?{type:value.type,mask:value.mask,revision:value.revision}:null;
const safeTransfer=({callbackHash,actorId,...safe})=>safe;

export class PixTransfers {
  constructor(service,gateway){this.service=service;this.gateway=gateway;this.store=service.store;}
  async destination(user){return {destination:safeDestination(await this.store.get('privatePixDestinations',user.uid))};}
  async saveDestination(user,settings,body){
    ready(user,settings);
    assert(user.emailVerified,403,'EMAIL_REQUIRED','Confirme seu e-mail para cadastrar sua chave Pix.');
    await this.service.limit(user.uid,'pix-destination',6);
    const {value,type,mask}=pixKey(body);
    const encrypted=seal({value,type},this.service.env.TOKEN_ENCRYPTION_KEY);
    return this.store.transaction(async tx=>{
      const profile=await tx.get('profiles',user.uid),current=await tx.get('privatePixDestinations',user.uid);
      ready(profile,settings);
      assert((current?.revision||0)===body.expectedRevision,409,'CONFIG_CHANGED','A chave Pix mudou. Reabra o formulário.');
      const destination={encrypted,type,mask,revision:(current?.revision||0)+1,updatedAt:now()};
      tx.set('privatePixDestinations',user.uid,destination);
      this.service.audit(tx,user,'pix.destination.changed',user.uid,{type});
      return {destination:safeDestination(destination)};
    });
  }
  async source(store,kind,targetId){
    const definition=sources.get(kind);
    assert(definition,400,'PAYOUT_TYPE','Tipo de repasse inválido.');
    const source=await store.get(definition.table,key(targetId));
    assert(source,404,'NOT_FOUND','Comissão ou recompensa não encontrada.');
    if(kind==='seller')assert(source.collectionMode==='central',409,'PAYOUT_TYPE','Este pedido não pertence ao recebimento centralizado.');
    const order=kind==='commission'&&(source.centralCollection||source.cryptoCollection)?await store.get('orders',source.orderId):null;
    return {table:definition.table,source,recipientId:source[definition.recipient],order};
  }
  async preview(user,kind,targetId){
    this.service.owner(user);
    const {source,recipientId,order}=await this.source(this.store,kind,targetId);
    const transferId=source.pendingPixId||source.lastPixId;
    const [profile,destination,transfer,settings]=await Promise.all([
      this.store.get('profiles',recipientId),this.store.get('privatePixDestinations',recipientId),
      transferId?this.store.get('pixTransfers',transferId):null,this.service.commerce.settings(),
    ]);
    return {
      kind,targetId,recipientName:profile?.fullName||'',
      availableCents:available(kind,source,order),destination:safeDestination(destination),
      blockedReason:(kind==='seller'||source.centralCollection)&&!centralReady(kind==='seller'?source:order)?'Repasse bloqueado até pagamento integral confirmado, saldo liberado, entrega concluída e valor líquido suficiente. Confira eventuais estornos ou contestações.':source.cryptoCollection&&!cryptoReady(order)?'Aguarde a conversão e o saldo em reais registrado no ADM.':'',
      locked:Boolean(source.pendingPixId),programEnabled:settings.mpPayoutsEnabled,
      enabled:settings.mpPayoutsEnabled&&this.gateway.configured(),
      transfer:transfer?safeTransfer(transfer):null,
    };
  }
  async list(user,cursor=''){
    this.service.owner(user);
    const {items,nextCursor}=await this.store.list('pixTransfers',[],cursor);
    return {items:items.map(safeTransfer),nextCursor};
  }
  async create(user,body,idem){
    this.service.owner(user,true);
    const idemId=this.service.orderKey(user,idem,'pix:');
    const prior=await this.store.get('pixTransferKeys',idemId);
    if(prior)return safeTransfer(await this.store.get('pixTransfers',prior.transferId));
    await this.service.limit(user.uid,'pix-send',12);
    assert(this.gateway.configured(),409,'MP_PAYOUT_SETUP','Configure a aplicação Payouts do Mercado Pago na Netlify.');
    const transferId=id(),callbackToken=id()+id();
    const {kind,targetId}=body;
    const amountCents=integer(body.amountCents,1);
    // Atualiza o pagamento diretamente no provedor antes de autorizar uma saída.
    const initial=await this.source(this.store,kind,targetId);
    if(kind==='seller'||initial.source.centralCollection||initial.source.cryptoCollection)await this.service.syncOrder(kind==='seller'?targetId:initial.source.orderId);
    const reservation=await this.store.transaction(async tx=>{
      const again=await tx.get('pixTransferKeys',idemId);
      if(again)return {existing:await tx.get('pixTransfers',again.transferId)};
      const config=await this.service.commerce.settings(tx);
      const {table,source,recipientId,order}=await this.source(tx,kind,targetId);
      const recipient=await tx.get('profiles',recipientId),destination=await tx.get('privatePixDestinations',recipientId);
      assert(config.mpPayoutsEnabled,409,'PAYOUTS_DISABLED','Ative os repasses Mercado Pago no ADM.');
      assert(recipient?.status==='active',409,'PAYOUT_RECIPIENT','O beneficiário precisa estar com a conta ativa.');
      assert(destination,409,'PIX_DESTINATION','O beneficiário precisa cadastrar a chave Pix no perfil.');
      assert(destination.revision===body.expectedDestinationRevision,409,'PIX_CHANGED','A chave do beneficiário mudou. Revise o repasse.');
      assert(!source.pendingPixId,409,'PAYOUT_PENDING','Já existe um Pix aguardando confirmação.');
      const balance=available(kind,source,order);
      assert(balance===body.expectedAvailableCents&&amountCents<=balance&&(kind!=='invite'||amountCents===balance),
        409,'BALANCE','O valor disponível mudou. Confira o saldo antes de enviar.');
      const snapshot=unseal(destination.encrypted,this.service.env.TOKEN_ENCRYPTION_KEY);
      const transfer={
        id:transferId,kind,targetId,recipientId,recipientName:recipient.fullName||'',amountCents,
        maskedKey:destination.mask,keyType:destination.type,reference:'SAM-'+transferId,
        state:'submitting',appliedCents:0,callbackHash:hash(callbackToken),actorId:user.uid,createdAt:now(),updatedAt:now(),
      };
      tx.set('pixTransfers',transferId,transfer);
      tx.set('pixTransferKeys',idemId,{transferId});
      tx.set(table,targetId,{...source,pendingPixId:transferId,lastPixId:transferId});
      this.service.audit(tx,user,'pix.requested',transferId,{kind,targetId,amountCents});
      return {transfer,snapshot};
    });
    if(reservation.existing)return safeTransfer(reservation.existing);
    const {transfer,snapshot}=reservation;
    try{
      const callback=new URL('/api/webhooks/mercadopago-payouts',this.service.env.APP_URL);
      callback.search=new URLSearchParams({ref:transfer.id,token:callbackToken});
      const identifiers=await this.gateway.create(transfer,snapshot,callback.href);
      const saved=await this.store.transaction(async tx=>{
        const current=await tx.get('pixTransfers',transfer.id);
        if(current.state!=='submitting')return current;
        const next={...current,...identifiers,state:'pending',updatedAt:now()};
        tx.set('pixTransfers',transfer.id,next);
        return next;
      });
      return safeTransfer(saved);
    }catch(error){
      const declined=error instanceof AppError&&error.code==='MP_PAYOUT_REJECTED';
      await this.submissionError(transfer.id,declined);
      if(declined)throw error;
      throw new AppError(502,'PAYOUT_REVIEW','O repasse ficou em revisão. Consulte a transferência antes de fazer outro envio.');
    }
  }
  async submissionError(id,declined){
    return this.store.transaction(async tx=>{
      const current=await tx.get('pixTransfers',id);
      if(current.state!=='submitting')return current;
      const {table,source}=await this.source(tx,current.kind,current.targetId);
      if(declined&&source.pendingPixId===id)tx.set(table,source.id,{...source,pendingPixId:''});
      const next={...current,state:declined?'rejected':'review',reason:declined?'request_rejected':'unconfirmed',updatedAt:now()};
      tx.set('pixTransfers',id,next);
      return next;
    });
  }
  async sync(user,id,body){
    this.service.owner(user);
    await this.service.limit(user.uid,'pix-sync',20);
    const transfer=await this.store.get('pixTransfers',key(id));
    assert(transfer,404,'NOT_FOUND','Repasse não encontrado.');
    const status=await this.gateway.status(transfer,transfer.batchId||body.batchId,transfer.transactionId||body.transactionId);
    return safeTransfer(await this.update(transfer.id,status));
  }
  async webhook(request,url){
    const id=url.searchParams.get('ref'),token=url.searchParams.get('token')||'';
    assert(/^[\w-]{24}$/.test(id||'')&&/^[\w-]{48}$/.test(token),401,'WEBHOOK_SIGNATURE','Notificação inválida.');
    const transfer=await this.store.get('pixTransfers',id);
    assert(transfer?.callbackHash===hash(token),401,'WEBHOOK_SIGNATURE','Notificação inválida.');
    const event=await readProviderEvent(request);
    assert(event.external_reference===transfer.reference&&event.payout?.external_reference===transfer.reference,409,'MP_PAYOUT_REFERENCE','A notificação não corresponde ao repasse.');
    const canonical=await this.gateway.status(transfer,event.payout.id,event.id);
    await this.update(id,canonical);
    return {received:true};
  }
  async update(id,status){
    return this.store.transaction(async tx=>{
      const current=await tx.get('pixTransfers',id);
      assert((!current.batchId||current.batchId===status.batchId)&&(!current.transactionId||current.transactionId===status.transactionId),
        409,'MP_PAYOUT_REFERENCE','A transferência não corresponde ao repasse.');
      if(Date.parse(current.providerUpdatedAt)>Date.parse(status.providerUpdatedAt)||current.state==='refunded')return current;
      if(current.state===status.state&&current.providerUpdatedAt===status.providerUpdatedAt)return current;
      if(current.appliedCents&&['pending','rejected'].includes(status.state))return current;
      const {table,source}=await this.source(tx,current.kind,current.targetId);
      const applied= status.state==='credited'?current.amountCents:status.state==='refunded'?0:current.appliedCents;
      const difference=applied-current.appliedCents;
      const updatedSource={...source,updatedAt:now()};
      if(!busyStates.has(status.state)&&source.pendingPixId===id)updatedSource.pendingPixId='';
      if(current.kind==='seller'&&difference)updatedSource.sellerPaidCents=(source.sellerPaidCents||0)+difference;
      if(current.kind==='bonus'&&difference){updatedSource.paidCents=(source.paidCents||0)+difference;updatedSource.state=updatedSource.paidCents>=source.amountCents?'paid':'approved';}
      if(current.kind==='commission'&&difference)updatedSource.paidCents=(source.paidCents||0)+difference;
      if(current.kind==='invite'&&difference>0&&source.state==='approved'){
        Object.assign(updatedSource,{state:'paid',pixPaidId:id,paidAt:now(),paymentReference:status.transactionId});
      }else if(current.kind==='invite'&&difference<0&&source.pixPaidId===id){
        Object.assign(updatedSource,{state:'approved',pixPaidId:'',paidAt:null,paymentReference:''});
      }
      tx.set(table,source.id,updatedSource);
      const next={...current,...status,appliedCents:applied,updatedAt:now()};
      tx.set('pixTransfers',id,next);
      if(difference){
        const caption=difference>0?'Pix creditado':'Pix devolvido';
        this.service.notice(tx,hash(id+status.state),caption,'Confira o repasse pelo Mercado Pago.',[current.recipientId,'admin']);
      }
      return next;
    });
  }
}
