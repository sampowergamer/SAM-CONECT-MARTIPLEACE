import {stockIsOptional,stockLabel} from '../shared/inventory.mjs';
import {ruleFor,specInputs,readSpecs,specDisplay,quote,quoteHtml,ruleRow,readRules,categoriesPage,workPage,bonusList,trendsPage,healthPage,businessPage,privacyPage,introHtml,teamLabel} from './operations.js';
import {initializeApp} from 'firebase/app';
import {getAuth,onAuthStateChanged,signInWithPopup,GoogleAuthProvider,signInWithEmailAndPassword,createUserWithEmailAndPassword,sendPasswordResetEmail,sendEmailVerification,signOut,signInWithCustomToken} from 'firebase/auth';
import {
  productPhotos, productRoute, productIdFromRoute, storefrontHeader, storefrontHome,
  storefrontProduct, storefrontProfile, storefrontResults
} from './storefront.js';
import {
  adminCommercePage, checkoutReview, invitesPage, manageInviteForm, managePromotionForm, orderPaymentLabel, planForm,
  promoteForm, promotionLabel, promotionsPage
} from './commerce.js';
import {pixDestinationForm,pixPaymentForm,pixSyncForm,pixTransfersTable} from './pix.js';
import {esc,money,date,pct,cents,decimal,icon,badge,empty,button,field,area,select,check,title} from './ui.js';

