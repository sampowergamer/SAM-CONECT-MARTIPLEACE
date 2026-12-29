import {assert,integer,key,text,hash,id,now,ready,seal,unseal,splitMoney} from './domain.mjs';

const schemas=new Set(['general','vehicle','realEstate','electronics','service']);
const clean=(v,max=120)=>text(v??'',0,max);
const defaultRules=category=>({category,affiliateBp:0,teamBp:0,maxAffiliateCents:0,maxTeamCents:0,schema:/ve[ií]cul|carro|moto/i.test(category)?'vehicle':/im[oó]ve/i.test(category)?'realEstate':/tecnologia|eletr[oô]nic/i.test(category)?'electronics':/servi[cç]/i.test(category)?'service':'general'});
export function rulesFor(settings,category){return settings.categoryRules?.find(r=>r.category===category)||defaultRules(category);}
export function suggestedRates(settings,category,priceCents,minSellerCents=0){
 const rule=rulesFor(settings,category),fee=settings.platformFeeBp||0;
 const available=Math.max(0,priceCents-Math.floor(priceCents*fee/10000)-minSellerCents);
 const maxBp=priceCents?Math.min(10000-fee,Math.floor(available*10000/priceCents)):0;
 const rate=(base,cap)=>Math.max(0,Math.min(base,maxBp,cap&&priceCents?Math.floor(cap*10000/priceCents):10000));
 return {affiliateBp:rate(rule.affiliateBp,rule.maxAffiliateCents),teamBp:rate(rule.teamBp,rule.maxTeamCents)};
}
export function specificationInput(body,schema){
 if(body===undefined)return null; // anúncios históricos não são descartados.
 assert(body&&typeof body==='object'&&!Array.isArray(body),400,'SPECIFICATIONS','Confira as especificações.');
 const condition=clean(body.condition,20),brand=clean(body.brand,80),model=clean(body.model,80);
 const conditions=['new','used','refurbished','not_applicable'];
 assert(conditions.includes(condition),400,'CONDITION','Informe a condição do produto.');
 if(schema==='vehicle'){
  assert(brand&&model&&['new','used'].includes(condition),400,'VEHICLE_FIELDS','Informe marca, modelo e estado do veículo.');
  const year=integer(Number(body.year),1900,new Date().getFullYear()+2),mileage=integer(Number(body.mileage),0,10000000);
  const fuel=clean(body.fuel,40),transmission=clean(body.transmission,40);
  assert(fuel&&transmission,400,'VEHICLE_FIELDS','Informe combustível e câmbio.');
  return {schema,condition,brand,model,year,mileage,fuel,transmission,color:clean(body.color,40)};
 }
 if(schema==='realEstate'){
  const area=integer(Number(body.area),1,10000000),bedrooms=integer(Number(body.bedrooms),0,100),city=clean(body.city,80),state=clean(body.state,2).toUpperCase();
  assert(city&&/^[A-Z]{2}$/.test(state),400,'PROPERTY_FIELDS','Informe cidade e UF do imóvel.');
  return {schema,condition,area,bedrooms,city,state,propertyType:clean(body.propertyType,60)};
 }
 if(schema==='electronics')assert(brand&&model,400,'SPECIFICATIONS','Informe marca e modelo.');
 return {schema,condition,brand,model,details:clean(body.details,400)};
}
export const teamActive=p=>p?.teamStatus==='active';
export function referralRate(p,profile){
 const eligible=teamActive(profile)&&p.teamRequested===true&&p.teamBp>0;
 return eligible?{bp:p.teamBp,role:'team'}:profile?.affiliate&&p.affiliateBp>0?{bp:p.affiliateBp,role:'affiliate'}:{bp:0,role:''};
}
export const rankFor=n=>n>=50?{name:'Elite',next:null}:n>=20?{name:'Especialista',next:50}:n>=5?{name:'Profissional',next:20}:n>=1?{name:'Ativo',next:5}:{name:'Iniciante',next:1};
function maskDoc(v){return v?'••••'+String(v).slice(-4):'';}
export function maskedProfile(profile,pix){const {documentNumber,phone,address,addressDetails,photo,authTime,analyticsConsent,...safe}=profile;
 return {...safe,documentMask:profile.documentMask||maskDoc(documentNumber),phoneMask:profile.phoneMask||maskDoc(phone),pix:pix?{type:pix.type,mask:pix.mask}:null};}
