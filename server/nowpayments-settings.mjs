import {AppError,assert,id,key,now,seal,text,unseal} from './domain.mjs';
import {NowPayments} from './nowpayments.mjs';

export const environmentCredential='environment';

export class NowPaymentsSettings {
  constructor(service,environmentGateway,makeGateway){
    this.service=service;
    this.store=service.store;
    this.env=service.env;
    this.environmentGateway=environmentGateway;
    this.makeGateway=makeGateway||(credentials=>new NowPayments({
      ...this.env,NOWPAYMENTS_API_KEY:credentials.apiKey,NOWPAYMENTS_IPN_SECRET:credentials.ipnSecret,
    }));
  }
  environmentValues(){
    return {apiKey:this.env.NOWPAYMENTS_API_KEY?.trim()||'',ipnSecret:this.env.NOWPAYMENTS_IPN_SECRET?.trim()||''};
  }
  async current(store=this.store){
    const record=await store.get('privateIntegrations','nowpayments');
    const configured=Boolean(record||this.environmentGateway.configured());
    return {
      configured,revision:record?.revision||0,credentialId:record?.credentialId||environmentCredential,
      source:record?'panel':configured?'environment':'',updatedAt:record?.updatedAt||null,
    };
  }
  async status(){
    const {credentialId,...connection}=await this.current();
    const health=await this.store.get('integrationHealth','nowpayments');
    return {...connection,health:health?.credentialRevision===connection.revision?health:null};
  }
  async storedCredentials(credentialId,store=this.store){
    const record=await store.get('privateNowPaymentsCredentials',key(credentialId));
    if(record)return unseal(record.encrypted,this.env.TOKEN_ENCRYPTION_KEY);
    assert(credentialId===environmentCredential,409,'NOW_SETUP','As credenciais desta fatura precisam ser restauradas no servidor.');
    return null;
  }
  async gateway(credentialId=environmentCredential){
    const credentials=await this.storedCredentials(credentialId);
    return credentials?this.makeGateway(credentials):this.environmentGateway;
  }
  async assertCurrent(expectedId,store){
    const current=await this.current(store);
    assert(current.configured&&current.credentialId===expectedId,409,'CONFIG_CHANGED','A conexão NOWPayments mudou. Atualize a página e tente novamente.');
  }
  async save(user,body){
    this.service.owner(user,true);
    await this.service.limit(user.uid,'nowpayments-credentials',8);
    const apiKey=text(body.apiKey??'',0,1500),ipnSecret=text(body.ipnSecret??'',0,1500);
    return this.store.transaction(async tx=>{
      const previous=await this.current(tx);
      assert(previous.revision===body.expectedRevision,409,'CONFIG_CHANGED','As credenciais mudaram. Abra a conexão novamente.');
      const stored=await this.storedCredentials(previous.credentialId,tx);
      const previousValues=stored||this.environmentValues();
      const next={apiKey:apiKey||previousValues.apiKey,ipnSecret:ipnSecret||previousValues.ipnSecret};
      assert(next.apiKey&&next.ipnSecret,400,'NOW_CREDENTIALS','Preencha a chave de API e o segredo IPN.');
      const changed=next.apiKey!==previousValues.apiKey||next.ipnSecret!==previousValues.ipnSecret;
      if(previous.source==='panel'&&!changed)return {saved:true,paused:false};
      const config=await this.service.commerce.settings(tx);
      const paused=config.nowPaymentsEnabled&&changed;
      const createdAt=now(),credentialId=id();
      if(previous.source==='environment'&&!stored){
        tx.set('privateNowPaymentsCredentials',environmentCredential,{
          encrypted:seal(previousValues,this.env.TOKEN_ENCRYPTION_KEY),createdAt,
        });
      }
      tx.set('privateNowPaymentsCredentials',credentialId,{encrypted:seal(next,this.env.TOKEN_ENCRYPTION_KEY),createdAt});
      tx.set('privateIntegrations','nowpayments',{credentialId,revision:previous.revision+1,updatedAt:createdAt});
      if(paused)tx.set('settings','commerce',{...config,nowPaymentsEnabled:false,revision:config.revision+1,updatedAt:createdAt});
      this.service.audit(tx,user,'integration.credentials.updated','nowpayments');
      return {saved:true,paused};
    });
  }
  async test(){
    const current=await this.current();
    assert(current.configured,409,'NOW_SETUP','Cadastre as credenciais da NOWPayments em Integrações.');
    const result={credentialRevision:current.revision,checkedAt:now()};
    try{
      const gateway=await this.gateway(current.credentialId);
      const coinCount=await gateway.check();
      Object.assign(result,{
        authenticated:true,coinCount,checks:[{name:'Chave de API e catálogo de moedas habilitadas',ok:true}],
        scope:'A chave da API foi aceita e '+coinCount+' moeda(s) estão disponíveis no checkout. O segredo IPN será conferido quando chegar uma notificação assinada.',
      });
    }catch(error){
      Object.assign(result,{
        authenticated:false,checks:[{name:'Consulta à conta NOWPayments',ok:false}],
        scope:error instanceof AppError?error.message:'Confira as credenciais e as moedas no painel da NOWPayments.',
      });
    }
    await this.store.transaction(async tx=>{
      await this.assertCurrent(current.credentialId,tx);
      tx.set('integrationHealth','nowpayments',result);
    });
    return result;
  }
}
