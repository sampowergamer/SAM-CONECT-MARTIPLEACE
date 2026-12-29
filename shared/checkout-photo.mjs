// Only safe image sources already used in the catalog can enter the checkout.
export function checkoutPhoto(source){
  if(typeof source!=='string'||!source||source.length>360000)return '';
  if(/^\/api\/images\/[\w-]{1,128}$/.test(source))return source;
  if(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(source))return source;
  try{const u=new URL(source);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}
}
export function listingPhoto(product){
  return checkoutPhoto(product?.images?.[0])||checkoutPhoto(product?.image);
}
