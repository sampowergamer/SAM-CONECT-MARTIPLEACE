import {date,decimal,esc,field,money,select} from './ui.js';

export const transferLabel={
  submitting:'Enviando',pending:'Em processamento',credited:'Creditado',
  review:'Em revisão',rejected:'Recusado',refunded:'Devolvido',
};
const pixKinds=[['CPF','CPF'],['CNPJ','CNPJ'],['EMAIL','E-mail'],['PHONE','Telefone'],['PIX_CODE','Chave aleatória']];
const reasons={
  insufficient_funds:'Confira o saldo da conta Mercado Pago.',
  invalid_chave_pix:'Peça ao beneficiário para conferir a chave Pix.',
  missing_pix_alias:'Os dados da chave Pix precisam ser conferidos.',
  partially_refunded:'O Mercado Pago informa devolução parcial. Confira o repasse no provedor.',
  unconfirmed:'Aguarde a notificação ou consulte o repasse pelo Mercado Pago.',
};

export function pixDestinationForm(destination){
  return [
    destination?'<p>Chave cadastrada <strong>'+esc(destination.mask)+'</strong></p>':'<p>Cadastre a chave Pix da sua conta para receber vendas, comissões e recompensas.</p>',
    '<form data-form="pix-destination" data-revision="'+(destination?.revision||0)+'">',
    select('Tipo da chave','type',pixKinds,destination?.type||'CPF'),
    field('Chave Pix','value','','text','required maxlength="150" autocomplete="off"'),
    '<button type="submit" class="button full">Salvar chave Pix</button></form>',
  ].join('');
}

function transferDetails(transfer){
  return '<p><strong>'+esc(transferLabel[transfer.state]||transfer.state)+'</strong> · '
    +money(transfer.amountCents)+'.</p><p>Referência <code>'+esc(transfer.reference)+'</code></p>'
    +(reasons[transfer.reason]?'<p>'+esc(reasons[transfer.reason])+'</p>':'');
}

export function pixSyncForm(transfer){
  return transferDetails(transfer)
    +'<form data-form="pix-sync" data-id="'+esc(transfer.id)+'">'
    +(!transfer.batchId?field('ID do lote no Mercado Pago','batchId','','text','required maxlength="55"'):'')
    +(!transfer.transactionId?field('ID da transação no Mercado Pago','transactionId','','text','required maxlength="55"'):'')
    +'<button class="button full" type="submit">Consultar status no Mercado Pago</button></form>';
}

export function pixPaymentForm(preview){
  const {kind,targetId,recipientName,availableCents,destination,transfer,locked,enabled}=preview;
  if(locked||!availableCents&&transfer)return pixSyncForm(transfer);
  if(!enabled)return '<p>Ative e configure os repasses Mercado Pago em Promoções e pagamentos.</p>';
  if(!destination)return '<p>O beneficiário precisa cadastrar a chave Pix em Meu perfil.</p>';
  if(!availableCents)return '<p>'+esc(preview.blockedReason||'Este registro está sem valor disponível para repasse.')+'</p>';
  const value=decimal(availableCents).replace('.',',');
  const metadata=' data-id="'+esc(targetId)+'" data-kind="'+esc(kind)+'" data-balance="'+availableCents
    +'" data-revision="'+destination.revision+'" data-key="'+crypto.randomUUID().replace(/-/g,'')+'"';
  return '<p><strong>'+esc(recipientName||'Beneficiário')+'</strong> · chave '+esc(destination.mask)+'</p>'
    +(transfer?transferDetails(transfer):'')
    +'<p>Disponível para repasse <strong>'+money(availableCents)+'</strong></p>'
    +'<form data-form="pix-transfer"'+metadata+'>'
    +field('Valor a enviar (R$)','amount',value,'text','required inputmode="decimal"'+(kind==='invite'?' readonly':''))
    +'<button class="button full" type="submit">Enviar Pix pelo Mercado Pago</button></form>';
}

export function pixTransfersTable(transfers){
  return '<section class="panel gap-top"><h2>Pix pelo Mercado Pago</h2>'
    +(transfers.length?'<div class="table-wrap"><table><thead><tr><th>Beneficiário</th><th>Valor</th><th>Situação</th><th></th></tr></thead><tbody>'
    +transfers.map(transfer=>{
      const label=transfer.kind==='invite'?'Convite':transfer.kind==='seller'?'Venda':transfer.kind==='bonus'?'Bonificação':'Comissão';
      return '<tr><td><strong>'+esc(transfer.recipientName||'Beneficiário')+'</strong><small>'+label+' · '+date(transfer.createdAt)+'</small></td>'
        +'<td>'+money(transfer.amountCents)+'</td><td>'+esc(transferLabel[transfer.state]||transfer.state)+'</td>'
        +'<td><button class="button secondary small" type="button" data-action="pix-transfer-detail" data-id="'+esc(transfer.id)+'">Conferir</button></td></tr>';
    }).join('')+'</tbody></table></div>':'<p>Os Pix enviados pelo painel aparecem aqui.</p>')
    +'</section>';
}
