# Correção NOWPayments — SAM CONECTA 0.3.1

## O que mudou
- O checkout consulta as moedas habilitadas no painel NOWPayments da conta vinculada à API Key, sem depender de uma lista fixa.
- O catálogo detalhado passa a incluir moedas cujo campo de disponibilidade não foi informado; moedas explicitamente desativadas não entram. Se faltarem detalhes, a API `/v1/currencies` valida a disponibilidade das moedas já autorizadas no painel. Não habilita moedas de outras contas ou indisponíveis.
- A tela exibe a quantidade, pesquisa por nome/sigla e pede ao **comprador** que escolha uma única moeda por pagamento. Isso não desativa as outras opções.
- Falha na consulta, lista vazia, catálogo indisponível, integração desativada e conexão alterada são distinguidas. O ADM testa a lista real de moedas, não apenas se a chave responde.
- Nenhum segredo novo, alteração de Firebase, Mercado Pago ou emissão de cobrança real.
- Se a rede de transferência não vier indicada pela API ou pelos metadados, não é exibido endereço para envio até confirmação da rede. Isso evita orientar transferências para rede incerta.

## Publicação
1. Faça backup do GitHub atual. Atualize o código da mesma central com os arquivos do pacote 0.3.1. Não crie outro Firebase, outro projeto Netlify nem copie chaves para GitHub.
2. Faça commit e aguarde o deploy normal Netlify.
3. Entre no ADM > Integrações > NOWPayments > Testar conexão. O retorno deve mostrar a contagem de moedas disponíveis. Se houver falha, leia a mensagem; confira se a API Key da central é da mesma conta que exibe as moedas em **Settings > Coins**, se existe carteira de recebimento em **Settings > Payments**, e se a opção está ligada em **Promoções e pagamentos**.
4. Na área do usuário, abra o checkout de cripto. As moedas disponíveis aparecem automaticamente; selecione uma para o seu pedido. Se a chave mudou, não reutilize a sessão do pedido anterior: só cancele pedidos comprovadamente não pagos e reabra a compra. Não faça cobranças duplicadas.
5. O valor mínimo e a disponibilidade de cada rede variam conforme retorno da NOWPayments. Apenas a confirmação canônica e IPN válido confirmam uma venda. A carteira registrada no provedor recebe os fundos conforme as configurações do titular.
6. Teste uma transação controlada antes de divulgar e confira recebimento, webhook e status. Não há garantia de que toda moeda habilitada esteja disponível em todos os momentos.

O APK existente utiliza o painel web. Não é necessário recompilar para esta correção web.

Não compartilhe API Key, segredo IPN, chave privada ou frase de recuperação. A versão foi validada localmente com respostas simuladas do SDK, sem acesso à conta de produção do usuário. 
