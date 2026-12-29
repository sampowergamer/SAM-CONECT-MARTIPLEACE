import QRCode from 'qrcode';
import {icon} from './ui.js';
import {checkoutPhoto} from '../shared/checkout-photo.mjs';
import {walletPayment,openBrowserWallet,chargeReady} from './wallet-payments.js';

const $=id=>document.getElementById(id);
const order=new URL(location.href).searchParams.get('order')||'';
const storageKey='sam.checkout.'+order;
let ticket=location.hash.slice(1),snapshot=null,sdk=null,controller=null,statusController=null,working=false,refreshTimer=null,expiryTimer=null,walletSent=false;
function stored(value){try{if(value)sessionStorage.setItem(storageKey,value);else return sessionStorage.getItem(storageKey)||'';}catch{}return '';}
if(ticket){stored(ticket);history.replaceState(null,'',location.pathname+location.search);}else ticket=stored();
const valid=/^[\w-]{1,128}$/.test(order)&&/^[\w-]{48}$/.test(ticket);
try{walletSent=sessionStorage.getItem(storageKey+'.wallet-sent')==='yes';}catch{}
const setWalletSent=value=>{walletSent=value;try{if(value)sessionStorage.setItem(storageKey+'.wallet-sent','yes');else sessionStorage.removeItem(storageKey+'.wallet-sent');}catch{}};
for(const el of document.querySelectorAll('[data-icon]'))el.innerHTML=icon(el.dataset.icon);
const fmt=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
const labels={credit:'Cartão de crédito',debit:'Débito elegível',pix:'Pix',crypto:'Criptomoedas'};
function message(value,css=''){const el=$('message');el.textContent=value;el.className=css;}
function error(value=''){const el=$('error');el.textContent=value;el.hidden=!value;}
function node(tag,text,css){const e=document.createElement(tag);if(text)e.textContent=text;if(css)e.className=css;return e;}
function signedLabel(element,label,symbol){if(symbol){const i=node('span');i.innerHTML=icon(symbol);element.append(i);}element.append(document.createTextNode(label));return element;}
function control(label,action,css='secondary',symbol='',container=$('actions')){const e=signedLabel(node('button','','btn '+css),label,symbol);e.type='button';e.addEventListener('click',()=>{if(!working)action(e);});container.append(e);return e;}
function button(label,action,css='secondary',symbol=''){return control(label,action,css,symbol);}
function walletLink(label,href,container,symbol='external'){const e=signedLabel(node('a','','btn secondary'),label,symbol);e.href=href;e.rel='noopener noreferrer';e.addEventListener('click',event=>{if(working||walletSent||!chargeReady(snapshot?.crypto)){event.preventDefault();error('Consulte o pedido antes de abrir outra carteira.');}});container.append(e);return e;}
function link(label,url){const e=node('a',label,'btn secondary');e.href=url;e.target='_blank';e.rel='noopener noreferrer';$('actions').append(e);}
function backToOrder(){const client=snapshot?.client;if(client==='android'||client==='android-adm'){location.href=(client==='android-adm'?'samconecta-adm':'samconecta')+'://payment?order='+encodeURIComponent(order);}else location.assign('/?order='+encodeURIComponent(order)+'#pedidos');}
function setBusy(b){
 if(b===working)return;working=b;
 for(const e of document.querySelectorAll('#actions button,#details button')){
  if(b){e.dataset.previousDisabled=String(e.disabled);e.disabled=true;}
  else if('previousDisabled' in e.dataset){e.disabled=e.dataset.previousDisabled==='true';delete e.dataset.previousDisabled;}
 }
 for(const e of document.querySelectorAll('#details a.btn'))if(b)e.setAttribute('aria-disabled','true');else e.removeAttribute('aria-disabled');
}
async function api(suffix='',body){const response=await fetch('/api/checkout/sam/'+encodeURIComponent(order)+suffix,{method:body===undefined?'GET':'POST',headers:{'X-Sam-Checkout':ticket,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),cache:'no-store',credentials:'same-origin',referrerPolicy:'no-referrer'});let data;try{data=await response.json();}catch{throw new Error('Não foi possível consultar o pagamento.');}if(!response.ok)throw new Error(data.error?.message||'Não foi possível consultar o pagamento.');return data;}
function loadSDK(){if(window.MercadoPago)return Promise.resolve();if(sdk)return sdk;sdk=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://sdk.mercadopago.com/js/v2';s.async=true;s.onload=resolve;s.onerror=()=>reject(new Error('Não foi possível carregar o formulário seguro. Atualize a página.'));document.head.append(s);});return sdk;}
async function builder(key){await loadSDK();if(!key||!window.MercadoPago)throw new Error('Formulário seguro indisponível.');return new window.MercadoPago(key,{locale:'pt-BR'}).bricks();}
async function cleanup(){clearTimeout(refreshTimer);clearTimeout(expiryTimer);if(controller){try{await controller.unmount();}catch{}controller=null;}if(statusController){try{await statusController.unmount();}catch{}statusController=null;}$('sam-payment-brick').replaceChildren();$('sam-status-brick').replaceChildren();}
const pick=(src,fields)=>Object.fromEntries(fields.filter(k=>src?.[k]!==undefined).map(k=>[k,src[k]]));
function safeForm(form){return {...pick(form,['transaction_amount','payment_method_id','token','installments','issuer_id']),payer:{...pick(form?.payer,['first_name','last_name']),identification:pick(form?.payer?.identification,['type','number']),address:pick(form?.payer?.address,['zip_code','street_name','street_number','neighborhood','city','federal_unit'])}};}
async function copy(value,e){try{await navigator.clipboard.writeText(value);e.textContent='Copiado!';}catch{error('Selecione o código acima e copie manualmente.');}}
async function refresh(){if(working)return;setBusy(true);error();try{const data=await api();setBusy(false);await render(data);}catch(e){setBusy(false);error(e.message);}}
async function cancel(){if(working||!confirm('Cancelar este pedido ainda não pago?'))return;setBusy(true);try{await api('/cancel',{});setBusy(false);await refresh();}catch(e){setBusy(false);error(e.message);}}
async function submitCrypto(currency){
 if(working)return;setBusy(true);error();
 try{const data=await api('/pay',{currency});setBusy(false);await render(data);}
 catch(e){setBusy(false);const original=e.message;try{await render(await api());}catch{await cleanup();$('details').replaceChildren();$('actions').replaceChildren();message('Consulte o pedido antes de tentar novamente.','pending');button('Consultar confirmação',refresh);}error(original);}
}
function cryptoForm(data){
 $('payment-heading').textContent='Pagar com criptomoedas';
 if(!data.currencies?.length){
  const messages={NOW_MERCHANT_COINS:'O provedor não respondeu à consulta de moedas. Tente atualizar.',NOW_CURRENCIES:'A conexão não retornou moedas habilitadas. Nossa equipe precisa conferir a integração.',NOW_CATALOG:'As moedas estão habilitadas, mas o provedor não disponibilizou o catálogo. Tente atualizar.',NOW_AVAILABLE:'Nenhuma moeda habilitada está disponível para este pagamento agora.',NOW_SETUP:'Integração em configuração. Tente novamente mais tarde.'};
  message(messages[data.currencyIssue]||'A lista de moedas não está disponível neste momento. Atualize ou escolha outra forma de pagamento.');
  button('Atualizar moedas',refresh);if(data.canCancel)button('Cancelar pedido',cancel,'danger','close');return;
 }
 message(data.currencies.length+' moedas disponíveis. Selecione a moeda e a rede que sua carteira utiliza.');
 const searchLabel=node('label','Pesquisar moeda','crypto-label'),search=node('input','','crypto-select');search.id='crypto-search';searchLabel.htmlFor=search.id;search.type='search';search.placeholder='Bitcoin, USDT, ETH…';
 const label=node('label','Moeda e rede','crypto-label'),select=node('select','','crypto-select');select.id='crypto-currency';label.htmlFor=select.id;
 const submit=button('Gerar cobrança',()=>{if(select.value)submitCrypto(select.value);},'primary','coin');submit.disabled=true;
 function filter(){
  const previous=select.value,term=search.value.trim().toLowerCase();
  select.replaceChildren();const placeholder=node('option','Selecione uma moeda');placeholder.value='';placeholder.disabled=true;placeholder.selected=true;select.append(placeholder);
  for(const c of data.currencies){
   if(![c.code,c.name,c.network].join(' ').toLowerCase().includes(term))continue;
   const option=node('option',c.code.toUpperCase()+' · '+c.name+(c.networkKnown!==false?' · Rede '+c.network.toUpperCase():' · Rede informada na cobrança'));option.value=c.code;select.append(option);
  }
  if([...select.options].some(o=>o.value===previous))select.value=previous;
  submit.disabled=!select.value;
 }
 search.addEventListener('input',filter);select.addEventListener('change',()=>{submit.disabled=!select.value;});filter();
 $('details').append(searchLabel,search,label,select,node('p','Não envie valores para endereços de outras redes. Use somente a cobrança gerada neste pedido.','instructions'));
 if(data.canCancel)button('Cancelar pedido',cancel,'danger','close');
}
const announcedWallets=new Map();
let walletPicker=null;
window.addEventListener('eip6963:announceProvider',event=>{
 const detail=event.detail;
 if(typeof detail?.info?.uuid!=='string'||typeof detail?.provider?.request!=='function')return;
 announcedWallets.set(detail.info.uuid,{name:String(detail.info.name||'Carteira').slice(0,70),provider:detail.provider});
 walletPicker?.();
});
function providers(){
 const entries=[...announcedWallets.values()];
 const fallback=Array.isArray(window.ethereum?.providers)?window.ethereum.providers:[window.ethereum];
 for(const provider of fallback)if(typeof provider?.request==='function'&&!entries.some(x=>x.provider===provider)){
  entries.push({name:provider.isMetaMask?'MetaMask':provider.isTrust?'Trust Wallet':provider.isCoinbaseWallet?'Coinbase Wallet':'Carteira do navegador',provider});
 }
 return entries;
}
function copyField(container,label,value){
 container.append(node('p',label,'crypto-label'));
 const row=node('div','','copy-row');row.append(node('div',value,'code'));
 control('Copiar',e=>copy(value,e),'secondary','copy',row);container.append(row);
}
function setStep(data){
 const complete=data.status==='paid';
 const confirming=complete||data.review||data.status==='pending'&&(data.provider==='nowpayments'?walletSent||!data.crypto||data.crypto.providerStatus&&data.crypto.providerStatus!=='waiting'||Number(data.crypto.actuallyPaid)>0:!data.payment?.pixCode&&!data.payment?.challenge);
 for(const li of document.querySelectorAll('[data-step]')){
  const n=Number(li.dataset.step);li.classList.toggle('done',n===1||confirming&&n===2||complete&&n===3);
  li.classList.toggle('current',n===(confirming?3:2)&&!complete);
  if(n===(confirming?3:2)&&!complete)li.setAttribute('aria-current','step');else li.removeAttribute('aria-current');
 }
}
function renderPhoto(data){
 const frame=$('product-photo'),src=checkoutPhoto(data.productImage);
 if(src&&frame.querySelector('img')?.getAttribute('src')===src)return;
 frame.replaceChildren();
 const fallback=()=>{frame.innerHTML=icon(data.kind==='promotion'?'trend':'package');};
 if(!src){fallback();return;}
 const img=node('img');img.alt='Foto do produto do pedido';img.referrerPolicy='no-referrer';img.addEventListener('error',fallback,{once:true});img.src=src;frame.append(img);
}
function sameCharge(a,b){
 return !!a&&!!b&&a.address===b.address&&a.amount===b.amount&&a.currency===b.currency&&a.network===b.network&&String(a.memo||'')===String(b.memo||'')&&chargeReady(b);
}
async function browserPayment(provider,c,model){
 if(working||walletSent||!chargeReady(c))return;
 if(!confirm('Abra sua carteira para confirmar o envio de '+c.amount+' '+c.currency.toUpperCase()+' na rede '+c.network+'. Confira o destinatário '+c.address+' antes de confirmar.'))return;
 setBusy(true);error();let attempted=false;
 try{
  await openBrowserWallet(provider,model.evm,async()=>{
   const current=await api();
   if(current.review||current.status!=='pending'||!sameCharge(c,current.crypto))return false;
   attempted=true;setWalletSent(true);return true;
  });
  setBusy(false);await refresh();
 }catch(e){
  if(attempted&&e?.code===4001)setWalletSent(false);
  setBusy(false);
  if(attempted){await refresh();error(e?.code===4001?'Pagamento recusado na carteira. Consulte o pedido antes de tentar novamente.':'Confira sua carteira e a confirmação do pedido. Não envie outra transação até conferir a anterior.');}
  else error(e?.code===4001?'Conexão com a carteira cancelada.':e?.message||'Não foi possível abrir a carteira.');
 }
}
function cryptoDetails(data){
 const c=data.crypto,details=$('details');
 if(!c){if(data.status==='pending'&&!data.review)details.append(node('p','Aguarde as instruções da cobrança e consulte novamente. Não envie para um endereço anterior.','instructions'));return;}
 if(data.review||Number(c.actuallyPaid)>0||c.providerStatus&&c.providerStatus!=='waiting'){
  details.append(node('p','Pagamento identificado ou em processamento. Valor identificado: '+c.actuallyPaid+' '+c.currency.toUpperCase()+'. Não envie novamente o valor integral.','payment-alert'));return;
 }
 if(walletSent){details.append(node('p','Uma solicitação já foi enviada à sua carteira. Confira a carteira e aguarde a confirmação do provedor antes de realizar qualquer novo envio.','payment-alert'));return;}
 if(c.expiresAt&&(!Number.isFinite(Date.parse(c.expiresAt))||Date.parse(c.expiresAt)<=Date.now())){details.append(node('p','A cotação informada expirou. Não envie para este endereço antes de consultar o pedido.','payment-alert'));return;}
 if(c.networkKnown!==true){details.append(node('p','O provedor ainda não informou uma rede segura para transferência. Consulte o pedido.','payment-alert'));return;}
 const model=walletPayment(c);
 if(!model){details.append(node('p','Não foi possível validar os dados da cobrança. Consulte o pedido antes de enviar valores.','payment-alert'));return;}
 const group=node('div','','crypto-layout');group.id='crypto-pay-instructions';
 const header=node('div','','crypto-amount');const amount=node('strong',c.amount+' '+c.currency.toUpperCase());header.append(amount,node('span',c.network.toUpperCase(),'network-badge'));group.append(header);
 const qr=node('div','','crypto-qr'),canvas=node('canvas','','qr');canvas.setAttribute('aria-label',model.qrKind==='payment'?'QR Code da cobrança':'QR Code do endereço de recebimento');canvas.setAttribute('role','img');qr.append(canvas);
 const qrNote=node('p',model.qrKind==='payment'?'Escaneie com uma carteira compatível. Confira moeda, rede e valor.':'QR Code apenas do endereço. Informe também a moeda, a rede e o valor exato na carteira.','instructions');qr.append(qrNote);group.append(qr);
 QRCode.toCanvas(canvas,model.qrPayload,{width:248,margin:4,errorCorrectionLevel:'M',color:{dark:'#111827',light:'#ffffff'}},error=>{if(error){canvas.remove();qrNote.textContent='QR indisponível. Copie os dados da cobrança abaixo.';}});
 const transfer=node('div','','crypto-transfer');copyField(transfer,'Valor exato',c.amount);copyField(transfer,'Endereço de recebimento',c.address);
 if(c.memo){
  transfer.append(node('p','O memo/tag é obrigatório para identificar este pagamento.','payment-alert'));copyField(transfer,'Memo / tag',c.memo);
 }
 group.append(transfer);
 const section=node('div','','wallet-section');section.append(node('h3','Pagar com sua carteira'));
 const choices=node('div','','wallet-choices');section.append(choices);
 if(model.uri)walletLink('Abrir carteira compatível',model.uri,choices,'wallet');
 if(model.trustUri)walletLink('Trust Wallet',model.trustUri,choices,'wallet');
 if(model.evm){
  const browser=node('div','','wallet-picker');choices.append(browser);
  walletPicker=()=>{
   if(working||!browser.isConnected)return;
   browser.replaceChildren();
   const available=providers();
   if(!available.length)return;
   const label=node('label','Carteira instalada no navegador');label.htmlFor='browser-wallet';const select=node('select','','crypto-select');select.id='browser-wallet';available.forEach((w,i)=>{const option=node('option',w.name);option.value=String(i);select.append(option);});browser.append(label,select);
   control('Abrir carteira do navegador',()=>browserPayment(available[Number(select.value)]?.provider,c,model),'secondary','wallet',browser);
  };
 }
 section.append(node('p','Se sua carteira não abrir, escaneie o QR Code pelo aplicativo ou copie os dados acima. A autorização é sempre feita na sua própria carteira. Após o envio, apenas consulte a confirmação; não repita o pagamento.','wallet-note'));
 group.append(section);
 if(c.expiresAt){
  const expiry=node('div','','expiry-note');expiry.innerHTML=icon('history');expiry.append(document.createTextNode('Validade: '+new Date(c.expiresAt).toLocaleString('pt-BR')));group.append(expiry);
  expiryTimer=setTimeout(()=>{if(group.isConnected){group.replaceChildren(node('p','Cotação expirada. Consulte o pedido antes de continuar.','payment-alert'));if(!working)refresh();}},Math.min(Math.max(Date.parse(c.expiresAt)-Date.now(),0),2147483647));
 }
 details.append(group);
 walletPicker?.();if(model.evm)window.dispatchEvent(new Event('eip6963:requestProvider'));
 details.append(node('p','A cobrança já foi gerada. Se desistir, volte aos pedidos; o cancelamento depende da confirmação ou expiração no provedor. Não envie após a validade.','instructions'));
}
async function render(data){snapshot=data;walletPicker=null;await cleanup();error();setStep(data);renderPhoto(data);$('details').replaceChildren();$('actions').replaceChildren();$('brand').textContent=data.brand||'SAM CONECTA';$('product').textContent=data.title;$('total').textContent=fmt(data.totalCents);$('order-id').textContent='Pedido '+data.id.slice(-12);$('back').onclick=e=>{e.preventDefault();backToOrder();};
 $('processor').textContent=data.provider==='nowpayments'?'Pagamento em criptomoeda processado pela NOWPayments. A confirmação depende da rede blockchain e da validação do provedor.':'Transação processada com segurança pelo Mercado Pago. O SAM CONECTA não armazena os dados do seu cartão. A identificação do recebedor ou do processador pode aparecer no banco ou fatura.';
 if(data.canPay&&data.provider==='nowpayments'){cryptoForm(data);return;}
 if(data.canPay){
  $('payment-heading').textContent='Como deseja pagar?';message('Selecione um meio disponível para o seu pedido.');const marks=node('div','','method-list');for(const m of data.methods)if(labels[m])marks.append(signedLabel(node('span','','method'),labels[m],m==='pix'?'pix':m==='crypto'?'coin':'card'));$('details').append(marks);
  try{
   const bricks=await builder(data.publicKey);const paymentMethods={};for(const m of data.methods){if(m==='credit')paymentMethods.creditCard='all';if(m==='debit')paymentMethods.debitCard='all';if(m==='pix')paymentMethods.bankTransfer='all';}
   controller=await bricks.create('payment','sam-payment-brick',{initialization:{amount:data.totalCents/100,payer:{email:data.email}},customization:{paymentMethods,visual:{style:{theme:'default'}}},callbacks:{
    onReady:()=>message('Preencha os dados para confirmar o pagamento.'),
    onError:()=>error('O formulário seguro não está disponível neste momento. Confira o meio de pagamento ou atualize a página.'),
    onSubmit:({formData})=>new Promise((resolve,reject)=>{
     if(working){reject();return;}setBusy(true);error();
     api('/pay',safeForm(formData)).then(next=>{setBusy(false);resolve();setTimeout(()=>render(next).catch(e=>error(e.message)),0);}).catch(e=>{reject();const original=e.message;setTimeout(async()=>{try{const current=await api();setBusy(false);await render(current);}catch{await cleanup();$('actions').replaceChildren();setBusy(false);message('Consulte o pedido antes de tentar novamente.','pending');button('Consultar confirmação',refresh);}error(original);},0);});
    })
   }});
  }catch(e){error(e.message);button('Atualizar',refresh);}
  if(data.canCancel)button('Cancelar pedido',cancel,'danger','close');return;
 }
 $('payment-heading').textContent='Situação do pagamento';const status=data.status;
 if(status==='paid'){message('Pagamento confirmado. Obrigado pela sua compra!','success');button('Concluir e ver meus pedidos',backToOrder,'primary','check');return;}
 const statusText={rejected:'Pagamento não aprovado. Confira seus pedidos antes de fazer uma nova compra.',cancelled:'Pedido cancelado.',refunded:'Pagamento estornado.',partially_refunded:'Pagamento parcialmente estornado.',charged_back:'Pagamento em contestação.',disputed:'Pagamento em revisão.'};
 if(statusText[status]){message(statusText[status]);button('Ver meus pedidos',backToOrder,'');return;}
 if(data.provider==='nowpayments'&&status==='awaiting_checkout'&&!data.review&&data.currencyIssue){
  const reason={NOW_MAINTENANCE:'O marketplace está em manutenção.',NOW_DISABLED:'O pagamento em criptomoedas está desativado pela administração.',NOW_CENTRAL:'O recebimento central em criptomoedas está desativado para este anúncio.',NOW_SETUP:'A integração de criptomoedas ainda não está configurada.',CONFIG_CHANGED:'A conexão de criptomoedas mudou após este pedido. Se ainda não houve pagamento, cancele e abra um novo pedido.'};
  message(reason[data.currencyIssue]||'Pagamento indisponível. Consulte a administração.','pending');
  if(data.canCancel)button('Cancelar pedido',cancel,'danger','close');button('Consultar novamente',refresh);button('Voltar aos pedidos',backToOrder,'ghost');return;
 }
 message(data.review?'O pagamento está em análise. Não faça outro pagamento para este pedido.':status==='awaiting_checkout'?'O pagamento não está disponível no momento.':'Aguardando confirmação do pagamento.','pending');
 if(data.provider==='nowpayments')cryptoDetails(data);
 const p=data.payment;
 if(p?.pixImage){const img=node('img','','qr');img.src='data:image/png;base64,'+p.pixImage;img.alt='QR Code Pix do pedido';$('details').append(img);}
 if(p?.pixCode){$('details').append(node('p','Copie o código Pix ou escaneie o QR Code no seu banco.','instructions'),node('div',p.pixCode,'code'));button('Copiar Pix',e=>copy(p.pixCode,e),'');}
 if(p?.barcode){$('details').append(node('p','Linha digitável do boleto:','instructions'),node('div',p.barcode,'code'));button('Copiar boleto',e=>copy(p.barcode,e),'');}
 if(p?.boletoUrl)link('Abrir boleto oficial',p.boletoUrl);
 if(p?.challenge&&data.publicKey){try{const bricks=await builder(data.publicKey);statusController=await bricks.create('statusScreen','sam-status-brick',{initialization:{paymentId:p.id,additionalInfo:p.challenge},callbacks:{onReady:()=>message('Conclua a verificação de segurança solicitada pelo seu banco.','pending'),onError:()=>error('Não foi possível abrir a verificação bancária. Consulte a situação do pedido.')}});}catch(e){error(e.message);}}
 else if(p?.id&&data.publicKey&&!p.pixCode&&!p.barcode&&!p.boletoUrl&&status==='pending'){try{const bricks=await builder(data.publicKey);statusController=await bricks.create('statusScreen','sam-status-brick',{initialization:{paymentId:p.id},callbacks:{onReady:()=>{},onError:()=>{}}});}catch{}}
 if(data.canCancel)button('Cancelar pedido',cancel,'danger','close');
 button(data.provider==='nowpayments'?'Finalizar / verificar pagamento':'Consultar confirmação',refresh,'primary','check');button('Voltar aos pedidos',backToOrder,'ghost','chevron-left');
 // Evita reiniciar a verificação bancária ou reprocessar uma cobrança.
 if(status==='pending'&&(data.provider==='nowpayments'||p&&!p.challenge&&(p.pixCode||p.barcode||p.boletoUrl)))refreshTimer=setTimeout(()=>{if(!document.hidden)refresh();},15000);
}
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden&&!working&&snapshot?.status==='pending'&&(snapshot.provider==='nowpayments'||snapshot.payment?.pixCode))refresh();
});
if(valid){api().then(render).catch(e=>{message('Não foi possível abrir o pedido.');error(e.message);button('Tentar novamente',refresh);button('Voltar aos pedidos',backToOrder,'ghost');});}else{message('Esta sessão de pagamento não está disponível. Abra o pedido na sua conta.');button('Voltar aos pedidos',backToOrder,'');}
