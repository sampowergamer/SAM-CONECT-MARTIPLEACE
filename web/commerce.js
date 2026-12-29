import {listingPhoto} from '../shared/checkout-photo.mjs';
import {optionalListingStock} from '../shared/inventory.mjs';
import {badge,button,check,date,decimal,empty,esc,field,icon,money,select,title} from './ui.js';

export const creditBalance=order=>order.paymentStatus==='paid'&&order.liveMode ? Math.max(0,order.plan.slots-order.creditsUsed) : 0;
export const inviteLabels={pending:'Em análise',approved:'Aprovado',paid:'Repassado',rejected:'Recusado',processing:'Pix em processamento'};
const duration=days=>`${days} ${days===1?'dia':'dias'}`;
const slotCount=slots=>`${slots} ${slots===1?'anúncio':'anúncios'}`;
const action=(label,name,id,style='secondary small')=>`<button class="button ${style}" type="button" data-action="${name}" data-id="${esc(id)}">${esc(label)}</button>`;
const destination=(label,route,style='secondary')=>`<a class="button ${style}" href="#${esc(route)}">${esc(label)}</a>`;
const cash=(amount=0)=>decimal(amount).replace('.',',');

const paymentLabels={credit:'Crédito',debit:'Débito elegível',pix:'Pix',boleto:'Boleto',crypto:'Criptomoedas'};
const receivedLabels={credit:'Crédito',debit:'Débito',pix:'Pix',boleto:'Boleto',card:'Cartão',prepaid:'Cartão pré-pago',balance:'Saldo',transfer:'Transferência',crypto:'Criptomoedas'};
const providerNames={mercadopago:'Mercado Pago',stripe:'Stripe',nowpayments:'NOWPayments'};

export function orderPaymentLabel(order){
  if(order.saleMode!=='online')return '';
  const provider=order.embedded?'SAM CONECTA':providerNames[order.paymentProvider]||'Mercado Pago';
  return [provider,receivedLabels[order.receivedMethod]].filter(Boolean).join(' · ');
}

function paymentMarks(methods){
  return methods.map(method=>`<span class="payment-mark payment-mark-${method}">${icon(method==='crypto'?'coin':method==='pix'?'pix':'card')}${paymentLabels[method]}</span>`).join('');
}

