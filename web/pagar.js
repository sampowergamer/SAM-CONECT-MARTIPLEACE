const $=id=>document.getElementById(id);
const order=new URL(location.href).searchParams.get('order')||'';
const storageKey='sam.checkout.'+order;
let ticket=location.hash.slice(1),snapshot=null,sdk=null,controller=null,statusController=null,working=false,refreshTimer=null;
function stored(value){try{if(value)sessionStorage.setItem(storageKey,value);else return sessionStorage.getItem(storageKey)||'';}catch{}return '';}
if(ticket){stored(ticket);history.replaceState(null,'',location.pathname+location.search);}else ticket=stored();
const valid=/^[\w-]{1,128}$/.test(order)&&/^[\w-]{48}$/.test(ticket);
const fmt=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
const labels={credit:'Cartão de crédito',debit:'Débito elegível',pix:'Pix',crypto:'Criptomoedas'};
function message(value,css=''){const el=$('message');el.textContent=value;el.className=css;}
function error(value=''){const el=$('error');el.textContent=value;el.hidden=!value;}
function node(tag,text,css){const e=document.createElement(tag);if(text)e.textContent=text;if(css)e.className=css;return e;}
function button(label,action,css='secondary'){const e=node('button',label,'btn '+css);e.type='button';e.addEventListener('click',()=>action(e));$('actions').append(e);return e;}
function link(label,url){const e=node('a',label,'btn secondary');e.href=url;e.target='_blank';e.rel='noopener noreferrer';$('actions').append(e);}
function backToOrder(){const client=snapshot?.client;if(client==='android'||client==='android-adm'){location.href=(client==='android-adm'?'samconecta-adm':'samconecta')+'://payment?order='+encodeURIComponent(order);}else location.assign('/?order='+encodeURIComponent(order)+'#pedidos');}
function setBusy(b){working=b;for(const e of $('actions').querySelectorAll('button'))e.disabled=b;}
async function api(suffix='',body){const response=await fetch('/api/checkout/sam/'+encodeURIComponent(order)+suffix,{method:body===undefined?'GET':'POST',headers:{'X-Sam-Checkout':ticket,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),cache:'no-store',credentials:'same-origin',referrerPolicy:'no-referrer'});let data;try{data=await response.json();}catch{throw new Error('Não foi possível consultar o pagamento.');}if(!response.ok)throw new Error(data.error?.message||'Não foi possível consultar o pagamento.');return data;}
function loadSDK(){if(window.MercadoPago)return Promise.resolve();if(sdk)return sdk;sdk=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='https://sdk.mercadopago.com/js/v2';s.async=true;s.onload=resolve;s.onerror=()=>reject(new Error('Não foi possível carregar o formulário seguro. Atualize a página.'));document.head.append(s);});return sdk;}
async function builder(key){await loadSDK();if(!key||!window.MercadoPago)throw new Error('Formulário seguro indisponível.');return new window.MercadoPago(key,{locale:'pt-BR'}).bricks();}
async function cleanup(){clearTimeout(refreshTimer);if(controller){try{await controller.unmount();}catch{}controller=null;}if(statusController){try{await statusController.unmount();}catch{}statusController=null;}$('sam-payment-brick').replaceChildren();$('sam-status-brick').replaceChildren();}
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
  button('Atualizar moedas',refresh);if(data.canCancel)button('Cancelar pedido',cancel,'ghost');return;
 }
 message(data.currencies.length+' moedas disponíveis. Escolha apenas a moeda/rede com que deseja pagar este pedido. Não é preciso cadastrar outra moeda.');
 const searchLabel=node('label','Pesquisar moeda','crypto-label'),search=node('input','','crypto-select');search.id='crypto-search';searchLabel.htmlFor=search.id;search.type='search';search.placeholder='Bitcoin, USDT, ETH…';
 const label=node('label','Moeda e rede','crypto-label'),select=node('select','','crypto-select');select.id='crypto-currency';label.htmlFor=select.id;
 const submit=button('Gerar pagamento em cripto',()=>{if(select.value)submitCrypto(select.value);},'');submit.disabled=true;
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
 if(data.canCancel)button('Cancelar pedido',cancel,'ghost');
}
function cryptoDetails(data){
 const c=data.crypto;if(!c){if(data.status==='pending'&&!data.review)$('details').append(node('p','Aguarde as instruções da cobrança e consulte novamente. Não envie para um endereço anterior.','instructions'));return;}
 const details=$('details');
 if(data.review||Number(c.actuallyPaid)>0){
  details.append(node('p','Valor identificado até agora: '+c.actuallyPaid+' '+c.currency.toUpperCase()+'. Aguarde a conferência da plataforma. Não envie novamente o valor integral.','instructions'));return;
 }
 if(c.expiresAt&&Date.parse(c.expiresAt)<=Date.now()){details.append(node('p','A cotação informada expirou. Não envie para este endereço antes de consultar o pedido.','instructions'));return;}
 if(c.networkKnown===false){details.append(node('p','O provedor ainda não informou a rede de transferência. Não envie valores até confirmar a rede com o atendimento.','instructions'));return;}
 const amount=c.amount+' '+c.currency.toUpperCase();
 details.append(node('p','Envie o valor exato na rede informada. Transferências em rede errada podem ser irreversíveis.','instructions'),node('p','Rede: '+c.network.toUpperCase(),'crypto-label'),node('p','Valor a enviar','crypto-label'),node('div',amount,'code'),node('p','Endereço de recebimento','crypto-label'),node('div',c.address,'code'));
 button('Copiar valor',e=>copy(c.amount,e));button('Copiar endereço',e=>copy(c.address,e),'');
 if(c.memo){details.append(node('p','Memo / tag obrigatório','crypto-label'),node('div',c.memo,'code'));button('Copiar memo',e=>copy(c.memo,e));}
 if(c.expiresAt&&Number.isFinite(Date.parse(c.expiresAt)))details.append(node('p','Validade informada: '+new Date(c.expiresAt).toLocaleString('pt-BR'),'instructions'));
}
async function render(data){snapshot=data;await cleanup();error();$('details').replaceChildren();$('actions').replaceChildren();$('brand').textContent=data.brand||'SAM CONECTA';$('product').textContent=data.title;$('total').textContent=fmt(data.totalCents);$('order-id').textContent='Pedido '+data.id.slice(-12);$('back').onclick=e=>{e.preventDefault();backToOrder();};
 $('processor').textContent=data.provider==='nowpayments'?'Pagamento em criptomoeda processado pela NOWPayments. A confirmação depende da rede blockchain e da validação do provedor.':'Transação processada com segurança pelo Mercado Pago. O SAM CONECTA não armazena os dados do seu cartão. A identificação do recebedor ou do processador pode aparecer no banco ou fatura.';
 if(data.canPay&&data.provider==='nowpayments'){cryptoForm(data);return;}
 if(data.canPay){
  $('payment-heading').textContent='Como deseja pagar?';message('Selecione um meio disponível para o seu pedido.');const marks=node('div','','method-list');for(const m of data.methods)if(labels[m])marks.append(node('span',labels[m],'method'));$('details').append(marks);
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
  if(data.canCancel)button('Cancelar pedido',cancel,'ghost');return;
 }
 $('payment-heading').textContent='Situação do pagamento';const status=data.status;
 if(status==='paid'){message('Pagamento confirmado. Obrigado pela sua compra!','success');button('Ver meus pedidos',backToOrder,'');return;}
 const statusText={rejected:'Pagamento não aprovado. Confira seus pedidos antes de fazer uma nova compra.',cancelled:'Pedido cancelado.',refunded:'Pagamento estornado.',partially_refunded:'Pagamento parcialmente estornado.',charged_back:'Pagamento em contestação.',disputed:'Pagamento em revisão.'};
 if(statusText[status]){message(statusText[status]);button('Ver meus pedidos',backToOrder,'');return;}
 if(data.provider==='nowpayments'&&status==='awaiting_checkout'&&!data.review&&data.currencyIssue){
  const reason={NOW_MAINTENANCE:'O marketplace está em manutenção.',NOW_DISABLED:'O pagamento em criptomoedas está desativado pela administração.',NOW_CENTRAL:'O recebimento central em criptomoedas está desativado para este anúncio.',NOW_SETUP:'A integração de criptomoedas ainda não está configurada.',CONFIG_CHANGED:'A conexão de criptomoedas mudou após este pedido. Se ainda não houve pagamento, cancele e abra um novo pedido.'};
  message(reason[data.currencyIssue]||'Pagamento indisponível. Consulte a administração.','pending');
  if(data.canCancel)button('Cancelar pedido',cancel,'ghost');button('Consultar novamente',refresh);button('Voltar aos pedidos',backToOrder,'ghost');return;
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
 if(data.canCancel)button('Cancelar pedido',cancel,'ghost');
 button('Consultar confirmação',refresh);button('Voltar aos pedidos',backToOrder,'ghost');
 // Evita reiniciar a verificação bancária ou reprocessar uma cobrança.
 if(status==='pending'&&(data.provider==='nowpayments'||p&&!p.challenge&&(p.pixCode||p.barcode||p.boletoUrl)))refreshTimer=setTimeout(()=>{if(!document.hidden)refresh();},15000);
}
if(valid){api().then(render).catch(e=>{message('Não foi possível abrir o pedido.');error(e.message);button('Tentar novamente',refresh);button('Voltar aos pedidos',backToOrder,'ghost');});}else{message('Esta sessão de pagamento não está disponível. Abra o pedido na sua conta.');button('Voltar aos pedidos',backToOrder,'');}
