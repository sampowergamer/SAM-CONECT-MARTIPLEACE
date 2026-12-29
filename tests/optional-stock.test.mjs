import test from 'node:test';
import assert from 'node:assert/strict';
import {Service} from '../server/service.mjs';
import {productInput} from '../server/domain.mjs';
import {optionalListingStock,stockIsOptional,stockLabel} from '../shared/inventory.mjs';
import {ruleFor} from '../web/operations.js';
import {storefrontProduct} from '../web/storefront.js';
import {checkoutReview} from '../web/commerce.js';
import {MemoryStore,env,user,owner,product,seed,settings} from './helpers.mjs';

const cfg={...settings,categories:['Veículos','Imóveis','Carros','Casa','Casa e decoração','Outros','Especial'],categoryRules:[{category:'Especial',schema:'vehicle'}]};
const seller=user('seller',{seller:true});
const vehicle={condition:'used',brand:'Marca',model:'Modelo',year:2003,mileage:100000,fuel:'Gasolina',transmission:'Automático'};
const estate={condition:'used',propertyType:'Casa',area:120,bedrooms:2,city:'São Paulo',state:'SP'};
const make=()=>{
  const store=new MemoryStore({...seed(),'settings/public':cfg});
  return {store,service:new Service(store,{},env,null,{put:async value=>value})};
};
const input=(category,specifications,stock)=>({...product,category,specifications,stock});

test('quantidade vazia é opcional apenas em veículos e imóveis, inclusive categorias personalizadas',()=>{
  for(const category of ['Veículos','Imóveis','Carros','Casa','Especial']){
    assert.equal(stockIsOptional(category,ruleFor(cfg,category).schema),true);
    for(const stock of [undefined,null,'']){
      const parsed=productInput(input(category,undefined,stock),cfg);
      assert.equal(parsed.stockOptional,true);
      assert.equal('stock' in parsed,false);
    }
    assert.equal(productInput(input(category,undefined,3),cfg).stock,3);
    assert.equal(productInput(input(category,undefined,0),cfg).stock,0);
    for(const stock of [-1,1.5,'2',1000001])assert.throws(()=>productInput(input(category,undefined,stock),cfg),{code:'INVALID_NUMBER'});
  }
  for(const category of ['Outros','Casa e decoração']){
    assert.equal(stockIsOptional(category,ruleFor(cfg,category).schema),false);
    for(const stock of [undefined,null,''])assert.throws(()=>productInput(input(category,undefined,stock),cfg),{code:'INVALID_NUMBER'});
    assert.equal(productInput(input(category,undefined,5),cfg).stock,5);
  }
});

test('novo carro e imóvel sem quantidade ficam disponíveis com estoque interno de um',async()=>{
  const {service,store}=make();
  for(const [category,specifications] of [['Veículos',vehicle],['Imóveis',estate],['Casa',{condition:'used'}]]){
    const {id}=await service.saveProduct(seller,input(category,specifications,undefined));
    const saved=await store.get('products',id);
    assert.equal(saved.stock,1);
    assert.equal(saved.stockOptional,true);
    assert.equal(service.publicProduct(saved).stockOptional,true);
    assert.equal(stockLabel(saved),'Disponível');
  }
  const {id}=await service.saveProduct(seller,input('Carros',vehicle,3));
  assert.equal((await store.get('products',id)).stock,3);
  await service.saveProduct(seller,input('Carros',vehicle,''),id);
  assert.equal((await store.get('products',id)).stock,3);
});

test('edição sem quantidade não reabre reserva nem permite duas compras do mesmo carro',async()=>{
  const {service,store}=make();
  const {id}=await service.saveProduct(seller,input('Veículos',vehicle,undefined));
  const p=await store.get('products',id);
  await store.set('products',id,{...p,status:'published'});
  const first=await service.createOrder(user(),{productId:id},'vehicle-order-existing-001');
  assert.equal((await store.get('products',id)).stock,0);
  // An edit by an administrator keeps the existing moderation status.
  await service.saveProduct(owner,input('Veículos',vehicle,''),id);
  const reserved=await store.get('products',id);
  assert.equal(reserved.stock,0);
  assert.equal(stockLabel(reserved),'Indisponível');
  await assert.rejects(service.createOrder(user(),{productId:id},'vehicle-order-another-002'),{code:'UNAVAILABLE'});
  await service.manualUpdate(owner,first.id,{action:'cancel'});
  assert.equal((await store.get('products',id)).stock,1);
  const next=await service.createOrder(user(),{productId:id},'vehicle-order-another-003');
  await service.manualUpdate(owner,next.id,{action:'confirm',totalCents:product.priceCents,reference:'receipt-example'});
  await service.saveProduct(owner,input('Veículos',vehicle,''),id);
  assert.equal((await store.get('products',id)).stock,0);
});

test('vitrine e checkout não exibem quantidade para anúncios individuais, preservando estoque comum',()=>{
  const car={...product,category:'Veículos',stock:1,specifications:{schema:'vehicle'}};
  assert.equal(optionalListingStock(car),true);
  assert.match(storefrontProduct(car,false),/>Disponível<\/span>/);
  const checkout=item=>checkoutReview({item,options:[],kind:'product',brand:'SAM CONECTA'});
  assert.doesNotMatch(checkout(car),/1 unidade/);
  assert.match(checkout(product),/1 unidade/);
  assert.match(storefrontProduct(product,false),/5 em estoque/);
  assert.equal(stockLabel({...car,stock:0}),'Indisponível');
});