export function checkoutReview({item,options,kind,user,brand}){
  const product=kind==='product';
  const back=product?`produto/${encodeURIComponent(item.id)}`:'promocoes';
  const amount=item.priceCents,photo=product?listingPhoto(item):'';
  return `<a class="store-back" href="#${back}">${icon('chevron-left')}Voltar</a>
    <div class="checkout-heading"><div><h1>Checkout ${esc(brand||'SAM CONECTA')}</h1><p>Confira o pedido e escolha como pagar.</p></div><span class="checkout-safe">${icon('shield')} Pagamento seguro</span></div>
    <div class="commerce-checkout sam-checkout-review">
      <section class="panel checkout-summary" aria-label="Resumo do pedido">
        <h2><span class="checkout-section-icon">${icon('bag')}</span> Seu pedido</h2>
        <div class="checkout-item"><div class="checkout-product-photo">${photo?`<img src="${esc(photo)}" alt="Foto do produto" referrerpolicy="no-referrer">`:icon(product?'package':'trend')}</div><div class="checkout-item-info"><strong>${esc(item.title)}</strong>
        ${product?(optionalListingStock(item)&&!(item.stock>1)?'':'<small>1 unidade</small>'):`<small>Até ${slotCount(item.slots)} em destaque por ${duration(item.days)} cada, a partir da ativação no ADM.</small>`}
        <span>${money(amount)}</span></div></div>
        <div class="checkout-total"><span>Total em reais</span><strong>${money(amount)}</strong></div>
        <div class="checkout-summary-note">${icon('shield')} Acompanhe a confirmação em Meus pedidos.</div>
      </section>
      <section class="panel checkout-methods" aria-labelledby="checkout-methods-title">
        <h2 id="checkout-methods-title"><span class="checkout-section-icon">${icon('wallet')}</span> Formas de pagamento</h2>
        ${options.length?`<form data-form="commerce-checkout" data-kind="${kind}" data-id="${esc(item.id)}" data-total="${amount}" data-revision="${item.revision||0}" data-key="${crypto.randomUUID().replace(/-/g,'')}">
          <fieldset class="checkout-options"><legend class="visually-hidden">Escolha a forma de pagamento</legend>
            ${options.map((option,index)=>`<label class="checkout-option">
              <input type="radio" name="method" data-collection="${esc(option.collectionMode||'standard')}" value="${esc(option.id)}" ${index===0?'checked':''} required>
              <span class="checkout-method-symbol">${icon(option.methods.includes('crypto')?'coin':option.methods.length===1&&option.methods[0]==='pix'?'pix':'wallet')}</span><span class="checkout-option-label"><span class="checkout-provider">${esc(option.provider)} ${option.test?'· ambiente de teste':''}</span>
                ${option.collectionMode==='central'?'<small>Recebido pela SAM CONECTA, com repasse ao vendedor.</small>':''}<span class="payment-marks">${option.methods.length?paymentMarks(option.methods):'Confira os meios disponíveis para o pedido.'}</span></span>
            </label>`).join('')}
          </fieldset>
          <p class="footer-note">A confirmação aparece em Meus pedidos. Pagamentos em reais são processados pelo Mercado Pago; criptomoedas, pela NOWPayments.</p>
          <div data-checkout-error role="alert"></div>
          ${user?'<button class="button full" type="submit">Continuar para pagar</button>':action('Entrar para pagar','login','','full')}
        </form>`:`<p>Este pedido está sem um meio de pagamento disponível no momento.</p>`}
      </section>
    </div>`;
}

export function promotionLabel(p){
  const campaign=p.promotion;
  if(campaign?.state==='pending')return 'Em análise';
  if(campaign?.endsAt&&Date.parse(campaign.endsAt)<=Date.now())return 'Encerrado';
  return {active:'Ativo',paused:'Pausado',rejected:'Recusado'}[campaign?.state]||'Sem destaque';
}

export function promotionsPage(plans,orders,enabled){
  return title('Promova seus anúncios','Escolha um pacote e solicite o destaque de produtos publicados.')
    + (enabled?'':'<div class="strip">A administração pausou novas promoções.</div>')
    + (enabled&&plans.length?`<div class="grid three commerce-plans">${plans.map(plan=>`<article class="panel"><h2>${esc(plan.title)}</h2><strong class="product-price">${money(plan.priceCents)}</strong><p>${slotCount(plan.slots)} · ${duration(plan.days)} por anúncio</p>${destination('Escolher pacote','pacote/'+encodeURIComponent(plan.id),'')}</article>`).join('')}</div>`:'')
    + (enabled&&!plans.length?empty('Nenhum pacote ativo','Os pacotes aparecem quando a administração libera novas promoções.','', 'trend'):'')
    + `<section class="panel gap-top"><div class="panel-head"><h2>Meus pacotes</h2>${destination('Ver meus anúncios','vendas','secondary small')}</div>
      ${orders.length?`<div class="table-wrap"><table><thead><tr><th>Pacote</th><th>Pagamento</th><th>Créditos disponíveis</th><th></th></tr></thead><tbody>
      ${orders.map(order=>`<tr><td><strong>${esc(order.plan.title)}</strong><small>${duration(order.plan.days)} por anúncio</small></td><td>${badge(order.paymentStatus)}${order.liveMode?'':'<small>Ambiente de teste</small>'}</td><td>${creditBalance(order)} de ${order.plan.slots}</td><td>${action('Ver pedido','order',order.id)}</td></tr>`).join('')}
      </tbody></table></div>`:'<p>Os créditos de pacotes pagos aparecem aqui.</p>'}
    </section>`;
}

