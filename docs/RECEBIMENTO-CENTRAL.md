# Recebimento centralizado (0.1.8)

A modalidade padrão do marketplace é o split 1:1, com OAuth de cada vendedor. A nova opção é para operações cuja conta e contrato do Mercado Pago autorizam explicitamente o recebimento de vendas de terceiros e seu repasse posterior. Não use o token de uma conta comum para contornar essa exigência. Consulte a equipe comercial do provedor e valide as obrigações da sua operação.

## Ativar
1. ADM → Integrações: mantenha as credenciais de produção e webhook que já estão funcionando.
2. ADM → Configurações: confirme Habilitar pagamentos Mercado Pago. Na Netlify, PAYMENTS_ENABLED=true deve estar no deploy de produção.
3. ADM → Mais → Promoções e pagamentos: confira o diagnóstico do checkout. Depois da autorização do provedor, marque Receber as vendas de terceiros na conta SAM CONECTA e a confirmação contratual. Marque os meios anunciados habilitados na conta e salve.
4. No mesmo local, ative Pix de vendedores, convites e comissões se a aplicação Payouts estiver habilitada pelo Mercado Pago. O vendedor informa sua chave Pix no perfil ou na área Vender.
5. ADM → Comissões: em Repasses aos vendedores, confira o saldo. O envio é autorizado individualmente pelo proprietário, somente após confirmação canônica integral, liberação do dinheiro, entrega concluída e conferência do líquido do provedor. Valor incerto, disputa, reembolso parcial ou saldo insuficiente bloqueia novos repasses. O status é conciliado com Payouts. Estornos posteriores a um repasse exigem conferência e cobrança/compensação conforme os contratos; não há reversão automática de Pix.

Taxa da plataforma: ADM → Configurações. Comissão de afiliado: ADM → Produtos → Gerenciar publicação. No novo fluxo, a plataforma assume as tarifas do provedor; o valor bruto menos taxa da plataforma e comissão é o valor previsto do vendedor. Caso o líquido do provedor não cubra as obrigações, o repasse fica em revisão. Não há mudança de destino de pedidos anteriores. O novo recebimento de terceiros é exclusivamente Mercado Pago; Stripe e NOWPayments mantêm suas rotas existentes nos anúncios próprios e pacotes. Métodos efetivamente disponíveis dependem do Mercado Pago, da conta e do comprador.

O checkout e os painéis web são compartilhados com os APKs existentes. Não é necessário recompilar o Android para aplicar essa alteração web.

Documentação da modalidade padrão: https://www.mercadopago.com.br/developers/pt/docs/split-payments/split-1-1/prerequisites