export async function hydrateProfile(store,profile,env){
 if(!profile)return profile;
 const record=await store.get('privateProfileData',profile.uid||profile.id);
 return record?{...profile,...unseal(record.encrypted,env.TOKEN_ENCRYPTION_KEY)}:profile;
}
export function freshness(user,settings){const stamp=Date.parse(user?.profileConfirmedAt||user?.consent?.acceptedAt||'');return Number.isFinite(stamp)&&Date.now()-stamp<(settings.profileRefreshDays||180)*86400000;}
const profileAddress=data=>{
 const a=data?.addressDetails;assert(a&&typeof a==='object',400,'ADDRESS','Preencha os campos obrigatórios do endereço.');
 const cep=clean(a.cep,12).replace(/\D/g,''),street=text(a.street,2,120),number=text(a.number,1,20),district=text(a.district,2,80),city=text(a.city,2,80),uf=clean(a.uf,2).toUpperCase();
 assert(/^\d{8}$/.test(cep)&&['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'].includes(uf),400,'ADDRESS','Confira CEP e UF.');
 return {cep,street,number,district,city,uf,complement:clean(a.complement,100)};
};
export function structuredProfile(data){const addressDetails=profileAddress(data),a=addressDetails;return {addressDetails,address:[a.street,a.number,a.complement,a.district,a.city,a.uf,a.cep].filter(Boolean).join(', ')};}
const countFields=['views','searches','checkouts'];
const median=values=>{const sorted=values.slice().sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);return sorted.length?(sorted.length%2?sorted[mid]:Math.round((sorted[mid-1]+sorted[mid])/2)):null;};
async function scan(store,table,filters=[],maxPages=10){let rows=[],cursor='';for(let i=0;i<maxPages;i++){const r=await store.list(table,filters,cursor,100);rows.push(...r.items);cursor=r.nextCursor;if(!cursor)break;}return {rows,limited:!!cursor};}
export class MarketOps {
 constructor(service){this.service=service;this.store=service.store;}
 async saveRules(user,body){
  this.service.owner(user);const settings=await this.service.settings();
  assert(Array.isArray(body.rules)&&body.rules.length>0&&body.rules.length<=40,400,'CATEGORIES','Cadastre de 1 a 40 categorias.');
  const rules=body.rules.map(row=>{
   const category=text(row.category,1,60),affiliateBp=integer(row.affiliateBp,0,10000),teamBp=integer(row.teamBp,0,10000);
   assert(schemas.has(row.schema),400,'SCHEMA','Escolha o modelo de especificações.');
   splitMoney(100,settings.platformFeeBp,affiliateBp);splitMoney(100,settings.platformFeeBp,teamBp);
   return {category,affiliateBp,teamBp,schema:row.schema,maxAffiliateCents:integer(row.maxAffiliateCents??0,0),maxTeamCents:integer(row.maxTeamCents??0,0)};
  });
  assert(new Set(rules.map(r=>r.category.toLocaleLowerCase('pt-BR'))).size===rules.length,400,'CATEGORIES','Evite nomes de categorias duplicados.');
  // Preservar categorias já existentes; o proprietário modifica regras, não apaga anúncios.
  assert(settings.categories.every(c=>rules.some(r=>r.category===c)),409,'CATEGORY_HISTORY','Mantenha as categorias já existentes.');
  return this.store.transaction(async tx=>{
   const current=await this.service.settings(tx);assert(current.revision===body.expectedRevision,409,'CONFIG_CHANGED','As regras mudaram. Atualize.');
   for(const r of rules){splitMoney(100,current.platformFeeBp,r.affiliateBp);splitMoney(100,current.platformFeeBp,r.teamBp);}
   const next={...current,categories:rules.map(r=>r.category),categoryRules:rules,revision:current.revision+1,updatedAt:now()};tx.set('settings','public',next);this.service.audit(tx,user,'categories.rules.updated','public',{count:rules.length});return next;
  });
 }
 async join(user,settings,pid){
  ready(user,settings);assert(user.emailVerified,403,'EMAIL_REQUIRED','Confirme o e-mail.');
  assert(settings.affiliatesEnabled,409,'AFFILIATES_DISABLED','Programa de indicações pausado.');
  await this.service.limit(user.uid,'affiliate-join',20);
  const aid=hash(user.uid+':'+key(pid));
  return this.store.transaction(async tx=>{
   const p=await tx.get('products',pid),profile=await tx.get('profiles',user.uid),pix=await tx.get('privatePixDestinations',user.uid),old=await tx.get('affiliations',aid),cfg=await this.service.settings(tx);
   ready(profile,cfg);assert(cfg.affiliatesEnabled,409,'AFFILIATES_DISABLED','Programa pausado.');
   assert(p?.status==='published'&&p.stock>0&&p.sellerId!==user.uid,409,'AFFILIATE_PRODUCT','Produto indisponível para indicação.');
   const {bp,role}=referralRate(p,profile);assert(bp>0,409,'AFFILIATE_INVALID','Ative o perfil afiliado ou solicite entrada na equipe. Este anúncio precisa autorizar sua modalidade.');
   assert(pix,409,'PIX_DESTINATION','Cadastre sua chave Pix antes de começar a indicar.');
   const record={id:aid,uid:user.uid,productId:p.id,productTitle:p.title,role,joinedAt:old?.joinedAt||now(),updatedAt:now()};
   tx.set('affiliations',aid,record);return {...record,bp,commissionCents:Math.floor(p.priceCents*bp/10000)};
  });
 }
 async affiliateWork(user){
  const cfg=await this.service.settings();const [joined,commissions,bonuses]=await Promise.all([scan(this.store,'affiliations',[['uid','==',user.uid]]),scan(this.store,'commissions',[['affiliateId','==',user.uid]]),scan(this.store,'teamBonuses',[['recipientId','==',user.uid]])]);
  const rows=await Promise.all(joined.rows.map(async a=>{const p=await this.store.get('products',a.productId),rate=referralRate(p||{},user);return {...a,available:!!(cfg.affiliatesEnabled&&p?.status==='published'&&p.stock>0&&rate.bp),bp:rate.bp,role:rate.role||a.role,priceCents:p?.priceCents||0,commissionCents:Math.floor((p?.priceCents||0)*rate.bp/10000)};}));
  const confirmed=commissions.rows.filter(c=>c.paymentStatus==='paid'&&c.earnedCents>0),teamSales=confirmed.filter(c=>c.referralRole==='team').length;
  return {items:rows,commissions:commissions.rows,bonuses:bonuses.rows,teamSales,rank:rankFor(teamSales),teamStatus:user.teamStatus||'none',limited:joined.limited||commissions.limited||bonuses.limited};
 }
 async teamRequest(user,settings){
  ready(user,settings);assert(user.emailVerified,403,'EMAIL_REQUIRED','Confirme o e-mail.');await this.service.limit(user.uid,'team-request',5);
  return this.store.transaction(async tx=>{const p=await tx.get('profiles',user.uid);ready(p,settings);assert(!['active','requested'].includes(p.teamStatus),409,'TEAM_EXISTS','Solicitação já registrada.');tx.set('profiles',user.uid,{...p,teamStatus:'requested',teamRequestedAt:now()});this.service.notice(tx,id(),'Solicitação para equipe',p.fullName||'Novo candidato',['admin']);return {saved:true};});
 }
 async manageTeam(user,uid,body){
  this.service.owner(user,true);assert(['active','paused','rejected','none'].includes(body.status),400,'TEAM_STATUS','Situação inválida.');
  return this.store.transaction(async tx=>{const p=await tx.get('profiles',key(uid));assert(p?.status==='active',404,'NOT_FOUND','Conta indisponível.');if(body.status==='active'){ready(p,await this.service.settings(tx));assert(await tx.get('privatePixDestinations',uid),409,'PIX_DESTINATION','O vendedor precisa cadastrar Pix.');}
   tx.set('profiles',uid,{...p,teamStatus:body.status,teamUpdatedAt:now()});this.service.audit(tx,user,'team.status',uid,{status:body.status});this.service.notice(tx,id(),'Equipe de vendas','Sua situação na equipe foi atualizada.',[uid]);return {saved:true};});
 }
 async grantBonus(user,uid,body){
  this.service.owner(user,true);const amountCents=integer(body.amountCents,1),reason=text(body.reason,4,180),reference=text(body.reference,5,120),bid=hash(uid+':'+reference.toLowerCase().trim());
  return this.store.transaction(async tx=>{const p=await tx.get('profiles',key(uid)),previous=await tx.get('teamBonuses',bid);assert(p?.teamStatus==='active'&&p.status==='active',409,'TEAM_STATUS','Somente integrantes ativos recebem bônus.');assert(!previous,409,'BONUS_EXISTS','Referência de bônus já cadastrada.');
   tx.set('teamBonuses',bid,{recipientId:uid,amountCents,paidCents:0,state:'approved',reason,reference,createdAt:now()});this.service.audit(tx,user,'team.bonus.granted',bid,{uid,amountCents});this.service.notice(tx,id(),'Bonificação aprovada','Acompanhe sua bonificação na área de trabalho.',[uid]);return {saved:true};});
 }
 async people(user,cursor){
  this.service.owner(user);const rows=await this.store.list('profiles',[],cursor);
  return {...rows,items:await Promise.all(rows.items.map(async p=>maskedProfile(p,await this.store.get('privatePixDestinations',p.uid||p.id))))};
 }
 async disclose(user,uid,body){
  this.service.owner(user,true);await this.service.limit(user.uid,'private-disclosure',12);const reason=text(body.reason,8,180),p=await this.store.get('profiles',key(uid));assert(p,404,'NOT_FOUND','Conta não encontrada.');
  const [profile,destination]=await Promise.all([hydrateProfile(this.store,p,this.service.env),this.store.get('privatePixDestinations',uid)]);
  await this.store.transaction(async tx=>{this.service.audit(tx,user,'privacy.profile.accessed',uid,{reason});});
  return {fullName:profile.fullName,email:profile.email,documentNumber:profile.documentNumber||'',phone:profile.phone||'',address:profile.address||'',pix:destination?{type:destination.type,value:unseal(destination.encrypted,this.service.env.TOKEN_ENCRYPTION_KEY).value}:null};
 }
 async saveProfile(user,input){
  const {documentNumber,phone,address,addressDetails,...safe}=input;
  const encrypted=seal({documentNumber,phone,address,...(addressDetails?{addressDetails}:{})},this.service.env.TOKEN_ENCRYPTION_KEY);
  return this.store.transaction(async tx=>{const p=await tx.get('profiles',user.uid);assert(p?.status==='active',403,'SUSPENDED','Conta desativada.');
   const {documentNumber:_d,phone:_p,address:_a,addressDetails:_ad,...old}=p;
   tx.set('privateProfileData',user.uid,{encrypted,updatedAt:now()});
   tx.set('profiles',user.uid,{...old,...safe,documentMask:maskDoc(documentNumber),phoneMask:maskDoc(phone),profileConfirmedAt:now(),updatedAt:now()});return {saved:true};});
 }
 async legal(user,body){
  this.service.owner(user,true);
  const cnpj=clean(body.cnpj,22).replace(/[^A-Za-z0-9]/g,'').toUpperCase(),name=clean(body.name,160),email=clean(body.email,180),address=clean(body.address,400),support=clean(body.support,120);
  assert((!cnpj&&!name&&!address&&!email)||(/^[A-Z0-9]{12}\d{2}$/.test(cnpj)&&name&&address&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)),400,'BUSINESS','Informe razão social, CNPJ, endereço empresarial e e-mail de atendimento.');
  return this.store.transaction(async tx=>{const s=await this.service.settings(tx);assert(s.revision===body.expectedRevision,409,'CONFIG_CHANGED','Atualize o painel.');
   const next={...s,business:{cnpj,name,email,address,support},requireFreshProfile:body.requireFreshProfile===true,profileRefreshDays:integer(body.profileRefreshDays,30,365),analyticsEnabled:body.analyticsEnabled===true,revision:s.revision+1,updatedAt:now()};tx.set('settings','public',next);this.service.audit(tx,user,'business.settings.updated','public');return next;});
 }
 async privacyRequest(user,body){
  assert(['access','correction','deletion','other'].includes(body.type),400,'PRIVACY_TYPE','Escolha o tipo da solicitação.');
  await this.service.limit(user.uid,'privacy-requests',5);
  const rid=id();await this.store.set('privacyRequests',rid,{uid:user.uid,type:body.type,message:clean(body.message,1000),state:'requested',createdAt:now()});return {id:rid};
 }
 async privacyResolve(user,rid,body){
  this.service.owner(user,true);const response=text(body.response,4,1000);return this.store.transaction(async tx=>{const r=await tx.get('privacyRequests',key(rid));assert(r,404,'NOT_FOUND','Solicitação não encontrada.');tx.set('privacyRequests',rid,{...r,state:'resolved',response,updatedAt:now()});this.service.audit(tx,user,'privacy.request.resolved',rid);return {saved:true};});
 }
 async analytics(user,settings,body){
  if(!settings.analyticsEnabled||!user.analyticsConsent)return {recorded:false};
  const type=body.type;assert(countFields.includes(type),400,'EVENT','Evento inválido.');
  await this.service.limit(user.uid,'analytics',30);
  let category=typeof body.category==='string'&&settings.categories.includes(body.category)?body.category:'Todas';
  if(type!=='searches'){const p=await this.store.get('products',key(body.productId));assert(p?.status==='published',404,'NOT_FOUND','Anúncio indisponível.');category=p.category;}
  const day=now().slice(0,10),aid=hash(day+':'+category);
  return this.store.transaction(async tx=>{const row=await tx.get('marketSignals',aid);const next={day,category,views:row?.views||0,searches:row?.searches||0,checkouts:row?.checkouts||0,expiresAt:Date.now()+90*86400000};next[type]++;tx.set('marketSignals',aid,next);return {recorded:true};});
 }
 async intelligence(user){
  this.service.owner(user);const settings=await this.service.settings(),[products,orders,signals]=await Promise.all([scan(this.store,'products'),scan(this.store,'orders'),scan(this.store,'marketSignals',[['expiresAt','>',Date.now()]])]);
  const map=new Map(products.rows.map(p=>[p.id,p])),cut=Date.now()-30*86400000,paid=orders.rows.filter(o=>o.kind!=='promotion'&&o.paymentStatus==='paid'&&Date.parse(o.createdAt)>=cut);
  const rows=settings.categories.map(category=>{const listings=products.rows.filter(p=>p.status==='published'&&p.category===category),sales=paid.filter(o=>(o.productCategory||map.get(o.productId)?.category)===category),events=signals.rows.filter(e=>e.category===category&&Date.parse(e.day)>=cut);
   const counts=Object.fromEntries(countFields.map(k=>[k,events.reduce((sum,e)=>sum+(e[k]||0),0)]));
   return {category,listings:listings.length,sales:sales.length,salesCents:sales.reduce((sum,o)=>sum+o.totalCents,0),...counts,score:counts.views+counts.searches*2+counts.checkouts*4+sales.length*8,medianSoldCents:sales.length>=5?median(sales.map(o=>o.totalCents)):null,medianListingCents:listings.length>=5?median(listings.map(p=>p.priceCents)):null};
  }).sort((a,b)=>b.score-a.score);
  return {rows,unclassifiedSearches:signals.rows.filter(e=>e.category==='Todas'&&Date.parse(e.day)>=cut).reduce((sum,e)=>sum+e.searches,0),limited:products.limited||orders.limited||signals.limited,days:30};
 }
 async health(user){
  this.service.owner(user);const s=await this.service.settings(),c=await this.service.commerce.settings(),[mp,e,crypto,firebase,orders]=await Promise.all([this.store.get('integrationHealth','mercadopago'),this.service.embedded.config(),this.service.nowSettings.status(),this.store.get('integrationHealth','firebase'),scan(this.store,'orders')]);
  return {checks:[{label:'Leitura da central Firebase',ok:true},{label:'Termos e privacidade publicados',ok:!!(s.termsText&&s.privacyText)},{label:'Identificação empresarial preenchida',ok:!!s.business?.cnpj},{label:'Pagamentos Mercado Pago liberados',ok:s.paymentsEnabled&&this.service.env.PAYMENTS_ENABLED==='true'},{label:'Checkout próprio configurado',ok:e.enabled&&e.configured},{label:'Última autenticação Mercado Pago',ok:mp?.authenticated===true,checkedAt:mp?.checkedAt||null},{label:'NOWPayments (opcional)',ok:!c.nowPaymentsEnabled||crypto.configured&&crypto.health?.authenticated===true,checkedAt:crypto.health?.checkedAt||null},{label:'Repasses Pix (opcional)',ok:!c.mpPayoutsEnabled||this.service.mpPayouts.configured()},{label:'Último teste de gravação Firebase',ok:firebase?.authenticated===true,checkedAt:firebase?.checkedAt||null}],review:orders.rows.filter(o=>o.checkoutError||o.needsAttention||o.cryptoReview).length,promotions:orders.rows.filter(o=>o.kind==='promotion'&&o.paymentStatus==='paid').length,limited:orders.limited};
 }
}