export function promoteForm(product,orders){
  const valid=orders.filter(order=>creditBalance(order)>0);
  if(!valid.length)return `<p>Escolha um pacote de promoção para ter créditos.</p>${destination('Ver pacotes','promocoes','')}`;
  return `<p>${esc(product.title)}. O crédito é reservado agora e o prazo começa quando o ADM ativar o destaque.</p>
    <form data-form="request-promotion" data-id="${esc(product.id)}">${select('Pacote','purchaseId',valid.map(order=>[order.id,`${order.plan.title} · ${creditBalance(order)} disponível(is)`]),valid[0].id)}
      <button class="button full" type="submit">Solicitar destaque</button>
    </form>`;
}

export function invitesPage(data,origin){
  const url=new URL('/',origin);
  if(data.code)url.searchParams.set('convite',data.code);
  return title('Convidar e ganhar','Compartilhe seu link com quem ainda não tem cadastro na plataforma.',button('Chave Pix para receber','pix-destination','secondary'))
    + `<section class="panel">
      ${data.enabled?`<strong class="product-price">${money(data.rewardCents)}</strong><p>Por novo cadastro qualificado, após aprovação do ADM.</p>
        ${data.code?`<label class="field"><span>Seu link de convite</span><input class="input" id="invite-share" value="${esc(url.href)}" readonly></label>${button('Copiar link de convite','copy-invite','secondary')}`:button('Gerar meu link','invite-link')}`
        : '<p>O programa está pausado para novos convites.</p>'}
    </section><section class="panel gap-top"><h2>Meus convites</h2><p>Convites são diferentes das comissões sobre vendas. O valor é definido e ativado pelo proprietário; cadastros duplicados, autoindicações ou recompensas pendentes não equivalem a um Pix recebido.</p>
    ${data.items.length?`<div class="table-wrap"><table><thead><tr><th>Cadastro</th><th>Valor</th><th>Situação</th></tr></thead><tbody>${data.items.map(invite=>`<tr><td>${date(invite.createdAt)}</td><td>${money(invite.amountCents)}</td><td>${inviteLabels[invite.state]}</td></tr>`).join('')}</tbody></table></div>`:'<p>Os convites registrados aparecem aqui.</p>'}
    </section>`;
}

export function planForm(plan={}){
  return `<form data-form="promotion-plan" data-id="${esc(plan.id||'')}" data-revision="${plan.revision||0}">
    <div class="form-grid">
      ${field('Nome do pacote','title',plan.title,'text','required maxlength="100"')}
      ${field('Preço (R$)','price',plan.priceCents?cash(plan.priceCents):'','text','required inputmode="decimal"')}
      ${field('Quantidade de anúncios em destaque','slots',plan.slots??1,'number','required min="1" step="1"')}
      ${field('Dias de destaque por anúncio','days',plan.days??7,'number','required min="1" max="3650" step="1"')}
    </div>
    ${check('Disponibilizar para compra','enabled',plan.enabled===true)}
    <button type="submit" class="button full">Salvar pacote</button>
  </form>`;
}

