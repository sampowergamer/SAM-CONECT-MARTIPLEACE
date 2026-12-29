import {optionalListingStock,stockLabel} from '../shared/inventory.mjs';
import {specDisplay} from './operations.js';
import {area, button, check, empty, esc, field, icon, money, pct} from './ui.js';

export const productPhotos = product => product.images?.length ? product.images : product.image ? [product.image] : [];
export const productRoute = id => `produto/${encodeURIComponent(id)}`;
export const productIdFromRoute = route => route.match(/^produto\/([\w-]{1,128})$/)?.[1];

const categorySymbols = {
  'Casa e decoração': 'sofa',
  'Beleza e cuidados': 'sparkles',
  'Tecnologia': 'phone',
  'Veículos': 'car',
  'Imóveis': 'home',
  'Serviços': 'tools',
};

export function storefrontHeader({brand, configured, user, initials}) {
  return `<header class="store-header">
    <div class="store-header-inner">
      <a class="store-brand" href="#explorar"><img src="/logo.svg" width="38" height="38" alt="">${esc(brand || 'SAM CONECTA')}</a>
      <div class="store-header-actions">
        ${user?.isAdmin ? button('Abrir ADM','switch-mode','secondary small') : ''}
        ${user ? `<button class="icon-btn" data-action="notifications" aria-label="Notificações">${icon('bell')}<span id="unread" class="counter hidden">0</span></button>
          <a class="store-avatar" href="#perfil" aria-label="Meu perfil">${esc(initials)}</a>` : configured ? button('Entrar','login','small') : ''}
        <button class="mobile-menu store-drawer-trigger" type="button" data-action="menu" hidden>Mais</button>
      </div>
    </div>
  </header>`;
}

export function filterProducts(products, {category, query, order}) {
  const needle = searchText(query.trim());
  const matches = products.filter(product => (!category || product.category === category)
    && searchText(`${product.title} ${product.description}`).includes(needle));
  if (order === 'price-asc') return matches.sort((a,b) => a.priceCents-b.priceCents);
  if (order === 'price-desc') return matches.sort((a,b) => b.priceCents-a.priceCents);
  return matches.sort((a,b) => Number(Boolean(b.sponsored))-Number(Boolean(a.sponsored))||(b.createdAt || '').localeCompare(a.createdAt || ''));
}

function searchText(value) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase('pt-BR');
}

function categoryTiles(categories, selected) {
  return [['','Todas','grid'],...categories.map(name => [name,name,categorySymbols[name] || 'package'])]
    .map(([value,label,symbol], index) => `<button type="button" class="store-category tone-${index % 6}" data-action="store-category" data-id="${esc(value)}" aria-pressed="${value === selected}">
      <span class="store-category-icon">${icon(symbol)}</span><span>${esc(label)}</span>
    </button>`).join('');
}

function productImage(product) {
  const source = productPhotos(product)[0];
  return source ? `<img src="${esc(source)}" alt="" loading="lazy" decoding="async">`
    : `<span class="store-image-placeholder">${icon(categorySymbols[product.category] || 'package')}</span>`;
}

export function storefrontResults(products, options) {
  const {filters, affiliatesEnabled, user} = options;
  const visible = filterProducts(products,filters);
  const heading = filters.category || (filters.query.trim() ? 'Resultados da busca' : 'Anúncios recentes');
  const count = visible.length === 1 ? '1 anúncio' : `${visible.length} anúncios`;
  let cards;
  if (visible.length) {
    cards = `<div class="store-grid">${visible.map(product => `<article class="store-card">
      <a href="#${esc(productRoute(product.id))}">
        <div class="store-card-image">${productImage(product)}${product.sponsored?'<span class="store-sponsored">Patrocinado</span>':''}${product.stock ? '' : `<span class="store-stock">${optionalListingStock(product)?'Indisponível':'Sem estoque'}</span>`}</div>
        <div class="store-card-content">
          <span class="store-card-category">${esc(product.category)}</span>
          <h3>${esc(product.title)}</h3>
          <strong class="store-card-price">${money(product.priceCents)}</strong>
          ${affiliatesEnabled && (product.affiliateBp > 0||product.teamRequested&&product.teamBp>0) ? `<small class="store-card-note">${icon('users')}${product.affiliateBp?pct(product.affiliateBp)+' de comissão':'Equipe de vendas'}</small>` : ''}
        </div>
      </a>
    </article>`).join('')}</div>`;
  } else if (filters.category || filters.query.trim()) {
    cards = empty('Nenhum anúncio encontrado','Experimente outra busca ou categoria.',button('Limpar filtros','clear-store-filters','secondary'),'search');
  } else {
    cards = empty('Ainda não há anúncios publicados','Cadastre um produto para apresentar à sua rede.',user ? '<a class="button" href="#vendas">Quero anunciar</a>' : button('Criar conta','signup'));
  }
  return {heading,count,cards};
}

