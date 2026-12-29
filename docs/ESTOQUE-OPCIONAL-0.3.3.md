# SAM CONECTA 0.3.3 — quantidade opcional

## Como publicar
1. Extraia o ZIP e atualize os arquivos do repositório já conectado à Netlify, mantendo as variáveis de ambiente e os arquivos privados de fora do GitHub.
2. Inclua a nova pasta `shared/` e os arquivos atualizados em `server/`, `web/`, `scripts/`, `tests/`, `docs/`, além do package.json e package-lock.json.
3. Faça commit e aguarde a publicação na Netlify.
4. Atualize o site e toque em Atualizar nos APKs já conectados ao site. Não é necessário recompilar o APK para esta alteração web.

## Como funciona
- Veículos, carros, motos e imóveis: quantidade opcional. Em novo anúncio sem quantidade, o servidor usa 1 para permitir uma única reserva segura. A vitrine mostra Disponível/Indisponível em vez de 1 unidade.
- Casa e decoração e as demais categorias: unidades continuam obrigatórias.
- A edição em branco preserva a quantidade atual, inclusive zero. O ADM pode informar explicitamente uma quantidade para sua disponibilidade real.
- Anúncios reservados ou vendidos não são reabertos automaticamente. Para pedidos anteriores, consulte os pedidos e confirme o estado real do pagamento antes de cancelar uma negociação ou liberar estoque. Não ajuste um carro já reservado para uma unidade enquanto há pagamento em andamento.
- Esta versão não altera prazos de pagamento, taxas, configurações Mercado Pago/NOWPayments nem dados do Firebase.
- Validado localmente: 73 testes e compilação web aprovados. Nenhuma transação real ou alteração no ambiente de produção foi executada.
