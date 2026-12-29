# Checkout próprio SAM CONECTA — 0.1.9 (histórico)

**Atualização 0.2.0:** consulte [o guia atual](CHECKOUT-SAM-0.2.0.md). Novas cobranças por boleto foram removidas.

## Implantação sem perder dados
1. Atualize o repositório com o conteúdo do ZIP mantendo as variáveis de ambiente existentes, o mesmo projeto Firebase e a configuração Netlify.
2. Confira que o deploy publicou a versão 0.1.9. Nenhum Access Token, chave privada de assinatura ou arquivo .env real está neste pacote.
3. No Mercado Pago Developers, abra a **mesma aplicação** que já fornece o Access Token ao SAM. Em Credenciais de produção, copie a **Public Key**. Verifique se a aplicação e a conta estão habilitadas para Checkout Bricks (Checkout Transparente), Pix, cartões e boleto conforme desejado.
4. No ADM do SAM, abra Integrações → Checkout próprio SAM CONECTA → Configurar checkout próprio. Cole a Public Key e marque Ativar checkout incorporado. Se a sessão estiver antiga, saia e entre novamente. O servidor consulta a conta e os meios ativos; essa consulta **não** executa cobrança. A Public Key precisa pertencer à mesma aplicação do Access Token; o funcionamento do formulário depende da habilitação e da chave correta.
5. Em Promoções e pagamentos, marque Crédito, Débito, Pix e Boleto conforme os meios contratados e salve os controles. Débito, limites, parcelamento e análise de risco dependem do Mercado Pago e do emissor. O Pix requer habilitação na conta recebedora.
6. Preserve o webhook de pagamentos configurado na integração, o PAYMENTS_ENABLED do Netlify e o controle de pagamentos em Configurações do ADM. Não substitua credenciais que já funcionam.
7. Para receber vendas de outros vendedores na própria conta, mantenha o recebimento central explicitamente autorizado pelo Mercado Pago. Caso contrário os vendedores vinculados continuam no modelo anterior, sem receber o total na conta da plataforma.

## O comprador
O pedido é criado com o preço do servidor, reserva de estoque e divisão em centavos. O pagamento é realizado em /pagar.html no mesmo endereço SAM, com a identidade visual SAM CONECTA. Os campos de cartão são fornecidos pelo SDK oficial Mercado Pago e o servidor recebe somente o token, nunca o número de cartão ou CVV. Pix mostra código e QR; boleto mostra linha digitável/documento oficial quando disponível. A verificação adicional do banco pode exibir a interface do emissor; o processador e o titular podem aparecer no extrato ou boleto. O checkout mostra a identificação do processador discretamente e não afirma que o SAM é uma instituição de pagamento.

No APK atual, o checkout abre no navegador seguro do celular, **no domínio SAM**, com uma sessão temporária exclusiva do pedido. O botão de retorno abre o aplicativo. Essa solução evita colocar o formulário financeiro em um WebView que contém a ponte nativa existente. Não exige recompilar o APK atual; um fluxo inteiramente nativo exigiria nova implementação e validação.

O preço, recebedor, moeda, status e ambiente são verificados no servidor. Se o resultado da solicitação for desconhecido, o pedido fica em análise para prevenir cobranças repetidas. Use Consultar pagamento; não crie outra compra antes de conferir o resultado. Um pedido que ainda não iniciou pagamento pode ser cancelado pelo comprador.

## Conciliação real
Em ADM → Pedidos, abra a venda e consulte o pagamento. A API /v1/payments retorna o valor líquido recebido e, quando fornecido, os detalhes das tarifas. O ADM mostra:
- Total recebido bruto.
- Valor líquido efetivamente informado pelo provedor.
- Diferença bruto-líquido (descontos do recebimento).
- Tarifa Mercado Pago identificada em fee_details, quando discriminada.
- Taxa SAM bruta menos os descontos do recebimento.
- Valor contratado para o vendedor e a comissão do afiliado.

Exemplo meramente ilustrativo: R$ 100 de venda, R$ 85 para o vendedor, R$ 10 para o afiliado; taxa SAM bruta de R$ 5. Se a API retornar R$ 97 líquidos, a dedução de R$ 3 é da plataforma. Taxa SAM líquida R$ 2; vendedor e afiliado conservam os valores contratados. Não é uma estimativa tarifária do Mercado Pago.

Os repasses existentes continuam sujeitos à confirmação, liberação do saldo, entrega e autorização. Se o líquido não cobrir os valores devidos, o ADM precisa conferir e disponibilizar saldo; não há corte automático no vendedor/afiliado. Estornos, contestações e tarifas de transferências posteriores são apurados à parte. O resumo contabiliza apenas vendas centralizadas pagas e conciliadas entre os registros carregados. Quando a API não fornece valor líquido, o ADM mostra A conferir; não inventa taxa zero.

## Retirada da atualização
A opção pode ser desligada em Integrações, preservando a integração anterior. Pedidos incorporados já enviados continuam consultáveis; novos pedidos voltam ao modelo anterior após desativar. Uma mudança de credenciais ou revisão impede iniciar uma cobrança com a chave antiga. Não há necessidade de apagar Firestore nem cadastrar uma conta novamente.

Validação: 47 testes automatizados com provedor simulado, verificação de sintaxe e build aprovados. A inspeção interativa no navegador não pôde ser realizada por indisponibilidade do executável Chromium neste ambiente. Não foi realizado pagamento real, nem homologação na conta do proprietário. Confira a disponibilidade dos métodos na conta e a apresentação no navegador antes de aceitar pagamentos reais.
