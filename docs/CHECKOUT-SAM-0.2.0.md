# SAM CONECTA 0.2.0 — publicação e checkout principal

Esta versão substitui a 0.1.9. Mantém o catálogo, perfil, Firebase, pagamentos, credenciais cifradas, taxas e repasses existentes. Não é necessário apagar dados ou criar outro projeto.

## 1. Publicar
- Extraia o ZIP e atualize os arquivos do mesmo repositório GitHub do SAM CONECTA. Preserve a estrutura de pastas, incluindo server, web, netlify e package-lock.json. Não suba um ZIP fechado como substituto dos arquivos.
- Use o mesmo projeto Netlify e as variáveis existentes; o deploy executa npm run build. Confirme a versão web 0.2.0.
- O projeto não contém chaves de produção. Não altere TOKEN_ENCRYPTION_KEY, APP_URL, variáveis Firebase, PAYMENTS_ENABLED, Access Token Mercado Pago ou credenciais NOWPayments que já estejam funcionando.
- Se você já tem os APKs, a tela web atualizada é compartilhada pelo aplicativo. O checkout abre no navegador seguro no mesmo domínio SAM e retorna ao aplicativo.

## 2. Mercado Pago (Pix e cartões)
Se ainda não ativou o checkout próprio da versão anterior:
1. No Mercado Pago Developers, abra a mesma aplicação usada pelo SAM e copie a Public Key de produção.
2. SAM → ADM → Integrações → Checkout próprio SAM CONECTA → Configurar checkout próprio.
3. Cole a Public Key e marque Ativar checkout incorporado. Preserve o Access Token e o segredo do webhook já salvos. Entre novamente se a sessão estiver antiga.
4. Em Promoções e pagamentos, mantenha Crédito, Débito e Pix ativos conforme a habilitação da conta. Boleto foi removido para novas cobranças do checkout próprio e do Checkout Pro. Boletos anteriormente emitidos continuam consultáveis até a conclusão.
5. Débito depende dos cartões elegíveis e da conta. O provedor pode exigir verificação do banco; sua identificação aparece discretamente e pode constar no banco/fatura.

## 3. NOWPayments — informações necessárias
Se a integração já está salva e funcional, não recadastre nem troque as chaves.

Na sua conta NOWPayments:
1. Acesse https://account.nowpayments.io/ e confira a carteira de recebimento em Store Settings/Outcome Wallet. Escolha a moeda e rede compatíveis com a carteira.
2. Confira as moedas habilitadas em Coin Settings. Por exemplo, BTC e USDT, escolhendo a rede exata para USDT e outros tokens. A disponibilidade real depende da conta.
3. Em Store Settings/API keys (ou API Settings), copie a sua API Key de produção.
4. Em Store Settings, gere ou recupere o segredo IPN. Guarde no seu gerenciador de senhas; não o publique no GitHub nem compartilhe em mensagens. Se gerar um novo, atualize a configuração correspondente do SAM.
5. URL IPN/webhook do SAM:
   https://samconectmk.netlify.app/api/webhooks/nowpayments
   O servidor inclui essa URL em cada cobrança. Se houver campo de callback no painel, use a mesma.
6. Confira a segurança da conta, 2FA, carteira e regras de recebimento e eventuais limites.

No próprio SAM:
- ADM → Integrações → NOWPayments → Configurar NOWPayments.
- Campo Chave de API: a API Key.
- Campo Segredo IPN: a chave secreta de assinatura IPN (não é a chave da carteira).
- Salve, e use Testar conexão. A consulta verifica a chave e as moedas, não cria pagamento.
- Se já configurou pela Netlify, a integração pode continuar usando as duas variáveis privadas NOWPAYMENTS_API_KEY e NOWPAYMENTS_IPN_SECRET. Não existe nova variável obrigatória nesta versão. Se deseja migrar para o painel, os campos vazios preservam os valores atuais; mantenha a chave de proteção TOKEN_ENCRYPTION_KEY.
- Mantenha chaves antigas válidas até encerrar pagamentos emitidos com elas.
- Nunca informe seed, frase de recuperação ou chave privada da carteira ao SAM.

