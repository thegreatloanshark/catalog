/* Clerk sign-in shared by the catalog (script.js) and Vehicle Loans (vehicle-loans.js).
   Clerk is the only sign-in for the PDF downloads and the change log. Clerk's script is loaded only when a
   Sign in button is used. Pages send Clerk's short-lived session token to /api/*, where
   api/_lib/clerk-session.js verifies it and checks public.catalog_clerk_access. */
(function(){
 const CLERK_FAPI='https://superb-drake-706.clerk.accounts.dev';
 const CLERK_PUBLISHABLE_KEY='pk_test_c3VwZXJiLWRyYWtlLTcwNi5jbGVyay5hY2NvdW50cy5kZXYk'; // public by design
 let clerkLoading=null;
 function loadClerk(){
  if(clerkLoading)return clerkLoading;
  clerkLoading=new Promise((resolve,reject)=>{
   if(window.Clerk&&window.Clerk.load)return resolve(window.Clerk);
   const s=document.createElement('script');s.async=true;s.crossOrigin='anonymous';
   s.src=CLERK_FAPI+'/npm/@clerk/clerk-js@5.128.3/dist/clerk.browser.js';s.setAttribute('data-clerk-publishable-key',CLERK_PUBLISHABLE_KEY);
   s.onload=()=>window.Clerk?resolve(window.Clerk):reject(new Error('Clerk unavailable'));s.onerror=()=>reject(new Error('Clerk unavailable'));
   document.head.appendChild(s);
  }).then(async C=>{await C.load();return C;});
  clerkLoading.catch(()=>{clerkLoading=null;});
  return clerkLoading;
 }
 async function clerkSignedIn(){
  const C=await loadClerk();
  if(C.user&&C.session)return C;
  return new Promise((resolve,reject)=>{
   let seen=false,timer=null;
   const done=(fn,v)=>{clearInterval(timer);stop&&stop();fn(v);};
   const stop=C.addListener(({user,session})=>{if(user&&session){try{C.closeSignIn()}catch(_){}done(resolve,C);}});
   C.openSignIn({});
   // Clerk has no "closed" event: watch for its modal to appear and then disappear.
   timer=setInterval(()=>{const open=!!document.querySelector('.cl-modalBackdrop,.cl-modalContent');if(open)seen=true;else if(seen&&!(C.user&&C.session))done(reject,new Error('closed'));},400);
  });
 }
window.CatalogClerk={signedIn:clerkSignedIn,token:async()=>{const C=await loadClerk();return C.session?C.session.getToken():null;},signOut:async()=>{try{const C=await loadClerk();await C.signOut();}catch(_){}}};
})();
