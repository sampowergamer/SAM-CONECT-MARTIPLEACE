import {checkoutPhoto,listingPhoto} from '../shared/checkout-photo.mjs';
export async function orderPhoto(store,order){
  if(order.kind==='promotion')return '';
  if(Object.hasOwn(order,'productImage'))return checkoutPhoto(order.productImage);
  // Há pedidos antigos sem foto persistida. Restrinja o fallback ao mesmo anúncio, título e vendedor.
  if(!order.productId||!store)return '';
  const product=await store.get('products',order.productId);
  return product&&product.sellerId===order.sellerId&&product.title===order.productTitle?listingPhoto(product):'';
}
