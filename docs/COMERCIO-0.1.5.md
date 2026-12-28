# SAM CONECTA 0.1.5

Depois do deploy web, entre como proprietário e abra **Mais → Promoções e pagamentos**. Os aplicativos Android que abrem o site usam a atualização ao tocar em **Atualizar**.

## Anúncios e destaques

1. Em **Vender → Meus anúncios → Editar anúncio**, altere os dados ou preencha **Link do anúncio (opcional)** com um endereço HTTPS. O ADM pode editar pelo próprio **Catálogo**. O link fica visível no anúncio publicado.
2. Em **Promoções e pagamentos**, selecione **Ativar promoções de anúncios**. Em **Novo pacote**, escolha o preço, a quantidade de anúncios e a duração do destaque de cada um. Marque **Disponibilizar para compra** e salve.
3. Em **Vender**, o anunciante toca em **Promover**. Ele compra um pacote e ganha os créditos quando o pagamento é confirmado em produção. Depois, escolhe o pacote para solicitar o destaque do anúncio publicado.
4. Em **Destaques solicitados e vigentes**, abra **Gerenciar** para ativar, pausar ou retomar. O prazo começa quando você ativa pela primeira vez. Uma solicitação recusada tem o crédito devolvido ao pacote. Você também pode abrir **Catálogo → Gerenciar → Gerenciar destaque** para conceder um destaque pelo ADM.

O controle global de promoções pausa novas compras, novas solicitações e a exibição dos destaques. Os prazos dos destaques já iniciados seguem correndo. Desative um pacote para suspender novas compras desse pacote.

## Convidar e ganhar

Em **Promoções e pagamentos**, marque **Ativar Convidar e ganhar**, informe o valor por novo cadastro e salve. Os usuários geram e copiam o link em **Mais → Convidar e ganhar**. O valor é registrado quando o convidado entra pela primeira vez. Para aprovar, confira o cadastro completo e o e-mail confirmado. Faça o repasse pelo seu meio de pagamento e use **Registrar repasse** para guardar a referência e atualizar o status.

## Checkout

O checkout do SAM mostra o anúncio, o total em reais, os meios disponíveis e o provedor escolhido. O pagamento é concluído na página hospedada do provedor. Em **Pedidos**, veja o provedor e o meio de pagamento quando ele for informado na confirmação. Os vendedores usam **Negociação assistida** ou **Pagamento online** ao editar seus anúncios.

O Mercado Pago mantém a integração existente. Em **Meios exibidos no Mercado Pago**, selecione os meios que a sua conta já oferece para exibir os ícones de cartão ou Pix no resumo. A sua conta Mercado Pago determina as opções na página de pagamento.

### Habilitar Stripe

1. Na Stripe, abra **Configurações → Métodos de pagamento**. Prepare uma configuração de pagamentos para cartão e outra para Pix. Em cada uma, habilite apenas o meio correspondente. O Pix depende da disponibilidade e dos limites da conta. Confira o limite antes de oferecer Pix em anúncios de valor alto. [Configurações de meios de pagamento](https://docs.stripe.com/payments/payment-method-configurations) · [Disponibilidade e limites do Pix](https://docs.stripe.com/payments/pix)
2. Na Stripe, crie um webhook de eventos da própria conta da plataforma apontando para `https://samconectmk.netlify.app/api/webhooks/stripe`. Selecione os eventos abaixo. [Webhooks da Stripe](https://docs.stripe.com/webhooks)

   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`
   - `charge.dispute.created`
   - `charge.dispute.updated`
   - `charge.dispute.closed`

3. Nas variáveis de ambiente do projeto Netlify para **Functions** e **Production**, adicione `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` e os IDs `pmc_…` em `STRIPE_CARD_CONFIGURATION` e `STRIPE_PIX_CONFIGURATION` conforme os meios desejados. Use a chave secreta de produção e o segredo do webhook do mesmo ambiente. Mantenha esses valores nas variáveis privadas da Netlify. [Variáveis da Netlify](https://docs.netlify.com/build/environment-variables/overview/)
4. Depois do deploy, marque os meios Stripe que deseja oferecer em **Promoções e pagamentos**. Em vendas de terceiros, conclua a habilitação de cada vendedor no Stripe Connect e vincule o ID da conta brasileira do vendedor em **Pessoas → Vincular Stripe**. A Stripe só é ofertada no produto após a vinculação. O provedor repassa a parte do vendedor e mantém a taxa e a comissão na plataforma. A comissão do afiliado segue o registro manual em **Comissões**. As taxas do processador e os estornos seguem o fluxo do Stripe Connect. [Destino do repasse e taxas Stripe](https://docs.stripe.com/connect/destination-charges?platform=web&ui=stripe-hosted)

Em caso de estorno iniciado na Stripe, revise no painel do provedor a reversão da transferência ao vendedor e a devolução da taxa, conforme a compra. O SAM atualiza o status do pedido a partir da notificação. Criptomoedas ficam aguardando a escolha e a integração do provedor.
