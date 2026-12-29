// Wallet requests use exclusively the provider's verified charge.
// Standard URIs and selected wallet links are built from explicitly supported
// asset/network pairs (never from a token ticker or an arbitrary URL).
const base58=/^[1-9A-HJ-NP-Za-km-z]+$/;
const hexAddress=/^0x[0-9a-fA-F]{40}$/;
const btcAddress=/^(?:[13][1-9A-HJ-NP-Za-km-z]{25,34}|bc1[ac-hj-np-z02-9]{11,87})$/i;
const tronAddress=/^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const solAddress=a=>base58.test(a)&&a.length>=32&&a.length<=44;
const safeAddress=a=>typeof a==='string'&&a.length>=3&&a.length<=255&&(/^[A-Za-z0-9][A-Za-z0-9._-]+$/.test(a)||/^(?:bitcoincash|bchtest):[a-z0-9]+$/i.test(a));
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'');
const inNetwork=(name,aliases)=>aliases.includes(name);
const ETH_USDT='0xdAC17F958D2ee523a2206206994597C13D831ec7';
const TRON_USDT='TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const ETH_USDC='0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
export function atomicAmount(amount,decimals){
  if(typeof amount!=='string'||!/^\d{1,100}(?:\.\d{1,100})?$/.test(amount)||!Number.isInteger(decimals)||decimals<0||decimals>30)return null;
  const [whole,frac='']=amount.split('.');
  if(frac.length>decimals&&/[1-9]/.test(frac.slice(decimals)))return null;
  const units=BigInt(whole+frac.slice(0,decimals).padEnd(decimals,'0'));
  return units>0n&&units<2n**256n?units:null;
}
export function chargeReady(c,now=Date.now()){
  return !!c&&c.networkKnown===true&&(!c.providerStatus||c.providerStatus==='waiting')&&typeof c.network==='string'&&!!c.network.trim()&&safeAddress(c.address)&&typeof c.currency==='string'&&/^[a-z0-9]{2,30}$/i.test(c.currency)
    &&typeof c.amount==='string'&&/^\d{1,100}(?:\.\d{1,100})?$/.test(c.amount)&&/[1-9]/.test(c.amount)
    &&Number(c.actuallyPaid||0)===0&&(!c.expiresAt||Number.isFinite(Date.parse(c.expiresAt))&&Date.parse(c.expiresAt)>now);
}
export function walletPayment(c,now=Date.now()){
  if(!chargeReady(c,now))return null;
  const code=norm(c.currency),network=norm(c.network),address=c.address,amount=c.amount,memo=c.memo||'';
  const model={qrPayload:address,qrKind:'address',uri:'',trustUri:'',evm:null};
  const eth=inNetwork(network,['eth','ethereum','ethereummainnet','erc20','ethereumerc20']);
  const trx=inNetwork(network,['trx','tron','tronmainnet','trc20','trontrc20']);
  const sol=inNetwork(network,['sol','solana','solanamainnet']);
  let trustAsset='',chain=0,contract='',decimals=18;
  if(code==='btc'&&inNetwork(network,['btc','bitcoin','bitcoinmainnet','bitcoinbtc'])&&btcAddress.test(address)&&atomicAmount(amount,8)&&!memo){
    model.uri='bitcoin:'+address+'?amount='+amount;trustAsset='c0';
  }else if(code==='sol'&&sol&&solAddress(address)&&atomicAmount(amount,9)&&!memo){
    model.uri='solana:'+address+'?amount='+amount;trustAsset='c501';
  }else if(code==='trx'&&trx&&tronAddress.test(address)&&atomicAmount(amount,6)&&!memo){
    trustAsset='c195';
  }else if(['usdttrc20','usdt'].includes(code)&&trx&&tronAddress.test(address)&&atomicAmount(amount,6)&&!memo){
    trustAsset='c195_t'+TRON_USDT;
  }else if(!memo&&hexAddress.test(address)){
    if(code==='eth'&&eth){chain=1;trustAsset='c60';}
    else if(['usdt','usdterc20','usdteth'].includes(code)&&eth){chain=1;contract=ETH_USDT;decimals=6;trustAsset='c60_t'+contract;}
    else if(['usdc','usdcerc20','usdceth'].includes(code)&&eth){chain=1;contract=ETH_USDC;decimals=6;trustAsset='c60_t'+contract;}
    else if(['bnb','bnbbsc'].includes(code)&&inNetwork(network,['bsc','bep20','bnbsmartchain','binancesmartchain','bnbsmartchainbep20'])){chain=56;}
    else if(code==='ethbase'&&network==='base'){chain=8453;}
    else if(code==='etharb'&&inNetwork(network,['arb','arbitrum','arbitrumone'])){chain=42161;}
    else if(code==='ethop'&&inNetwork(network,['op','optimism'])){chain=10;}
    const units=chain?atomicAmount(amount,decimals):null;
    if(units){
      const hex=units.toString(16);
      if(contract){
        model.uri='ethereum:'+contract+'@'+chain+'/transfer?address='+address+'&uint256='+units;
        model.evm={chainId:'0x'+chain.toString(16),to:contract,value:'0x0',data:'0xa9059cbb'+address.slice(2).toLowerCase().padStart(64,'0')+hex.padStart(64,'0')};
      }else{
        model.uri='ethereum:'+address+'@'+chain+'?value='+units;
        model.evm={chainId:'0x'+chain.toString(16),to:address,value:'0x'+hex};
      }
    }else trustAsset='';
  }
  // An address-only QR intentionally does not encode an amount, asset or memo.
  if(model.uri){model.qrPayload=model.uri;model.qrKind='payment';}
  if(trustAsset)model.trustUri='trust://send?'+new URLSearchParams({asset:trustAsset,address,amount}).toString();
  return model;
}
export async function openBrowserWallet(provider,transaction,beforeSend=()=>true){
  if(!provider||typeof provider.request!=='function'||!transaction)throw Error('Carteira incompatível.');
  const chain=String(await provider.request({method:'eth_chainId'})).toLowerCase();
  if(chain!==transaction.chainId)throw Error('Troque para a rede indicada no checkout, na sua carteira, e tente novamente.');
  const accounts=await provider.request({method:'eth_requestAccounts'});
  const from=accounts?.[0];if(!hexAddress.test(from||''))throw Error('Nenhuma conta foi selecionada.');
  if(String(await provider.request({method:'eth_chainId'})).toLowerCase()!==transaction.chainId||!await beforeSend())throw Error('A rede ou cobrança mudou. Consulte o pedido.');
  const {chainId,...tx}=transaction;
  return provider.request({method:'eth_sendTransaction',params:[{...tx,from}]});
}
