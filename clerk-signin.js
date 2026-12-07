/* Clerk sign-in shared by the catalog (script.js) and Vehicle Loans (vehicle-loans.js).
   Clerk is the only sign-in for the PDF downloads and the change log. Clerk's script is loaded only when a
   Sign in button is used. Pages send Clerk's short-lived session token to /api/*, where
   api/_lib/clerk-session.js verifies it and checks public.catalog_clerk_access. */
(function(){
 const CLERK_FAPI='https://superb-drake-706.clerk.accounts.dev';
 const CLERK_PUBLISHABLE_KEY='pk_test_c3VwZXJiLWRyYWtlLTcwNi5jbGVyay5hY2NvdW50cy5kZXYk'; // public by design
 // Clerk Core 3: clerk-js 6 no longer bundles the sign-in UI, so @clerk/ui is loaded first and passed to load().
 // Keep the two versions from the same release. Clerk refuses sign-in from older SDKs (clerk-js 5).
 const CLERK_JS_VERSION='6.46.3',CLERK_UI_VERSION='1.44.3';
 let clerkLoading=null;
 function loadScript(src){
  return new Promise((resolve,reject)=>{
   const s=document.createElement('script');s.async=true;s.crossOrigin='anonymous';s.src=src;
   s.setAttribute('data-clerk-publishable-key',CLERK_PUBLISHABLE_KEY);
   s.onload=resolve;s.onerror=()=>reject(new Error('Clerk unavailable'));
   document.head.appendChild(s);
  });
 }
 function loadClerk(){
  if(clerkLoading)return clerkLoading;
  clerkLoading=(async()=>{
   if(!window.__internal_ClerkUICtor)await loadScript(CLERK_FAPI+'/npm/@clerk/ui@'+CLERK_UI_VERSION+'/dist/ui.browser.js');
   if(!(window.Clerk&&window.Clerk.load))await loadScript(CLERK_FAPI+'/npm/@clerk/clerk-js@'+CLERK_JS_VERSION+'/dist/clerk.browser.js');
   if(!window.Clerk||!window.__internal_ClerkUICtor)throw new Error('Clerk unavailable');
   const C=window.Clerk;
   if(!C.loaded)await C.load({ui:{ClerkUI:window.__internal_ClerkUICtor},routerPush:()=>{},routerReplace:()=>{}});
   return C;
  })();
  clerkLoading.catch(()=>{clerkLoading=null;});
  return clerkLoading;
 }
 const isSignedIn=C=>!!(C.user&&C.session&&C.session.status!=='pending');
 // Opens Clerk's sign-in window and resolves once a session is active. Rejects only when the window has been
 // gone for 2 seconds without a session (Clerk has no "closed" event, and its window re-renders between steps,
 // e.g. email -> code, so a brief disappearance is not a close).
 async function clerkSignedIn(){
  const C=await loadClerk();
  if(isSignedIn(C))return C;
  return new Promise((resolve,reject)=>{
   let seen=false,goneTicks=0,timer=null,finished=false;
   const done=(fn,v)=>{if(finished)return;finished=true;clearInterval(timer);try{stop&&stop()}catch(_){}fn(v);};
   const check=()=>{if(isSignedIn(C)){try{C.closeSignIn()}catch(_){}done(resolve,C);return true;}return false;};
   const stop=C.addListener(()=>{check();});
   C.openSignIn({});
   timer=setInterval(()=>{
    if(check())return;
    const open=!!document.querySelector('.cl-modalBackdrop,.cl-modalContent,.cl-signIn-root');
    if(open){seen=true;goneTicks=0;return;}
    if(seen&&++goneTicks>=5)done(reject,new Error('closed'));
   },400);
  });
 }
 // Calls fn once a session becomes active (used to carry on if sign-in finishes after the site gave up waiting).
 async function onSignedIn(fn){
  const C=await loadClerk();
  if(isSignedIn(C)){fn(C);return()=>{};}
  let called=false;const stop=C.addListener(()=>{if(!called&&isSignedIn(C)){called=true;try{stop()}catch(_){}fn(C);}});
  return stop;
 }
 /* ---------- Signed-in indicator and Sign out (header of every page that loads this file) ----------
    Shown while this browser has a Clerk session. Sign out ends the Clerk session and reloads the page, so
    nothing that was unlocked (download panel, change log) stays open in memory. Clerk is loaded on page open
    only when this browser signed in here before (localStorage nb_clerk_signed_in, cleared on sign-out) or
    Clerk's own cookie (__client_uat) says it is signed in; other visitors never load Clerk. */
 const HINT_KEY='nb_clerk_signed_in'; // set by this site after a sign-in; only says "check Clerk on page open"
 const hint={get(){try{return localStorage.getItem(HINT_KEY)==='1'}catch(_){return false}},set(on){try{on?localStorage.setItem(HINT_KEY,'1'):localStorage.removeItem(HINT_KEY)}catch(_){}}};
 const looksSignedIn=()=>hint.get()||/(?:^|;\s*)__client_uat[^=]*=([1-9]\d*)/.test(document.cookie);
 function emailOf(C){const u=C.user;return(u&&((u.primaryEmailAddress&&u.primaryEmailAddress.emailAddress)||u.username))||'Signed in';}
 function hideAccount(){const el=document.getElementById('account-chip');if(el)el.remove();hint.set(false);}
 function showAccount(C){
  if(!isSignedIn(C)){hideAccount();return;}
  hint.set(true);
  const host=document.querySelector('.site-shell');if(!host)return;
  let el=document.getElementById('account-chip');
  if(!el){
   el=document.createElement('div');el.id='account-chip';el.className='account-chip';
   el.innerHTML='<span class="account-dot" aria-hidden="true"></span><span class="account-email"></span><button type="button" class="account-signout">Sign out</button>';
   host.appendChild(el);
   el.querySelector('.account-signout').onclick=signOutEverywhere;
  }
  const email=emailOf(C);el.querySelector('.account-email').textContent=email;el.title='Signed in as '+email;
 }
 async function signOutEverywhere(){
  const btn=document.querySelector('#account-chip .account-signout');if(btn){btn.disabled=true;btn.textContent='Signing out…';}
  try{const C=await loadClerk();await C.signOut();hint.set(false);}
  catch(e){console.error('Sign out failed:',e);if(btn){btn.disabled=false;btn.textContent='Sign out';}alert('Sign out failed. Check your connection and try again.');return;}
  location.reload();
 }
 let watching=false;
 function watchAccount(C){if(watching)return;watching=true;showAccount(C);C.addListener(()=>showAccount(C));}
 if(looksSignedIn())loadClerk().then(watchAccount).catch(e=>console.warn('Clerk unavailable:',e));
 const signedInAndShown=async()=>{const C=await clerkSignedIn();watchAccount(C);return C;};

window.CatalogClerk={signedIn:signedInAndShown,onSignedIn:async fn=>onSignedIn(C=>{watchAccount(C);fn(C);}),token:async()=>{const C=await loadClerk();return C.session?C.session.getToken():null;},signOut:async()=>{try{const C=await loadClerk();await C.signOut();}catch(_){}hideAccount();},signOutAndReload:signOutEverywhere};
})();
