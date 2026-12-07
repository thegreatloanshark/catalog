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
window.CatalogClerk={signedIn:clerkSignedIn,onSignedIn,token:async()=>{const C=await loadClerk();return C.session?C.session.getToken():null;},signOut:async()=>{try{const C=await loadClerk();await C.signOut();}catch(_){}}};
})();
