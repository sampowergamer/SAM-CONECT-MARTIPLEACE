export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const money=v=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(v||0)/100);
export const date=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'Ainda não realizado';
export const pct=v=>new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2}).format(Number(v||0)/100)+'%';
export function cents(value){const s=String(value).trim().replace(/\s/g,'');const norm=s.includes(',')?s.replace(/\./g,'').replace(',','.'):s;if(!/^\d+(\.\d{1,2})?$/.test(norm))throw new Error('Confira o valor. Use no máximo duas casas decimais.');return Math.round(Number(norm)*100);}
export const decimal=v=>(Number(v||0)/100).toFixed(2);
const paths={home:'M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',bag:'M6 7h12l2 14H4z M9 8V6a3 3 0 0 1 6 0v2',users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75',wallet:'M3 5h17v15H3z M3 5V3h14 M14 11h7v5h-7z M17 13.5h1',news:'M4 3h16v18H4z M8 7h8 M8 11h8 M8 15h3 M8 18h8',building:'M3 21h18 M6 21V3h12v18 M9 7h1 M14 7h1 M9 11h1 M14 11h1 M9 15h1 M14 15h1',plug:'M8 2v6 M16 2v6 M5 8h14v3a7 7 0 0 1-14 0z M12 18v4',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M9 3l1-2h4l1 2 3 2 3 1v4l-2 2v3l1 3-3 3-3-1h-4l-3 1-3-3 1-3v-3l-2-2V6l3-1z',history:'M3 3v6h6 M3 9a9 9 0 1 1 1 10 M12 7v5l3 2',bell:'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4',search:'m21 21-6-6 M17 10a7 7 0 1 0-14 0 7 7 0 0 0 14 0',menu:'M3 6h18 M3 12h18 M3 18h18',close:'m6 6 12 12 M18 6 6 18',plus:'M12 5v14 M5 12h14',check:'m4 12 5 5L20 6',external:'M14 3h7v7 M10 14 21 3 M21 14v7H3V3h7',phone:'M7 2h10v20H7z M10 18h4',monitor:'M3 3h18v13H3z M8 21h8 M12 16v5',shield:'m12 2 9 4v6c0 6-9 10-9 10S3 18 3 12V6z M8 12l3 3 5-6',copy:'M9 9h12v12H9z M15 5V3H3v12h2',database:'M20 5c0 2-16 2-16 0s16-2 16 0 M4 5v14c0 3 16 3 16 0V5 M4 12c0 3 16 3 16 0',heart:'M20 5c-4-4-8 1-8 1s-4-5-8-1 0 9 8 15c8-6 12-11 8-15',logout:'M9 3H3v18h6 M10 12h11 M17 8l4 4-4 4',info:'M12 8v1 M12 12v5 M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0',trend:'m3 17 6-6 4 4 8-10 M15 5h6v6',package:'m12 2 10 5-10 5L2 7z M2 7v10l10 5 10-5V7 M12 12v10 M7 4.5l10 5',person:'M20 21v-2a6 6 0 0 0-6-6h-4a6 6 0 0 0-6 6v2 M16 6a4 4 0 1 0-8 0 4 4 0 0 0 8 0'};
Object.assign(paths,{
  card:'M3 6h18v12H3z M3 10h18 M6 15h4',
  coin:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z M9 8h4a2 2 0 1 1 0 4H9m0 0h5a2 2 0 1 1 0 4H9m1-8v8m1-10v2m3-2v2m-3 8v2m3-2v2',
  pix:'M3 10.5 7.5 6l3.2 3.2a1.8 1.8 0 0 0 2.6 0L16.5 6l4.5 4.5a2 2 0 0 1 0 3L16.5 18l-3.2-3.2a1.8 1.8 0 0 0-2.6 0L7.5 18 3 13.5a2 2 0 0 1 0-3z M9 4.5l1.6-1.6a2 2 0 0 1 2.8 0L15 4.5 M9 19.5l1.6 1.6a2 2 0 0 0 2.8 0l1.6-1.6',
  sofa:'M4 12V9a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3M5 17v2m14-2v2M3 12a2 2 0 0 1 2 2h14a2 2 0 1 1 4 0v3H1v-3a2 2 0 0 1 2-2z',
  sparkles:'m13 3 1.5 5.5L20 10l-5.5 1.5L13 17l-1.5-5.5L6 10l5.5-1.5L13 3ZM5 16v6m-3-3h6m12-4v6m-3-3h6',
  car:'m5 10 2-5h10l2 5m-16 6v3m18-3v3M6 13h2m8 0h2M3 10h18a1 1 0 0 1 1 1v5H2v-5a1 1 0 0 1 1-1z',
  tools:'m15 7 2 2 4-4a6 6 0 0 1-7 8l-7 7a2 2 0 0 1-3-3l7-7a6 6 0 0 1 8-7z',
  sliders:'M4 7h7m4 0h5M4 17h3m4 0h9M11 4v6m-4 4v6',
  more:'M5 12h.01M12 12h.01M19 12h.01',
  'chevron-left':'m15 5-7 7 7 7',
});
export const icon=n=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[n]||paths.grid}"/></svg>`;
const states={published:['Publicado','good'],active:['Ativo','good'],paid:['Pago','good'],pending:['Aguardando pagamento','warn'],awaiting_checkout:['Preparando checkout','warn'],manual_review:['Atendimento necessário','warn'],rejected:['Recusado','bad'],cancelled:['Cancelado','bad'],refunded:['Estornado','bad'],charged_back:['Contestação','bad'],disputed:['Em contestação','warn'],partially_refunded:['Estorno parcial','warn'],suspended:['Desativado','bad'],paused:['Pausado','warn'],draft:['Rascunho',''],requested:['Interesse registrado','warn'],new:['Novo',''],processing:['Em preparação','warn'],shipped:['Enviado',''],completed:['Concluído','good']};
export const badge=s=>`<span class="status ${states[s]?.[1]||''}">${esc(states[s]?.[0]||s)}</span>`;
export const empty=(title,message,action='',symbol='package')=>`<div class="empty"><div class="empty-icon">${icon(symbol)}</div><h3>${esc(title)}</h3><p>${esc(message)}</p>${action}</div>`;
export const button=(label,action,opts='')=>`<button class="button ${opts}" data-action="${esc(action)}">${esc(label)}</button>`;
export const field=(label,name,value='',type='text',extra='')=>`<label class="field"><span>${esc(label)}</span><input class="input" name="${esc(name)}" type="${type}" value="${esc(value)}" ${extra}></label>`;
export const area=(label,name,value='',extra='')=>`<label class="field"><span>${esc(label)}</span><textarea name="${esc(name)}" ${extra}>${esc(value)}</textarea></label>`;
export const select=(label,name,values,value,extra='')=>`<label class="field"><span>${esc(label)}</span><select name="${name}" ${extra}>${values.map(v=>{const [a,b]=Array.isArray(v)?v:[v,v];return `<option value="${esc(a)}" ${a===value?'selected':''}>${esc(b)}</option>`;}).join('')}</select></label>`;
export const check=(label,name,value,detail='')=>`<label class="check"><input type="checkbox" name="${name}" ${value?'checked':''}><span>${esc(label)}${detail?`<small>${esc(detail)}</small>`:''}</span></label>`;
export const title=(name,description,action='')=>`<div class="page-title"><div><div class="eyebrow">SUA REDE DE NEGÓCIOS</div><h1>${esc(name)}</h1><p>${esc(description)}</p></div>${action}</div>`;
