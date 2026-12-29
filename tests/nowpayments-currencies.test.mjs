import test from 'node:test';
import assert from 'node:assert/strict';
import {NowPaymentsSDK} from '@nowpaymentsio/nowpayments-sdk-nodejs';
import {NowPayments} from '../server/nowpayments.mjs';
import {CryptoEmbedded} from '../server/crypto-embedded.mjs';

const env={NOWPAYMENTS_API_KEY:'fixture-key',NOWPAYMENTS_IPN_SECRET:'fixture-secret'};
function setup({merchant=['btc','usdttrc20'],full=[],available=[],merchantFail=false,detailFail=false,availableFail=false,merchantResponse=null,fullResponse=null,availableResponse=null}={}){
 const calls=[];
 const sdk=new NowPaymentsSDK({apiKey:env.NOWPAYMENTS_API_KEY,ipnSecret:env.NOWPAYMENTS_IPN_SECRET,fetch:async url=>{
  const path=new URL(url).pathname;calls.push(path);
  if(path==='/v1/merchant/coins')return merchantFail?Response.json({message:'unauthorized'},{status:403}):Response.json(merchantResponse??{currencies:merchant});
  if(path==='/v1/full-currencies')return detailFail?Response.json({message:'unavailable'},{status:503}):Response.json(fullResponse??{currencies:full});
  if(path==='/v1/currencies')return availableFail?Response.json({message:'unavailable'},{status:503}):Response.json(availableResponse??{currencies:available});
  throw Error('unexpected endpoint');
 }});
 return {gateway:new NowPayments(env,sdk),calls};
}

test('moedas da conta sem campo enable continuam selecionáveis, explicitamente desativadas não',async()=>{
 const {gateway}=setup({merchant:['BTC','usdTTRC20','ltc','btc'],full:[{code:'btc',name:'Bitcoin',network:'btc'},{code:'usdttrc20',name:'Tether',network:'trx',enable:true},{code:'ltc',enable:false},{code:'eth',enable:true}]});
 const coins=await gateway.currencies();assert.deepEqual(coins.map(c=>c.code),['btc','usdttrc20']);assert.equal(coins[1].network,'trx');assert.equal(await gateway.check(),2);
});
test('consulta alternativa valida somente interseção com moedas habilitadas na conta',async()=>{
 const {gateway,calls}=setup({merchant:['btc','usdttrc20','xtest'],detailFail:true,available:['btc','usdttrc20','eth']});
 const coins=await gateway.currencies();assert.deepEqual(coins.map(c=>c.code),['btc','usdttrc20']);assert(coins.every(c=>!c.networkKnown));assert(calls.includes('/v1/currencies'));
});
test('detalhes incompletos não excluem moedas de pagamento realmente disponíveis',async()=>{
 const {gateway}=setup({merchant:['btc','usdttrc20','ltc'],full:[{code:'btc',enable:true,network:'btc'},{code:'ltc',enable:false}],available:['usdttrc20','ltc','eth']});
 assert.deepEqual((await gateway.currencies()).map(c=>c.code),['btc','usdttrc20']);
});
test('erro de credencial e catálogo indisponível não são confundidos com moeda desativada',async()=>{
 await assert.rejects(setup({merchantFail:true}).gateway.currencies(),{code:'NOW_MERCHANT_COINS'});
 await assert.rejects(setup({merchant:[]}).gateway.currencies(),{code:'NOW_CURRENCIES'});
 await assert.rejects(setup({detailFail:true,availableFail:true}).gateway.currencies(),{code:'NOW_CATALOG'});
 await assert.rejects(setup({full:[{code:'btc',enable:false},{code:'usdttrc20',enable:false}]}).gateway.currencies(),{code:'NOW_AVAILABLE'});
});
test('checkout comunica indisponibilidade de consulta sem expor token ou resposta do provedor',async()=>{
 const {gateway}=setup({merchantFail:true});
 const svc={store:{},commerce:{settings:async()=>({nowPaymentsEnabled:true})},settings:async()=>({brand:'SAM CONECTA'}),nowSettings:{current:async()=>({configured:true,credentialId:'environment'}),gateway:async()=>gateway}};
 const checkout=new CryptoEmbedded(svc),data=await checkout.view({id:'test-order',productTitle:'Produto',totalCents:1000,paymentStatus:'awaiting_checkout',nowCredentialId:'environment'},{});
 assert.equal(data.currencyIssue,'NOW_MERCHANT_COINS');assert.deepEqual(data.currencies,[]);assert.equal(data.canCancel,true);assert(!JSON.stringify(data).includes(env.NOWPAYMENTS_API_KEY));
});

test('formato real da NOWPayments: selectedCurrencies maiúsculo é lido pelo checkout e ADM',async()=>{
 const {gateway,calls}=setup({merchantResponse:{selectedCurrencies:['DCR','OKB','USDDTRC20','NEVER','USDTTRC20']},full:[{code:'DCR',network:'dcr',name:'Decred',enable:true},{code:'OKB',network:'eth',enable:true},{code:'USDDTRC20',network:'trx',enable:true},{code:'NEVER',enabled:false},{code:'USDTTRC20',network:'trx',enable:true},{code:'BTC',network:'btc',enable:true}]});
 const coins=await gateway.currencies();
 assert.deepEqual(coins.map(c=>c.code),['dcr','okb','usddtrc20','usdttrc20']);
 assert.equal(coins.find(c=>c.code==='usdttrc20').network,'trx');assert.equal(await gateway.check(),4);
 assert.equal(calls.filter(p=>p==='/v1/merchant/coins').length,2);
});
test('selectedCurrencies vazio é autoritativo, mesmo que haja um catálogo geral no retorno',async()=>{
 await assert.rejects(setup({merchantResponse:{selectedCurrencies:[],currencies:['btc']}}).gateway.currencies(),{code:'NOW_CURRENCIES'});
});
test('uma resposta não reconhecida não é tratada como ausência de moedas',async()=>{
 await assert.rejects(setup({merchantResponse:{status:'ok'}}).gateway.currencies(),{code:'NOW_MERCHANT_COINS'});
});
test('catálogo alternativo com availableCurrencies respeita a seleção real do comerciante',async()=>{
 const {gateway}=setup({merchantResponse:{selectedCurrencies:['DCR','USDTTRC20']},fullResponse:{data:[{code:'DCR',network:'dcr',enable:true}]},availableResponse:{availableCurrencies:['USDTTRC20','BTC']}});
 assert.deepEqual((await gateway.currencies()).map(c=>c.code),['dcr','usdttrc20']);
});