export function adminCommercePage(data,plans,promotions,invites){
  const config=data.config;
  const status=ready=>ready?'Configuração encontrada no servidor':'Configuração pendente no servidor';
  return title('Promoções, convites e pagamentos','Escolha quais recursos ficam disponíveis no marketplace.')
    + `<form class="panel" data-form="commerce-settings" data-revision="${config.revision}">
      <h2>Ativação</h2>
      <div class="grid two">
        <div>${check('Ativar promoções de anúncios','promotionsEnabled',config.promotionsEnabled)}
          ${check('Ativar Convidar e ganhar','invitesEnabled',config.invitesEnabled)}
          ${field('Recompensa por convite (R$)','inviteReward',cash(config.inviteRewardCents),'text','required inputmode="decimal"')}
          <small>O valor se aplica aos novos cadastros indicados.</small></div>
        <div class="commerce-provider-settings">
          <h3>Stripe</h3>
          ${check('Oferecer cartão de crédito e débito elegível','stripeCard',config.stripeCard,status(data.stripe.card))}
          ${check('Oferecer Pix pela Stripe','stripePix',config.stripePix,status(data.stripe.pix))}
          ${field('Webhook Stripe','stripeWebhook',new URL('/api/webhooks/stripe',location.origin).href,'url','readonly')}
        </div>
      </div>
      <hr><h3>Recebimento das vendas</h3>
      <p>Checkout Mercado Pago: ${data.mpCheckout?.environmentEnabled?'Netlify ativo':'Netlify PAYMENTS_ENABLED pendente'} · ${data.mpCheckout?.panelEnabled?'Painel ativo':'Pagamentos desligados em Configurações'} · ${data.mpCheckout?.configured?'Integração cadastrada':'Credenciais pendentes'}.</p>
      ${destination('Configurações de pagamento','configuracoes','secondary small')}
      ${check('Receber as vendas de terceiros na conta SAM CONECTA','centralCollection',config.centralCollection,'O vendedor recebe por repasse Pix após a confirmação e liberação do pagamento e conclusão da entrega.')}
      ${!config.centralCollection?check('Confirmo que o Mercado Pago autorizou contratualmente este modelo de recebimento e repasse','centralAuthorized',false):''}
      <p class="footer-note">A opção central usa Mercado Pago; NOWPayments também pode ser ativada para vendas de terceiros com autorização e liquidação em reais. Stripe continua disponível conforme seus controles. A taxa do ADM e a comissão definem o valor combinado do vendedor; a plataforma assume as tarifas do provedor.</p>
      <hr><h3>Meios exibidos no Mercado Pago</h3>
      <div class="row">${check('Crédito','mpCredit',config.mpCredit)}${check('Débito','mpDebit',config.mpDebit)}${check('Pix','mpPix',config.mpPix)}</div>
      <p class="footer-note">Marque os meios habilitados na sua conta. Disponibilidade e parcelamento dependem da conta e do emissor.</p>
      <hr><div class="grid two">
        <div><h3>Repasses pelo Mercado Pago</h3>
          ${check('Ativar Pix de vendedores, convites e comissões','mpPayoutsEnabled',config.mpPayoutsEnabled,status(data.mpPayoutsConfigured))}
          <p>Envie cada repasse pelo ADM, a partir do saldo Mercado Pago.</p>${destination('Conferir repasses','repasses','secondary small')}
        </div>
        <div class="commerce-provider-settings"><h3>NOWPayments</h3>
          ${check('Aceitar criptomoedas','nowPaymentsEnabled',config.nowPaymentsEnabled,data.nowPaymentsConfigured?'Credenciais cadastradas':'Cadastre as chaves em Integrações')}
          ${check('Aceitar cripto em vendas de terceiros pela central','nowCentralCollection',config.nowCentralCollection)}
          ${!config.nowCentralCollection?check('Confirmo autorização da NOWPayments para recebimento de terceiros e capacidade de converter e financiar os repasses em reais','nowCentralAuthorized',false):''}
          <p class="footer-note">O pagamento em cripto não cria saldo Mercado Pago automaticamente. O ADM registra a conversão e o saldo em reais antes de liberar repasses.</p>
          ${field('Webhook NOWPayments','nowWebhook',new URL('/api/webhooks/nowpayments',location.origin).href,'url','readonly')}
          <p>Disponível para anúncios próprios e pacotes; vendas de terceiros exigem receber em cripto pela central e posterior conversão.</p>
          ${destination('Configurar NOWPayments','integracoes','secondary small')}
        </div>
      </div>
      <button class="button" type="submit">Salvar controles</button>
    </form>
    <section class="panel gap-top"><div class="panel-head"><h2>Pacotes de promoção</h2>${button('Novo pacote','promotion-plan','secondary small')}</div>
      ${plans.length?`<div class="table-wrap"><table><thead><tr><th>Pacote</th><th>Preço</th><th>Quantidade e prazo</th><th></th></tr></thead><tbody>${plans.map(plan=>`<tr><td><strong>${esc(plan.title)}</strong><small>${plan.enabled?'Ativo':'Pausado'}</small></td><td>${money(plan.priceCents)}</td><td>${slotCount(plan.slots)} · ${duration(plan.days)}</td><td>${action('Editar','promotion-plan',plan.id)}</td></tr>`).join('')}</tbody></table></div>`:'<p>Crie os pacotes com a quantidade de anúncios e o prazo que você quer oferecer.</p>'}
    </section>
    <section class="panel gap-top"><h2>Destaques solicitados e vigentes</h2>
      ${promotions.length?`<div class="table-wrap"><table><thead><tr><th>Anúncio</th><th>Prazo</th><th>Situação</th><th></th></tr></thead><tbody>${promotions.map(p=>`<tr><td>${esc(p.title)}</td><td>${p.promotion.endsAt?date(p.promotion.endsAt):duration(p.promotion.days)}</td><td>${promotionLabel(p)}</td><td>${action('Gerenciar','manage-promotion',p.id)}</td></tr>`).join('')}</tbody></table></div>`:'<p>Nenhum destaque para revisar.</p>'}
    </section>
    <section class="panel gap-top"><h2>Convites e repasses</h2>
      ${invites.length?`<div class="table-wrap"><table><thead><tr><th>Quem convidou</th><th>Convidado</th><th>Recompensa</th><th>Situação</th><th></th></tr></thead><tbody>${invites.map(invite=>`<tr><td>${esc(invite.inviterName||invite.inviterId)}</td><td>${esc(invite.inviteeName||invite.inviteeId)}</td><td>${money(invite.amountCents)}</td><td>${inviteLabels[invite.pendingPixId?'processing':invite.state]}</td><td>${['pending','approved'].includes(invite.state)||invite.lastPixId?action('Gerenciar','manage-invite',invite.id):''}</td></tr>`).join('')}</tbody></table></div>`:'<p>Os novos cadastros indicados aparecem aqui.</p>'}
    </section>`;
}

