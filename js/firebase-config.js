// Firebase v10 Compat Initialization for 有限ミュージック (YUGEN MUSIC)
(function () {
  const firebaseConfig = {
    apiKey: "AIzaSyBOzu7v62zbFF175EtsLzULAMx8_KADFJ0",
    authDomain: "yugen-music-8e09e.firebaseapp.com",
    projectId: "yugen-music-8e09e",
    storageBucket: "yugen-music-8e09e.firebasestorage.app",
    messagingSenderId: "225326470925",
    appId: "1:225326470925:web:de5046de951a4391764244"
  };

  if (typeof window.firebase === 'undefined') {
    console.warn('[YugenFirebase] Firebase SDK is not loaded.');
    window.YugenFirebase = { isReady: false };
    return;
  }

  try {
    const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(firebaseConfig);
    const auth = firebase.auth();
    const db = firebase.firestore();

    window.YugenFirebase = {
      isReady: true,
      config: firebaseConfig,
      app,
      auth,
      db,
      FieldValue: firebase.firestore.FieldValue,
      Timestamp: firebase.firestore.Timestamp,
      GoogleAuthProvider: firebase.auth.GoogleAuthProvider
    };
  } catch (err) {
    console.error('[YugenFirebase] Initialization failed:', err);
    window.YugenFirebase = { isReady: false, error: err };
  }
})();
