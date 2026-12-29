import {NowPaymentsSDK,normalizeCurrencies} from '@nowpaymentsio/nowpayments-sdk-nodejs';
import {AppError,assert} from './domain.mjs';

export const cryptoCode=value=>typeof value==='string'&&/^[a-z0-9]{2,30}$/.test(value)?value:'';
// O endpoint real do comerciante pode retornar selectedCurrencies em vez de
// currencies (observado em consulta autenticada). O normalizador do SDK 0.3.0
// só reconhece currencies e arrays. Leia a resposta bruta e normalize a lista.
function providerCurrencyList(response,fields){
  const rows=Array.isArray(response)?response:fields.map(field=>response?.[field]).find(Array.isArray);
  if(!Array.isArray(rows))throw new Error('Formato de lista de moedas não reconhecido');
  return normalizeCurrencies(rows.map(row=>{
    if(typeof row==='string')return row.trim();
    if(!row||typeof row!=='object')return null;
    // Respeite explicitamente a desativação, inclusive o campo enabled.
    const disabled=[row.enable,row.enabled].some(v=>v===false||v===0||v==='false'||v==='0');
    return {...row,code:typeof row.code==='string'?row.code.trim():row.code,
      ...(disabled?{enable:false}:row.enable==null&&row.enabled===true?{enable:true}:{})};
  }));
}

const paymentId=value=>/^\d{1,22}$/.test(String(value??''))?String(value):'';
function decimalString(value){
  const numeric=Number(value);if(!Number.isFinite(numeric)||numeric<0)return '';
  const raw=typeof value==='string'?value.trim():String(numeric);
  const parts=raw.match(/^([0-9]{1,100})(?:\.([0-9]{1,100}))?(?:[eE]([+-]?[0-9]{1,3}))?$/);
  if(!parts)return '';
  const whole=parts[1],fraction=parts[2]||'',exponent=Number(parts[3]||0);
  if(Math.abs(exponent)>100)return '';
  const digits=whole+fraction,pos=whole.length+exponent;
  const expanded=pos<=0?'0.'+'0'.repeat(-pos)+digits:pos>=digits.length?digits+'0'.repeat(pos-digits.length):digits.slice(0,pos)+'.'+digits.slice(pos);
  return expanded.replace(/^0+(?=\d)/,'').replace(/(\.\d*?[1-9])0+$/,'$1').replace(/\.0+$/,'');
}
const rawStates=new Map([
  ['waiting','pending'],['confirming','pending'],['confirmed','pending'],['sending','pending'],
  ['partially_paid','pending'],['finished','approved'],['failed','rejected'],['expired','cancelled'],['refunded','refunded'],
]);

export function nowPaymentsEvent(body){
  if(!body.order_id||!body.payment_id)return null;
  const id=paymentId(body.payment_id);
  assert(id,400,'PAYMENT_REFERENCE','Identificador de pagamento inválido.');
  return {orderId:body.order_id,id,invoiceId:paymentId(body.invoice_id)};
}