export function managePromotionForm(product){
  const campaign=product.promotion;
  const current=campaign?.endsAt&&Date.parse(campaign.endsAt)>Date.now();
  const options=campaign?.state==='pending'?[['activate','Ativar destaque'],['reject','Recusar e devolver crédito']]
    : current&&campaign.state==='active'?[['pause','Pausar destaque']]
    : current&&campaign.state==='paused'?[['activate','Reativar destaque']]
    : [['grant','Ativar destaque pelo ADM']];
  return `<p>${esc(product.title)} · ${promotionLabel(product)}</p><form data-form="manage-promotion" data-id="${esc(product.id)}">
    ${select('Ação','action',options,options[0][0])}
    ${options[0][0]==='grant'?field('Dias de destaque','days',7,'number','required min="1" max="3650" step="1"'):''}
    <button type="submit" class="button full">Salvar destaque</button>
  </form>`;
}

export function manageInviteForm(invite){
  const pending=invite.state==='pending';
  return `<p><strong>${money(invite.amountCents)}</strong> · ${esc(invite.inviterName||invite.inviterId)}</p>
    <form data-form="manage-invite" data-id="${esc(invite.id)}">
      ${pending?select('Ação','action',[['approve','Aprovar recompensa'],['reject','Recusar convite']],'approve'):
        `<input type="hidden" name="action" value="paid"><p>Informe a referência do Pix que você já enviou pelo Mercado Pago.</p>${field('Referência do repasse','reference','','text','required minlength="5" maxlength="180"')}`}
      <button class="button full" type="submit">${pending?'Salvar decisão':'Registrar repasse'}</button>
    </form>`;
}
