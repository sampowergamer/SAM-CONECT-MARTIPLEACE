import {NowPaymentsSDK} from '@nowpaymentsio/nowpayments-sdk-nodejs';
import {AppError,assert,readProviderEvent} from './domain.mjs';

const paymentId=value=>/^\d{1,22}$/.test(String(value??''))?String(value):'';
const rawStates=new Map([
  ['waiting','pending'],['confirming','pending'],['confirmed','pending'],['sending','pending'],
  ['partially_paid','pending'],['finished','approved'],['failed','rejected'],['expired','cancelled'],['refunded','refunded'],
]);

export class NowPayments {
  constructor(env,client){this.env=env;this.client=client;}
  configured(){return Boolean(this.env.NOWPAYMENTS_API_KEY?.trim()&&this.env.NOWPAYMENTS_IPN_SECRET?.trim());}
  api(){
    assert(this.configured(),409,'NOW_SETUP','Configure a chave de API e o segredo de notificação da NOWPayments.');
    this.client??=new NowPaymentsSDK({
      apiKey:this.env.NOWPAYMENTS_API_KEY,
      ipnSecret:this.env.NOWPAYMENTS_IPN_SECRET,
      timeoutMs:10000,
      autoVerifyPayouts:false,
      fetch:(url,options)=>fetch(url,{...options,redirect:'error'}),
    });
    return this.client;
  }
  async check(){
    try{
      const coins=await this.api().getMerchantCurrencies();
      assert(coins.length,409,'NOW_CURRENCIES','Ative pelo menos uma moeda no painel NOWPayments.');
    }catch(error){
      if(error instanceof AppError)throw error;
      throw new AppError(502,'NOW_CONNECTION','A NOWPayments não aceitou a consulta. Confira a chave e as moedas habilitadas.');
    }
  }
  async checkout(order,returnToken){
    const returnUrl=new URL('/retorno.html',this.env.APP_URL);
    returnUrl.search=new URLSearchParams({order:order.id,token:returnToken});
    let session;
    try{
      session=await this.api().createCheckout({
        amount:order.totalCents/100,currency:'brl',orderId:order.id,description:order.productTitle,
        ipnCallbackUrl:new URL('/api/webhooks/nowpayments',this.env.APP_URL).href,
        successUrl:returnUrl.href,cancelUrl:returnUrl.href,partiallyPaidUrl:returnUrl.href,
      });
    }catch(error){
      if(error.type==='api'&&[400,401,403,422].includes(error.httpStatus))
        throw new AppError(422,'NOW_CHECKOUT_REJECTED','A NOWPayments recusou esta fatura. Escolha outro meio ou tente em instantes.');
      throw error;
    }
    const invoiceId=paymentId(session.id);
    let url;
    try{url=new URL(session.invoice_url);}catch{}
    assert(invoiceId&&url?.protocol==='https:'&&['nowpayments.io','www.nowpayments.io'].includes(url.hostname)
      &&!url.username&&!url.password&&!url.port&&/^\/payment\/?$/.test(url.pathname)&&url.searchParams.get('iid')===invoiceId,
      502,'NOW_INVOICE','A NOWPayments não retornou uma fatura válida.');
    assert(session.order_id===order.id&&session.price_currency?.toLowerCase()==='brl'&&Math.round(Number(session.price_amount)*100)===order.totalCents,
      502,'NOW_INVOICE','A fatura não corresponde ao valor do pedido.');
    return {checkoutUrl:url.href,nowInvoiceId:invoiceId};
  }
  async webhook(request){
    const body=await readProviderEvent(request);
    assert(this.api().verifyWebhookSignature(body,request.headers.get('x-nowpayments-sig')||''),401,'WEBHOOK_SIGNATURE','Assinatura inválida.');
    if(!body.order_id||!body.payment_id)return null;
    const id=paymentId(body.payment_id);
    assert(id,400,'PAYMENT_REFERENCE','Identificador de pagamento inválido.');
    return {orderId:body.order_id,id,invoiceId:paymentId(body.invoice_id)};
  }
  async payment(order,id=order.paymentId,notifiedInvoice=''){
    if(!id)return null;
    assert(paymentId(id)&&order.nowInvoiceId,409,'PAYMENT_REFERENCE','Fatura do pedido indisponível.');
    let payment;
    try{payment=await this.api().getPaymentStatus(id);}
    catch{throw new AppError(502,'NOW_CONNECTION','Não foi possível consultar a NOWPayments. Tente novamente em instantes.');}
    assert(paymentId(payment.payment_id)===id&&payment.order_id===order.id,409,'PAYMENT_REFERENCE','O pagamento não corresponde ao pedido.');
    const invoice=paymentId(payment.invoice_id);
    assert((!invoice||invoice===order.nowInvoiceId)&&(!notifiedInvoice||notifiedInvoice===order.nowInvoiceId),409,'PAYMENT_REFERENCE','A fatura não corresponde ao pedido.');
    assert(payment.price_currency?.toLowerCase()==='brl'&&Math.round(Number(payment.price_amount)*100)===order.totalCents,409,'PAYMENT_AMOUNT','Valor ou moeda diferente do pedido.');
    const updated=payment.updated_at||payment.created_at;
    assert(Number.isFinite(Date.parse(updated)),409,'PAYMENT_DATE','Data de pagamento inválida.');
    const state=rawStates.get(payment.payment_status);
    assert(state,409,'PAYMENT_STATUS','Estado de pagamento desconhecido.');
    const amount=Number(payment.pay_amount),paid=Number(payment.actually_paid);
    const short=state==='approved'&&(!(amount>0&&paid>=amount)||!(Number(payment.outcome_amount)>0));
    return {
      id,external_reference:order.id,currency_id:'BRL',transaction_amount:order.totalCents/100,
      collector_id:order.collectorId,live_mode:true,payment_type_id:'crypto',
      status:short?'pending':state,date_last_updated:updated,
      transaction_amount_refunded:state==='refunded'?order.totalCents/100:0,
      providerReview:short||payment.payment_status==='partially_paid',
    };
  }
}