## 4. Ativar criptomoedas no checkout
1. ADM → Mais → Promoções e pagamentos.
2. Marque Aceitar criptomoedas e salve. O meio aparecerá em anúncios próprios com pagamento online e pacotes de promoção.
3. Para oferecer também em anúncios de terceiros, mantenha Receber as vendas de terceiros na conta SAM CONECTA e marque Aceitar cripto em vendas de terceiros pela central, **somente após confirmar que seu contrato NOWPayments permite o recebimento de terceiros e que você poderá converter os valores e financiar o repasse em reais**. Marque a confirmação e salve. Se não houver essa autorização, o vendedor não precisa ser exposto a um fluxo que você não pode liquidar.
4. Criptomoedas aparece nas opções do checkout, junto ao grupo Pix/cartões. O cliente escolhe a moeda e rede, vê valor em BRL e gera a cobrança. A tela permanece no domínio SAM e apresenta o endereço, valor em cripto e memo/tag quando exigido pela rede.
5. A confirmação vem de consulta à API e IPN assinado. Não aceite print de comprovante como confirmação. Pagamento parcial ou criação incerta fica em revisão. Não envie outra cobrança por tentativa duplicada. Uma sessão expirada pode ser reaberta em Meus pedidos.

## 5. Financeiro e repasses
O Mercado Pago segue mostrando deduções reais informadas pela API, saldo líquido e taxa da plataforma após descontos. Não houve alteração nas regras de comissão ou no valor contratado do vendedor.

A NOWPayments retorna o valor recebido em cripto, moeda e detalhes de tarifas quando disponíveis. A cobrança é criada com a opção de tarifas do provedor não atribuídas ao comprador. O comprador ainda pode ter custos de sua própria carteira/rede conforme o serviço utilizado.

A conversão para reais e depósito na conta Mercado Pago NÃO são automáticos. Quando houver venda confirmada:
- ADM → Pedidos → Abra a venda → Conciliação de criptomoedas → Registrar conversão e saldo.
- Informe o líquido convertido de fato em BRL, o saldo em reais disponível e reservado para esse pedido e uma referência única do comprovante. Confirme a disponibilidade real.
- A taxa líquida do SAM é a taxa bruta menos a diferença entre preço em reais e líquido convertido. A plataforma complementa insuficiências; não reduz o vendedor nem o afiliado. Caso o saldo em reais não cubra as obrigações, o ADM não consegue liberar os repasses até complementar.
- Os repasses Pix continuam usando a aplicação Payouts do Mercado Pago já configurada. Para vendas centralizadas, a entrega também precisa estar concluída. A API reconsulta o pagamento antes de enviar o Pix. Um estorno bloqueia novos repasses.
- O cálculo em reais não inventa câmbio ou tarifa quando a NOWPayments retorna cripto. Conciliação em reais é um registro administrativo com comprovante; mantenha esses registros organizados. Tarifas do Pix posterior ficam separadas.

## 6. Conferir antes do lançamento
53 testes automatizados aprovados, incluindo SDK NOWPayments com respostas simuladas, boleto bloqueado, IPN, duplicidade, taxas, pagamentos parciais, falha incerta, repasse e pacotes. Compilação e sintaxe aprovadas. Não foi feita cobrança real, nem homologação na sua conta ou teste interativo em navegador. O deploy precisa ser publicado com o seu acesso GitHub. Confira os meios habilitados, a carteira e a conexão no ADM antes de anunciar a disponibilidade. Não prometa confirmação instantânea para criptomoeda: a rede e o provedor precisam validar.

## Referências oficiais
- https://nowpayments.io/help/about-nowpayments/how-to-start/how-to-set-up-an-account
- https://nowpayments.io/help/dashboard/how-to-create-an-api-key
- https://nowpayments.io/help/what-is/what-is-ipn
- https://github.com/NowPaymentsIO/nowpayments-sdk-nodejs
- https://documenter.getpostman.com/view/7907941/2s93JusNJt
