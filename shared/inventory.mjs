// Pure category/inventory rules shared by the marketplace and its API.
export function defaultCategorySchema(category=''){
  return /ve[ií]cul|carro|moto/i.test(category)?'vehicle':/im[oó]ve/i.test(category)?'realEstate':/tecnologia|eletr[oô]nic/i.test(category)?'electronics':/servi[cç]/i.test(category)?'service':'general';
}
export function stockIsOptional(category='',schema=defaultCategorySchema(category)){
  const name=String(category).normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
  return ['vehicle','realEstate'].includes(schema)||/^(?:veiculos?|carros?|automoveis?|motos?|motocicletas?|imoveis?|casas?|apartamentos?|terrenos?)$/.test(name);
}
export function optionalListingStock(product){
  return typeof product.stockOptional==='boolean'?product.stockOptional:stockIsOptional(product.category,product.specifications?.schema);
}
export function stockLabel(product){
  if(optionalListingStock(product)&&!(product.stock>1))return product.stock>0?'Disponível':'Indisponível';
  return product.stock>0?Number(product.stock)+' em estoque':'Sem estoque';
}
