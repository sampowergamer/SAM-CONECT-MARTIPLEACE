# SAM CONECTA 0.3.2 — Correção de resposta NOWPayments

**Causa confirmada:** a consulta somente leitura feita pelo titular ao endpoint
`GET /v1/merchant/coins` retornou `selectedCurrencies` com códigos em maiúsculas.
O SDK 0.3.0 normalizava apenas o campo `currencies` ou um array direto, descartando
a lista real do comerciante e causando a mensagem incorreta de lista vazia.

A versão lê `selectedCurrencies` na resposta bruta e normaliza os códigos,
preservando o formato anterior. A seleção vazia real, falha de conexão e formato
desconhecido são tratados de forma distinta. Moedas explicitamente desabilitadas
e fora da seleção do comerciante permanecem excluídas. A lista geral não é usada
para sobrepor a seleção do titular.

## Publicar
- Atualize o mesmo repositório GitHub e aguarde o deploy Netlify.
- Para corrigir apenas a consulta sem alterar o restante da versão 0.3.1, basta
  substituir **server/nowpayments.mjs** pelo arquivo deste pacote. Para exibir a
  versão 0.3.2 e incluir testes e documentação, aplique o pacote completo.
- Entre em ADM > Integrações > NOWPayments > Testar conexão e confira a contagem.
- Não altere Firebase, as variáveis privadas, Mercado Pago, segredo IPN ou as
  moedas já habilitadas. Se uma credencial foi exposta, faça a troca segura e
  confira pedidos pendentes antes de revogar a antiga.
- Abra o checkout de cripto e procure a moeda desejada. Uma moeda é escolhida por
  pedido. Disponibilidade final, rede, cotação e valor mínimo dependem do provedor.
- Valide uma cobrança controlada antes de anunciar. A correção foi reproduzida
  com respostas simuladas no formato exibido no PowerShell; não houve cobrança
  real nem acesso à conta do titular.
