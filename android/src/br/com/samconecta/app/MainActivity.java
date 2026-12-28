package br.com.samconecta.app;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.security.*;
import org.json.JSONObject;

public class MainActivity extends Activity {
  private WebView web;
  private LinearLayout navigation;
  private LinearLayout toolbar;
  private boolean navigationAdmin;
  private String navigationRoute;
  private LinearLayout root;
  private android.content.SharedPreferences prefs;
  private static final String CENTRAL_ORIGIN = "https://samconectmk.netlify.app";
  private String pendingCode="",pendingOrder="";
  private boolean ready=false;
  private ValueCallback<Uri[]> fileCallback;
  private final String scheme=BuildConfig.IS_ADMIN?"samconecta-adm":"samconecta";
  private int dp(int n){return (int)(n*getResources().getDisplayMetrics().density);}

  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    prefs = getSharedPreferences("sam_central", MODE_PRIVATE);
    String previousOrigin = prefs.getString("origin", CENTRAL_ORIGIN);
    if (!CENTRAL_ORIGIN.equals(previousOrigin)) {
      prefs.edit().remove("origin").remove("verifier").remove("verifierTime").apply();
    }
    consumeIntent(getIntent());
    launch();
  }

  private TextView label(String text, int size, int color) {
    TextView view = new TextView(this);
    view.setText(text);
    view.setTextSize(size);
    view.setTextColor(color);
    return view;
  }

  private boolean own(Uri uri){return uri!=null&&"https".equals(uri.getScheme())&&CENTRAL_ORIGIN.equals("https://"+uri.getHost())&&(uri.getPort()==-1||uri.getPort()==443)&&uri.getUserInfo()==null;}
  private void launch(){
    if(web!=null){web.removeJavascriptInterface("SamNative");web.destroy();}
    ready=false;root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setFitsSystemWindows(true);root.setBackgroundColor(Color.rgb(21,25,30));
    toolbar = new LinearLayout(this);
    toolbar.setPadding(dp(15), dp(3), dp(8), dp(3));
    toolbar.setGravity(Gravity.CENTER_VERTICAL);
    TextView brand = label(BuildConfig.IS_ADMIN ? "SAM CONECTA · ADM" : "SAM CONECTA", 14, Color.WHITE);
    brand.setTypeface(null, android.graphics.Typeface.BOLD);
    toolbar.addView(brand, new LinearLayout.LayoutParams(0, -2, 1));
    Button refresh = new Button(this);
    refresh.setText("Atualizar");
    refresh.setAllCaps(false);
    refresh.setTextSize(13);
    refresh.setTextColor(Color.WHITE);
    refresh.setBackgroundColor(Color.TRANSPARENT);
    refresh.setOnClickListener(v -> web.reload());
    toolbar.addView(refresh, new LinearLayout.LayoutParams(dp(90), dp(43)));
    root.addView(toolbar, new LinearLayout.LayoutParams(-1, dp(47)));
    web=new WebView(this);root.addView(web,new LinearLayout.LayoutParams(-1,0,1));
    navigation = new LinearLayout(this);
    navigation.setBackgroundColor(Color.rgb(255,253,249));
    navigation.setElevation(dp(5));
    root.addView(navigation,new LinearLayout.LayoutParams(-1,dp(62)));
    renderNavigation(BuildConfig.IS_ADMIN,BuildConfig.IS_ADMIN ? "central" : "explorar");
    setContentView(root);
    WebView.setWebContentsDebuggingEnabled(false);WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(true);s.setGeolocationEnabled(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);s.setMediaPlaybackRequiresUserGesture(true);s.setJavaScriptCanOpenWindowsAutomatically(false);CookieManager.getInstance().setAcceptCookie(true);CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
    web.addJavascriptInterface(new Bridge(),"SamNative");
    web.setWebViewClient(new WebViewClient(){
      @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){return navigate(request.getUrl());}
      @Override public boolean shouldOverrideUrlLoading(WebView view,String value){return navigate(Uri.parse(value));}
      @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap favicon){ready=false;}
      @Override public void onReceivedSslError(WebView view,android.webkit.SslErrorHandler handler,android.net.http.SslError error){handler.cancel();new AlertDialog.Builder(MainActivity.this).setTitle("Conexão segura indisponível").setMessage("Confira o certificado HTTPS da central antes de continuar.").setPositiveButton("Fechar",null).show();}
      @Override public void onReceivedError(WebView view,WebResourceRequest req,WebResourceError error){if(req.isForMainFrame())Toast.makeText(MainActivity.this,"A central não respondeu. Confira sua conexão com a internet.",Toast.LENGTH_LONG).show();}
    });
    web.setWebChromeClient(new WebChromeClient(){@Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> cb,FileChooserParams params){if(fileCallback!=null)fileCallback.onReceiveValue(null);fileCallback=cb;Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT);pick.setType("image/*");pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);pick.addCategory(Intent.CATEGORY_OPENABLE);try{startActivityForResult(pick,41);}catch(Exception e){fileCallback.onReceiveValue(null);fileCallback=null;}return true;}});
    web.loadUrl(CENTRAL_ORIGIN+"/"+(BuildConfig.IS_ADMIN?"#central":"#explorar"));
  }
  private boolean navigate(Uri uri){if(own(uri))return false;if(scheme.equals(uri.getScheme())){handleLink(uri);return true;}external(uri.toString());return true;}
  private void external(String value){
    try{Uri u=Uri.parse(value);String h=u.getHost();boolean mp=h!=null&&(h.equals("mercadopago.com")||h.endsWith(".mercadopago.com")||h.equals("mercadopago.com.br")||h.endsWith(".mercadopago.com.br"));if(!"https".equals(u.getScheme())||u.getUserInfo()!=null||(!mp&&!own(u)))return;startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(Exception e){Toast.makeText(this,"Não foi possível abrir o navegador.",Toast.LENGTH_SHORT).show();}
  }
  private void renderNavigation(boolean admin, String route) {
    if (navigation.getChildCount() > 0 && navigationAdmin == admin && route.equals(navigationRoute)) return;
    navigationAdmin = admin;
    navigationRoute = route;
    navigation.removeAllViews();
    if (admin) {
      addTab("central", "Painel", R.drawable.ic_store_home);
      addTab("catalogo", "Catálogo", R.drawable.ic_store_catalog);
      addTab("pedidos-adm", "Pedidos", R.drawable.ic_store_bag);
    } else {
      addTab("explorar", "Início", R.drawable.ic_store_home);
      addTab("vendas", "Vender", R.drawable.ic_store_add);
      addTab("pedidos", "Pedidos", R.drawable.ic_store_bag);
      addTab("perfil", "Perfil", R.drawable.ic_store_profile);
    }
    addTab("more", "Mais", R.drawable.ic_store_more);
  }

  private void addTab(String route, String title, int image) {
    boolean selected = route.equals(navigationRoute);
    int color = selected ? Color.rgb(145,54,38) : Color.rgb(91,70,62);
    LinearLayout tab = new LinearLayout(this);
    tab.setOrientation(LinearLayout.VERTICAL);
    tab.setGravity(Gravity.CENTER);
    tab.setContentDescription(title);
    tab.setSelected(selected);
    tab.setFocusable(true);
    tab.setForeground(new RippleDrawable(ColorStateList.valueOf(0x24913626),null,null));

    FrameLayout indicator = new FrameLayout(this);
    if (selected) {
      GradientDrawable active = new GradientDrawable();
      active.setColor(Color.rgb(249,230,223));
      active.setCornerRadius(dp(15));
      indicator.setBackground(active);
    }
    ImageView icon = new ImageView(this);
    icon.setImageResource(image);
    icon.setColorFilter(color);
    icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
    indicator.addView(icon,new FrameLayout.LayoutParams(dp(22),dp(22),Gravity.CENTER));
    tab.addView(indicator,new LinearLayout.LayoutParams(dp(49),dp(29)));

    TextView caption = label(title,11,color);
    caption.setGravity(Gravity.CENTER);
    caption.setSingleLine(true);
    caption.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
    if (selected) caption.setTypeface(null,android.graphics.Typeface.BOLD);
    LinearLayout.LayoutParams captionLayout = new LinearLayout.LayoutParams(-1,-2);
    captionLayout.topMargin = dp(2);
    tab.addView(caption,captionLayout);
    navigation.addView(tab,new LinearLayout.LayoutParams(0,-1,1));
    tab.setOnClickListener(view -> {
      if (web.getUrl()==null || !own(Uri.parse(web.getUrl()))) return;
      if ("more".equals(route)) {
        web.evaluateJavascript("document.querySelector('.mobile-menu')?.click()",null);
      } else {
        renderNavigation(navigationAdmin,route);
        web.evaluateJavascript("location.hash="+JSONObject.quote(route),null);
      }
    });
  }

  private class Bridge {
    @JavascriptInterface public void syncMarketLayout(boolean storefront) {
      runOnUiThread(() -> {
        if (web.getUrl()!=null && own(Uri.parse(web.getUrl()))) {
          toolbar.setVisibility(storefront ? View.GONE : View.VISIBLE);
        }
      });
    }

    @JavascriptInterface public void syncNavigation(boolean admin,String route) {
      runOnUiThread(() -> {
        if (web.getUrl()!=null && own(Uri.parse(web.getUrl()))) renderNavigation(admin,route);
      });
    }
    @JavascriptInterface public boolean isAdminApp(){return BuildConfig.IS_ADMIN;}
    @JavascriptInterface public void openExternal(String url){runOnUiThread(()->{if(own(Uri.parse(web.getUrl())))external(url);});}
    @JavascriptInterface public void openAuthentication(){runOnUiThread(()->{
      try{if(!own(Uri.parse(web.getUrl())))return;byte[] bytes=new byte[32];new SecureRandom().nextBytes(bytes);String verifier=android.util.Base64.encodeToString(bytes,android.util.Base64.NO_PADDING|android.util.Base64.NO_WRAP|android.util.Base64.URL_SAFE);String challenge=android.util.Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes("UTF-8")),android.util.Base64.NO_PADDING|android.util.Base64.NO_WRAP|android.util.Base64.URL_SAFE);prefs.edit().putString("verifier",verifier).putLong("verifierTime",System.currentTimeMillis()).apply();external(CENTRAL_ORIGIN+"/mobile-auth.html?challenge="+challenge+"&client="+(BuildConfig.IS_ADMIN?"adm":"user"));}catch(Exception e){Toast.makeText(MainActivity.this,"Não foi possível iniciar o login.",Toast.LENGTH_SHORT).show();}
    });}
    @JavascriptInterface public void webReady(){runOnUiThread(()->{if(own(Uri.parse(web.getUrl()))){ready=true;deliver();if(BuildConfig.IS_ADMIN&&Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED&&!prefs.getBoolean("notificationAsked",false)){prefs.edit().putBoolean("notificationAsked",true).apply();requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},77);}}});}
    @JavascriptInterface public void notify(String title,String message,String eventId){runOnUiThread(()->{if(own(Uri.parse(web.getUrl())))notifyEvent(title,message,eventId);});}
  }
  private void notifyEvent(String title,String message,String eventId){
    if(eventId==null||eventId.length()>150)return;if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
    NotificationManager manager=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);String channel="sam_operacao";if(Build.VERSION.SDK_INT>=26)manager.createNotificationChannel(new NotificationChannel(channel,"Operações da plataforma",NotificationManager.IMPORTANCE_DEFAULT));
    Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,channel):new Notification.Builder(this);Intent intent=new Intent(this,MainActivity.class);PendingIntent click=PendingIntent.getActivity(this,0,intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    b.setSmallIcon(R.drawable.ic_notification).setContentTitle(title==null?"SAM CONECTA":title.substring(0,Math.min(title.length(),150))).setContentText(message==null?"":message.substring(0,Math.min(message.length(),500))).setContentIntent(click).setAutoCancel(true);manager.notify(eventId.hashCode(),b.build());
  }
  private void consumeIntent(Intent intent){if(intent!=null&&intent.getData()!=null)handleLink(intent.getData());}
  private void handleLink(Uri uri){if(!scheme.equals(uri.getScheme()))return;if("auth".equals(uri.getHost())){String code=uri.getQueryParameter("code");if(code!=null&&code.matches("[A-Za-z0-9_-]{10,100}"))pendingCode=code;}else if("payment".equals(uri.getHost())){String order=uri.getQueryParameter("order");if(order!=null&&order.matches("[A-Za-z0-9_-]{1,128}"))pendingOrder=order;}if(web!=null&&ready)deliver();}
  private void deliver(){
    if(!ready||web==null||!own(Uri.parse(web.getUrl())))return;
    if(!pendingCode.isEmpty()){
      String verifier=prefs.getString("verifier","");long since=System.currentTimeMillis()-prefs.getLong("verifierTime",0);String code=pendingCode;pendingCode="";
      if(verifier.isEmpty()||since>900000){Toast.makeText(this,"Login expirou. Inicie novamente no aplicativo.",Toast.LENGTH_LONG).show();return;}
      web.evaluateJavascript("window.completeMobileLogin&&window.completeMobileLogin("+JSONObject.quote(code)+","+JSONObject.quote(verifier)+")",null);prefs.edit().remove("verifier").remove("verifierTime").apply();
    }
    if(!pendingOrder.isEmpty()){String order=pendingOrder;pendingOrder="";web.evaluateJavascript("window.onNativeReturn&&window.onNativeReturn("+JSONObject.quote(order)+")",null);}
  }
  @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);consumeIntent(intent);}
  @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
    super.onActivityResult(requestCode, resultCode, data);
    if (requestCode != 41 || fileCallback == null) return;
    ValueCallback<Uri[]> callback = fileCallback;
    fileCallback = null;
    Uri[] result = null;
    if (resultCode == RESULT_OK && data != null) {
      ClipData selection = data.getClipData();
      if (selection != null) {
        result = new Uri[selection.getItemCount()];
        for (int i = 0; i < result.length; i++) result[i] = selection.getItemAt(i).getUri();
      } else if (data.getData() != null) {
        result = new Uri[] {data.getData()};
      }
    }
    callback.onReceiveValue(result);
  }
  @Override public void onBackPressed(){if(web!=null&&web.canGoBack())web.goBack();else super.onBackPressed();}
  @Override protected void onDestroy(){if(web!=null){web.removeJavascriptInterface("SamNative");web.destroy();}super.onDestroy();}
}