export class NowPayments {
  constructor(env,client){this.env=env;this.client=client;}
  configured(){return Boolean(this.env.NOWPAYMENTS_API_KEY?.trim()&&this.env.NOWPAYMENTS_IPN_SECRET?.trim());}
  api(){
    assert(this.configured(),409,'NOW_SETUP','Cadastre a chave de API e o segredo IPN da NOWPayments em Integrações.');
    this.client??=new NowPaymentsSDK({
      apiKey:this.env.NOWPAYMENTS_API_KEY,
      ipnSecret:this.env.NOWPAYMENTS_IPN_SECRET,
      timeoutMs:10000,
      autoVerifyPayouts:false,
      fetch:(url,options)=>fetch(url,{...options,redirect:'error'}),
    });
    return this.client;
  }
  // A lista do comerciante representa as moedas marcadas na conta. A lista
  // geral não é autorização da conta; jamais usar moedas não marcadas.
  async check(){
    const coins=await this.currencies();
    return coins.length;
  }
  async currencies(){
    const api=this.api();
    let merchant;
    try{merchant=providerCurrencyList(await api.raw.getMerchantCoins(),['selectedCurrencies','currencies']);}
    catch{throw new AppError(502,'NOW_MERCHANT_COINS','Não foi possível consultar as moedas da conta NOWPayments. Confira a API Key, a conexão e eventuais restrições do provedor.');}
    const selected=new Map(merchant.filter(c=>cryptoCode(c.code)&&c.enable!==false).map(c=>[c.code,c]));
    assert(selected.size,409,'NOW_CURRENCIES','A NOWPayments retornou uma lista vazia de moedas selecionadas para esta chave. Confira as moedas salvas em Coins.');
    // O SDK exclui inclusive registros cujo campo enable não foi informado.
    // Consulte sem esse filtro e descarte somente a desativação explícita.
    let full=[],detailFailed=false;
    try{full=providerCurrencyList(await api.raw.getFullCurrencies(),['currencies','availableCurrencies','data']);}catch{detailFailed=true;}
    const detail=new Map(full.filter(c=>cryptoCode(c.code)).map(c=>[c.code,c]));
    const missing=[...selected.keys()].filter(c=>!detail.has(c));
    let eligible=new Set(),fallbackFailed=false;
    if(missing.length){
      try{
        // /currencies devolve as moedas de pagamento disponíveis para a
        // configuração de carteiras desta conta (não cria cobranças).
        eligible=new Set(providerCurrencyList(await api.raw.getCurrencies(),['currencies','availableCurrencies','data']).filter(c=>cryptoCode(c.code)&&c.enable!==false).map(c=>c.code));
      }catch{fallbackFailed=true;}
    }
    const coins=[...selected].filter(([code])=>detail.has(code)?detail.get(code).enable!==false:eligible.has(code))
      .map(([code,c])=>{const d=detail.get(code)||{};return {code,name:String(d.name||c.name||code.toUpperCase()).slice(0,100),network:String(d.network||c.network||code).slice(0,80),networkKnown:Boolean(d.network||c.network),requiresMemo:d.extra_id_exists===true||c.extra_id_exists===true};})
      .sort((a,b)=>a.code.localeCompare(b.code));
    if(!coins.length){
      if(detailFailed&&fallbackFailed||missing.length&&fallbackFailed)throw new AppError(502,'NOW_CATALOG','A conta tem moedas habilitadas, mas a NOWPayments não retornou o catálogo de pagamento. Tente atualizar; se persistir, confira a carteira de recebimento e o teste de conexão.');
      throw new AppError(409,'NOW_AVAILABLE','A conta retornou moedas habilitadas, mas nenhuma está disponível para pagamento neste momento. Confira a carteira de recebimento na NOWPayments.');
    }
    return coins;
  }
  async createEmbedded(order,currency){
    let payment;
    try{
      payment=await this.api().createDirectPayment({
        amount:order.totalCents/100,currency:'brl',payCurrency:currency,orderId:order.id,description:order.productTitle,
        ipnCallbackUrl:new URL('/api/webhooks/nowpayments',this.env.APP_URL).href,
        feePaidByUser:false,
      });
    }catch(error){
      if(error.type==='validation'||error.type==='api'&&[400,401,403,422].includes(error.httpStatus))
        throw new AppError(422,'NOW_DIRECT_REJECTED','A moeda ou o valor não foi aceito. Confira o mínimo e tente outra moeda.');
      throw new AppError(502,'NOW_CONNECTION','Não foi possível confirmar a criação do pagamento em cripto.');
    }
    const id=paymentId(payment.payment_id);
    assert(id&&payment.order_id===order.id&&payment.price_currency==='brl'&&Math.round(Number(payment.price_amount)*100)===order.totalCents&&payment.pay_currency===currency,
      502,'NOW_PAYMENT','A cobrança retornada não corresponde ao pedido.');
    return id;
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
  verifyWebhookSignature(body,signature){return this.api().verifyWebhookSignature(body,signature);}
  async payment(order,id=order.paymentId,notifiedInvoice=''){
    if(!id)return null;
    assert(paymentId(id)&&(order.nowInvoiceId||order.cryptoEmbedded&&order.embeddedAttemptId&&cryptoCode(order.nowPayCurrency)),409,'PAYMENT_REFERENCE','Fatura do pedido indisponível.');
    let payment;
    try{payment=await this.api().getPaymentStatus(id);}
    catch{throw new AppError(502,'NOW_CONNECTION','Não foi possível consultar a NOWPayments. Tente novamente em instantes.');}
    assert(paymentId(payment.payment_id)===id&&payment.order_id===order.id,409,'PAYMENT_REFERENCE','O pagamento não corresponde ao pedido.');
    const invoice=paymentId(payment.invoice_id);
    if(order.cryptoEmbedded){
      assert(!invoice&&!notifiedInvoice&&(!order.nowDirectPaymentId||order.nowDirectPaymentId===id)&&(!order.paymentId||order.paymentId===id)&&payment.pay_currency===order.nowPayCurrency,
        409,'PAYMENT_REFERENCE','A cobrança em cripto não corresponde ao pedido.');
    }else assert((!invoice||invoice===order.nowInvoiceId)&&(!notifiedInvoice||notifiedInvoice===order.nowInvoiceId),409,'PAYMENT_REFERENCE','A fatura não corresponde ao pedido.');
    assert(payment.price_currency?.toLowerCase()==='brl'&&Math.round(Number(payment.price_amount)*100)===order.totalCents,409,'PAYMENT_AMOUNT','Valor ou moeda diferente do pedido.');
    const updated=payment.updated_at||payment.created_at;
    assert(Number.isFinite(Date.parse(updated)),409,'PAYMENT_DATE','Data de pagamento inválida.');
    let state=rawStates.get(payment.payment_status);
    assert(state,409,'PAYMENT_STATUS','Estado de pagamento desconhecido.');
    const amount=Number(payment.pay_amount),paid=Number(payment.actually_paid);
    const expiredPartial=order.cryptoEmbedded&&['expired','failed'].includes(payment.payment_status)&&paid>0;
    if(expiredPartial)state='pending';
    const short=state==='approved'&&(!(amount>0&&paid>=amount)||!(Number(payment.outcome_amount)>0));
    const financial={outcomeAmount:Number(payment.outcome_amount)>0?decimalString(payment.outcome_amount):null,outcomeCurrency:cryptoCode(payment.outcome_currency)||null};
    // O saldo retornado pode estar em cripto. Não inventar uma conversão ou tarifa em BRL.
    const fee=payment.fee;
    if(fee&&typeof fee==='object'&&!Array.isArray(fee)){
      const currency=cryptoCode(fee.currency);
      if(currency)financial.fee={currency,...Object.fromEntries(['depositFee','withdrawalFee','serviceFee','deposit_fee','withdrawal_fee','service_fee'].filter(k=>fee[k]!==null&&fee[k]!==undefined&&Number.isFinite(Number(fee[k]))&&Number(fee[k])>=0).map(k=>[k,decimalString(fee[k])]))};
    }
    const instructions=order.cryptoEmbedded&&!expiredPartial&&typeof payment.pay_address==='string'&&/^[!-~]{3,255}$/.test(payment.pay_address)&&(!order.nowRequiresMemo||!!payment.payin_extra_id)&&Number.isFinite(amount)&&amount>0
      ?{address:payment.pay_address,amount:decimalString(payment.pay_amount),providerStatus:payment.payment_status,currency:payment.pay_currency,network:String(payment.network||order.nowPayNetwork||payment.pay_currency).slice(0,80),networkKnown:Boolean(payment.network||order.nowPayNetwork&&order.nowPayNetworkKnown!==false),memo:typeof payment.payin_extra_id==='string'?payment.payin_extra_id.slice(0,200):'',expiresAt:payment.expiration_estimate_date||payment.valid_until||null,actuallyPaid:Number.isFinite(paid)&&paid>0?decimalString(payment.actually_paid):'0'}:null;
    return {
      id,external_reference:order.id,currency_id:'BRL',transaction_amount:order.totalCents/100,
      collector_id:order.collectorId,live_mode:true,payment_type_id:'crypto',
      status:short?'pending':state,date_last_updated:updated,
      transaction_amount_refunded:state==='refunded'?order.totalCents/100:0,
      providerReview:short||expiredPartial||payment.payment_status==='partially_paid',
      ...(order.cryptoEmbedded?{nowInstructions:instructions,nowFinancial:financial}:{}),
    };
  }
}
