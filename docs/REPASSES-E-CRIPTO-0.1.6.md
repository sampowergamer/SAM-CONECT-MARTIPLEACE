# Repasses Mercado Pago e NOWPayments (histórico 0.1.6–0.1.9)

A partir de 0.2.0, use [o guia de checkout atual](CHECKOUT-SAM-0.2.0.md). A cripto é gerada na página SAM e pode ser habilitada para vendas centralizadas mediante autorização.

Depois do deploy, entre como proprietário. A partir da versão 0.1.7, cadastre as chaves da NOWPayments diretamente em **ADM → Integrações**. Os controles de ativação ficam em **Mais → Promoções e pagamentos**.

## Repasse Pix pelo Mercado Pago

1. Crie a aplicação de **Payouts** na sua conta Mercado Pago. Em produção, o provedor exige o Access Token dessa aplicação, saldo disponível e uma assinatura Ed25519. Cadastre com a equipe de Integrações do Mercado Pago a chave pública criada para Payouts. As cobranças do checkout usam a integração já configurada no SAM. [Criar aplicação](https://www.mercadopago.com.br/developers/pt/docs/payouts/create-application) · [Subir em produção](https://www.mercadopago.com.br/developers/pt/docs/payouts/go-to-production)
2. No terminal com OpenSSL, gere o par e prepare o valor da variável privada.

   ```bash
   openssl genpkey -algorithm ED25519 -out mpprivate.pem
   openssl pkey -in mpprivate.pem -pubout -out mppublic.pem
   openssl base64 -A -in mpprivate.pem
   ```

   Use `mppublic.pem` para o cadastro no Mercado Pago. Guarde o arquivo privado e o valor em base64 no seu gerenciador de segredos.

3. Na Netlify, adicione `MP_PAYOUT_ACCESS_TOKEN` e `MP_PAYOUT_PRIVATE_KEY_BASE64` nas variáveis privadas de **Functions** e **Production**. Publique e marque **Ativar Pix de convites e comissões** no ADM. A URL de notificação é enviada pelo servidor em cada transferência. [Variáveis da Netlify](https://docs.netlify.com/build/environment-variables/overview/) · [Notificações Payouts](https://www.mercadopago.com.br/developers/pt/docs/payouts/notifications)
4. Quem recebe cadastra a chave em **Meu perfil → Chave Pix para receber**. Para comissões, abra **ADM → Comissões → Repassar**. Para convites, aprove o cadastro em **Promoções e pagamentos → Convites e repasses**, reabra o registro e escolha **Enviar Pix pelo Mercado Pago**.

O proprietário confere o destinatário e o valor antes do envio. **Creditado** aparece após confirmação da transferência pelo Mercado Pago. Em **Comissões**, use **Conferir** para consultar o status ou informar os IDs do lote e da transferência se o envio ficou em revisão. O saldo de repasse fica reservado enquanto o resultado está pendente. A aprovação de um cadastro indicado registra a recompensa e o botão de envio movimenta o Pix.

## Pagamento em cripto pela NOWPayments

1. Na NOWPayments, configure a carteira de recebimento e as moedas da loja. Em **Integrations → Payments API**, obtenha a chave da API e o segredo IPN. Use o webhook `https://samconectmk.netlify.app/api/webhooks/nowpayments`. [Documentação API](https://documenter.getpostman.com/view/7907941/2s93JusNJt) · [SDK Node.js](https://github.com/NowPaymentsIO/nowpayments-sdk-nodejs)
2. No SAM, abra **ADM → Integrações → NOWPayments → Configurar NOWPayments**. Preencha **Chave de API** e **Segredo IPN** e toque em **Salvar conexão**. As chaves ficam criptografadas no servidor com a chave de proteção da central. Use **Testar conexão** para consultar as moedas habilitadas na conta.
3. Abra **Promoções e pagamentos**, marque **Aceitar criptomoedas** e salve. Ao trocar as credenciais, confira a conexão e reative o controle. Os pedidos já emitidos consultam as credenciais com que foram criados. Mantenha a chave de API anterior ativa na NOWPayments até concluir as faturas abertas.
4. A opção aparece em anúncios próprios com pagamento online e em pacotes de promoção. O SAM mostra o preço em reais. A pessoa escolhe moeda e rede na fatura da NOWPayments. Use um pagamento integral por pedido. Pagamentos parciais ficam pendentes de revisão. [Integração e estados do pagamento](https://nowpayments.io/blog/nowpayments-api-explained-customize-your-payment-gateway)

Se as duas chaves já estiverem cadastradas nas variáveis da Netlify, abra **Configurar NOWPayments** e salve os campos vazios para trazê-las para o painel.

A carteira da NOWPayments recebe a cripto. Os repasses de afiliados e convites usam separadamente o saldo em reais da conta Mercado Pago. As vendas de terceiros pelo Mercado Pago continuam usando o split da plataforma.