export function storefrontHome(products, {categories, filters, affiliatesEnabled, user, nextCursor, invited}) {
  const results = storefrontResults(products,{filters,affiliatesEnabled,user});
  return `<form class="store-search" role="search" data-store-search>
    <label for="store-query" class="visually-hidden">Buscar no marketplace</label>
    ${icon('search')}<input id="store-query" type="search" value="${esc(filters.query)}" placeholder="O que você está procurando?" maxlength="120" enterkeyhint="search">
    <button class="button" type="submit">Buscar</button>
  </form>
  <section class="store-showcase" aria-labelledby="store-title">
    <img class="store-showcase-image" src="/mercado-destaque.webp" alt="" fetchpriority="high">
    <div class="store-showcase-content">
      <h1 id="store-title">Encontre seu próximo negócio</h1>
      <p>Produtos e serviços da sua rede.</p>
      <button class="button" type="button" data-action="store-results">Ver anúncios</button>
    </div>
  </section>
  <section class="store-categories" aria-labelledby="store-categories-title">
    <h2 id="store-categories-title">Categorias</h2>
    <div class="store-category-list">${categoryTiles(categories,filters.category)}</div>
  </section>
  ${user && !user.completed ? `<div class="store-profile-reminder"><span>Complete seu perfil para comprar ou anunciar.</span><a href="#perfil">Completar cadastro</a></div>` : ''}
  ${invited&&!user?`<div class="store-profile-reminder"><span>Você abriu um link de convite para o marketplace.</span>${button('Criar conta','signup','secondary small')}</div>`:''}
  <section id="store-results" class="store-results" tabindex="-1" aria-labelledby="store-results-title">
    <div class="store-results-heading">
      <div><h2 id="store-results-title">${esc(results.heading)}</h2><span id="store-results-count" role="status">${results.count}</span></div>
      <label class="store-sort">${icon('sliders')}<span class="visually-hidden">Ordenar anúncios</span>
        <select id="store-order"><option value="recent" ${filters.order === 'recent' ? 'selected' : ''}>Mais recentes</option><option value="price-asc" ${filters.order === 'price-asc' ? 'selected' : ''}>Menor preço</option><option value="price-desc" ${filters.order === 'price-desc' ? 'selected' : ''}>Maior preço</option></select>
      </label>
    </div>
    <div id="store-cards">${results.cards}</div>
    ${nextCursor?'<div class="row gap-top"><button class="button secondary" type="button" data-action="more-catalog">Carregar mais anúncios</button></div>':''}
  </section>`;
}

