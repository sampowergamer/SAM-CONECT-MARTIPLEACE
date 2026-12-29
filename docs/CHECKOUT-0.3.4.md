# SAM CONECTA 0.3.4 — Checkout modernizado

## Atualização na Netlify
1. Extraia o pacote e copie o conteúdo para o repositório GitHub existente, incluindo as novas pastas e arquivos, inclusive `shared/checkout-photo.mjs`, `server/order-photo.mjs`, `web/wallet-payments.js`, `package.json`, `package-lock.json` e `scripts/build.mjs`.
2. Faça commit. A Netlify instala as dependências e compila o checkout com a versão fixada da biblioteca QRCode.
3. Espere a publicação terminar, abra a vitrine, atualize o navegador e toque em Atualizar nos APKs já conectados.
4. Não recrie as configurações, credenciais ou variáveis. A alteração é compatível com os dados existentes. Não é necessário recompilar o APK para a tela web.

## Experiência
- Resumo com foto da capa do anúncio, título, preço e etapas. Novos pedidos guardam a referência da foto na criação; pedidos mais antigos usam a foto atual apenas se o anúncio, vendedor e título ainda corresponderem. Fotos ausentes têm ícone.
- Pix e cartão continuam com os formulários e a confirmação do provedor já existentes. Sem boleto nas novas cobranças.
- Criptomoedas: escolha da moeda/rede, cobrança gerada pela NOWPayments, QR Code local, valor e endereço copiáveis; memo/tag quando exigido. QR de cobrança quando há URI segura; nas outras redes, QR apenas do endereço, com valor/rede/memo separados.
- Abertura direta de carteiras compatíveis: Bitcoin (BIP21), SOL (Solana Pay), Ethereum e ativos/redes EVM explicitamente mapeados (ERC-681), Trust Wallet para combinações conhecidas, inclusive USDT TRC20. Carteiras EVM instaladas no navegador são descobertas via EIP-6963 ou EIP-1193. A rede precisa corresponder à cobrança. A carteira exige autorização do titular; não pedimos chaves privadas nem frases-semente.
- Nem toda carteira suporta todos os links/redes. O QR e a cópia permitem utilizar carteiras compatíveis sem dependência de uma marca. WalletConnect com catálogo remoto não foi incluído (exige configuração e integração adicionais).
- O botão Finalizar / verificar pagamento consulta a situação real; não marca um pedido como pago manualmente. Após confirmação do provedor, Concluir e ver meus pedidos.
- Cancelamento somente antes da geração da cobrança, quando autorizado pelo servidor. Depois da geração, consulte o status/expiração: transferências blockchain não podem ser revertidas pela interface. Não envie novamente nem libere estoque por conta própria. Se a cotação expirar, os atalhos deixam de aparecer.
- A confirmação, estoque, taxas, conciliação e repasses permanecem no backend existente. Nenhuma configuração de produção foi alterada.

## Referências técnicas
- Bitcoin URI: https://bitcoin.org/bip/21/
- Ethereum ERC-681: https://eips.ethereum.org/EIPS/eip-681
- Descoberta de carteiras EVM: https://eips.ethereum.org/EIPS/eip-6963
- Solana Pay: https://docs.solanapay.com/spec
- Trust Wallet: https://github.com/trustwallet/tw-agent-skills/blob/main/skills/sdk/references/trust-developer.md
- Contratos USDT: https://tether.to/en/supported-protocols/
- Contratos USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses

## Verificação
79 testes automatizados, compilação web e fluxo simulado no Chromium em computador (1366 px) e celular (390 px). QR Codes decodificados em testes, com comparação do conteúdo exato. A simulação não envia dinheiro e não comprova compatibilidade com todas as carteiras reais. Antes de receber valores de clientes, faça uma operação controlada de ponta a ponta e valide o webhook e a conciliação.