const app=document.querySelector('#app'),modal=document.querySelector('#modal');
const state={configured:false,cfg:{},commerce:{},user:null,auth:null,mode:sessionStorage.getItem('sam.mode')||'user',data:{},notifications:[],epoch:0,sellerConnected:false,bootError:''};
const isNative=()=>!!window.SamNative;
const adminApp=()=>isNative()&&window.SamNative.isAdminApp();
const checked=(f,n)=>f.elements[n]?.checked===true;
const val=(f,n)=>f.elements[n]?.value||'';
const admin=()=>state.user?.isAdmin&&state.mode==='admin';
const owner=()=>state.user?.isOwner;
const initialsFor=user=>((user?.fullName||'Minha Conta').trim()||'Minha Conta').split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase();
const filters={query:'',category:'',order:'recent'};
const reviewRoute=(route,prefix)=>route.startsWith(prefix+'/')&&/^[\w-]{1,128}$/.test(route.slice(prefix.length+1))?route.slice(prefix.length+1):'';
const checkoutClient=()=>isNative()?adminApp()?'android-adm':'android':'web';
const productBadge=s=>s==='pending'?'<span class="status warn">Aguardando aprovação</span>':badge(s);
const link=(label,route)=>`<a class="button secondary" href="#${route}">${label}</a>`;
const toast=(message,error=false)=>{const el=document.createElement('div');el.className='toast'+(error?' error':'');el.textContent=message;document.querySelector('#toasts').append(el);setTimeout(()=>el.remove(),8500);};
const busy=(form,on)=>form.querySelectorAll('button[type=submit]').forEach(x=>x.disabled=on);
async function api(path,{method='GET',body,headers={},anonymous=false}={}){
  const token=!anonymous?await state.auth?.currentUser?.getIdToken():'';
  let r;try{r=await fetch(`/api${path}`,{method,headers:{...(token?{Authorization:`Bearer ${token}`} :{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{}),cache:'no-store'});}catch{throw new Error('Sem conexão com a central. Confira sua internet.');}
  const data=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(data.error?.message||'Não foi possível concluir.');e.code=data.error?.code;throw e;}return data;
}
async function collection(path){let items=[],cursor='',pages=0;do{const r=await api(path+(path.includes('?')?'&':'?')+(cursor?'cursor='+encodeURIComponent(cursor):''));items.push(...r.items);cursor=r.nextCursor;pages++;}while(cursor&&pages<10);if(cursor)toast('Exibindo os primeiros 1.000 registros. Refine a consulta antes de usar totais.');return items;}
function dialog(name,html){modal.innerHTML=`<div class="dialog-head"><h2>${esc(name)}</h2><button class="icon-btn" data-action="close-modal" aria-label="Fechar">${icon('close')}</button></div><div id="dialog-error"></div>${html}`;if(!modal.open)modal.showModal();}
function dialogError(e){const node=modal.querySelector('#dialog-error');if(node){node.innerHTML=`<div class="error-text" role="alert">${esc(e.message)}</div>`;node.scrollIntoView({block:'nearest'});}else toast(e.message,true);}
function bottomNavigation(route,isAdmin){
  const tabs=isAdmin
    ? [['central','Painel','home'],['catalogo','Catálogo','grid'],['pedidos-adm','Pedidos','bag']]
    : [['explorar','Início','home'],['vendas','Vender','plus'],['pedidos','Pedidos','bag'],['perfil','Perfil','person']];
  return `<nav class="bottom-nav" aria-label="Navegação principal">${tabs.map(([id,label,symbol])=>
    `<a href="#${id}" ${route===id?'aria-current="page"':''}>${icon(symbol)}<span>${label}</span></a>`
  ).join('')}<button type="button" data-action="menu" aria-controls="main-menu" aria-expanded="false">${icon('more')}<span>Mais</span></button></nav>`;
}
function chrome(){
  const isAdmin=Boolean(admin()),user=state.user;
  const route=location.hash.slice(1)||'explorar';
  const activeRoute=productIdFromRoute(route)||reviewRoute(route,'checkout')?'explorar':reviewRoute(route,'pacote')?'vendas':route;
  const menu=isAdmin
    ? [['central','Visão geral','home'],['catalogo','Catálogo','grid'],['pedidos-adm','Pedidos','bag'],
      ...(owner()?[['pessoas','Pessoas e equipe','users'],['repasses','Comissões','wallet'],['categorias','Categorias e taxas','grid'],['tendencias','Inteligência de mercado','trend'],['operacao','Central operacional','shield'],['empresa','Empresa e privacidade','building']]:[]),['novidades-adm','Novidades','news'],
      ...(owner()?[['projetos-adm','Projetos','building'],['integracoes','Integrações','plug'],['comercial','Promoções e pagamentos','trend'],['configuracoes','Configurações','settings'],['historico','Histórico','history']]:[])]
    : [['explorar','Vitrine','home'],['pedidos','Meus pedidos','bag'],['vendas','Quero vender','package'],
      ['afiliados','Meu trabalho','users'],
      ...(state.commerce.invitesEnabled?[['convites','Convidar e ganhar','users']]:[]),
      ...(state.commerce.promotionsEnabled?[['promocoes','Promover anúncios','trend']]:[]),...(state.cfg.projectsEnabled?[['projetos','Projetos','building']]:[]),
      ['novidades','Novidades','news'],['perfil','Meu perfil','person'],['privacidade','Privacidade','shield']];
  const topbar=isAdmin
    ? `<header class="topbar">
        <button class="icon-btn mobile-menu" data-action="menu" aria-label="Abrir menu" aria-controls="main-menu" aria-expanded="false">${icon('menu')}</button>
        <div class="breadcrumb">Administração<strong>${esc(menu.find(item=>item[0]===route)?.[1]||'Sua central')}</strong></div>
        <div class="top-actions">
          <span class="central-chip">Controle compartilhado</span>
          ${button('Área do usuário','switch-mode','secondary small')}
          <button class="icon-btn" data-action="notifications" aria-label="Notificações">${icon('bell')}<span id="unread" class="counter hidden">0</span></button>
          <div class="avatar">${esc(initialsFor(user))}</div>
          <div class="account">${esc((user.fullName||'Minha conta').split(' ').slice(0,2).join(' '))}<small>${owner()?'Proprietário':'Administrador'}</small></div>
          <button class="icon-btn" data-action="logout" aria-label="Sair da conta">${icon('logout')}</button>
        </div>
      </header>`
    : storefrontHeader({brand:state.cfg.brand,configured:state.configured,user,initials:initialsFor(user)});
  app.classList.toggle('marketplace-view',!isAdmin);
  app.innerHTML=`
    <aside id="main-menu" class="sidebar">
      <a class="brand" href="#${isAdmin?'central':'explorar'}"><img src="/logo.svg" alt=""><div><strong>${esc(state.cfg.brand||'SAM CONECTA')}</strong><small>${isAdmin?'Central de administração':'Marketplace'}</small></div></a>
      <div class="nav-label">${isAdmin?'ADMINISTRAÇÃO':'MINHA CONTA'}</div>
      <nav class="nav" aria-label="Outras páginas">${menu.map(([id,label,symbol])=>`<a href="#${id}" class="${activeRoute===id?'active':''}">${icon(symbol)}${label}</a>`).join('')}</nav>
      ${isAdmin&&owner()?`<div class="sidebar-footer"><div class="server-badge"><span class="dot ${state.configured?'ok':''}"></span>${state.configured?'Central configurada':'Aguardando configuração'}</div><small>Versão ${esc(state.version)} · revisão ${Number(state.cfg.revision||0)}</small><div class="gap-top"><a href="#implantacao">Ajuda e implantação</a></div></div>`:''}
      ${!isAdmin&&(isNative()||user)?`<div class="sidebar-footer row">${isNative()?button('Atualizar página','reload','secondary small'):''}${user?button('Sair da conta','logout','secondary small'):''}</div>`:''}
    </aside>
    <div class="nav-backdrop" data-action="menu"></div>
    <div class="shell">${topbar}<main class="content ${isAdmin?'':'market-content'}" id="content"></main></div>
    ${bottomNavigation(activeRoute,isAdmin)}`;
  const bridge=window.SamNative;
  if(typeof bridge?.syncNavigation==='function'){
    document.documentElement.classList.add('native-navigation');
    bridge.syncNavigation(isAdmin,activeRoute);
    if(typeof bridge.syncMarketLayout==='function')bridge.syncMarketLayout(!isAdmin);
  }
  updateUnread();
}

function toggleMenu(open){
  const sidebar=document.querySelector('.sidebar');
  if(!sidebar)return;
  const shouldOpen=open??!sidebar.classList.contains('open');
  sidebar.classList.toggle('open',shouldOpen);
  document.querySelector('.nav-backdrop')?.classList.toggle('open',shouldOpen);
  for(const trigger of document.querySelectorAll('[aria-controls="main-menu"]'))trigger.setAttribute('aria-expanded',String(shouldOpen));
}
const noLogin=()=>empty('Entre para continuar','Use sua conta para acompanhar pedidos, vender produtos e indicar para sua rede.',button('Entrar ou cadastrar','login'),'person');
async function route(){
  const epoch=++state.epoch,r=location.hash.slice(1)||'explorar';
  const linkedProduct=productIdFromRoute(r);
  const checkoutProduct=reviewRoute(r,'checkout'),checkoutPlan=reviewRoute(r,'pacote');
  chrome();const root=document.querySelector('#content');root.innerHTML='<div class="loading"><span class="spinner"></span>Carregando a central…</div>';
  if(adminApp()&&state.user&&!state.user.isAdmin){root.innerHTML=empty('Conta sem acesso administrativo','Entre com a conta proprietária ou uma conta autorizada.',button('Trocar conta','logout'),'shield');return;}
  if(!state.configured){root.innerHTML=empty('Plataforma indisponível','Tente novamente em instantes.',button('Atualizar','refresh'),'info');return;}
  if(state.cfg.maintenance&&!state.user?.isAdmin&&r!=='perfil'){root.innerHTML=empty('Plataforma em manutenção','A administração está atualizando a central. Volte em breve.','','settings');return;}
  try{
    let html='';
    if(r==='explorar')html=await catalogPage();
    else if(r==='catalogo')html=await catalogPage(true);
    else if(linkedProduct){
      const product=await api('/catalog/'+linkedProduct,{anonymous:true}).catch(error=>{
        if(error.code==='NOT_FOUND')return null;
        throw error;
      });
      if(epoch!==state.epoch)return;
      state.data.currentProduct=product;
      html=product?storefrontProduct(product,state.cfg.affiliatesEnabled)
        : empty('Anúncio indisponível','Explore os anúncios publicados no marketplace.',link('Voltar à vitrine','explorar'));
    }
    else if(checkoutProduct){
      const {product,options}=await api('/catalog/'+checkoutProduct+'/checkout',{anonymous:true});
      html=checkoutReview({item:product,options,kind:'product',user:state.user,brand:state.cfg.brand});
    }
    else if(r==='central'&&admin())html=await dashboard();
    else if(r==='implantacao'&&owner()&&admin())html=title('Como colocar sua central no ar','A configuração inicial conecta os aplicativos à sua plataforma.')+setupPage();
    else if(r==='implantacao')html=empty('Página indisponível','Volte ao catálogo para continuar.',link('Explorar produtos','explorar'),'info');
    else if(r==='privacidade')html=privacyPage(state.cfg,state.user,state.user?await collection('/privacy/requests'):[]);
    else if(!state.user)html=noLogin();
    else if(r==='perfil')html=storefrontProfile(state.user,state.cfg,initialsFor(state.user));
    else if(r==='vendas')html=await salesPage();
    else if(r==='convites')html=invitesPage(await inviteSummary(),location.origin);
    else if(r==='promocoes'){
      const [plans,orders]=await Promise.all([collection('/promotion-plans'),collection('/promotion-orders')]);
      html=promotionsPage(plans,orders,state.commerce.promotionsEnabled);
    }
    else if(checkoutPlan){
      const {plan,options}=await api('/promotion-plans/'+checkoutPlan+'/checkout');
      html=checkoutReview({item:plan,options,kind:'promotion',user:state.user,brand:state.cfg.brand});
    }
    else if(r==='afiliados')html=await affiliatePage();
    else if(r==='pedidos'||r==='pedidos-adm'&&admin())html=await ordersPage(r==='pedidos-adm');
    else if(r==='integracoes'&&owner()&&admin())html=await integrationsPage();
    else if(r==='comercial'&&owner()&&admin())html=await commerceAdmin();
    else if(r==='categorias'&&owner()&&admin())html=categoriesPage(await api('/admin/category-rules'));
    else if(r==='tendencias'&&owner()&&admin())html=trendsPage(await api('/admin/intelligence'),state.cfg);
    else if(r==='operacao'&&owner()&&admin())html=healthPage(await api('/admin/health'));
    else if(r==='empresa'&&owner()&&admin())html=businessPage(state.cfg,await collection('/admin/privacy-requests'));
    else if(r==='configuracoes'&&owner()&&admin())html=settingsPage();
    else if(r==='pessoas'&&owner()&&admin())html=await usersPage();
    else if(r==='repasses'&&owner()&&admin())html=await payoutsPage();
    else if(['novidades','novidades-adm'].includes(r))html=await newsPage(r==='novidades-adm'&&admin());
    else if(['projetos','projetos-adm'].includes(r))html=await projectsPage(r==='projetos-adm'&&owner()&&admin());
    else if(r==='historico'&&owner()&&admin())html=await auditPage();
    else html=empty('Página indisponível','Escolha uma opção no menu para continuar.',link('Explorar produtos','explorar'),'info');
    if(epoch!==state.epoch)return;root.innerHTML=html;
    if(linkedProduct&&state.data.currentProduct)track('views',linkedProduct);
    if(checkoutProduct)track('checkouts',checkoutProduct);
    if(r==='explorar'&&!admin()&&!modal.open&&!sessionStorage.getItem('sam.intro.seen')&&!localStorage.getItem('sam.intro.dismissed')){sessionStorage.setItem('sam.intro.seen','1');dialog('Conheça o SAM CONECTA',introHtml());}
  }catch(e){if(epoch===state.epoch)root.innerHTML=title('Não foi possível carregar','Confira a conexão com a sua central.')+empty('Operação indisponível',e.message,button('Tentar novamente','refresh'),'info');}
}
function setupPage(){return `<div class="grid two"><section class="panel"><div class="panel-head"><h2>Configuração inicial</h2>${badge('draft')}</div><ol class="checklist"><li>Envie a pasta do projeto ao GitHub e importe o repositório na Netlify.</li><li>Crie um projeto Firebase exclusivo e ative Authentication, Google, e-mail/senha e Firestore.</li><li>Preencha as variáveis de <code>.env.example</code> na Netlify e publique novamente.</li><li>Entre com o e-mail proprietário verificado para abrir o ADM.</li><li>Publique seus termos e sua privacidade em Configurações.</li><li>Cadastre o Mercado Pago em Integrações, teste e homologue uma compra.</li><li>Nos APKs, informe a mesma URL HTTPS publicada.</li></ol><p class="setup-footer">O ZIP inclui o guia completo para Firebase, GitHub, Netlify, Mercado Pago e Android.</p></section><section class="panel"><h2>Uma regra para todos os canais</h2><p>O servidor valida cada operação. O painel web e o ADM do celular consultam essa mesma regra, e o usuário recebe o resultado autorizado.</p><div class="callout"><h3>Conexão verificada por capacidade</h3><p>O teste informa se a API respondeu, autenticou e quais operações foram verificadas. Uma resposta positiva de login não comprova um pagamento completo.</p></div><div class="callout"><h3>Novos serviços por conectores</h3><p>Firebase, Mercado Pago e Stripe estão disponíveis. Outros bancos e pagamentos precisam de adaptadores. Uma troca de banco também precisa levar os dados existentes.</p></div><div class="callout"><h3>Aplicativos ligados à central</h3><p>As configurações são atualizadas a cada 20 segundos com a tela aberta. Cada comando também é conferido pelo servidor, mesmo se a tela ainda estiver desatualizada.</p></div></section></div>`;}
async function catalogPage(moderation=false){
  if(moderation&&!admin())throw new Error('Entre como administrador.');
  const path=moderation?'/admin/products':'/catalog';
  const page=await api(path);
  const products=page.items;
  state.data.catalog=products;
  state.data.catalogCursor=page.nextCursor;
  state.data.catalogPath=path;
  if(!moderation){
    const categories=state.cfg.categories;
    if(!categories.includes(filters.category))filters.category='';
    return storefrontHome(products,{
      categories,filters,affiliatesEnabled:state.cfg.affiliatesEnabled,user:state.user,nextCursor:page.nextCursor,
      invited:state.commerce.invitesEnabled&&Boolean(sessionStorage.getItem('sam.invite')),
    });
  }
  return title('Seu catálogo','Revise produtos e controle a publicação na rede.',button('Adicionar produto','new-product'))
    + `<div class="catalog-tools"><div class="search">${icon('search')}<input class="input" id="product-search" placeholder="Buscar por produto ou descrição" aria-label="Buscar produtos"></div><select class="filter" id="category-filter" aria-label="Categoria"><option value="">Todas as categorias</option>${state.cfg.categories.map(c=>`<option>${esc(c)}</option>`).join('')}</select><span id="admin-catalog-count" class="tag">${products.length} produtos carregados</span></div><div id="product-results">${productCards(products,true)}</div>${moreListings(page.nextCursor,'more-catalog')}`;
}
function productCards(products,moderation=false){return products.length?`<div class="product-grid">${products.map(p=>`<article class="product-card">${p.image?`<img class="product-image" src="${esc(p.image)}" alt="${esc(p.title)}" loading="lazy">`:`<div class="product-image placeholder">${icon(p.category==='Imóveis'?'building':'package')}</div>`}<div class="product-body"><div class="row"><span class="product-category">${esc(p.category)}</span>${moderation?productBadge(p.status):''}</div><h3>${esc(p.title)}</h3><div class="product-price">${money(p.priceCents)}</div><div class="affiliate-tag">${p.affiliateBp&&state.cfg.affiliatesEnabled?`${icon('users')} Comissão de ${pct(p.affiliateBp)} por venda confirmada`:p.saleMode==='manual'?'Negociação acompanhada pela equipe':'Compra com pagamento online'}</div><div class="row"><button class="button secondary small" data-action="product" data-id="${esc(p.id)}">Ver detalhes</button>${moderation?`<button class="button secondary small" data-action="edit-product" data-id="${esc(p.id)}">Editar anúncio</button><button class="button small" data-action="moderate" data-id="${esc(p.id)}">Gerenciar</button>`:`<button class="button small" data-action="buy" data-id="${esc(p.id)}" ${!p.stock?'disabled':''}>${p.stock?p.saleMode==='manual'?'Tenho interesse':'Comprar':'Indisponível'}</button>`}</div></div></article>`).join('')}</div>`:empty('Seu catálogo está começando','Os produtos publicados aparecerão aqui, com categoria, preço e comissão.',state.user?button('Cadastrar meu primeiro produto','new-product'):button('Quero participar','login'));}
function productDetail(p){dialog(p.title,`${productPhotos(p).length?`<div class="product-gallery">${productPhotos(p).map((url,index)=>`<img class="detail-image" src="${esc(url)}" alt="Foto ${index+1} de ${esc(p.title)}" loading="lazy">`).join('')}</div>`:''}<p class="gap-top">${esc(p.category)} · ${p.saleMode==='manual'?'Negociação assistida':'Pagamento online'}</p><div class="product-price">${money(p.priceCents)}</div><div class="description">${esc(p.description)}</div><p class="gap-top">Comissão de indicação: ${pct(p.affiliateBp)}. Disponibilidade: ${stockLabel(p)}.</p><div class="dialog-actions">${state.cfg.affiliatesEnabled&&p.affiliateBp>0?`<button class="button secondary" data-action="affiliate-link" data-id="${esc(p.id)}">Obter link de indicação</button>`:''}<button class="button" data-action="buy" data-id="${esc(p.id)}" ${!p.stock?'disabled':''}>${p.saleMode==='manual'?'Solicitar atendimento':'Escolher pagamento'}</button></div>`);}
async function dashboard(){
  const [orders,products,users]=await Promise.all([collection('/admin/orders'),collection('/admin/products'),owner()?collection('/admin/users'):Promise.resolve([])]);state.data.orders=orders;
  const paid=orders.filter(o=>o.kind!=='promotion'&&['paid','partially_refunded'].includes(o.paymentStatus));const fee=paid.reduce((s,o)=>s+(o.recognizedFeeCents||0),0);
  return title('Tudo conectado. Você no controle.','Acompanhe a operação compartilhada pelo painel web e pelo ADM do celular.',owner()?'<div class="row">'+link('Gerenciar integrações','integracoes')+link('Promoções e pagamentos','comercial')+'</div>':link('Ver pedidos','pedidos-adm'))+`<div class="grid four"><div class="panel metric"><div class="label">Vendas confirmadas ${icon('bag')}</div><div class="value">${paid.length}</div><div class="note">Entre os pedidos carregados</div></div><div class="panel metric"><div class="label">Receita bruta da taxa ${icon('wallet')}</div><div class="value">${money(fee)}</div><div class="note">Antes das tarifas do provedor</div></div><div class="panel metric"><div class="label">Atendimentos pendentes ${icon('bell')}</div><div class="value">${orders.filter(o=>o.paymentStatus==='manual_review'||o.checkoutError||o.needsAttention).length}</div><div class="note">Negociações e revisões</div></div><div class="panel metric"><div class="label">Produtos na rede ${icon('package')}</div><div class="value">${products.length}</div><div class="note">${products.filter(p=>p.status==='pending').length} aguardando aprovação</div></div></div>${mpFinanceSummary(orders)}${cryptoFinanceSummary(orders)}<div class="grid two gap-top"><section class="panel"><div class="panel-head"><h2>Operação da central</h2><span class="status good">Revisão ${state.cfg.revision}</span></div><div class="activity-item"><div class="activity-icon">${icon('monitor')}</div><div><strong>Painel web principal</strong><p>Configurações, integrações, taxas e histórico.</p></div></div><div class="activity-item"><div class="activity-icon">${icon('phone')}</div><div><strong>ADM no celular</strong><p>As operações passam pelo mesmo servidor e usam as regras atuais.</p></div></div><div class="activity-item"><div class="activity-icon">${icon('users')}</div><div><strong>Área do usuário</strong><p>${users.length} contas carregadas · ${state.cfg.marketplaceEnabled?'Catálogo habilitado':'Catálogo pausado'}.</p></div></div></section><section class="panel"><h2>Próximos atendimentos</h2>${orders.filter(o=>o.paymentStatus==='manual_review').slice(0,4).map(o=>`<div class="activity-item"><div class="activity-icon">${icon('bag')}</div><div><strong>${esc(o.productTitle)}</strong><p>${money(o.totalCents)} · Atendimento humano</p><button class="button secondary small" data-action="order" data-id="${esc(o.id)}">Abrir pedido</button></div></div>`).join('')||'<p>Nenhuma negociação assistida pendente nos registros carregados.</p>'}</section></div><section class="panel gap-top"><div class="panel-head"><h2>Pedidos recentes</h2>${link('Ver todos','pedidos-adm')}</div>${ordersTable([...orders].sort((a,b)=>String(b.createdAt).localeCompare(a.createdAt)).slice(0,5))}</section><p class="footer-note">Totais calculados sobre até 1.000 registros carregados. Comissões de afiliados são separadas da receita da plataforma.</p>`;
}
function moreListings(cursor,action){
  return cursor?`<div class="row gap-top"><button type="button" class="button secondary" data-action="${action}">Carregar mais anúncios</button></div>`:'';
}
function sellerRows(products){
  return products.map(p=>`<tr><td><strong>${esc(p.title)}</strong><small>${esc(p.category)}</small></td>
    <td>${money(p.priceCents)}</td><td>${pct(p.affiliateBp)}</td><td>${productBadge(p.status)}${p.promotion?`<small>Destaque: ${promotionLabel(p)}</small>`:''}</td>
    <td><div class="row">
      <button class="button secondary small" data-action="edit-product" data-id="${esc(p.id)}">Editar anúncio</button>
      ${state.commerce.promotionsEnabled&&p.status==='published'?`<button class="button secondary small" data-action="request-promotion" data-id="${esc(p.id)}">${icon('trend')} Promover</button>`:''}
    </div></td></tr>`).join('');
}
async function salesPage(){
  const page=await api('/products/mine'),products=page.items;
  state.data.mine=products;state.data.mineCursor=page.nextCursor;
  return title('Venda para a sua rede','Cadastre, edite e acompanhe seus anúncios.',button('Novo produto','new-product'))
    + (!state.user.completed?`<div class="strip">Complete o cadastro antes de cadastrar um produto. ${link('Completar perfil','perfil')}</div>`:'')
    + `<section class="panel">
      <div class="panel-head"><div><h2>Recebimentos</h2><p>${owner()?'Sua conta de recebimento fica em Integrações.':state.commerce.centralCollection?'A SAM CONECTA recebe e repassa o valor líquido da sua venda por Pix.':state.sellerConnected?'Sua conta Mercado Pago já está vinculada.':'Vincule a sua conta Mercado Pago para receber por esse provedor.'}</p></div>
      ${!owner()&&state.sellerConnected?'<span class="status good">Mercado Pago vinculado</span>':''}</div>
      <div class="row">
        ${!owner()&&state.commerce.centralCollection?button('Cadastrar chave Pix','pix-destination','secondary'):!owner()&&!state.sellerConnected?button('Vincular Mercado Pago','seller-connect','secondary'):''}
        ${state.stripeSellerConnected?'<span class="status good">Stripe Connect vinculada</span>':''}
      </div>
      <small>Taxa da plataforma: ${pct(state.cfg.platformFeeBp)}.</small>
    </section>
    <section class="panel gap-top">
      <div class="panel-head"><h2>Meus anúncios</h2>${state.commerce.promotionsEnabled?link('Ver pacotes de promoção','promocoes'):''}</div>
      ${products.length?`<div class="table-wrap"><table><thead><tr><th>Anúncio</th><th>Valor</th><th>Comissão</th><th>Situação</th><th>Ações</th></tr></thead><tbody id="seller-product-rows">${sellerRows(products)}</tbody></table></div>`
        :empty('Seu primeiro anúncio','Adicione fotos, descrição e preço.',button('Cadastrar produto','new-product'))}
      ${moreListings(page.nextCursor,'more-mine')}
    </section>`;
}
async function commerceAdmin(){
  const [config,plans,promotions,invites]=await Promise.all([
    api('/admin/commerce'),collection('/admin/promotion-plans'),collection('/admin/promotions'),collection('/admin/invites'),
  ]);
  state.data.plans=plans;
  state.data.promotions=promotions;
  state.data.invites=invites;
  return adminCommercePage(config,plans,promotions,invites);
}
async function inviteSummary(){
  const first=await api('/invites');
  const items=[...first.items];
  let cursor=first.nextCursor,pages=1;
  while(cursor&&pages<10){const page=await api('/invites?cursor='+encodeURIComponent(cursor));items.push(...page.items);cursor=page.nextCursor;pages++;}
  return {...first,items};
}
const selectedPhotos = new WeakMap();
const formatPrice = new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
function productStockField(category,stock){
  const optional=stockIsOptional(category,ruleFor(state.cfg,category).schema);
  return field(optional?'Quantidade (opcional)':'Unidades disponíveis','stock',stock??(optional?'':1),'number',`min="0" max="1000000" step="1" ${optional?'placeholder="Um anúncio"':'required'}`)+`<small data-stock-help ${optional?'':'hidden'}>Um carro ou imóvel por anúncio, por padrão. Deixe vazio para manter a disponibilidade atual na edição.</small>`;
}
function syncStockField(form){
  const input=form.elements.stock, optional=stockIsOptional(val(form,'category'),ruleFor(state.cfg,val(form,'category')).schema);
  input.required=!optional;
  input.placeholder=optional?'Um anúncio':'';
  input.closest('label').querySelector('span').textContent=optional?'Quantidade (opcional)':'Unidades disponíveis';
  form.querySelector('[data-stock-help]').hidden=!optional;
}
function productForm(p={}){
  const photos=productPhotos(p);
  dialog(p.id?'Editar produto':'Cadastrar produto',`<form data-form="product" data-id="${esc(p.id||'')}">
    <div class="form-grid">
      ${field('Nome do produto','title',p.title,'text','required maxlength="120"')}
      ${select('Categoria','category',state.cfg.categories,p.category||state.cfg.categories[0])}
      ${field('Preço em R$','price',p.priceCents?formatPrice.format(p.priceCents/100):'','text','required inputmode="decimal" placeholder="0,00"')}
      ${select('Como acontece a venda','saleMode',[['online','Pagamento online'],['manual','Negociação assistida']],p.saleMode||'online')}
      <div>${productStockField(p.category||state.cfg.categories[0],p.stock)}</div>
      <div class="wide listing-step" id="product-specs">${specInputs(p.category||state.cfg.categories[0],state.cfg,p.specifications)}</div>
      <div class="wide">${area('Descrição do produto','description',p.description,'required minlength="10" maxlength="6000"')}</div>
      <div class="wide">
        ${check('Permitir afiliados independentes divulgarem este anúncio', 'affiliateRequested',p.affiliateRequested??Boolean(p.affiliateBp))}
        ${check('Permitir vendedores aprovados da equipe SAM divulgarem este anúncio','teamRequested',p.teamRequested)}
        <small>A administração define as duas comissões. Apenas uma é aplicada por venda.</small>
        <div data-price-advice>${quoteHtml(state.cfg,p.category||state.cfg.categories[0],p.priceCents||0)}</div>
        <fieldset class="photo-picker">
          <legend>Fotos do anúncio</legend>
          ${photos.map((url,index)=>`<label class="retained-photo"><img src="${esc(url)}" alt="Foto ${index+1}"><input type="checkbox" name="keepPhoto" value="${esc(url)}" checked> Manter foto ${index+1}</label>`).join('')}
          <label class="field"><span>Adicionar até 10 fotos</span><input class="input" name="photo" type="file" multiple accept="image/jpeg,image/png,image/webp"></label>
          <div data-selected-photos aria-live="polite"></div>
          <small>A primeira foto aparece na capa do anúncio.</small>
        </fieldset>
        ${field('URL HTTPS de uma foto (opcional)','image','','url')}
      </div>
    </div>
    ${field('Link do anúncio (opcional)','listingUrl',p.listingUrl,'url','maxlength="2048" placeholder="https://"')}
    <p>Taxa da plataforma: ${pct(state.cfg.platformFeeBp)}.</p>
    <div class="dialog-actions"><button class="button" type="submit">Salvar produto</button></div>
  </form>`);
}
document.addEventListener('input',event=>{
  const field=event.target;
  if(!field.matches('[data-form="product"] [name="price"]'))return;
  const [integer, fraction]=field.value.replace(/[^\d,]/g,'').split(',',2);
  const grouped=integer.slice(0,12).replace(/\B(?=(\d{3})+(?!\d))/g,'.');
  field.value=fraction===undefined?grouped:`${grouped||'0'},${fraction.slice(0,2)}`;
});
document.addEventListener('focusout',event=>{
  const field=event.target;
  if(!field.matches('[data-form="product"] [name="price"]')||!field.value)return;
  const numeric=field.value.replace(/\./g,'').replace(',','.');
  field.value=formatPrice.format(Number(numeric));
});
document.addEventListener('change',event=>{
  const input=event.target;
  if(!input.matches('[data-form="product"] [name="photo"]'))return;
  const form=input.form;
  const files=[...(selectedPhotos.get(form)||[]),...input.files];
  input.value='';
  if(files.length>10){toast('Escolha até 10 fotos.',true);return;}
  selectedPhotos.set(form,files);
  form.querySelector('[data-selected-photos]').innerHTML=files.map((file,index)=>
    `<div class="row">${esc(file.name)} <button type="button" class="button ghost small" data-action="remove-photo" data-id="${index}">Remover</button></div>`
  ).join('');
});
async function affiliatePage(){const d=await api('/affiliations/work');return workPage(d,state.cfg,commissionsTable);}
function ordersTable(rows){return rows.length?`<div class="table-wrap"><table><thead><tr><th>Pedido / produto</th><th>Valor</th><th>Pagamento</th><th>Data</th><th>Ação</th></tr></thead><tbody>${rows.map(o=>`<tr><td><strong>${esc(o.productTitle)}</strong><small>${esc(o.id.slice(-10))}${o.checkoutError?' · Checkout em revisão':''}${o.needsAttention?' · Atenção ao estoque':''}</small></td><td>${money(o.totalCents)}</td><td>${badge(o.paymentStatus)}${o.saleMode==='online'?`<small>${esc(orderPaymentLabel(o))}</small>`:''}</td><td class="nowrap">${date(o.createdAt)}</td><td><button class="button secondary small" data-action="order" data-id="${esc(o.id)}">Abrir</button></td></tr>`).join('')}</tbody></table></div>`:empty('Nenhum pedido por aqui','As compras e solicitações de negociação aparecerão nesta lista.');}
async function ordersPage(all){const rows=await collection(all?'/admin/orders':'/orders');state.data.orders=rows;return title(all?'Pedidos da plataforma':'Meus pedidos',all?'Pagamentos online e negociações que precisam da sua equipe.':'Acompanhe suas compras e vendas na mesma conta.')+`<section class="panel">${ordersTable([...rows].sort((a,b)=>String(b.createdAt).localeCompare(a.createdAt)))}</section>`;}
function mpFeeValue(o){if(o.paymentProvider==='nowpayments')return o.nowSettlement?money(o.totalCents-o.nowSettlement.netCents):'A converter';const f=o.mpFinancial;return f?.state==='verified'?money(f.deductedCents):'A conferir';}
function mpNetFee(o){if(o.paymentProvider==='nowpayments')return o.nowSettlement?money(o.platformCents-(o.totalCents-o.nowSettlement.netCents)):'A converter';const f=o.mpFinancial;return f?.state==='verified'?money(f.platformNetFeeCents):'A conferir';}
function cryptoFinanceSummary(orders){if(!owner())return '';const paid=orders.filter(o=>o.paymentProvider==='nowpayments'&&o.cryptoEmbedded&&o.paymentStatus==='paid'),converted=paid.filter(o=>o.nowSettlement);if(!paid.length)return '';return `<section class="panel gap-top"><div class="panel-head"><h2>Conciliação · criptomoedas</h2>${link('Conferir pedidos','pedidos-adm')}</div><div class="grid three"><div class="metric"><div class="label">Vendas confirmadas</div><div class="value">${money(paid.reduce((s,o)=>s+o.totalCents,0))}</div></div><div class="metric"><div class="label">Valor líquido convertido em reais</div><div class="value">${money(converted.reduce((s,o)=>s+o.nowSettlement.netCents,0))}</div></div><div class="metric"><div class="label">Taxa SAM após custos</div><div class="value">${money(converted.reduce((s,o)=>s+o.platformCents-(o.totalCents-o.nowSettlement.netCents),0))}</div></div></div><small>${converted.length} de ${paid.length} vendas registradas com conversão e saldo. Cripto ainda não convertida não entra nos valores líquidos.</small></section>`;}
function cryptoFinanceDetail(o){if(!owner()||o.paymentProvider!=='nowpayments'||!o.cryptoEmbedded)return '';const f=o.nowFinancial,v=o.nowSettlement;return `<section class="panel gap-top"><h3>Conciliação de criptomoedas</h3><p>Valor bruto em reais: ${money(o.totalCents)}<br>Valor do vendedor: ${money(o.sellerCents)}<br>Comissão do afiliado: ${money(o.affiliateCents||0)}</p><p>Líquido em cripto informado pela API: <strong>${f?.outcomeAmount?esc(f.outcomeAmount+' '+(f.outcomeCurrency||'').toUpperCase()):'A confirmar'}</strong></p>${f?.fee?`<small>Tarifas informadas em ${esc(f.fee.currency.toUpperCase())}: ${Object.entries(f.fee).filter(([k])=>k!=='currency').map(([k,n])=>esc(k)+': '+esc(n)).join(' · ')||'Não discriminadas'}.</small>`:''}${v?`<p>Conversão líquida registrada: ${money(v.netCents)}<br>Saldo em reais destinado aos repasses: ${money(v.fundedCents)}<br>Custo da conversão e recebimento: ${money(o.totalCents-v.netCents)}<br>Taxa SAM após custos: <strong>${mpNetFee(o)}</strong></p><small>Conciliação registrada pelo ADM: ${esc(v.reference)}.</small>`:`<p>A NOWPayments não deposita automaticamente saldo no Mercado Pago. Registre o líquido efetivo em reais após converter e financiar o repasse.</p>${o.paymentStatus==='paid'&&f?.outcomeAmount?`<button class="button secondary" data-action="crypto-reconcile" data-id="${esc(o.id)}">Registrar conversão e saldo</button>`:''}`}</section>`;}
function mpFinanceDetail(o){if(!owner()||o.saleMode!=='online'||o.paymentProvider&&o.paymentProvider!=='mercadopago'||o.useSplit)return '';const f=o.mpFinancial;return `<section class="panel gap-top"><h3>Conciliação da plataforma</h3><p>Recebimento total: <strong>${money(o.totalCents)}</strong><br>Taxa bruta SAM: ${money(o.platformCents||0)}${o.collectionMode==='central'? `<br>Valor do vendedor: ${money(o.sellerCents)}<br>Comissão do afiliado: ${money(o.affiliateCents||0)}` :''}</p>${f?.state==='verified'?`<p>Valor líquido recebido: <strong>${money(f.netCents)}</strong><br>Descontos reais do recebimento: <strong>${money(f.deductedCents)}</strong><br>Tarifa Mercado Pago identificada: ${f.mpFeeCents==null?'Não detalhada':money(f.mpFeeCents)}<br>Taxa SAM após descontos: <strong>${money(f.platformNetFeeCents)}</strong></p>${f.platformNetFeeCents<0?'<div class="strip">Os descontos excederam a taxa da plataforma. Confira o saldo antes de efetuar repasses.</div>':''}`:'<p>Valor líquido e tarifas ainda não conciliados. Consulte o pagamento para atualizar; estornos e contestações exigem conferência.</p>'}<small>As deduções do recebimento são de responsabilidade da plataforma. Não reduzem o valor contratado do vendedor ou do afiliado. O custo de transferências posteriores não está incluído.</small></section>`;}
function mpFinanceSummary(orders){if(!owner())return '';const rows=orders.filter(o=>o.collectionMode==='central'&&o.paymentStatus==='paid'&&o.paymentProvider!=='nowpayments'),verified=rows.filter(o=>o.mpFinancial?.state==='verified');const gross=verified.reduce((s,o)=>s+o.totalCents,0),deductions=verified.reduce((s,o)=>s+o.mpFinancial.deductedCents,0),net=verified.reduce((s,o)=>s+o.mpFinancial.platformNetFeeCents,0);return `<section class="panel gap-top"><div class="panel-head"><h2>Conciliação · Mercado Pago</h2>${link('Conferir repasses','repasses')}</div><div class="grid three"><div class="metric"><div class="label">Vendas conciliadas</div><div class="value">${money(gross)}</div></div><div class="metric"><div class="label">Descontos do recebimento</div><div class="value">${money(deductions)}</div></div><div class="metric"><div class="label">Taxa SAM após descontos</div><div class="value">${money(net)}</div></div></div><small>${verified.length} de ${rows.length} vendas pagas com dados conciliados. Demais valores não foram contabilizados; confira pedidos, estornos e transferências separadamente.</small></section>`;}
async function orderDialog(oid){const o=await api('/orders/'+oid);state.data.selectedOrder=o;if(o.kind==='promotion'){dialog('Pacote de promoção',promotionOrderDetail(o));return;}dialog('Detalhes do pedido',`<h3>${esc(o.productTitle)}</h3><div class="row">${badge(o.paymentStatus)}${badge(o.fulfillment)}</div><div class="product-price">${money(o.totalCents)}</div>${o.saleMode==='online'?`<p>${esc(orderPaymentLabel(o))}</p>`:''}<p>Código: <code>${esc(o.id)}</code><br>Criado em ${date(o.createdAt)}</p><p>Taxa da plataforma: ${money(o.platformCents)}<br>Comissão da indicação: ${money(o.affiliateCents)}</p>${mpFinanceDetail(o)}${cryptoFinanceDetail(o)}${o.manualReference?`<p>Referência: ${esc(o.manualReference)}</p>`:''}${o.saleMode==='manual'?'<div class="strip info">A equipe foi avisada. A conclusão desta negociação depende de atendimento humano.</div>':'<p>A confirmação do pagamento vem do provedor que processou o pedido.</p>'}${o.cryptoReview?'<div class="strip">Pagamento em criptomoeda em revisão. A compra aguarda a confirmação do valor integral.</div>':''}${o.checkoutError?'<div class="strip">A criação do checkout precisa ser revisada com o provedor. Evite repetir o pedido antes da conferência.</div>':''}<div class="dialog-actions">${(o.checkoutUrl||o.embedded)&&o.buyerId===state.user.uid&&['pending','awaiting_checkout'].includes(o.paymentStatus)?`<button class="button" data-action="open-checkout" data-id="${esc(o.id)}">Abrir pagamento</button>`:''}${o.saleMode==='online'?`<button class="button secondary" data-action="sync-order" data-id="${esc(o.id)}">Consultar pagamento</button>`:''}${state.user.isAdmin&&o.paymentStatus==='manual_review'?`<button class="button" data-action="manual-confirm" data-id="${esc(o.id)}">Registrar venda confirmada</button><button class="button secondary" data-action="manual-cancel" data-id="${esc(o.id)}">Cancelar negociação</button>`:''}${state.user.isAdmin&&['paid','partially_refunded'].includes(o.paymentStatus)?`<button class="button secondary" data-action="fulfill" data-id="${esc(o.id)}">Atualizar entrega</button>`:''}</div>`);}
function promotionOrderDetail(order){
  const awaiting=['pending','awaiting_checkout'].includes(order.paymentStatus);
  return `<div class="panel-head"><h3>${esc(order.plan.title)}</h3>${badge(order.paymentStatus)}</div>
    <strong class="product-price">${money(order.totalCents)}</strong><p>${esc(orderPaymentLabel(order))}</p><p>${order.plan.slots} crédito(s) de ${order.plan.days} dia(s).</p>
    ${mpFinanceDetail(order)}${cryptoFinanceDetail(order)}${order.cryptoReview?'<div class="strip">O pacote aguarda a confirmação do valor integral em criptomoeda.</div>':''}
    <div class="row">${awaiting&&(order.checkoutUrl||order.embedded)&&order.buyerId===state.user.uid?button('Abrir pagamento','open-checkout'):''}
      <button class="button secondary" data-action="sync-order" data-id="${esc(order.id)}">Consultar pagamento</button>
    </div>`;
}
async function integrationsPage(){
  const [data,embedded] = await Promise.all([api('/admin/integrations'),api('/admin/embedded-checkout')]);
  state.data.embedded=embedded;
  state.data.integrations = data;
  const payment = data.mercadopago;
  const health = payment.health;
  const paymentStatus = !payment.configured ? 'A configurar'
    : health?.authenticated ? 'Autenticação verificada' : 'Credenciais salvas';
  const webhook = new URL('/api/webhooks/mercadopago', location.origin).href;
  const callback = new URL('/api/oauth/mercadopago/callback', location.origin).href;
  const crypto = data.nowpayments;
  const cryptoStatus = crypto.health?.authenticated ? 'Autenticação verificada'
    : crypto.source==='panel' ? 'Credenciais salvas' : crypto.configured ? 'Configurada no servidor' : 'A configurar';

  return title('Integrações','Gerencie os pagamentos e a conexão com o Firebase.') + `
    <section class="panel payment-panel">
      <div class="panel-head">
        <div class="connection">
          <div class="provider-icon">${icon('wallet')}</div>
          <div><h2>Mercado Pago</h2><small>Processamento de pagamentos e repasses</small></div>
        </div>
        <span class="status ${health?.authenticated?'good':'warn'}">${paymentStatus}</span>
      </div>
      <div class="payment-details">
        ${field('URL de Webhook','mp-webhook',webhook,'url','readonly')}
        ${field('URL de redirecionamento OAuth','mp-callback',callback,'url','readonly')}
      </div>
      ${payment.configured?'':'<p>Cadastre essas URLs na aplicação do Mercado Pago e salve as credenciais.</p>'}
      <div class="row">
        ${button(payment.configured?'Editar credenciais':'Configurar Mercado Pago','configure-mp',payment.configured?'secondary':'')}
        <button class="button secondary" data-action="test-integration" data-id="mercadopago">Testar conexão</button>
        ${link('Ajustar taxa da plataforma','configuracoes')}
        ${link('Outros meios de pagamento','comercial')}
      </div>
      ${health?`<p class="footer-note gap-top">Último teste: ${date(health.checkedAt)}</p>`:''}
    </section>
    <section class="panel payment-panel gap-top">
      <div class="panel-head"><div class="connection"><div class="provider-icon">${icon('shield')}</div><div><h2>Checkout próprio SAM CONECTA</h2><small>Pix, cartões e criptomoedas na sua plataforma</small></div></div><span class="status ${embedded.configured&&embedded.enabled?'good':'warn'}">${embedded.enabled&&embedded.configured?'Ativo':embedded.enabled?'Revisar configuração':'Desativado'}</span></div>
      <p>Use a Public Key de produção da mesma aplicação. Seu Access Token e webhook já cadastrados são preservados. Válido para recebimento próprio ou central autorizado.</p>
      <div class="row">${button('Configurar checkout próprio','configure-embedded')}${link('Meios de pagamento','comercial')}</div>
    </section>
    <section class="panel payment-panel gap-top" aria-labelledby="nowpayments-title">
      <div class="panel-head">
        <div class="connection">
          <div class="provider-icon">${icon('coin')}</div>
          <div><h2 id="nowpayments-title">NOWPayments</h2><small>Checkout em criptomoedas</small></div>
        </div>
        <span class="status ${crypto.health?.authenticated?'good':'warn'}">${cryptoStatus}</span>
      </div>
      ${crypto.health?.coinCount!==undefined?'<p><strong>'+Number(crypto.health.coinCount)+' moedas disponíveis no checkout</strong> · quantidade no último teste.</p>':''}
      ${field('Webhook NOWPayments','nowpayments-webhook',new URL('/api/webhooks/nowpayments',location.origin).href,'url','readonly')}
      <div class="row">
        ${button(crypto.source==='panel'?'Editar credenciais da NOWPayments':'Configurar NOWPayments','configure-nowpayments')}
        ${crypto.configured?'<button class="button secondary" data-action="test-integration" data-id="nowpayments">Testar conexão</button>':''}
        ${link('Ativar no checkout','comercial')}
      </div>
    </section>
    <div class="grid two gap-top">
      <section class="panel">
        <div class="connection">
          <div class="provider-icon firebase">${icon('database')}</div>
          <div><h2>Firebase</h2><small>${esc(data.firebase.projectId)}</small></div>
        </div>
        <div class="row gap-top">
          <button class="button secondary" data-action="test-integration" data-id="firebase">Testar conexão</button>
          ${data.firebase.health?`<small>Último teste: ${date(data.firebase.health.checkedAt)}</small>`:''}
        </div>
      </section>
      <section class="panel">
        <h2>Outros provedores</h2>
        <p>${data.providers.filter(provider=>!provider.implemented).map(provider=>esc(provider.name)).join(', ')} exigem integração no servidor.</p>
        ${button('Ver requisitos','adapter-help','secondary')}
      </section>
    </div>`;
}
function embeddedForm(){const c=state.data.embedded;dialog('Checkout próprio SAM CONECTA',`<form data-form="embedded-checkout" data-revision="${c.revision}"><p>Copie a Public Key em Credenciais de produção da mesma aplicação do Mercado Pago. Não é o Access Token. A configuração antiga não será apagada.</p>${field(c.hasPublicKey?'Public Key · salva (vazio conserva)':'Public Key de produção','publicKey','','text','autocomplete="off" maxlength="180"')}${check('Ativar checkout incorporado', 'enabled',c.enabled)}<p class="footer-note">Para alterar a configuração, entre novamente na conta se a sessão estiver antiga. A validação consulta a conta sem cobrar nada. Os serviços de cartão e Pix dependem da habilitação no Mercado Pago.</p><button class="button full" type="submit">Salvar checkout</button></form>`);}
function mpForm(){const c=state.data.integrations.mercadopago;dialog('Conectar Mercado Pago',`<form data-form="mercadopago" data-revision="${c.revision}"><p>As credenciais são criptografadas no servidor. Campos vazios preservam os valores salvos.</p>${select('Ambiente','environment',[['test','Testes'],['production','Produção']],c.environment)}${field(`Access Token${c.fields.accessToken?' · salvo':''}`,'accessToken','','password','autocomplete="new-password"')}${field(`Segredo da assinatura Webhook${c.fields.webhookSecret?' · salvo':''}`,'webhookSecret','','password','autocomplete="new-password"')}${field(`Client ID para OAuth de vendedores${c.fields.clientId?' · salvo':''}`,'clientId','','text','autocomplete="off"')}${field(`Client Secret para OAuth${c.fields.clientSecret?' · salvo':''}`,'clientSecret','','password','autocomplete="new-password"')}<p class="footer-note">Ao salvar credenciais, os pagamentos são pausados até um novo teste e a reativação em Configurações. Nenhuma chave é devolvida ao aplicativo.</p><div class="dialog-actions"><button class="button" type="submit">Salvar conexão</button></div></form>`);}
function nowPaymentsForm(){
  const connection=state.data.integrations.nowpayments;
  const attributes='autocomplete="new-password" maxlength="1500"'+(connection.configured?'':' required');
  dialog('Conectar NOWPayments',`<form data-form="nowpayments" data-revision="${connection.revision}">
    <p>${connection.configured?'Campos vazios preservam as chaves cadastradas.':'Cole a API Key e o segredo IPN do painel da NOWPayments.'}</p>
    ${field('Chave de API','apiKey','','password',attributes)}
    ${field('Segredo IPN','ipnSecret','','password',attributes)}
    <button type="submit" class="button full">Salvar conexão</button>
  </form>`);
}
function settingsPage(){const c=state.cfg;return title('Configurações da central','As regras salvas aqui valem para os aplicativos e para o navegador.')+`<section class="panel"><form data-form="settings" data-revision="${c.revision}"><div class="settings-section"><h2>Identidade e acesso</h2><div class="form-grid">${field('Nome da plataforma','brand',c.brand,'text','required maxlength="70"')}${field('Taxa da plataforma (%)','fee',decimal(c.platformFeeBp),'text','required inputmode="decimal"')}</div>${check('Modo de manutenção','maintenance',c.maintenance,'Pausa operações dos usuários. A administração mantém acesso.')}${check('Habilitar catálogo e vendas','marketplaceEnabled',c.marketplaceEnabled)}${check('Habilitar indicações de afiliados','affiliatesEnabled',c.affiliatesEnabled)}${check('Habilitar pagamentos Mercado Pago','paymentsEnabled',c.paymentsEnabled,'Exige credenciais testadas e PAYMENTS_ENABLED=true na Netlify.')}${check('Exibir projetos de aportes','projectsEnabled',c.projectsEnabled,'Exibe projetos publicados e permite registrar interesse. Sem cobrança nem rendimento automático nesta versão.')}</div><div class="settings-section"><h2>Categorias do catálogo</h2>${area('Uma categoria por linha','categories',c.categories.join('\n'),'required maxlength="2500"')}</div><div class="settings-section"><h2>Termos e privacidade</h2><p>Publique os textos específicos da sua operação. Ao alterar os textos, altere também a versão para solicitar um novo aceite.</p>${field('Versão dos termos','termsVersion',c.termsVersion,'text','required maxlength="80"')}${area('Termos de uso publicados','termsText',c.termsText,'maxlength="30000"')}${area('Política de privacidade publicada','privacyText',c.privacyText,'maxlength="30000"')}</div><div class="row"><span class="tag">Revisão carregada: ${c.revision}</span><button class="button right" type="submit">Salvar configurações</button></div></form></section>`;}
async function usersPage(){const rows=await collection('/admin/users'),bonuses=await collection('/admin/team-bonuses');state.data.users=rows;return title('Pessoas e equipe de vendas','Controle acessos, candidaturas, chaves Pix e bonificações.')+`<section class="panel"><div class="table-wrap"><table><thead><tr><th>Pessoa</th><th>Perfil</th><th>Equipe / Pix</th><th>Ação</th></tr></thead><tbody>${rows.map(u=>`<tr><td><strong>${esc(u.fullName||'Cadastro incompleto')}</strong><small>${esc(u.email)}</small></td><td>${badge(u.status)}<small>${u.seller?'Anunciante · ':''}${u.affiliate?'Afiliado':''}</small></td><td>${esc(teamLabel(u.teamStatus))}<small>${esc(u.pix?.mask||'Pix não cadastrado')}</small></td><td>${u.uid!==state.user.uid?`<button class="button secondary small" data-action="manage-user" data-id="${esc(u.uid)}">Acesso</button> <button class="button secondary small" data-action="team-manage" data-id="${esc(u.uid)}">Equipe</button> ${u.teamStatus==='active'?`<button class="button secondary small" data-action="team-bonus" data-id="${esc(u.uid)}">Bonificação</button>`:''}`:''} <button class="button secondary small" data-action="reveal-user" data-id="${esc(u.uid)}">Dados protegidos</button>${u.seller?` <button class="button secondary small" data-action="link-stripe-seller" data-id="${esc(u.uid)}">Vincular Stripe</button>`:''}</td></tr>`).join('')}</tbody></table></div></section><section class="panel gap-top"><h2>Bonificações</h2>${bonusList(bonuses,true)}</section>`;}

function commissionsTable(rows,payout){return rows.length?`<div class="table-wrap"><table><thead><tr><th>Venda</th><th>Apurado</th><th>Repassado</th><th>Diferença</th>${payout?'<th>Ação</th>':''}</tr></thead><tbody>${rows.map(c=>`<tr><td><strong>${esc(c.productTitle)}</strong><small>${esc(c.orderId.slice(-10))}</small></td><td>${money(c.earnedCents)}</td><td>${money(c.paidCents)}${c.pendingPixId?'<small>Pix em processamento</small>':''}</td><td>${money(c.earnedCents-c.paidCents)}</td>${payout?`<td><button class="button secondary small" data-action="payout" data-id="${esc(c.id)}" ${c.earnedCents<=c.paidCents&&!c.lastPixId?'disabled':''}>${c.lastPixId?'Conferir Pix':'Repassar'}</button></td>`:''}</tr>`).join('')}</tbody></table></div>`:empty('Nenhuma comissão apurada','As comissões entram aqui após a confirmação de uma venda indicada.','','wallet');}
async function payoutsPage(){
  const [rows,transfers,sellerOrders]=await Promise.all([collection('/admin/commissions'),collection('/admin/pix-transfers'),collection('/admin/seller-payouts')]);
  state.data.commissions=rows;
  state.data.pixTransfers=transfers;
  return title('Comissões e repasses','Envie e acompanhe os Pix pelo Mercado Pago.')
    +'<section class="panel"><h2>Repasses aos vendedores</h2>'+ (sellerOrders.length?`<div class="table-wrap"><table><thead><tr><th>Venda</th><th>Valor do vendedor</th><th>Afiliado</th><th>Custos do recebimento</th><th>Taxa SAM líquida</th><th>Repassado</th><th>Pagamento</th><th></th></tr></thead><tbody>${sellerOrders.map(o=>`<tr><td>${esc(o.productTitle)}<small>${esc(o.id.slice(-10))}</small></td><td>${money(o.sellerCents)}</td><td>${money(o.affiliateCents||0)}</td><td>${mpFeeValue(o)}</td><td>${mpNetFee(o)}</td><td>${money(o.sellerPaidCents||0)}</td><td>${badge(o.paymentStatus)}<small>${o.fundsReleased?'Saldo liberado':'Aguardando liberação'}</small></td><td><button class="button secondary small" data-action="seller-payout" data-id="${esc(o.id)}">Conferir repasse</button></td></tr>`).join('')}</tbody></table></div>`:'<p>Nenhuma venda no modelo centralizado.</p>')+'</section>'
    +'<section class="panel gap-top"><h2>Comissões de afiliados</h2>'+commissionsTable(rows,true)+'</section>'+pixTransfersTable(transfers);
}
async function newsPage(edit){const rows=await collection(edit?'/admin/news':'/news');state.data.news=rows;return title('Novidades da plataforma','Comunicados e oportunidades para a sua rede.',edit?button('Publicar novidade','new-news'):'')+`<div class="stack">${rows.length?rows.map(n=>`<article class="panel">${n.image?`<img class="detail-image" src="${esc(n.image)}" alt="" loading="lazy">`:''}<div class="row gap-top"><h2>${esc(n.title)}</h2>${edit?`<span class="status">${n.published?'Publicado':'Oculto'}</span>`:''}</div><div class="description">${esc(n.body)}</div><div class="row gap-top"><small>${date(n.updatedAt)}</small>${edit?`<button class="button secondary small right" data-action="edit-news" data-id="${esc(n.id)}">Editar</button>`:''}</div></article>`).join(''):empty('As novidades vão aparecer aqui','A administração pode publicar comunicados para todos os usuários.','','news')}</div>`;}
function newsForm(n={}){dialog(n.id?'Editar novidade':'Nova publicação',`<form data-form="news" data-id="${esc(n.id||'')}">${field('Título','title',n.title,'text','required maxlength="160"')}${area('Conteúdo','body',n.body,'required minlength="5" maxlength="10000"')}${field('Imagem HTTPS (opcional)','image',n.image,'url')}${check('Publicar para os usuários','published',n.published??true)}<div class="dialog-actions"><button class="button" type="submit">Salvar publicação</button></div></form>`);}
async function projectsPage(edit){const rows=await collection(edit?'/admin/projects':'/projects');state.data.projects=rows;let requests=[];if(edit)requests=await collection('/admin/project-requests');return title('Projetos e aportes',edit?'Prepare os projetos e controle quando aparecem para sua rede.':'Conheça os projetos publicados pela plataforma.',edit?button('Criar projeto','new-project'):'')+`<div class="strip info">Este módulo cadastra projetos, estimativas e manifestações de interesse. Recebimento de aportes, titularidade, distribuição e custódia ainda precisam de implementação específica. Nenhum rendimento é creditado automaticamente.</div><div class="grid two">${rows.length?rows.map(p=>`<section class="panel">${p.image?`<img class="detail-image" src="${esc(p.image)}" alt="">`:''}<div class="row gap-top"><h2>${esc(p.title)}</h2>${edit?badge(p.status):''}</div><p class="description">${esc(p.description)}</p><p>Valor mínimo: <strong>${money(p.minimumCents)}</strong><br>Meta do projeto: <strong>${money(p.targetCents)}</strong><br>Estimativa mensal cadastrada: <strong>${pct(p.estimatedMonthlyBp)}</strong></p><p class="footer-note">Estimativa informada pela administração; não é rendimento realizado.</p><div class="gap-top"><button class="button secondary" data-action="${edit?'edit-project':'project-interest'}" data-id="${esc(p.id)}">${edit?'Editar projeto':'Registrar interesse'}</button></div></section>`).join(''):empty('Projetos ainda não publicados','A administração controla a criação e a publicação deste módulo.','','building')}</div>${edit?`<section class="panel gap-top"><h2>Manifestações de interesse</h2>${requests.length?`<div class="table-wrap"><table><thead><tr><th>Projeto</th><th>Conta</th><th>Valor de interesse</th><th>Data</th></tr></thead><tbody>${requests.map(r=>`<tr><td>${esc(r.projectTitle)}</td><td><code>${esc(r.uid)}</code></td><td>${money(r.amountCents)}</td><td>${date(r.createdAt)}</td></tr>`).join('')}</tbody></table></div>`:'<p>Nenhuma manifestação registrada.</p>'}</section>`:''}`;}
function projectForm(p={}){dialog(p.id?'Editar projeto':'Novo projeto',`<form data-form="project" data-id="${esc(p.id||'')}">${field('Nome do projeto / pacote','title',p.title,'text','required maxlength="120"')}${area('Descrição','description',p.description,'required minlength="10" maxlength="10000"')}<div class="form-grid">${field('Valor mínimo (R$)','minimum',decimal(p.minimumCents||10000),'text','required inputmode="decimal"')}${field('Meta do projeto (R$)','target',decimal(p.targetCents||10000000),'text','required inputmode="decimal"')}${field('Estimativa mensal (%)','estimate',decimal(p.estimatedMonthlyBp),'text','required inputmode="decimal"')}${select('Situação','status',[['draft','Rascunho'],['published','Publicado'],['paused','Pausado']],p.status||'draft')}</div>${field('Imagem HTTPS','image',p.image,'url')}<p>A publicação também depende da opção “Exibir projetos de aportes”, nas configurações da central.</p><div class="dialog-actions"><button class="button" type="submit">Salvar projeto</button></div></form>`);}
async function auditPage(){const rows=await collection('/admin/audit');return title('Histórico de operações','Ações administrativas registradas pelo servidor.')+`<section class="panel">${rows.map(a=>`<div class="activity-item"><div class="activity-icon">${icon('shield')}</div><div><strong>${esc(a.action)}</strong><p>Alvo: <code>${esc(a.target)}</code> · Autor: <code>${esc(a.actor)}</code></p><small>${date(a.createdAt)}</small></div></div>`).join('')||'<p>Nenhuma ação registrada.</p>'}</section>`;}
function loginForm(signup=false){dialog(signup?'Crie sua conta':'Bem-vindo à sua rede',`<p>${signup?'Use seu e-mail ou sua conta Google para começar.':'Entre para continuar de onde parou.'}</p>${button('Continuar com Google','google','secondary full')}<div class="divider">ou entre com e-mail</div><form data-form="${signup?'signup':'login'}">${field('E-mail','email','','email','required autocomplete="email"')}${field('Senha','password','','password',`required minlength="8" autocomplete="${signup?'new-password':'current-password'}"`)}<button type="submit" class="button full">${signup?'Criar minha conta':'Entrar'}</button></form><div class="row gap-top">${button(signup?'Já tenho conta':'Criar uma conta',signup?'login':'signup','ghost small')}${signup?'':button('Esqueci minha senha','forgot','ghost small')}</div>`);}
async function loadMe(){
  const invite=sessionStorage.getItem('sam.invite');
  const data=await api('/me'+(invite?'?convite='+encodeURIComponent(invite):''));
  state.user=data.user;state.cfg=data.settings;state.commerce=data.commerce||{};state.sellerConnected=data.sellerConnected;state.stripeSellerConnected=data.stripeSellerConnected;
  if(invite){
    sessionStorage.removeItem('sam.invite');
    const url=new URL(location.href);
    url.searchParams.delete('convite');
    history.replaceState(history.state,'',url.href);
  }
  if(adminApp()&&state.user.isAdmin)state.mode='admin';
}
function updateUnread(){const last=Number(localStorage.getItem('sam.read.'+(state.user?.uid||''))||0),count=state.notifications.filter(n=>Date.parse(n.createdAt)>last).length,node=document.querySelector('#unread');if(node){node.textContent=count>99?'99+':count;node.classList.toggle('hidden',!count);}}
async function poll(){
  if(!state.user||document.hidden)return;
  try{
    const revision=state.cfg.revision,commerceRevision=state.commerce.revision;
    await loadMe();
    if(state.cfg.revision!==revision||state.commerce.revision!==commerceRevision){
      toast('As configurações da central foram atualizadas.');
      const revisionNode=document.querySelector('.sidebar-footer small');
      if(revisionNode)revisionNode.textContent=`Versão ${state.version} · revisão ${state.cfg.revision}`;
      if(!['configuracoes','perfil','comercial','checkout','pacote'].includes(location.hash.slice(1).split('/')[0]))await route();
    }
    const r=await api('/notifications');
    const old=new Set(state.notifications.map(n=>n.id));
    if(state.notificationInitialized&&isNative())for(const n of r.items.filter(n=>!old.has(n.id)).slice(0,3))window.SamNative.notify(n.title,n.message,n.id);
    state.notifications=r.items;state.notificationInitialized=true;updateUnread();
  }catch(e){
    if(['SUSPENDED','INVALID_SESSION'].includes(e.code)){toast(e.message,true);await signOut(state.auth);}
  }
}
function nativeExternal(url){if(isNative())window.SamNative.openExternal(url);else location.assign(url);}
async function buy(pid){
  const product=findProduct(pid);
  if(!product)throw new Error('Atualize o catálogo e tente novamente.');
  if(product.saleMode==='online'){location.hash='checkout/'+encodeURIComponent(pid);return;}
  if(!state.user){loginForm();return;}
  if(!state.user.completed||state.user.consent?.version!==state.cfg.termsVersion){location.hash='perfil';toast('Complete seu cadastro e aceite os termos para continuar.');return;}
  dialog('Solicitar atendimento',`<h3>${esc(product.title)}</h3><div class="product-price">${money(product.priceCents)}</div>
    <p>A administração e o vendedor serão avisados para acompanhar a negociação.</p>
    <form data-form="buy" data-id="${esc(pid)}" data-key="${crypto.randomUUID().replace(/-/g,'')}"><div class="dialog-actions"><button class="button" type="submit">Solicitar atendimento</button></div></form>`);
}
async function openPayment(orderId){
  const result=await api('/orders/'+orderId+'/launch',{method:'POST',body:{}});
  nativeExternal(result.url);
}
async function copyField(input){
  try{await navigator.clipboard.writeText(input.value);}
  catch{input.select();if(!document.execCommand('copy')){toast('Link selecionado para copiar.');return;}}
  toast('Link copiado.');
}
function findProduct(pid){
  if(state.data.currentProduct?.id===pid&&productIdFromRoute(location.hash.slice(1))===pid)return state.data.currentProduct;
  return [...(state.data.catalog||[]),...(state.data.mine||[])].find(product=>product.id===pid);
}

document.addEventListener('click',async event=>{
  if(event.target.closest('.sidebar.open a'))toggleMenu(false);
  const el=event.target.closest('[data-action]');if(!el)return;const a=el.dataset.action,id=el.dataset.id;event.preventDefault();
  try{
    if(a==='close-modal')modal.close();
    else if(a==='menu')toggleMenu();
    else if(a==='store-results')showStoreResults();
    else if(a==='store-category'){
      filters.category=id===filters.category?'':id;track('searches');
      renderStoreResults();
    }
    else if(a==='clear-store-filters'){
      filters.query='';
      filters.category='';
      document.querySelector('#store-query').value='';
      renderStoreResults();
    }
    else if(a==='view-store-photo'){
      const track=document.querySelector('.store-gallery-track');
      track.scrollTo({left:Number(id)*track.clientWidth,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
    }
    else if(a==='listing-link'){
      const p=findProduct(id);
      if(!p?.listingUrl)return;
      const host=new URL(p.listingUrl).hostname;
      dialog('Abrir link do anunciante',`<p>Você vai abrir <strong>${esc(host)}</strong> em outra página.</p><button class="button" type="button" data-action="listing-open" data-id="${esc(id)}">Abrir site</button>`);
    }
    else if(a==='listing-open'){
      const url=new URL('/api/catalog/'+encodeURIComponent(id)+'/link',location.origin);
      if(isNative())nativeExternal(url.href);
      else window.open(url.href,'_blank','noopener,noreferrer');
      modal.close();
    }
    else if(a==='more-catalog'){
      el.disabled=true;
      try{
        const page=await api(state.data.catalogPath+'?cursor='+encodeURIComponent(state.data.catalogCursor));
        if(!el.isConnected)return;
        state.data.catalog=[...new Map([...state.data.catalog,...page.items].map(p=>[p.id,p])).values()];
        state.data.catalogCursor=page.nextCursor;
        if(state.data.catalogPath==='/admin/products')renderAdminCatalog();else renderStoreResults();
        if(!page.nextCursor)el.parentElement.remove();
      }finally{el.disabled=false;}
    }
    else if(a==='more-mine'){
      el.disabled=true;
      try{
        const page=await api('/products/mine?cursor='+encodeURIComponent(state.data.mineCursor));
        if(!el.isConnected)return;
        const seen=new Set(state.data.mine.map(p=>p.id));
        const added=page.items.filter(p=>!seen.has(p.id));
        state.data.mine.push(...added);state.data.mineCursor=page.nextCursor;
        document.querySelector('#seller-product-rows').insertAdjacentHTML('beforeend',sellerRows(added));
        if(!page.nextCursor)el.parentElement.remove();
      }finally{el.disabled=false;}
    }
    else if(a==='promotion-plan')dialog(id?'Editar pacote':'Novo pacote',planForm(state.data.plans.find(p=>p.id===id)));
    else if(a==='request-promotion'){
      const product=findProduct(id);
      if(!product)throw new Error('Anúncio indisponível.');
      dialog('Promover anúncio',promoteForm(product,await collection('/promotion-orders')));
    }
    else if(a==='manage-promotion'){
      const product=state.data.promotions?.find(p=>p.id===id)||findProduct(id);
      if(!product)throw new Error('Anúncio indisponível.');
      dialog('Gerenciar destaque',managePromotionForm(product));
    }
    else if(a==='invite-link'){await api('/invites/link',{method:'POST',body:{}});await route();}
    else if(a==='copy-invite')await copyField(document.querySelector('#invite-share'));
    else if(a==='pix-destination'){
      const result=await api('/pix-destination');
      dialog('Chave Pix para receber',pixDestinationForm(result.destination));
    }
    else if(a==='pix-transfer-detail'){
      const transfer=state.data.pixTransfers.find(item=>item.id===id);
      if(transfer)dialog('Repasse pelo Mercado Pago',pixSyncForm(transfer));
    }
    else if(a==='manage-invite'){
      const invite=state.data.invites.find(item=>item.id===id);
      if(!invite)return;
      if(invite.state==='pending'){dialog('Recompensa por convite',manageInviteForm(invite));return;}
      const preview=await api('/admin/pix-transfers/invite/'+id);
      dialog('Recompensa por convite',preview.programEnabled||preview.transfer?pixPaymentForm(preview):manageInviteForm(invite));
    }
    else if(a==='link-stripe-seller'){
      const user=state.data.users.find(person=>person.uid===id);
      if(user)dialog('Vincular vendedor à Stripe Connect',`<p>${esc(user.fullName||user.email)}</p><form data-form="stripe-seller" data-id="${esc(id)}">${field('ID da conta conectada','accountId','','text','required placeholder="acct_…" autocomplete="off"')}<button class="button full" type="submit">Validar e vincular</button></form>`);
    }
    else if(a==='refresh')await route();
    else if(a==='reload')location.reload();
    else if(a==='login'||a==='signup'){if(!state.configured){toast('Configure o Firebase antes de abrir contas.');return;}loginForm(a==='signup');}
    else if(a==='forgot'){dialog('Recuperar acesso',`<form data-form="forgot">${field('Seu e-mail','email','','email','required autocomplete="email"')}<button type="submit" class="button full">Enviar instruções</button></form>`);}
    else if(a==='google'){if(isNative())window.SamNative.openAuthentication();else await signInWithPopup(state.auth,new GoogleAuthProvider());}
    else if(a==='logout'){modal.close();await signOut(state.auth);}
    else if(a==='verify-email'){await sendEmailVerification(state.auth.currentUser);toast('Confira sua caixa de entrada. Depois de confirmar, saia e entre novamente.');}
    else if(a==='switch-mode'){state.mode=admin()?'user':'admin';sessionStorage.setItem('sam.mode',state.mode);location.hash=admin()?'central':'explorar';await route();}
    else if(a==='product')productDetail(findProduct(id));
    else if(a==='new-product'){if(!state.user){loginForm();return;}if(!state.user.completed){location.hash='perfil';toast('Complete seu cadastro para publicar.');return;}productForm();}
    else if(a==='edit-product')productForm(findProduct(id));
    else if(a==='buy')await buy(id);
    else if(a==='affiliate-link'){
      if(!state.user){loginForm();return;}if((!state.user.affiliate&&state.user.teamStatus!=='active')||!state.user.completed){toast('Ative seu perfil de afiliado para indicar.');location.hash='perfil';modal.close();return;}
      let affiliation;try{affiliation=await api('/products/'+id+'/affiliate',{method:'POST',body:{}});}catch(e){if(e.code==='PIX_DESTINATION'){dialog('Cadastre seu Pix primeiro',pixDestinationForm(await api('/pix-destination')));return;}if(e.code==='PROFILE_REQUIRED'){location.hash='perfil';toast(e.message,true);return;}throw e;}
      const url=new URL('/',location.origin);url.searchParams.set('product',id);url.searchParams.set('ref',state.user.uid);url.hash=productRoute(id);
      dialog('Seu link de indicação',`<p>Afiliação registrada. Comissão atual: <strong>${pct(affiliation.bp)}</strong> · estimativa de ${money(affiliation.commissionCents)} por venda confirmada. Compartilhe com pessoas interessadas.</p>${field('Link exclusivo','affiliateLink',url.href,'text','readonly')}<div class="dialog-actions">${button('Copiar link','copy-affiliate')}</div>`);
    }
    else if(a==='intro-done'){if(modal.querySelector('[name=intro-never]')?.checked)localStorage.setItem('sam.intro.dismissed','1');modal.close();}
    else if(a==='team-request'){dialog('Equipe de vendas','<p>Solicite avaliação para integrar a equipe. A aprovação e as condições da atividade são definidas pela administração; isto não formaliza um contrato de trabalho.</p><form data-form="team-request"><button class="button full" type="submit">Enviar solicitação</button></form>');}
    else if(a==='category-add'){document.querySelector('#category-rows').insertAdjacentHTML('beforeend',ruleRow({},true));}
    else if(a==='suggest-rule'){const row=el.closest('[data-rule]'),model=row.querySelector('[name=schema]').value;row.querySelector('[name=affiliate]').value=model==='vehicle'?'5,00':'4,00';row.querySelector('[name=team]').value=model==='vehicle'?'6,00':'6,00';toast('Exemplo editável, não uma taxa de mercado. Revise antes de salvar.');}
    else if(a==='team-manage'){const u=state.data.users.find(x=>x.uid===id);dialog('Equipe de vendas',`<p>${esc(u.fullName)} · ${esc(teamLabel(u.teamStatus))}</p><form data-form="team-manage" data-id="${esc(id)}">${select('Situação','status',[['active','Aprovar'],['paused','Pausar'],['rejected','Recusar'],['none','Remover da equipe']],u.teamStatus==='active'?'active':'paused')}<button class="button full" type="submit">Salvar decisão</button></form>`);}
    else if(a==='team-bonus'){dialog('Bonificação da equipe',`<form data-form="team-bonus" data-id="${esc(id)}">${field('Valor (R$)','amount','','text','required inputmode="decimal"')}${field('Motivo','reason','','text','required minlength="4" maxlength="180"')}${field('Referência única','reference','','text','required minlength="5" maxlength="120"')}<button class="button full" type="submit">Aprovar bonificação</button></form>`);}
    else if(a==='bonus-payout'){dialog('Repasse de bonificação',pixPaymentForm(await api('/admin/pix-transfers/bonus/'+id)));}
    else if(a==='reveal-user'){dialog('Consultar dados protegidos',`<p>A consulta será registrada. Informe a finalidade, sem inserir dados pessoais neste campo.</p><form data-form="private-profile" data-id="${esc(id)}">${field('Justificativa','reason','','text','required minlength="8" maxlength="180"')}<button class="button full" type="submit">Consultar</button></form>`);}
    else if(a==='privacy-resolve'){dialog('Responder solicitação',`<form data-form="privacy-resolve" data-id="${esc(id)}">${area('Resposta ao titular','response','','required minlength="4" maxlength="1000"')}<button class="button full" type="submit">Registrar resposta</button></form>`);}
    else if(a==='copy-affiliate')await copyField(modal.querySelector('[name=affiliateLink]'));
    else if(a==='order')await orderDialog(id);
    else if(a==='sync-order'){el.disabled=true;await api('/orders/'+id+'/sync',{method:'POST',body:{}});await orderDialog(id);}
    else if(a==='open-checkout')await openPayment(state.data.selectedOrder.id);
    else if(a==='manual-confirm'){const o=state.data.selectedOrder;dialog('Registrar recebimento externo',`<p>Confirme apenas depois da conclusão real da negociação.</p><form data-form="manual-confirm" data-id="${esc(id)}">${field('Valor recebido (R$)','amount',decimal(o.totalCents),'text','required inputmode="decimal"')}${field('Referência do contrato / comprovante','reference','','text','required minlength="5" maxlength="180"')}<button type="submit" class="button full">Registrar venda confirmada</button></form>`);}
    else if(a==='manual-cancel'){dialog('Cancelar negociação',`<p>Esta ação encerra a solicitação e devolve a disponibilidade ao produto.</p><form data-form="manual-cancel" data-id="${esc(id)}"><button type="submit" class="button full">Confirmar cancelamento</button></form>`);}
    else if(a==='fulfill'){dialog('Atualizar entrega',`<form data-form="fulfill" data-id="${esc(id)}">${select('Etapa','fulfillment',[['processing','Em preparação'],['shipped','Enviado'],['completed','Concluído']],state.data.selectedOrder.fulfillment)}<button type="submit" class="button full">Salvar etapa</button></form>`);}
    else if(a==='seller-connect'){const result=await api('/seller/connect',{method:'POST',body:{}});nativeExternal(result.url);}
    else if(a==='remove-photo'){
      const form=el.closest('form');
      selectedPhotos.get(form)?.splice(Number(id),1);
      form.elements.photo.dispatchEvent(new Event('change',{bubbles:true}));
    }
    else if(a==='configure-mp')mpForm();
    else if(a==='configure-embedded')embeddedForm();
    else if(a==='configure-nowpayments')nowPaymentsForm();
    else if(a==='test-integration'){el.disabled=true;const r=await api('/admin/integrations/'+id+'/test',{method:'POST',body:{}});dialog('Resultado da conexão',`<div class="row"><span class="status ${r.authenticated?'good':'bad'}">${r.authenticated?'Autenticação verificada':'Falha na conexão'}</span></div><div class="gap-top">${r.checks.map(c=>`<p>${icon(c.ok?'check':'info')} ${esc(c.name)} · ${c.ok?'verificado':'pendente'}</p>`).join('')}</div><div class="strip info">${esc(r.scope)}</div><p>Conferido em ${date(r.checkedAt)}.</p>`);}
    else if(a==='adapter-help')dialog('Adicionar uma nova integração','<p>Cada serviço possui autenticação, formato de dados, eventos e operações diferentes. É necessário implementar seu conector no servidor e testar cada capacidade.</p><p>Para um novo banco, o processo inclui cópia dos dados, comparação, migração de identidade e plano de retorno. Colar uma chave não transfere os registros.</p><p>O projeto inclui <code>docs/CONECTORES.md</code> com os contratos e os pontos de extensão.</p>');
    else if(a==='manage-user'){const u=state.data.users.find(u=>u.uid===id);dialog('Gerenciar usuário',`<p><strong>${esc(u.fullName)}</strong><br>${esc(u.email)}</p><p>Documento: ${esc(u.documentMask||'Não informado')}<br>Telefone: ${esc(u.phoneMask||'Não informado')}<br>Pix: ${esc(u.pix?.mask||'Não informado')}<br>Equipe: ${esc(teamLabel(u.teamStatus))}</p><form data-form="user" data-id="${esc(id)}">${select('Acesso','status',[['active','Ativo'],['suspended','Desativado']],u.status)}${select('Permissão','role',[['user','Usuário'],['admin','Administrador operacional']],u.role)}<button type="submit" class="button full">Salvar acesso</button></form>`);}
    else if(a==='moderate'){
      const p=findProduct(id);
      const requested=p.affiliateRequested??Boolean(p.affiliateBp),q=quote(state.cfg,p.category,p.priceCents);
      dialog('Publicação do produto',`<h3>${esc(p.title)}</h3><form data-form="moderate" data-id="${esc(id)}">
        ${select('Situação','status',[['published','Publicado'],['paused','Pausado'],['rejected','Recusado']],p.status)}
        ${owner()&&requested?field('Comissão aprovada (%)','affiliate',decimal(p.affiliateBp||q.affiliate),'text','required inputmode="decimal"'):''}
        ${owner()&&p.teamRequested?field('Comissão equipe (%)','team',decimal(p.teamBp||q.team),'text','required inputmode="decimal"'):''}
        <div>${quoteHtml(state.cfg,p.category,p.priceCents)}</div>
        <p>${requested?'O vendedor solicitou afiliados. Comissão zero mantém a indicação desativada.':'O vendedor não solicitou afiliados.'}</p>
        <button type="submit" class="button full">Salvar publicação</button>
        ${owner()&&state.commerce.promotionsEnabled?'<button type="button" class="button secondary full gap-top" data-action="manage-promotion" data-id="'+esc(id)+'">Gerenciar destaque</button>':''}
      </form>`);
    }
    else if(a==='crypto-reconcile'){
      const o=await api('/orders/'+id);
      dialog('Conciliação em reais',`<p>Registre somente após efetiva conversão da cripto e disponibilidade de reais na conta usada para repasses. Se os custos excederem sua taxa, complemente a diferença sem reduzir vendedor ou afiliado. Não realiza transferência nem converte moedas automaticamente.</p><form data-form="crypto-reconcile" data-id="${esc(id)}">${field('Valor líquido convertido (R$)','net','','text','required inputmode="decimal"')}${field('Saldo em reais destinado a este pedido (R$)','funded','','text','required inputmode="decimal"')}${field('Referência única do comprovante','reference','','text','required maxlength="180" minlength="5"')}${check('Confirmo a conversão e a disponibilidade deste saldo','confirmed',false)}<button class="button full" type="submit">Registrar conciliação</button></form>`);
    }
    else if(a==='seller-payout'){
      await api('/orders/'+id+'/sync',{method:'POST',body:{}});
      dialog('Repasse ao vendedor',pixPaymentForm(await api('/admin/pix-transfers/seller/'+id)));
    }
    else if(a==='payout'){
      const preview=await api('/admin/pix-transfers/commission/'+id);
      if(preview.programEnabled||preview.locked||preview.transfer){
        dialog('Comissão de afiliado',pixPaymentForm(preview));
        return;
      }
      dialog('Registrar Pix do Mercado Pago',`<p>Pendente de repasse <strong>${money(preview.availableCents)}</strong>.</p><p>Registre um Pix que já foi enviado pelo Mercado Pago.</p>
        <form data-form="payout" data-id="${esc(id)}">${field('Valor transferido (R$)','amount',decimal(preview.availableCents),'text','required inputmode="decimal"')}
          ${field('ID do comprovante / transferência','reference','','text','required minlength="5" maxlength="180"')}
          <button type="submit" class="button full">Registrar transferência realizada</button>
        </form>`);
    }
    else if(a==='new-news'||a==='edit-news')newsForm(a==='edit-news'?state.data.news.find(n=>n.id===id):{});
    else if(a==='new-project'||a==='edit-project')projectForm(a==='edit-project'?state.data.projects.find(p=>p.id===id):{});
    else if(a==='project-interest'){const p=state.data.projects.find(p=>p.id===id);dialog('Manifestar interesse',`<h3>${esc(p.title)}</h3><p>Esta solicitação registra interesse para atendimento. Nenhum dinheiro será cobrado ou creditado.</p><form data-form="interest" data-id="${esc(id)}">${field('Valor de interesse (R$)','amount',decimal(p.minimumCents),'text','required inputmode="decimal"')}<button type="submit" class="button full">Enviar interesse à administração</button></form>`);}
    else if(a==='notifications'){localStorage.setItem('sam.read.'+state.user.uid,String(Date.now()));updateUnread();dialog('Notificações da sua central',state.notifications.map(n=>`<div class="activity-item"><div class="activity-icon">${icon('bell')}</div><div><strong>${esc(n.title)}</strong><p>${esc(n.message)}</p><small>${date(n.createdAt)}</small>${n.orderId?`<div class="gap-top"><button class="button secondary small" data-action="order" data-id="${esc(n.orderId)}">Abrir pedido</button></div>`:''}</div></div>`).join('')||'<p>Nenhuma notificação disponível.</p>');}
  }catch(e){if(modal.open)dialogError(e);else toast(e.message,true);}finally{if(el.isConnected)el.disabled=false;}
});

async function photo(file){if(!file?.size)return '';if(file.size>15_000_000)throw new Error('Use uma foto de até 15 MB.');if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Use uma imagem JPG, PNG ou WebP.');const bitmap=await createImageBitmap(file),canvas=document.createElement('canvas'),scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();let data;for(const q of [.85,.7,.5,.3]){data=canvas.toDataURL('image/jpeg',q);if(data.length<340000)return data;}throw new Error('Use uma foto menor.');}
document.addEventListener('submit',async event=>{
  const f=event.target;if(!f.matches('[data-form]'))return;event.preventDefault();busy(f,true);const type=f.dataset.form,id=f.dataset.id;
  try{
    if(type==='login'){await signInWithEmailAndPassword(state.auth,val(f,'email'),val(f,'password'));return;}
    if(type==='signup'){
      state.signingUp=true;
      try{
        const account=await createUserWithEmailAndPassword(state.auth,val(f,'email'),val(f,'password'));
        await sendEmailVerification(account.user);
        toast('Conta criada. Confira o e-mail para confirmar seu cadastro.');
      }catch(error){state.signingUp=false;throw error;}
      return;
    }
    if(type==='forgot'){await sendPasswordResetEmail(state.auth,val(f,'email'));toast('Se existir uma conta para esse e-mail, você receberá instruções.');modal.close();return;}
    if(type==='profile'){await api('/profile',{method:'PUT',body:{fullName:val(f,'fullName'),documentNumber:val(f,'documentNumber'),phone:val(f,'phone'),addressDetails:Object.fromEntries(['cep','street','number','district','city','uf','complement'].map(k=>[k,val(f,k)])),analyticsConsent:checked(f,'analyticsConsent'),seller:checked(f,'seller'),affiliate:checked(f,'affiliate'),acceptTerms:checked(f,'acceptTerms'),termsVersion:f.dataset.termsVersion}});await loadMe();}
    else if(type==='category-rules'){await api('/admin/category-rules',{method:'PUT',body:{rules:readRules(f),expectedRevision:Number(f.dataset.revision)}});await loadMe();}
    else if(type==='team-request'){await api('/team/request',{method:'POST',body:{}});await loadMe();}
    else if(type==='team-manage')await api('/admin/team/'+id,{method:'PUT',body:{status:val(f,'status')}});
    else if(type==='team-bonus')await api('/admin/team/'+id+'/bonus',{method:'POST',body:{amountCents:cents(val(f,'amount')),reason:val(f,'reason'),reference:val(f,'reference')}});
    else if(type==='private-profile'){const p=await api('/admin/people/'+id+'/private',{method:'POST',body:{reason:val(f,'reason')}});dialog('Dados protegidos',`<p>${esc(p.fullName)}<br>${esc(p.email)}</p><p>CPF/CNPJ: ${esc(p.documentNumber)}<br>Telefone: ${esc(p.phone)}<br>Endereço: ${esc(p.address)}<br>Pix: ${esc(p.pix?.value||'Não cadastrado')}</p><p>Consulta auditada. Não compartilhe esses dados sem finalidade autorizada.</p>`);return;}
    else if(type==='business'){await api('/admin/business',{method:'PUT',body:{name:val(f,'name'),cnpj:val(f,'cnpj'),email:val(f,'email'),address:val(f,'address'),support:val(f,'support'),profileRefreshDays:Number(val(f,'profileRefreshDays')),requireFreshProfile:checked(f,'requireFreshProfile'),analyticsEnabled:checked(f,'analyticsEnabled'),expectedRevision:Number(f.dataset.revision)}});await loadMe();}
    else if(type==='privacy-request')await api('/privacy/requests',{method:'POST',body:{type:val(f,'type'),message:val(f,'message')}});
    else if(type==='privacy-resolve')await api('/admin/privacy-requests/'+id,{method:'PUT',body:{response:val(f,'response')}});
    else if(type==='settings'){await api('/admin/settings',{method:'PUT',body:{brand:val(f,'brand'),platformFeeBp:cents(val(f,'fee')),categories:val(f,'categories').split('\n').map(x=>x.trim()).filter(Boolean),termsVersion:val(f,'termsVersion'),termsText:val(f,'termsText'),privacyText:val(f,'privacyText'),maintenance:checked(f,'maintenance'),marketplaceEnabled:checked(f,'marketplaceEnabled'),affiliatesEnabled:checked(f,'affiliatesEnabled'),projectsEnabled:checked(f,'projectsEnabled'),paymentsEnabled:checked(f,'paymentsEnabled'),expectedRevision:Number(f.dataset.revision)}});await loadMe();}
    else if(type==='mercadopago'){await api('/admin/integrations/mercadopago',{method:'PUT',body:{accessToken:val(f,'accessToken'),webhookSecret:val(f,'webhookSecret'),clientId:val(f,'clientId'),clientSecret:val(f,'clientSecret'),environment:val(f,'environment'),expectedRevision:Number(f.dataset.revision)}});await loadMe();}
    else if(type==='nowpayments'){
      const result=await api('/admin/integrations/nowpayments',{method:'PUT',body:{
        apiKey:val(f,'apiKey'),ipnSecret:val(f,'ipnSecret'),expectedRevision:Number(f.dataset.revision),
      }});
      modal.close();
      await route();
      toast(result.paused?'Credenciais salvas. Reative as criptomoedas em Promoções e pagamentos.':'Credenciais da NOWPayments salvas.');
      return;
    }
    else if(type==='embedded-checkout'){await api('/admin/embedded-checkout',{method:'PUT',body:{publicKey:val(f,'publicKey'),enabled:checked(f,'enabled'),expectedRevision:Number(f.dataset.revision)}});}
    else if(type==='crypto-reconcile'){await api('/admin/crypto-settlement/'+id,{method:'PUT',body:{netCents:cents(val(f,'net')),fundedCents:cents(val(f,'funded')),reference:val(f,'reference'),confirmed:checked(f,'confirmed')}});}
    else if(type==='commerce-settings'){
      const flags=['promotionsEnabled','invitesEnabled','stripeCard','stripePix','mpCredit','mpDebit','mpPix','mpPayoutsEnabled','nowPaymentsEnabled','nowCentralCollection','nowCentralAuthorized','centralCollection','centralAuthorized'].filter(flag=>f.elements[flag]);
      const controls=Object.fromEntries(flags.map(flag=>[flag,checked(f,flag)]));
      const config=await api('/admin/commerce',{method:'PUT',body:{...controls,inviteRewardCents:cents(val(f,'inviteReward')),expectedRevision:Number(f.dataset.revision)}});
      state.commerce=config;
    }
    else if(type==='promotion-plan')await api('/admin/promotion-plans'+(id?'/'+id:''),{method:id?'PUT':'POST',body:{
      title:val(f,'title'),priceCents:cents(val(f,'price')),slots:Number(val(f,'slots')),days:Number(val(f,'days')),enabled:checked(f,'enabled'),expectedRevision:Number(f.dataset.revision)
    }});
    else if(type==='request-promotion')await api('/products/'+id+'/promotion',{method:'POST',body:{purchaseId:val(f,'purchaseId')}});
    else if(type==='manage-promotion')await api('/admin/products/'+id+'/promotion',{method:'PUT',body:{action:val(f,'action'),days:Number(val(f,'days'))}});
    else if(type==='manage-invite')await api('/admin/invites/'+id,{method:'PUT',body:{action:val(f,'action'),reference:val(f,'reference')}});
    else if(type==='pix-destination')await api('/pix-destination',{method:'PUT',body:{
      type:val(f,'type'),value:val(f,'value'),expectedRevision:Number(f.dataset.revision),
    }});
    else if(type==='pix-transfer'){
      const transfer=await api('/admin/pix-transfers',{method:'POST',headers:{'Idempotency-Key':f.dataset.key},body:{
        kind:f.dataset.kind,targetId:id,amountCents:cents(val(f,'amount')),
        expectedAvailableCents:Number(f.dataset.balance),expectedDestinationRevision:Number(f.dataset.revision),
      }});
      await route();
      dialog('Repasse pelo Mercado Pago',pixSyncForm(transfer));
      return;
    }
    else if(type==='pix-sync'){
      const transfer=await api('/admin/pix-transfers/'+id+'/sync',{method:'POST',body:{
        batchId:val(f,'batchId'),transactionId:val(f,'transactionId'),
      }});
      await route();
      dialog('Repasse pelo Mercado Pago',pixSyncForm(transfer));
      return;
    }
    else if(type==='stripe-seller')await api('/admin/users/'+id+'/stripe',{method:'PUT',body:{accountId:val(f,'accountId')}});
    else if(type==='commerce-checkout'){
      f.querySelector('[data-checkout-error]').textContent='';
      const payload={paymentMethod:val(f,'method'),collectionMode:f.querySelector('[name=method]:checked')?.dataset.collection||'standard',expectedTotalCents:Number(f.dataset.total),client:checkoutClient()};
      const promotion=f.dataset.kind==='promotion';
      if(promotion){payload.planId=id;payload.planRevision=Number(f.dataset.revision);}
      else{
        payload.productId=id;const referral=new URLSearchParams(location.search);
        payload.affiliateId=referral.get('product')===id?referral.get('ref')||'':'';
      }
      const result=await api(promotion?'/promotion-orders':'/orders',{method:'POST',headers:{'Idempotency-Key':f.dataset.key},body:payload});
      const pendingCheckout=result.embedded||result.checkoutUrl||await api('/orders/'+result.id).then(order=>['pending','awaiting_checkout'].includes(order.paymentStatus)&&(order.checkoutUrl||order.embedded));
      if(pendingCheckout)await openPayment(result.id);
      else {location.hash='pedidos';toast('Consulte seu pedido para ver o status.');}
      return;
    }
    else if(type==='product'){
      const existing=Array.from(f.querySelectorAll('[name="keepPhoto"]:checked'),item=>item.value);
      const files=selectedPhotos.get(f)||[];
      const url=val(f,'image');
      if(existing.length+files.length+Number(Boolean(url))>10)throw new Error('Escolha até 10 fotos por anúncio.');
      const images=[...existing];
      for(const file of files)images.push(await photo(file));
      if(url)images.push(url);
      await api('/products'+(id?'/'+id:''),{method:id?'PUT':'POST',body:{
        title:val(f,'title'),description:val(f,'description'),category:val(f,'category'),priceCents:cents(val(f,'price').replace(/\./g,'').replace(/,$/,'')),
        affiliateRequested:f.elements.affiliateRequested.checked,teamRequested:checked(f,'teamRequested'),specifications:readSpecs(f),saleMode:val(f,'saleMode'),...(val(f,'stock').trim()!==''?{stock:Number(val(f,'stock'))}:{}),images,listingUrl:val(f,'listingUrl')
      }});
    }
    else if(type==='buy'){
      const q=new URLSearchParams(location.search);let ref=q.get('product')===id?q.get('ref')||'':'';
      const result=await api('/orders',{method:'POST',headers:{'Idempotency-Key':f.dataset.key},body:{productId:id,affiliateId:ref,client:checkoutClient()}});
      modal.close();if(result.checkoutUrl)nativeExternal(result.checkoutUrl);else{toast('Pedido registrado.');location.hash='pedidos';await route();await orderDialog(result.id);}return;
    }
    else if(type==='moderate')await api('/admin/products/'+id+'/status',{method:'PUT',body:{status:val(f,'status'),...(f.elements.affiliate?{affiliateBp:cents(val(f,'affiliate'))}:{}),...(f.elements.team?{teamBp:cents(val(f,'team'))}:{})}});
    else if(type==='user')await api('/admin/users/'+id,{method:'PUT',body:{status:val(f,'status'),role:val(f,'role')}});
    else if(type==='payout')await api('/admin/commissions/'+id+'/payout',{method:'POST',body:{amountCents:cents(val(f,'amount')),reference:val(f,'reference')}});
    else if(type==='manual-confirm')await api('/admin/orders/'+id,{method:'PUT',body:{action:'confirm',totalCents:cents(val(f,'amount')),reference:val(f,'reference')}});
    else if(type==='manual-cancel')await api('/admin/orders/'+id,{method:'PUT',body:{action:'cancel'}});
    else if(type==='fulfill')await api('/admin/orders/'+id,{method:'PUT',body:{action:'fulfill',fulfillment:val(f,'fulfillment')}});
    else if(type==='news')await api('/admin/news',{method:'POST',body:{id,title:val(f,'title'),body:val(f,'body'),image:val(f,'image'),published:checked(f,'published')}});
    else if(type==='project')await api('/admin/projects',{method:'POST',body:{id,title:val(f,'title'),description:val(f,'description'),minimumCents:cents(val(f,'minimum')),targetCents:cents(val(f,'target')),estimatedMonthlyBp:cents(val(f,'estimate')),status:val(f,'status'),image:val(f,'image')}});
    else if(type==='interest')await api('/project-requests',{method:'POST',body:{projectId:id,amountCents:cents(val(f,'amount'))}});
    modal.close();toast(type==='interest'?'Interesse enviado. Nenhum valor foi cobrado.':'Alteração registrada na central.');await route();await poll();
  }catch(e){
    const checkoutError=f.querySelector('[data-checkout-error]');
    if(checkoutError){
      checkoutError.textContent=e.message;
      if(e.code==='PROFILE_REQUIRED'){
        const profile=document.createElement('a');
        profile.href='#perfil';
        profile.textContent=' Completar perfil';
        checkoutError.append(profile);
      }
      if(['STRIPE_CHECKOUT_REJECTED','NOW_CHECKOUT_REJECTED'].includes(e.code))f.dataset.key=crypto.randomUUID().replace(/-/g,'');
    }
    else if(modal.open&&modal.contains(f))dialogError(e);else toast(e.message,true);
  }finally{if(f.isConnected)busy(f,false);}
});
function renderAdminCatalog(){
  const root=document.querySelector('#product-results');
  if(!root)return;
  const query=(document.querySelector('#product-search')?.value||'').toLocaleLowerCase('pt-BR');
  const category=document.querySelector('#category-filter')?.value;
  const list=state.data.catalog.filter(p=>(!category||p.category===category)&&`${p.title} ${p.description}`.toLocaleLowerCase('pt-BR').includes(query));
  document.querySelector('#admin-catalog-count').textContent=`${state.data.catalog.length} produtos carregados`;
  root.innerHTML=productCards(list,true);
}
document.addEventListener('input',event=>{if(['product-search','category-filter'].includes(event.target.id))renderAdminCatalog();});
function renderStoreResults(){
  const cards=document.querySelector('#store-cards');
  if(!cards)return;
  const result=storefrontResults(state.data.catalog,{filters,affiliatesEnabled:state.cfg.affiliatesEnabled,user:state.user});
  cards.innerHTML=result.cards;
  document.querySelector('#store-results-title').textContent=result.heading;
  document.querySelector('#store-results-count').textContent=result.count;
  for(const category of document.querySelectorAll('.store-category'))category.setAttribute('aria-pressed',String(category.dataset.id===filters.category));
}
function showStoreResults(){
  const results=document.querySelector('#store-results');
  results?.focus({preventScroll:true});
  results?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
}
document.addEventListener('input',event=>{
  if(event.target.id!=='store-query')return;
  filters.query=event.target.value;
  renderStoreResults();
});
document.addEventListener('change',event=>{
  if(event.target.id!=='store-order')return;
  filters.order=event.target.value;
  renderStoreResults();
});
document.addEventListener('scroll',event=>{
  const track=event.target;
  if(!track.matches?.('.store-gallery-track')||track.children.length<2||!track.clientWidth)return;
  const selected=Math.round(track.scrollLeft/track.clientWidth);
  const count=document.querySelector('.store-gallery-count');
  const value=`${selected+1} / ${track.children.length}`;
  if(count.textContent===value)return;
  count.textContent=value;
  for(const thumbnail of document.querySelectorAll('.store-thumbnails button'))thumbnail.setAttribute('aria-pressed',String(Number(thumbnail.dataset.id)===selected));
},true);
document.addEventListener('submit',event=>{
  if(!event.target.matches('[data-store-search]'))return;
  event.preventDefault();
  showStoreResults();track('searches');
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&document.querySelector('.sidebar.open'))toggleMenu(false);
});
window.addEventListener('hashchange',()=>{modal.close();window.scrollTo(0,0);route();});
window.addEventListener('focus',()=>poll());
window.completeMobileLogin=async(code,verifier)=>{try{const r=await api('/mobile/exchange',{method:'POST',anonymous:true,body:{code,verifier}});await signInWithCustomToken(state.auth,r.customToken);}catch(e){toast(e.message,true);}};
window.onNativeReturn=async(orderId)=>{if(!state.user){state.pendingNativeOrder=orderId;toast('Entre na sua conta para conferir o pedido.');return;}try{location.hash='pedidos';await route();await orderDialog(orderId);}catch(e){toast(e.message,true);}};
async function boot(){
  try{
    const entry=new URLSearchParams(location.search);
    const invitation=entry.get('convite');
    if(/^[\w-]{24}$/.test(invitation||''))sessionStorage.setItem('sam.invite',invitation);
    const sharedProduct=entry.get('product');
    if(sharedProduct&&['','#explorar'].includes(location.hash)&&/^[\w-]{1,128}$/.test(sharedProduct)){
      history.replaceState(history.state,'',`#${productRoute(sharedProduct)}`);
    }
    const result=await api('/bootstrap',{anonymous:true});state.configured=result.configured;state.cfg=result.settings;state.commerce=result.commerce||{};state.version=result.version||'0.3.3';
    if(state.configured){state.auth=getAuth(initializeApp(result.firebase));state.auth.languageCode='pt-BR';onAuthStateChanged(state.auth,async user=>{
      try{if(user){await loadMe();if(state.user.isAdmin&&!sessionStorage.getItem('sam.mode'))state.mode='admin';modal.close();if(state.signingUp&&!state.user.completed)location.hash='perfil';else if(admin()&&(adminApp()||(!location.hash||location.hash==='#explorar')))location.hash='central';state.signingUp=false;await route();await poll();const returned=state.pendingNativeOrder||new URLSearchParams(location.search).get('order');if(returned&&!state.openedReturnOrder){state.openedReturnOrder=true;state.pendingNativeOrder='';await orderDialog(returned);}if(isNative())window.SamNative.webReady();}
        else{state.user=null;state.mode='user';state.notifications=[];state.notificationInitialized=false;await route();if(isNative())window.SamNative.webReady();}}
      catch(e){state.user=null;toast(e.message,true);await route();}
    });}else await route();
    setInterval(poll,20000);
  }catch(e){state.bootError=e.message;app.innerHTML=`<main class="startup"><img src="/logo.svg" width="64" height="64" alt=""><h1>A central ainda não respondeu</h1><p>${esc(e.message)}</p>${button('Tentar novamente','reload')}<p class="gap-top">Abra o projeto pelo servidor de desenvolvimento ou pela URL publicada na Netlify.</p></main>`;document.querySelector('[data-action=reload]')?.addEventListener('click',()=>location.reload());}
}
boot();

const tracked=new Map();
function track(type,productId=''){if(!state.cfg.analyticsEnabled||!state.user?.analyticsConsent)return;const k=type+':'+productId+':'+filters.category,t=Date.now();if(t-(tracked.get(k)||0)<30000)return;tracked.set(k,t);api('/analytics',{method:'POST',body:{type,productId,category:filters.category}}).catch(()=>{});}
document.addEventListener('change',e=>{const f=e.target.closest('form');if(f?.dataset.form==='product'&&e.target.name==='category'){f.querySelector('#product-specs').innerHTML=specInputs(val(f,'category'),state.cfg);syncStockField(f);}if(f?.dataset.form==='product'||f?.id==='quote-form')refreshQuote(f);});
document.addEventListener('input',e=>{const f=e.target.closest('form');if((f?.dataset.form==='product'||f?.id==='quote-form')&&['price','minimum'].includes(e.target.name))refreshQuote(f);});
function refreshQuote(f){const node=f.querySelector('[data-price-advice]');if(!node)return;try{node.innerHTML=quoteHtml(state.cfg,val(f,'category'),cents(val(f,'price')||'0'),cents(val(f,'minimum')||'0'));}catch{node.textContent='Confira o valor informado.';}}
modal.addEventListener('close',()=>{if(!modal.open)modal.innerHTML='';});
