import test from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {chargeReady,walletPayment,atomicAmount,openBrowserWallet} from '../web/wallet-payments.js';
import {checkoutPhoto} from '../shared/checkout-photo.mjs';
import {orderPhoto} from '../server/order-photo.mjs';
import {Service} from '../server/service.mjs';
import {MemoryStore,env,product,seed,user} from './helpers.mjs';
import {checkoutReview} from '../web/commerce.js';

const ethAddress='0x1111111111111111111111111111111111111111';
const btcAddress='1BoatSLRHtKNng kdXEeobR76b53LETtpyT'.replace(' ','');
const tronAddress='TJRabPrwbZy45sbavfcjinPJC18kjpRTv8';
const solAddress='mvines9iiHiQTysrwkJjGf2gb9Ex9jXJX8ns3qwf2kN';
const charge={currency:'btc',network:'Bitcoin',networkKnown:true,address:btcAddress,amount:'0.00012345',memo:'',providerStatus:'waiting',actuallyPaid:'0',expiresAt:'2099-01-01T00:00:00Z'};

function decode(payload){
 const qr=QRCode.create(payload,{errorCorrectionLevel:'M'}),m=qr.modules,margin=4,scale=5,width=(m.size+margin*2)*scale;
 const rgba=new Uint8ClampedArray(width*width*4).fill(255);
 for(let y=0;y<m.size;y++)for(let x=0;x<m.size;x++)if(m.get(y,x)){
  for(let yy=0;yy<scale;yy++)for(let xx=0;xx<scale;xx++){
   const i=(((y+margin)*scale+yy)*width+(x+margin)*scale+xx)*4;
   rgba[i]=rgba[i+1]=rgba[i+2]=0;
  }
 }
 return jsQR(rgba,width,width)?.data;
}
test('QR Bitcoin e Solana contém endereço e valor exatos; QR genérico preserva apenas o endereço',()=>{
 const btc=walletPayment(charge);
 assert.equal(btc.qrPayload,'bitcoin:'+btcAddress+'?amount=0.00012345');
 assert.equal(decode(btc.qrPayload),btc.qrPayload);
 const sol=walletPayment({...charge,currency:'sol',network:'SOL',address:solAddress,amount:'0.12'});
 assert.equal(sol.uri,'solana:'+solAddress+'?amount=0.12');
 assert.equal(decode(sol.qrPayload),sol.uri);
 const tron=walletPayment({...charge,currency:'usdttrc20',network:'TRX',address:tronAddress,amount:'12.345678'});
 assert.equal(tron.qrKind,'address');
 assert.equal(decode(tron.qrPayload),tronAddress);
 const url=new URL(tron.trustUri);
 assert.equal(url.searchParams.get('asset'),'c195_tTR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
 assert.equal(url.searchParams.get('address'),tronAddress);
 assert.equal(url.searchParams.get('amount'),'12.345678');
});
test('EVM uses explicit chain and exact integer units; token transfer never sends ETH or grants approval',()=>{
 assert.equal(atomicAmount('0.000000000000000001',18),1n);
 assert.equal(atomicAmount('0.0000001',6),null);
 const native=walletPayment({...charge,currency:'eth',network:'ETH',address:ethAddress,amount:'0.000000000000000001'});
 assert.equal(native.uri,'ethereum:'+ethAddress+'@1?value=1');
 assert.deepEqual(native.evm,{chainId:'0x1',to:ethAddress,value:'0x1'});
 const token=walletPayment({...charge,currency:'usdterc20',network:'ethereum',address:ethAddress,amount:'12.345678'});
 assert.match(token.uri,/^ethereum:0xdAC17F958D2ee523a2206206994597C13D831ec7@1\/transfer\?address=0x1+&uint256=12345678$/);
 assert.equal(token.evm.value,'0x0');
 assert.equal(token.evm.data,'0xa9059cbb'+ethAddress.slice(2).padStart(64,'0')+(12345678n).toString(16).padStart(64,'0'));
 assert.equal(decode(token.qrPayload),token.uri);
 const unknown=walletPayment({...charge,currency:'usdterc20',network:'BSC',address:ethAddress,amount:'12'});
 assert.equal(unknown.evm,null);assert.equal(unknown.trustUri,'');assert.equal(unknown.qrPayload,ethAddress);
});
test('no payment shortcuts when quote expired, already funded, unknown network, or unsafe address; memo remains separate',()=>{
 for(const variant of [{networkKnown:false},{expiresAt:'2000-01-01'},{expiresAt:'incorrect'},{actuallyPaid:'0.01'},{providerStatus:'confirming'},{address:'https://evil.example'},{amount:'0'},{amount:'1e-3'}]){
  assert.equal(chargeReady({...charge,...variant}),false);assert.equal(walletPayment({...charge,...variant}),null);
 }
 const memo=walletPayment({...charge,currency:'xrp',network:'XRP',address:'r123456789ABCDEFG',memo:'123456'});
 assert.equal(memo.qrKind,'address');assert.equal(memo.uri,'');assert.equal(memo.trustUri,'');
});
test('browser wallet submits only after correct chain and preflight; no auto network switch',async()=>{
 const tx=walletPayment({...charge,currency:'eth',network:'ETH',address:ethAddress,amount:'1'}).evm;
 const calls=[];let chain='0x89';
 const provider={request:async request=>{
  calls.push(request);
  if(request.method==='eth_chainId')return chain;
  if(request.method==='eth_requestAccounts')return ['0x2222222222222222222222222222222222222222'];
  if(request.method==='eth_sendTransaction')return '0xfixture';
 }};
 await assert.rejects(openBrowserWallet(provider,tx),/Troque/);
 assert.equal(calls.some(x=>x.method==='eth_sendTransaction'),false);
 chain='0x1';await assert.rejects(openBrowserWallet(provider,tx,()=>false),/cobrança mudou/);
 assert.equal(calls.some(x=>x.method==='eth_sendTransaction'),false);
 assert.equal(await openBrowserWallet(provider,tx,()=>true),'0xfixture');
 assert.deepEqual(calls.at(-1),{method:'eth_sendTransaction',params:[{to:ethAddress,value:'0xde0b6b3a7640000',from:'0x2222222222222222222222222222222222222222'}]});
 assert(!calls.some(x=>x.method==='wallet_switchEthereumChain'));
});
test('foto do pedido é preservada após edição do anúncio; fallback de pedidos antigos exige o mesmo vendedor e título',async()=>{
 const original='/api/images/original',next='/api/images/updated';
 const store=new MemoryStore({...seed(),'products/product_1':{...product,images:[original]}});
 const service=new Service(store,{},env);
 const {id}=await service.createOrder(user(),{productId:product.id},'photo-order-test-123456');
 const saved=await store.get('orders',id);assert.equal(saved.productImage,original);
 await store.set('products',product.id,{...product,images:[next]});
 assert.equal(await orderPhoto(store,saved),original);
 const {productImage,...legacy}=saved;
 assert.equal(await orderPhoto(store,legacy),next);
 assert.equal(await orderPhoto(store,{...legacy,sellerId:'stranger'}),'');
 assert.equal(await orderPhoto(store,{...legacy,kind:'promotion'}),'');
 assert.equal(await orderPhoto(store,{...legacy,productImage:'javascript:alert(1)'}),'');
 assert.equal(checkoutPhoto('http://insecure.test/p.png'),'');
 const html=checkoutReview({item:{...product,images:[original]},options:[],kind:'product',brand:'SAM CONECTA'});
 assert.match(html,/src="\/api\/images\/original"/);
});