export function storefrontProduct(product, affiliatesEnabled) {
  const photos = productPhotos(product);
  const manual = product.saleMode === 'manual';
  const hasCommission = affiliatesEnabled && (product.affiliateBp > 0||product.teamRequested&&product.teamBp>0);
  return `<a class="store-back" href="#explorar">${icon('chevron-left')}Voltar à vitrine</a>
    <article class="store-product">
      <section class="store-product-gallery" aria-label="Fotos do anúncio">
        <div class="store-gallery-frame">${photos.length ? `<div class="store-gallery-track" ${photos.length>1?'tabindex="0" aria-label="Deslize para ver outras fotos"':''}>${photos.map((url,index)=>
          `<img src="${esc(url)}" alt="Foto ${index+1} de ${esc(product.title)}" ${index?'loading="lazy"':''} decoding="async">`).join('')}</div>` : productImage(product)}
          ${photos.length > 1 ? `<span class="store-gallery-count" aria-live="polite">1 / ${photos.length}</span>` : ''}
        </div>
        ${photos.length > 1 ? `<div class="store-thumbnails">${photos.map((url, index) =>
          `<button type="button" data-action="view-store-photo" data-id="${index}" aria-label="Ver foto ${index+1}" aria-pressed="${index===0}"><img src="${esc(url)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
      </section>
      <div class="store-product-info">
        <span class="store-card-category">${esc(product.category)}${product.sponsored?' · Patrocinado':''}</span>
        <h1>${esc(product.title)}</h1>
        <p class="store-product-price">${money(product.priceCents)}</p>
        <div class="store-product-facts">
          <span>${icon('wallet')}${manual ? 'Negociação com atendimento' : 'Pagamento online'}</span>
          <span>${icon('package')}${stockLabel(product)}</span>
        </div>
        <div class="store-product-description"><h2>Sobre o anúncio</h2><p>${esc(product.description)}</p></div>${specDisplay(product.specifications)}
        <div class="store-purchase">
          <button class="button" type="button" data-action="buy" data-id="${esc(product.id)}" ${product.stock ? '' : 'disabled'}>${icon('bag')}${product.stock ? manual ? 'Tenho interesse' : 'Comprar' : 'Indisponível'}</button>
          ${hasCommission ? `<button class="button secondary" type="button" data-action="affiliate-link" data-id="${esc(product.id)}">${icon('users')}Afiliar-se e divulgar</button><small>${product.affiliateBp?pct(product.affiliateBp)+' para afiliados':'Equipe aprovada'}${product.teamBp?' · equipe: '+pct(product.teamBp):''} por venda confirmada</small>` : ''}
          ${product.listingUrl?`<button class="button secondary" type="button" data-action="listing-link" data-id="${esc(product.id)}">${icon('external')}Link do anunciante</button>`:''}
        </div>
      </div>
    </article>`;
}

export function storefrontProfile(user, settings, initials) {
  const termsPublished = Boolean(settings.termsText && settings.privacyText),a=user.addressDetails||{};
  return `<header class="store-profile-header">
    <span class="store-avatar" aria-hidden="true">${esc(initials)}</span>
    <div><h1>Meu perfil</h1><p>${user.fullName ? esc(user.fullName) : 'Gerencie seu cadastro e suas preferências.'}</p>
      ${user.completed?button('Chave Pix para receber','pix-destination','secondary small'):''}</div>
  </header>
  ${user.emailVerified ? '' : `<div class="store-profile-reminder"><span>Confirme seu e-mail para comprar.</span>${button('Enviar confirmação','verify-email','secondary small')}</div>`}
  <form class="store-profile-form" data-form="profile" data-terms-version="${esc(settings.termsVersion)}">
    <section class="panel" aria-labelledby="profile-details-title">
      <h2 id="profile-details-title">Dados da conta</h2>
      <div class="form-grid">
        ${field('Nome completo / razão social','fullName',user.fullName,'text','required maxlength="120" autocomplete="name"')}
        ${field('CPF ou CNPJ','documentNumber',user.documentNumber,'text','required maxlength="22" autocomplete="off"')}
        ${field('Telefone com DDD','phone',user.phone,'tel','required autocomplete="tel"')}
        ${field('E-mail da conta','email',user.email,'email','disabled')}
        <div class="wide"><p class="strip info">Importante: mantenha CPF/CNPJ, telefone e endereço atualizados para comprar, vender e receber. Confirme seus dados a cada ${settings.profileRefreshDays||180} dias.</p>${!a.street&&user.address?'<small>Endereço anterior: '+esc(user.address)+'</small>':''}</div>
        ${field('CEP','cep',a.cep,'text','required maxlength="9" autocomplete="postal-code"')}
        ${field('Rua','street',a.street,'text','required maxlength="120" autocomplete="address-line1"')}
        ${field('Número','number',a.number,'text','required maxlength="20"')}
        ${field('Complemento (opcional)','complement',a.complement,'text','maxlength="100"')}
        ${field('Bairro','district',a.district,'text','required maxlength="80"')}
        ${field('Cidade','city',a.city,'text','required maxlength="80" autocomplete="address-level2"')}
        ${field('UF','uf',a.uf,'text','required maxlength="2" autocomplete="address-level1"')}
      </div>
    </section>
    <section class="panel" aria-labelledby="profile-interests-title">
      <h2 id="profile-interests-title">Vendas e indicações</h2>
      ${check('Quero vender meus produtos','seller',user.seller)}
      ${check('Quero indicar produtos e receber comissões','affiliate',user.affiliate)}
    </section>
    <section class="panel" aria-labelledby="profile-terms-title">
      <h2 id="profile-terms-title">Termos e privacidade</h2><p><a href="#privacidade">Identificação da empresa e exercício de direitos</a></p>${check('Contribuir com estatísticas de uso por categoria (opcional)','analyticsConsent',user.analyticsConsent)}
      <details><summary>Termos de uso · ${esc(settings.termsVersion)}</summary><div class="terms">${esc(settings.termsText || 'A administração ainda precisa publicar os termos.')}</div></details>
      <details><summary>Política de privacidade</summary><div class="terms">${esc(settings.privacyText || 'A administração ainda precisa publicar a política de privacidade.')}</div></details>
      ${check('Li e aceito os termos de uso e a política de privacidade desta versão.','acceptTerms',false)}
      <p class="footer-note">O preenchimento do CPF/CNPJ não comprova a identidade.</p>
      <div class="row"><button class="button" type="submit" ${termsPublished ? '' : 'disabled'}>Salvar meu perfil</button><button class="button ghost" type="button" data-action="logout">Sair da conta</button></div>
    </section>
  </form>`;
}
