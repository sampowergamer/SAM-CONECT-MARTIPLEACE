import {createPrivateKey,sign} from 'node:crypto';
import {AppError,assert} from './domain.mjs';

const payoutId=value=>/^POP[A-Za-z0-9]{10,50}$/.test(value||'');
const transactionId=value=>/^TOP[A-Za-z0-9]{10,50}$/.test(value||'');
const matchesAmount=(amount,cents)=>amount?.currency==='BRL'&&Math.round(Number(amount.value)*100)===cents;

export class MercadoPagoPayouts {
  constructor(env,fetcher=fetch){this.env=env;this.fetcher=fetcher;}
  privateKey(){
    const encoded=this.env.MP_PAYOUT_PRIVATE_KEY_BASE64;
    if(!encoded)return null;
    try{
      const key=createPrivateKey(Buffer.from(encoded,'base64'));
      return key.asymmetricKeyType==='ed25519'?key:null;
    }catch{return null;}
  }
  configured(){
    return /^APP_USR[-_]/.test(this.env.MP_PAYOUT_ACCESS_TOKEN||'')&&Boolean(this.privateKey());
  }
  async request(path,{body,reference}={}){
    const token=this.env.MP_PAYOUT_ACCESS_TOKEN;
    const key=body&&this.privateKey();
    assert(/^APP_USR[-_]/.test(token||'')&&(!body||key),409,'MP_PAYOUT_SETUP','Configure a aplicação Payouts e a chave de produção na Netlify.');
    const raw=body?JSON.stringify(body):undefined;
    const headers={'Content-Type':'application/json',Authorization:'Bearer '+token,'X-test-token':'false'};
    if(raw){
      headers['X-Idempotency-Key']=reference;
      headers['X-enforce-signature']='true';
      headers['X-signature']=sign(null,Buffer.from(raw),key).toString('base64');
    }
    let response;
    try{
      response=await this.fetcher('https://api.mercadopago.com'+path,{
        method:raw?'POST':'GET',headers,body:raw,redirect:'error',signal:AbortSignal.timeout(12000),
      });
    }catch{throw new AppError(502,'MP_PAYOUT_CONNECTION','Confira o status do repasse antes de tentar um novo envio.');}
    if(!response.ok){
      if(raw&&[400,401,403,422].includes(response.status))
        throw new AppError(422,'MP_PAYOUT_REJECTED','O Mercado Pago recusou o envio. Confira a aplicação Payouts, a assinatura e os dados do Pix.');
      throw new AppError(502,'MP_PAYOUT_CONNECTION','Não foi possível confirmar a operação com o Mercado Pago.');
    }
    return response.json();
  }
  async create(transfer,destination,callback){
    const description=transfer.kind==='invite'?'Recompensa por convite':transfer.kind==='seller'?'Repasse de venda':'Comissao de afiliado';
    const response=await this.request('/v1/payouts',{reference:transfer.reference,body:{
      external_reference:transfer.reference,description,config:{notification_url:callback},
      transactions:[{
        description,type:'pix',pix:{type:destination.type,chave:destination.value},
        amount:{currency:'BRL',value:transfer.amountCents/100},external_reference:transfer.reference,
      }],
    }});
    const transaction=response.transactions?.[0];
    assert(response.external_reference===transfer.reference&&payoutId(response.id)&&response.transactions?.length===1
      &&transactionId(transaction?.id)&&transaction.external_reference===transfer.reference&&matchesAmount(transaction.amount,transfer.amountCents),
      409,'MP_PAYOUT_REFERENCE','A resposta do Mercado Pago precisa ser conferida.');
    return {batchId:response.id,transactionId:transaction.id};
  }
  async status(transfer,batchId,txId){
    assert(payoutId(batchId)&&transactionId(txId),400,'MP_PAYOUT_ID','Informe os identificadores do lote e da transação no Mercado Pago.');
    assert((!transfer.batchId||transfer.batchId===batchId)&&(!transfer.transactionId||transfer.transactionId===txId),409,'MP_PAYOUT_REFERENCE','A transferência não corresponde ao repasse.');
    const response=await this.request('/v1/payouts/'+batchId+'/transactions/'+txId);
    assert(response.id===txId&&response.external_reference===transfer.reference&&matchesAmount(response.amount,transfer.amountCents),
      409,'MP_PAYOUT_REFERENCE','A transferência não corresponde à referência e ao valor do repasse.');
    assert(Number.isFinite(Date.parse(response.last_update_date)),409,'MP_PAYOUT_DATE','A transferência está sem data válida de atualização.');
    const {status,status_detail:detail}=response;
    let state='pending';
    if(status==='success'&&detail==='accredited'||status==='processed'&&detail==='approved')state='credited';
    else if(status==='refunded'&&detail==='refunded')state='refunded';
    else if(detail==='partially_refunded')state='review';
    else if(status==='rejected'||status==='canceled'||status==='error'&&['invalid_chave_pix','missing_pix_alias','incomplete_recipient_data'].includes(detail))state='rejected';
    else if(status==='error')state='review';
    const reason=['insufficient_funds','invalid_chave_pix','partially_refunded','missing_pix_alias'].includes(detail)?detail:'';
    return {batchId,transactionId:txId,state,reason,providerUpdatedAt:response.last_update_date};
  }
}
